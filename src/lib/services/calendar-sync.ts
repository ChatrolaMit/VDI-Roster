import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { connectDb } from "../db";
import { NotFoundError } from "../errors";
import { calendarApi, calendarNotReadyReason, calendarReady, GoogleApiError, isTestMode, googleConfig, TIME_ZONE, type GEvent } from "../google";
import { CalendarSync, Roster, RosterVersion, Shift, Site, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { DAY_SHORT, dayOfWeek, formatDate, utcToMelbourne } from "../time";
import { audit } from "./audit";

/**
 * Google Calendar sync. The website is the master copy.
 *
 * - Only PUBLISHED versions go to Google (never drafts or unpublished edits).
 * - Every shift has a fixed event id ("vdi" + shift id). Creating it twice is
 *   impossible: Google answers 409 and we update the existing event instead.
 * - Updates carry the last known etag (If-Match). If someone edited the event
 *   in Google, we stop and record a CONFLICT for an admin instead of
 *   overwriting it. (Guests accepting the invite does not count as an edit.)
 * - Test mode: one test calendar, no guests. Live: one calendar per site,
 *   the staff member is invited, and Google's own emails are off (sendUpdates=none).
 */

export const eventIdFor = (shiftId: string) => `vdi${shiftId}`;

type Managed = {
  status: string;
  summary: string;
  description: string;
  location: string;
  start: number;
  end: number;
  attendees: string[];
};

type Desired = { shiftId: string; siteId: string; event: GEvent; managed: Managed; hash: string };

export function managedOf(e: GEvent): Managed {
  return {
    status: e.status ?? "confirmed",
    summary: e.summary ?? "",
    description: (e.description ?? "").trim(),
    location: e.location ?? "",
    start: e.start?.dateTime ? Date.parse(e.start.dateTime) : 0,
    end: e.end?.dateTime ? Date.parse(e.end.dateTime) : 0,
    attendees: (e.attendees ?? []).map((a) => a.email.toLowerCase()).sort(),
  };
}
const hashOf = (m: Managed) => createHash("sha256").update(JSON.stringify(m)).digest("hex").slice(0, 32);
const sameManaged = (a: Managed | null | undefined, b: Managed | null | undefined) =>
  Boolean(a && b) && JSON.stringify(a) === JSON.stringify(b);

type VersionShift = {
  shiftId?: unknown;
  localDate?: string | null;
  siteId?: unknown;
  role?: string | null;
  staffId?: unknown;
  status?: string | null;
  start?: Date | null;
  end?: Date | null;
  note?: string | null;
};

/** What Google should show for each shift of a published version. */
async function desiredFor(rosterId: Types.ObjectId, versionNo: number, testMode: boolean): Promise<Map<string, Desired>> {
  const v = await RosterVersion.findOne({ rosterId, version: versionNo }).lean();
  const out = new Map<string, Desired>();
  if (!v) return out;
  const shifts = (v.shifts as VersionShift[]).filter((s) => s.status === "filled" && s.staffId && s.start && s.end && s.shiftId);
  const sites = await Site.find({ _id: { $in: [...new Set(shifts.map((s) => String(s.siteId)))] } }, { name: 1, address: 1 }).lean();
  const people = await Staff.find(
    { _id: { $in: [...new Set(shifts.map((s) => String(s.staffId)))] } },
    { name: 1, email: 1, placeholderContact: 1 },
  ).lean();
  const siteBy = new Map(sites.map((s) => [String(s._id), s]));
  const personBy = new Map(people.map((p) => [String(p._id), p]));

  for (const s of shifts) {
    const shiftId = String(s.shiftId);
    const site = siteBy.get(String(s.siteId));
    const person = personBy.get(String(s.staffId));
    const siteName = site?.name ?? "Site";
    const name = person?.name ?? "Staff member";
    const start = utcToMelbourne(s.start!);
    const end = utcToMelbourne(s.end!);
    const when = `${DAY_SHORT[dayOfWeek(s.localDate!)]} ${formatDate(s.localDate!)} ${start.time}–${end.time}`;
    const invite = !testMode && person?.email && !person.placeholderContact;
    const description = [
      `${s.role} at ${siteName}`,
      site?.address ? `Address: ${site.address}` : "",
      `When: ${when}`,
      s.note ? `Note: ${s.note}` : "",
      testMode ? `TEST MODE: would invite ${name}${person?.email ? ` <${person.email}>` : ""}.` : "",
      !testMode && person?.placeholderContact ? `${name} has no real email address on file yet, so was not invited.` : "",
    ]
      .filter(Boolean)
      .concat("", "Managed by the VDI Roster website. Please make changes there: edits made here are flagged to an admin.")
      .join("\n");
    const event: GEvent = {
      id: eventIdFor(shiftId),
      status: "confirmed",
      summary: testMode ? `${siteName}: ${name} – ${s.role}` : `${name} – ${s.role}`,
      description,
      location: site?.address || siteName,
      start: { dateTime: s.start!.toISOString(), timeZone: TIME_ZONE },
      end: { dateTime: s.end!.toISOString(), timeZone: TIME_ZONE },
      attendees: invite ? [{ email: person!.email, displayName: name }] : [],
      guestsCanModify: false,
      guestsCanInviteOthers: false,
      guestsCanSeeOtherGuests: false,
      extendedProperties: { private: { vdiShiftId: shiftId, vdiRosterId: String(rosterId) } },
    };
    const managed = managedOf(event);
    out.set(shiftId, { shiftId, siteId: String(s.siteId), event, managed, hash: hashOf(managed) });
  }
  return out;
}

const creating = new Map<string, Promise<string>>();

/** Test mode: the one test calendar. Live: the site's calendar, created on first use. */
async function calendarFor(siteId: string, testMode: boolean): Promise<string> {
  if (testMode) return googleConfig().testCalendarId || "test-calendar";
  const site = await Site.findById(siteId, { name: 1, calendarId: 1 }).lean();
  if (!site) throw new NotFoundError("Site");
  if (site.calendarId) return site.calendarId;
  if (!creating.has(siteId)) {
    creating.set(
      siteId,
      (async () => {
        const id = await calendarApi().createCalendar(`VDI Roster – ${site.name}`);
        const updated = await Site.findOneAndUpdate({ _id: site._id, calendarId: null }, { $set: { calendarId: id } }, { returnDocument: "after" }).lean();
        return updated?.calendarId ?? (await Site.findById(site._id).lean())!.calendarId!;
      })().finally(() => creating.delete(siteId)),
    );
  }
  return creating.get(siteId)!;
}

export type SyncResult = {
  ready: boolean;
  reason?: string;
  created: number;
  updated: number;
  cancelled: number;
  unchanged: number;
  failed: number;
  conflicts: number;
};

const backoffMinutes = (attempts: number) => Math.min(2 ** attempts, 60);

function remoteView(e: GEvent | null) {
  if (!e) return { deleted: true };
  return {
    deleted: e.status === "cancelled",
    summary: e.summary ?? "",
    location: e.location ?? "",
    start: e.start?.dateTime ?? null,
    end: e.end?.dateTime ?? null,
    description: e.description ?? "",
  };
}

/**
 * Bring Google in line with the latest published version of a roster.
 * Safe to run any number of times, even at the same time: it never duplicates.
 */
export async function syncRoster(
  actor: Actor,
  rosterId: string,
  opts: { force?: string[]; only?: string[]; now?: Date } = {},
): Promise<SyncResult> {
  assert(can.manageCalendarSync(actor));
  const res: SyncResult = { ready: true, created: 0, updated: 0, cancelled: 0, unchanged: 0, failed: 0, conflicts: 0 };
  if (!calendarReady()) return { ...res, ready: false, reason: calendarNotReadyReason() ?? "Not connected" };
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  await connectDb();
  const roster = await Roster.findById(rosterId).lean();
  if (!roster) throw new NotFoundError("Roster");
  // Drafts never reach Google.
  const testMode = isTestMode();
  const desired = roster.status === "published" && roster.publishedVersion ? await desiredFor(roster._id, roster.publishedVersion, testMode) : new Map<string, Desired>();
  const records = await CalendarSync.find({ rosterId: roster._id }).lean();
  const recordBy = new Map(records.map((r) => [String(r.shiftId), r]));
  const force = new Set(opts.force ?? []);
  let ids = [...new Set([...desired.keys(), ...recordBy.keys()])];
  if (opts.only) ids = ids.filter((id) => opts.only!.includes(id));
  const api = calendarApi();
  const now = opts.now ?? new Date();

  for (const shiftId of ids) {
    const want = desired.get(shiftId) ?? null;
    const rec = recordBy.get(shiftId) ?? null;
    const eventId = eventIdFor(shiftId);
    const save = async (set: Record<string, unknown>) => {
      await CalendarSync.updateOne(
        { shiftId: new Types.ObjectId(shiftId) },
        { $set: { rosterId: roster._id, eventId, testMode, ...set }, $setOnInsert: { shiftId: new Types.ObjectId(shiftId) } },
        { upsert: true },
      );
      const g = set.status === "synced" ? { eventId, calendarId: set.calendarId, etag: set.etag, syncedAt: now } : { eventId: null, calendarId: null, etag: null, syncedAt: null };
      if (set.status === "synced" || set.status === "cancelled") await Shift.updateOne({ _id: shiftId }, { $set: { google: g } });
    };

    try {
      // ---- remove events that should no longer exist
      if (!want) {
        if (!rec || rec.status === "cancelled") continue;
        if (rec.calendarId) await api.deleteEvent(rec.calendarId, eventId);
        await save({ status: "cancelled", etag: null, pushed: null, pushedHash: "", wantedHash: "", error: "", remote: null, attempts: 0, nextAttemptAt: null, syncedAt: now });
        res.cancelled++;
        continue;
      }

      const calendarId = await calendarFor(want.siteId, testMode);
      const forced = force.has(shiftId);
      if (rec?.status === "synced" && rec.calendarId === calendarId && rec.pushedHash === want.hash && !forced) {
        res.unchanged++;
        continue;
      }
      if (rec?.status === "conflict" && rec.wantedHash === want.hash && !forced) {
        res.conflicts++; // waiting for an admin
        continue;
      }
      // Moved to another calendar (other site, or test → live): remove the old copy.
      if (rec && rec.calendarId && rec.calendarId !== calendarId && rec.status !== "cancelled") {
        await api.deleteEvent(rec.calendarId, eventId);
      }

      const upsert = async () => {
        try {
          const e = await api.insertEvent(calendarId, want.event);
          res.created++;
          return e;
        } catch (e) {
          // Already there (an earlier try succeeded, or it was cancelled before): update the same event.
          if (e instanceof GoogleApiError && e.status === 409) {
            const u = await api.updateEvent(calendarId, eventId, want.event, null);
            res.updated++;
            return u;
          }
          throw e;
        }
      };

      let result: GEvent | null = null;
      const haveLive = rec && rec.calendarId === calendarId && rec.status !== "cancelled" && rec.etag;
      if (!haveLive) {
        result = await upsert();
      } else {
        try {
          result = await api.updateEvent(calendarId, eventId, want.event, forced ? null : rec!.etag);
          res.updated++;
        } catch (e) {
          if (!(e instanceof GoogleApiError) || ![404, 410, 412].includes(e.status)) throw e;
          const remote = e.status === 412 ? await api.getEvent(calendarId, eventId) : null;
          if (remote && sameManaged(managedOf(remote), rec!.pushed as Managed)) {
            // Only a guest's reply changed the event: not a real edit.
            result = await api.updateEvent(calendarId, eventId, want.event, remote.etag ?? null);
            res.updated++;
          } else if (forced) {
            result = await upsert();
          } else {
            await save({ status: "conflict", calendarId, remote: remoteView(remote), wantedHash: want.hash, error: "Changed directly in Google Calendar.", nextAttemptAt: null });
            res.conflicts++;
            continue;
          }
        }
      }
      await save({
        status: "synced",
        calendarId,
        etag: result?.etag ?? null,
        pushed: want.managed,
        pushedHash: want.hash,
        wantedHash: "",
        attempts: 0,
        nextAttemptAt: null,
        error: "",
        remote: null,
        syncedAt: now,
      });
    } catch (e) {
      const attempts = (rec?.attempts ?? 0) + 1;
      const message = e instanceof Error ? e.message : String(e);
      await save({
        status: "failed",
        calendarId: rec?.calendarId ?? null,
        wantedHash: want?.hash ?? "",
        attempts,
        nextAttemptAt: new Date(now.getTime() + backoffMinutes(attempts) * 60_000),
        error: message.slice(0, 300),
      });
      res.failed++;
    }
  }
  if (res.created + res.updated + res.cancelled + res.failed + res.conflicts > 0) {
    await audit(actor, {
      action: "calendar-sync",
      entity: "roster",
      entityId: roster._id,
      summary: `Google Calendar${testMode ? " (TEST)" : ""}: ${res.created} created, ${res.updated} updated, ${res.cancelled} cancelled, ${res.failed} failed, ${res.conflicts} conflict(s)`,
    });
  }
  return res;
}

/** Sync every published roster (the "Sync again" button and the scheduled retry). */
export async function syncAll(actor: Actor, opts: { onlyDue?: boolean; now?: Date } = {}) {
  assert(can.manageCalendarSync(actor));
  await connectDb();
  const now = opts.now ?? new Date();
  let rosterIds: string[];
  if (opts.onlyDue) {
    const due = await CalendarSync.distinct("rosterId", { status: "failed", nextAttemptAt: { $lte: now } });
    rosterIds = due.map(String);
  } else {
    const rosters = await Roster.find({ status: "published" }, { _id: 1 }).lean();
    const withRecords = await CalendarSync.distinct("rosterId", { status: { $ne: "cancelled" } });
    rosterIds = [...new Set([...rosters.map((r) => String(r._id)), ...withRecords.map(String)])];
  }
  const total: SyncResult = { ready: true, created: 0, updated: 0, cancelled: 0, unchanged: 0, failed: 0, conflicts: 0 };
  for (const id of rosterIds) {
    const r = await syncRoster(actor, id, { now });
    if (!r.ready) return r;
    for (const k of ["created", "updated", "cancelled", "unchanged", "failed", "conflicts"] as const) total[k] += r[k];
  }
  return total;
}

/** Look in Google for events someone edited or deleted there, and flag them. */
export async function checkGoogleForEdits(actor: Actor, opts: { rosterId?: string } = {}) {
  assert(can.manageCalendarSync(actor));
  if (!calendarReady()) return { ready: false, reason: calendarNotReadyReason() ?? "", checked: 0, conflicts: 0 };
  await connectDb();
  const filter: Record<string, unknown> = { status: "synced" };
  if (opts.rosterId) {
    if (!Types.ObjectId.isValid(opts.rosterId)) throw new NotFoundError("Roster");
    filter.rosterId = new Types.ObjectId(opts.rosterId);
  }
  const records = await CalendarSync.find(filter).lean();
  const api = calendarApi();
  let conflicts = 0;
  for (const r of records) {
    if (!r.calendarId) continue;
    let remote: GEvent | null = null;
    try {
      remote = await api.getEvent(r.calendarId, r.eventId);
    } catch (e) {
      if (!(e instanceof GoogleApiError) || (e.status !== 404 && e.status !== 410)) continue;
    }
    if (remote && remote.etag === r.etag) continue;
    if (remote && sameManaged(managedOf(remote), r.pushed as Managed)) {
      await CalendarSync.updateOne({ _id: r._id }, { $set: { etag: remote.etag ?? null } });
      continue;
    }
    await CalendarSync.updateOne(
      { _id: r._id },
      { $set: { status: "conflict", remote: remoteView(remote), wantedHash: r.pushedHash, error: "Changed directly in Google Calendar." } },
    );
    conflicts++;
  }
  return { ready: true, checked: records.length, conflicts };
}

/** Admin decision on a conflict: put the website's version back into Google. */
export async function resolveConflictUseWebsite(actor: Actor, shiftId: string) {
  assert(can.manageCalendarSync(actor));
  if (!Types.ObjectId.isValid(shiftId)) throw new NotFoundError("Shift");
  await connectDb();
  const rec = await CalendarSync.findOne({ shiftId: new Types.ObjectId(shiftId) }).lean();
  if (!rec) throw new NotFoundError("Calendar event");
  const r = await syncRoster(actor, String(rec.rosterId), { force: [shiftId], only: [shiftId] });
  await audit(actor, { action: "calendar-conflict", entity: "shift", entityId: shiftId, summary: "Replaced a Google Calendar edit with the website version" });
  return r;
}

// ---------------------------------------------------------------- status for screens

export type SyncOverview = {
  ready: boolean;
  reason: string | null;
  testMode: boolean;
  rosters: { id: string; name: string; startDate: string; version: number; wanted: number; synced: number; waiting: number; failed: number; conflicts: number }[];
  problems: {
    shiftId: string;
    rosterId: string;
    status: "failed" | "conflict";
    error: string;
    attempts: number;
    nextAttemptAt: string | null;
    remote: Record<string, unknown> | null;
    shift: { localDate: string; siteName: string; role: string; staffName: string; start: string; end: string } | null;
  }[];
};

export async function getSyncOverview(actor: Actor, opts: { rosterId?: string } = {}): Promise<SyncOverview> {
  assert(can.manageCalendarSync(actor));
  await connectDb();
  const testMode = isTestMode();
  const rosterFilter: Record<string, unknown> = { status: "published" };
  if (opts.rosterId) {
    if (!Types.ObjectId.isValid(opts.rosterId)) throw new NotFoundError("Roster");
    rosterFilter._id = new Types.ObjectId(opts.rosterId);
  }
  const rosters = await Roster.find(rosterFilter).sort({ startDate: -1 }).limit(opts.rosterId ? 1 : 30).lean();
  const out: SyncOverview["rosters"] = [];
  for (const r of rosters) {
    const desired = await desiredFor(r._id, r.publishedVersion ?? 0, testMode);
    const recs = await CalendarSync.find({ rosterId: r._id }).lean();
    const by = new Map(recs.map((x) => [String(x.shiftId), x]));
    let synced = 0;
    let failed = 0;
    let conflicts = 0;
    for (const [id, d] of desired) {
      const x = by.get(id);
      if (x?.status === "synced" && x.pushedHash === d.hash) synced++;
      else if (x?.status === "failed") failed++;
      else if (x?.status === "conflict") conflicts++;
    }
    const staleRemovals = recs.filter((x) => !desired.has(String(x.shiftId)) && x.status !== "cancelled").length;
    out.push({
      id: String(r._id),
      name: r.name,
      startDate: r.startDate,
      version: r.publishedVersion ?? 0,
      wanted: desired.size,
      synced,
      failed,
      conflicts,
      waiting: desired.size - synced - failed - conflicts + staleRemovals,
    });
  }
  const problemRecs = await CalendarSync.find({
    status: { $in: ["failed", "conflict"] },
    ...(opts.rosterId ? { rosterId: new Types.ObjectId(opts.rosterId) } : {}),
  })
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();
  const shifts = await Shift.find({ _id: { $in: problemRecs.map((p) => p.shiftId) } }).lean();
  const sites = await Site.find({ _id: { $in: shifts.map((s) => s.siteId) } }, { name: 1 }).lean();
  const staff = await Staff.find({ _id: { $in: shifts.map((s) => s.staffId).filter(Boolean) } }, { name: 1 }).lean();
  const shiftBy = new Map(shifts.map((s) => [String(s._id), s]));
  return {
    ready: calendarReady(),
    reason: calendarReady() ? null : calendarNotReadyReason(),
    testMode,
    rosters: out,
    problems: problemRecs.map((p) => {
      const s = shiftBy.get(String(p.shiftId));
      return {
        shiftId: String(p.shiftId),
        rosterId: String(p.rosterId),
        status: p.status as "failed" | "conflict",
        error: p.error ?? "",
        attempts: p.attempts ?? 0,
        nextAttemptAt: p.nextAttemptAt ? p.nextAttemptAt.toISOString() : null,
        remote: (p.remote as Record<string, unknown>) ?? null,
        shift: s
          ? {
              localDate: s.localDate,
              siteName: sites.find((x) => String(x._id) === String(s.siteId))?.name ?? "",
              role: s.role,
              staffName: staff.find((x) => String(x._id) === String(s.staffId))?.name ?? "",
              start: s.start ? utcToMelbourne(s.start).time : "",
              end: s.end ? utcToMelbourne(s.end).time : "",
            }
          : null,
      };
    }),
  };
}

/** Run after a publish (outside the transaction). Never throws: problems show on the sync page. */
export async function afterPublish(actor: Actor, rosterId: string, version: number) {
  const { notifyRosterVersion } = await import("./notify");
  try {
    await syncRoster(actor, rosterId);
  } catch (e) {
    console.error("Calendar sync after publish failed", e);
  }
  try {
    await notifyRosterVersion(actor, rosterId, version);
  } catch (e) {
    console.error("Roster emails after publish failed", e);
  }
}
