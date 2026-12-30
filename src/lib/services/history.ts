import { Types } from "mongoose";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { LeaveRequest, Roster, RosterPlan, RosterVersion, Shift, Site, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { addDays, formatDate, InvalidTimeError, isIsoDate, mondayOf, parseAnyDate, shiftInstants, utcToMelbourne } from "../time";
import { audit } from "./audit";
import { defaultPlansForSiteWeek } from "./roster";
import { assertNoRosterOverlap, rosterEnd as endOf } from "./roster-state";
import { lockStaffForBooking, overlaps } from "./shifts";

/**
 * Previous rosters: every publish is a read-only RosterVersion. Search them,
 * compare two of them, export them, or copy one into a new draft.
 * Admin only (staff see their own shifts on "My shifts").
 */

export type VersionSummary = {
  id: string;
  rosterId: string;
  name: string;
  startDate: string;
  endDate: string;
  weeks: number;
  version: number;
  publishedAt: string;
  publishedByName: string;
  shiftCount: number;
  matchCount: number | null;
  isLatest: boolean;
};

export type VersionShift = {
  shiftId: string | null;
  localDate: string;
  siteId: string;
  siteName: string;
  siteAddress: string;
  role: string;
  staffId: string | null;
  staffName: string;
  status: string;
  startLocal: string;
  endLocal: string;
  note: string;
};

export type VersionDetail = Omit<VersionSummary, "matchCount"> & {
  acknowledgedWarnings: string[];
  shifts: VersionShift[];
};


export async function listVersions(
  actor: Actor,
  filter: { date?: string; staffId?: string; siteId?: string } = {},
): Promise<VersionSummary[]> {
  assert(can.readDraftRosters(actor));
  await connectDb();
  const elem: Record<string, unknown> = {};
  if (filter.date) {
    if (!isIsoDate(filter.date)) throw new UserError("Enter the date as DD/MM/YYYY.");
    elem.localDate = filter.date;
  }
  if (filter.staffId) {
    if (!Types.ObjectId.isValid(filter.staffId)) throw new NotFoundError("Staff member");
    elem.staffId = new Types.ObjectId(filter.staffId);
  }
  if (filter.siteId) {
    if (!Types.ObjectId.isValid(filter.siteId)) throw new NotFoundError("Site");
    elem.siteId = new Types.ObjectId(filter.siteId);
  }
  const searching = Object.keys(elem).length > 0;
  const match = searching ? { shifts: { $elemMatch: elem } } : {};
  const cond = Object.entries(elem).map(([k, v]) => ({ $eq: [`$$s.${k}`, v] }));

  const rows = await RosterVersion.aggregate<{
    _id: Types.ObjectId;
    rosterId: Types.ObjectId;
    roster: { name: string; startDate: string; weeks: number };
    version: number;
    publishedAt: Date;
    publishedByName: string;
    shiftCount: number;
    matchCount?: number;
  }>([
    { $match: match },
    { $sort: { "roster.startDate": -1, version: -1 } },
    { $limit: 500 },
    {
      $project: {
        rosterId: 1,
        roster: 1,
        version: 1,
        publishedAt: 1,
        publishedByName: 1,
        shiftCount: { $size: "$shifts" },
        ...(searching
          ? { matchCount: { $size: { $filter: { input: "$shifts", as: "s", cond: { $and: cond } } } } }
          : {}),
      },
    },
  ]);
  const latest = new Map<string, number>();
  const rosters = await Roster.find({ _id: { $in: [...new Set(rows.map((r) => r.rosterId))] } }, { publishedVersion: 1 }).lean();
  for (const r of rosters) latest.set(String(r._id), r.publishedVersion ?? 0);

  return rows.map((r) => ({
    id: String(r._id),
    rosterId: String(r.rosterId),
    name: r.roster.name,
    startDate: r.roster.startDate,
    endDate: endOf(r.roster.startDate, r.roster.weeks),
    weeks: r.roster.weeks,
    version: r.version,
    publishedAt: r.publishedAt.toISOString(),
    publishedByName: r.publishedByName,
    shiftCount: r.shiftCount,
    matchCount: searching ? (r.matchCount ?? 0) : null,
    isLatest: latest.get(String(r.rosterId)) === r.version,
  }));
}

export async function getVersion(actor: Actor, versionId: string): Promise<VersionDetail> {
  assert(can.readDraftRosters(actor));
  if (!Types.ObjectId.isValid(versionId)) throw new NotFoundError("Roster version");
  await connectDb();
  const v = await RosterVersion.findById(versionId).lean();
  if (!v) throw new NotFoundError("Roster version");
  const roster = await Roster.findById(v.rosterId, { publishedVersion: 1 }).lean();
  const r = v.roster as { name: string; startDate: string; weeks: number };
  return {
    id: String(v._id),
    rosterId: String(v.rosterId),
    name: r.name,
    startDate: r.startDate,
    endDate: endOf(r.startDate, r.weeks),
    weeks: r.weeks,
    version: v.version,
    publishedAt: v.publishedAt.toISOString(),
    publishedByName: v.publishedByName,
    shiftCount: v.shifts.length,
    isLatest: roster?.publishedVersion === v.version,
    acknowledgedWarnings: [...(v.acknowledgedWarnings ?? [])],
    shifts: v.shifts
      .map((s) => ({
        shiftId: s.shiftId ? String(s.shiftId) : null,
        localDate: s.localDate ?? "",
        siteId: String(s.siteId ?? ""),
        siteName: s.siteName ?? "",
        siteAddress: s.siteAddress ?? "",
        role: s.role ?? "",
        staffId: s.staffId ? String(s.staffId) : null,
        staffName: s.staffName ?? "",
        status: s.status ?? "",
        startLocal: s.startLocal || (s.start ? utcToMelbourne(s.start).time : ""),
        endLocal: s.endLocal || (s.end ? utcToMelbourne(s.end).time : ""),
        note: s.note ?? "",
      }))
      .sort((a, b) => a.localDate.localeCompare(b.localDate) || a.siteName.localeCompare(b.siteName) || a.role.localeCompare(b.role)),
  };
}

// ---------------------------------------------------------------- compare

export type VersionChange = {
  kind: "added" | "removed" | "changed";
  before: VersionShift | null;
  after: VersionShift | null;
  fields: string[];
};

const COMPARED: (keyof VersionShift)[] = ["localDate", "siteName", "role", "staffName", "status", "startLocal", "endLocal", "note"];
const FIELD_NAMES: Partial<Record<keyof VersionShift, string>> = {
  localDate: "date",
  siteName: "site",
  role: "role",
  staffName: "person",
  status: "status",
  startLocal: "start",
  endLocal: "end",
  note: "note",
};

/** Differences from version A (older) to version B (newer). Works across different rosters too. */
export async function compareVersions(actor: Actor, aId: string, bId: string) {
  const a = await getVersion(actor, aId);
  const b = await getVersion(actor, bId);
  const sameRoster = a.rosterId === b.rosterId;
  // Same roster: match by shift id. Different rosters: match by weekday position, site and role.
  const dayIndex = (v: VersionDetail, d: string) => Math.round((Date.parse(d) - Date.parse(v.startDate)) / 86_400_000);
  const keyOf = (v: VersionDetail, s: VersionShift, n: number) =>
    sameRoster && s.shiftId ? s.shiftId : `${dayIndex(v, s.localDate)}|${s.siteId}|${s.role}|${n}`;
  const keyed = (v: VersionDetail) => {
    const counts = new Map<string, number>();
    const m = new Map<string, VersionShift>();
    for (const s of v.shifts) {
      const base = `${dayIndex(v, s.localDate)}|${s.siteId}|${s.role}`;
      const n = counts.get(base) ?? 0;
      counts.set(base, n + 1);
      m.set(keyOf(v, s, n), s);
    }
    return m;
  };
  const ma = keyed(a);
  const mb = keyed(b);
  const changes: VersionChange[] = [];
  for (const [k, before] of ma) {
    const after = mb.get(k);
    if (!after) {
      changes.push({ kind: "removed", before, after: null, fields: [] });
      continue;
    }
    const fields = COMPARED.filter((f) => (f === "localDate" && !sameRoster ? false : before[f] !== after[f])).map((f) => FIELD_NAMES[f]!);
    if (fields.length) changes.push({ kind: "changed", before, after, fields });
  }
  for (const [k, after] of mb) if (!ma.has(k)) changes.push({ kind: "added", before: null, after, fields: [] });
  const order = (c: VersionChange) => (c.after ?? c.before)!;
  changes.sort((x, y) => order(x).localDate.localeCompare(order(y).localDate) || order(x).siteName.localeCompare(order(y).siteName));
  return { a, b, changes };
}

// ---------------------------------------------------------------- copy into a new draft

export type CopyResult = { rosterId: string; copied: number; adjustments: string[] };

type SourceShift = {
  localDate: string;
  siteId: Types.ObjectId;
  role: string;
  staffId: Types.ObjectId | null;
  status: string;
  startLocal: string | null;
  endLocal: string | null;
  note: string;
};

/**
 * Copy a published version (or any roster) into a new draft starting on `startDate`.
 * Applies, in order: site closures → closed; inactive staff, approved leave and
 * clashes with published rosters → unfilled with a note. Times are recomputed
 * for the new dates, so daylight-saving changes are handled.
 */
export async function copyToDraft(
  actor: Actor,
  input: { versionId?: string; rosterId?: string; startDate: string; weeks?: 1 | 2 },
): Promise<CopyResult> {
  assert(can.editRoster(actor));
  await connectDb();
  const startDate = mondayOf(parseAnyDate(input.startDate));

  return withTransaction(async (session) => {
    let srcShifts: SourceShift[];
    let srcStart: string;
    let srcWeeks: number;
    let srcLabel: string;
    if (input.versionId) {
      if (!Types.ObjectId.isValid(input.versionId)) throw new NotFoundError("Roster version");
      const v = await RosterVersion.findById(input.versionId).session(session).lean();
      if (!v) throw new NotFoundError("Roster version");
      const r = v.roster as { name: string; startDate: string; weeks: number };
      srcStart = r.startDate;
      srcWeeks = r.weeks;
      srcLabel = `${r.name} (version ${v.version})`;
      srcShifts = v.shifts.map((s) => ({
        localDate: s.localDate!,
        siteId: s.siteId as Types.ObjectId,
        role: s.role!,
        staffId: (s.staffId as Types.ObjectId) ?? null,
        status: s.status!,
        startLocal: s.startLocal || (s.start ? utcToMelbourne(s.start).time : null),
        endLocal: s.endLocal || (s.end ? utcToMelbourne(s.end).time : null),
        note: s.note ?? "",
      }));
    } else if (input.rosterId) {
      if (!Types.ObjectId.isValid(input.rosterId)) throw new NotFoundError("Roster");
      const r = await Roster.findById(input.rosterId).session(session).lean();
      if (!r) throw new NotFoundError("Roster");
      srcStart = r.startDate;
      srcWeeks = r.weeks;
      srcLabel = r.name;
      const shifts = await Shift.find({ rosterId: r._id }).session(session).lean();
      srcShifts = shifts.map((s) => ({
        localDate: s.localDate,
        siteId: s.siteId,
        role: s.role,
        staffId: s.staffId ?? null,
        status: s.status,
        startLocal: s.start ? utcToMelbourne(s.start).time : null,
        endLocal: s.end ? utcToMelbourne(s.end).time : null,
        note: s.note ?? "",
      }));
    } else {
      throw new UserError("Choose a roster to copy.");
    }

    const weeks = input.weeks ?? (srcWeeks as 1 | 2);
    const days = weeks * 7;
    const srcDays = srcWeeks * 7;
    await assertNoRosterOverlap(startDate, weeks, session);
    const endDate = addDays(startDate, days - 1);

    const sites = await Site.find({}).session(session).lean();
    const siteById = new Map(sites.map((s) => [String(s._id), s]));
    const staffIds = [...new Set(srcShifts.filter((s) => s.staffId).map((s) => String(s.staffId)))];
    const staff = await Staff.find({ _id: { $in: staffIds } }, { name: 1, active: 1 }).session(session).lean();
    const staffById = new Map(staff.map((p) => [String(p._id), p]));
    for (const p of staff) if (p.active) await lockStaffForBooking(String(p._id), session);
    const leave = await LeaveRequest.find({ staffId: { $in: staffIds }, status: "approved", startDate: { $lte: endDate }, endDate: { $gte: startDate } })
      .session(session)
      .lean();
    const published = await Roster.find({ status: "published" }, { _id: 1 }).session(session).lean();
    const booked = published.length
      ? await Shift.find({ rosterId: { $in: published.map((r) => r._id) }, staffId: { $in: staffIds }, status: "filled", localDate: { $gte: startDate, $lte: endDate } })
          .session(session)
          .lean()
      : [];

    const [roster] = await Roster.create(
      [
        {
          name: `${weeks === 2 ? "Fortnight" : "Week"} of ${formatDate(startDate)}`,
          startDate,
          weeks,
          status: "draft",
          source: "Copy",
          copiedFrom: srcLabel,
          createdBy: actor.staffId ? new Types.ObjectId(actor.staffId) : null,
        },
      ],
      { session },
    );

    const adjustments: string[] = [];
    const placed: { staffId: string; localDate: string; start: Date | null; end: Date | null }[] = [];
    const docs: Record<string, unknown>[] = [];

    for (let i = 0; i < days; i++) {
      const srcDate = addDays(srcStart, i % srcDays);
      const date = addDays(startDate, i);
      for (const s of srcShifts.filter((x) => x.localDate === srcDate)) {
        const site = siteById.get(String(s.siteId));
        const where = `${site?.name ?? "Unknown site"} ${s.role} ${formatDate(date)}`;
        if (!site || !site.active) {
          adjustments.push(`${where}: left out, the site is no longer active.`);
          continue;
        }
        let status = s.status;
        let staffId: string | null = s.staffId ? String(s.staffId) : null;
        let note = s.note;
        let noteReviewed = true;
        let times: { start: Date | null; end: Date | null } = { start: null, end: null };
        if (s.startLocal && s.endLocal) {
          try {
            times = shiftInstants(date, s.startLocal, s.endLocal);
          } catch (err) {
            if (!(err instanceof InvalidTimeError)) throw err;
            adjustments.push(`${where}: ${s.startLocal}–${s.endLocal} does not exist on this date (daylight saving). Times cleared.`);
          }
        }
        const reason = (text: string) => {
          adjustments.push(`${where}: ${text}`);
          note = text;
          noteReviewed = true; // the open position itself blocks publishing
        };

        const dow = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
        const hasConfiguredHours = (site.hours ?? []).length > 0;
        const siteOpen = (site.hours ?? []).some((h) => h.day === dow);
        if (!hasConfiguredHours && status !== "closed") {
          adjustments.push(`${where}: site has no opening hours configured yet; verify times.`);
        }
        if (hasConfiguredHours && !siteOpen && status !== "closed") {
          status = "closed";
          staffId = null;
          times = { start: null, end: null };
          reason("site is closed on this day.");
        } else if (staffId && status !== "closed") {
          const person = staffById.get(staffId);
          const name = person?.name ?? "The rostered person";
          const onLeave = leave.some((l) => String(l.staffId) === staffId && l.startDate <= date && date <= l.endDate);
          const clash = [...booked.map((b) => ({ staffId: String(b.staffId), localDate: b.localDate, start: b.start ?? null, end: b.end ?? null })), ...placed].some(
            (b) => b.staffId === staffId && b.localDate === date && overlaps(b, times),
          );
          if (!person || !person.active) reason(`${name} is no longer active. Position left unfilled.`);
          else if (onLeave) reason(`${name} is on approved leave. Position left unfilled.`);
          else if (clash) reason(`${name} is already rostered elsewhere at this time. Position left unfilled.`);
          if (note !== s.note) {
            status = "unfilled";
            staffId = null;
          }
        }
        if (staffId && status === "filled") placed.push({ staffId, localDate: date, ...times });
        docs.push({ rosterId: roster._id, siteId: s.siteId, role: s.role, staffId, status, localDate: date, ...times, note, noteReviewed });
      }
    }
    if (docs.length) await Shift.insertMany(docs, { session });

    const dates = Array.from({ length: days }, (_, i) => addDays(startDate, i));
    const clinics = sites.filter((s) => s.active && s.kind === "clinic");
    const plans = clinics.flatMap((site) =>
      defaultPlansForSiteWeek(site, dates).map((p) => ({ ...p, rosterId: roster._id, siteId: site._id })),
    );
    if (plans.length) await RosterPlan.insertMany(plans, { session });

    await audit(
      actor,
      {
        action: "copy",
        entity: "roster",
        entityId: roster._id,
        summary: `Copied ${srcLabel} into a new draft starting ${formatDate(startDate)} (${docs.length} shifts, ${adjustments.length} adjusted)`,
      },
      session,
    );
    return { rosterId: String(roster._id), copied: docs.length, adjustments };
  });
}
