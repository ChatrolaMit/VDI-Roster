import { Types } from "mongoose";
import { connectDb } from "../db";
import { NotFoundError, UserError } from "../errors";
import { deliverEmail, escapeHtml, type DeliveryStatus } from "../mail";
import { EmailLog, Roster, RosterVersion, Site, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { DAY_SHORT, dayOfWeek, formatDate, utcToMelbourne } from "../time";
import { audit } from "./audit";
import { approveRoster, checkRoster, publishRoster, warningKey } from "./workflow";

/**
 * Roster emails.
 * - First publish: each person gets ONLY their own shifts.
 * - Publishing changes: ONLY the people affected, showing old and new details.
 * - One email per person per version (EmailLog.key), so running this again never
 *   sends twice; failed ones are retried.
 * All delivery goes through deliverEmail(), which enforces TEST MODE.
 */

type Snap = {
  shiftId: string;
  localDate: string;
  siteId: string;
  role: string;
  staffId: string | null;
  status: string;
  start: Date | null;
  end: Date | null;
  note: string;
};

const snap = (s: Record<string, unknown>): Snap => ({
  shiftId: String(s.shiftId),
  localDate: String(s.localDate),
  siteId: String(s.siteId),
  role: String(s.role),
  staffId: s.staffId ? String(s.staffId) : null,
  status: String(s.status),
  start: (s.start as Date) ?? null,
  end: (s.end as Date) ?? null,
  note: String(s.note ?? ""),
});

const worked = (s: Snap) => s.status === "filled" && s.staffId;

type Change = { kind: "added" | "removed" | "changed"; before: Snap | null; after: Snap | null };

/** Per person: what changed for them between two versions (by shift id). */
export function changesByPerson(prev: Snap[] | null, next: Snap[]): Map<string, Change[]> {
  const out = new Map<string, Change[]>();
  const add = (staffId: string, c: Change) => out.set(staffId, [...(out.get(staffId) ?? []), c]);
  const before = new Map((prev ?? []).filter(worked).map((s) => [s.shiftId, s]));
  const after = new Map(next.filter(worked).map((s) => [s.shiftId, s]));
  const fingerprint = (s: Snap) => JSON.stringify([s.localDate, s.siteId, s.role, s.start?.getTime(), s.end?.getTime(), s.note]);
  for (const [id, a] of after) {
    const b = before.get(id);
    if (!b) add(a.staffId!, { kind: "added", before: null, after: a });
    else if (b.staffId !== a.staffId) {
      add(b.staffId!, { kind: "removed", before: b, after: null });
      add(a.staffId!, { kind: "added", before: null, after: a });
    } else if (fingerprint(a) !== fingerprint(b)) add(a.staffId!, { kind: "changed", before: b, after: a });
  }
  for (const [id, b] of before) if (!after.has(id)) add(b.staffId!, { kind: "removed", before: b, after: null });
  return out;
}

export type NotifyResult = { sent: number; failed: number; notSent: number; skipped: number; people: number };

export async function notifyRosterVersion(actor: Actor, rosterId: string, version?: number): Promise<NotifyResult> {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  await connectDb();
  const roster = await Roster.findById(rosterId).lean();
  if (!roster) throw new NotFoundError("Roster");
  const vNo = version ?? roster.publishedVersion ?? 0;
  const v = await RosterVersion.findOne({ rosterId: roster._id, version: vNo }).lean();
  if (!v) throw new NotFoundError("Roster version");
  const prev = vNo > 1 ? await RosterVersion.findOne({ rosterId: roster._id, version: vNo - 1 }).lean() : null;
  const next = (v.shifts as unknown as Record<string, unknown>[]).map(snap);
  const changes = changesByPerson(prev ? (prev.shifts as unknown as Record<string, unknown>[]).map(snap) : null, next);

  const people = await Staff.find({ _id: { $in: [...changes.keys()] } }, { name: 1, email: 1, placeholderContact: 1 }).lean();
  const siteIds = [...new Set([...changes.values()].flat().flatMap((c) => [c.before?.siteId, c.after?.siteId]).filter(Boolean))] as string[];
  const sites = await Site.find({ _id: { $in: siteIds } }, { name: 1, address: 1 }).lean();
  const siteBy = new Map(sites.map((s) => [String(s._id), s]));
  const r = v.roster as { name: string; startDate: string; weeks: number };
  const res: NotifyResult = { sent: 0, failed: 0, notSent: 0, skipped: 0, people: changes.size };

  const line = (s: Snap) => {
    const site = siteBy.get(s.siteId);
    const time = s.start && s.end ? `${utcToMelbourne(s.start).time}–${utcToMelbourne(s.end).time}` : "time to be confirmed";
    return {
      when: `${DAY_SHORT[dayOfWeek(s.localDate)]} ${formatDate(s.localDate)}`,
      time,
      role: s.role,
      site: site?.name ?? "",
      address: site?.address ?? "",
      note: s.note,
    };
  };
  const text = (s: Snap) => {
    const l = line(s);
    return `${l.when}, ${l.time}, ${l.role} at ${l.site}${l.address ? ` (${l.address})` : ""}${l.note ? `. Note: ${l.note}` : ""}`;
  };
  const row = (s: Snap) => {
    const l = line(s);
    return `<td>${escapeHtml(l.when)}</td><td>${escapeHtml(l.time)}</td><td>${escapeHtml(l.role)}</td><td>${escapeHtml(l.site)}${
      l.address ? `<br><small>${escapeHtml(l.address)}</small>` : ""
    }</td><td>${escapeHtml(l.note)}</td>`;
  };
  const table = (rows: string[]) =>
    `<table cellpadding="6" style="border-collapse:collapse" border="1"><tr><th>Day</th><th>Time</th><th>Role</th><th>Site</th><th>Note</th></tr>${rows
      .map((x) => `<tr>${x}</tr>`)
      .join("")}</table>`;

  for (const person of people) {
    const staffId = String(person._id);
    const list = changes.get(staffId)!.sort((a, b) => (a.after ?? a.before)!.localDate.localeCompare((b.after ?? b.before)!.localDate));
    const key = `roster:${String(roster._id)}:v${vNo}:${staffId}`;
    const existing = await EmailLog.findOne({ key }).lean();
    if (existing && existing.status !== "failed") {
      res.skipped++;
      continue;
    }
    const first = !prev;
    const onlyRemoved = list.every((c) => c.kind === "removed");
    const kind: "publish" | "cancel" | "change" = first ? "publish" : onlyRemoved ? "cancel" : "change";
    const period = `${formatDate(r.startDate)}${r.weeks === 2 ? " (fortnight)" : ""}`;
    const subject = first ? `Your shifts: ${r.name}` : `Roster change: ${r.name}`;
    let bodyText: string;
    let bodyHtml: string;
    if (first) {
      bodyText = [`Hi ${person.name},`, "", `Here are your shifts for the roster starting ${period}:`, "", ...list.map((c) => `- ${text(c.after!)}`)].join("\n");
      bodyHtml = `<p>Hi ${escapeHtml(person.name)},</p><p>Here are your shifts for the roster starting ${escapeHtml(period)}:</p>${table(list.map((c) => row(c.after!)))}`;
    } else {
      const parts: string[] = [];
      const html: string[] = [];
      const added = list.filter((c) => c.kind === "added");
      const removed = list.filter((c) => c.kind === "removed");
      const changed = list.filter((c) => c.kind === "changed");
      if (added.length) {
        parts.push("New shifts:", ...added.map((c) => `- ${text(c.after!)}`), "");
        html.push("<h3>New shifts</h3>", table(added.map((c) => row(c.after!))));
      }
      if (changed.length) {
        parts.push("Changed shifts:", ...changed.flatMap((c) => [`- Before: ${text(c.before!)}`, `  Now:    ${text(c.after!)}`]), "");
        html.push(
          "<h3>Changed shifts</h3>",
          `<table cellpadding="6" style="border-collapse:collapse" border="1"><tr><th></th><th>Day</th><th>Time</th><th>Role</th><th>Site</th><th>Note</th></tr>${changed
            .map((c) => `<tr><th>Before</th>${row(c.before!)}</tr><tr><th>Now</th>${row(c.after!)}</tr>`)
            .join("")}</table>`,
        );
      }
      if (removed.length) {
        parts.push("Cancelled (you are no longer rostered):", ...removed.map((c) => `- ${text(c.before!)}`), "");
        html.push("<h3>Cancelled – you are no longer rostered</h3>", table(removed.map((c) => row(c.before!))));
      }
      bodyText = [`Hi ${person.name},`, "", `Your roster starting ${period} has changed.`, "", ...parts].join("\n");
      bodyHtml = `<p>Hi ${escapeHtml(person.name)},</p><p>Your roster starting ${escapeHtml(period)} has changed.</p>${html.join("")}`;
    }
    bodyText += "\nPlease contact the office if anything looks wrong.\n\nVictoria Diagnostic Imaging Roster";
    bodyHtml += "<p>Please contact the office if anything looks wrong.</p><p>Victoria Diagnostic Imaging Roster</p>";

    let d: { status: DeliveryStatus; deliveredTo: string; error: string; testMode: boolean };
    if (person.placeholderContact && process.env.TEST_MODE === "false") {
      d = { status: "not_sent", deliveredTo: "", error: "No real email address on file (placeholder).", testMode: false };
    } else {
      d = await deliverEmail({ intendedFor: person.email, intendedName: person.name, subject, text: bodyText, html: bodyHtml });
    }
    const doc = {
      to: d.deliveredTo || "(not delivered)",
      intendedFor: person.email,
      subject,
      kind,
      status: d.status,
      error: d.error,
      testMode: d.testMode,
      rosterId: roster._id,
      staffId: person._id,
    };
    if (existing) await EmailLog.updateOne({ _id: existing._id }, { $set: doc, $inc: { attempts: 1 } });
    else {
      try {
        await EmailLog.create({ ...doc, key });
      } catch (e) {
        // Another run logged it at the same moment: keep theirs.
        if ((e as { code?: number }).code !== 11000) throw e;
      }
    }
    if (d.status === "sent") res.sent++;
    else if (d.status === "failed") res.failed++;
    else res.notSent++;
  }

  if (res.failed === 0) await Roster.updateOne({ _id: roster._id }, { $max: { notifiedVersion: vNo } });
  if (res.sent + res.failed + res.notSent > 0) {
    await audit(actor, {
      action: "email-roster",
      entity: "roster",
      entityId: roster._id,
      summary: `Roster emails for ${r.name} v${vNo}: ${res.sent} sent, ${res.failed} failed, ${res.notSent} logged only`,
    });
  }
  return res;
}

/** Send any roster emails that never went out or failed (the "Send now" button). */
export async function sendPendingRosterEmails(actor: Actor) {
  assert(can.editRoster(actor));
  await connectDb();
  const rosters = await Roster.find({ status: "published", $expr: { $lt: ["$notifiedVersion", "$publishedVersion"] } }, { _id: 1, publishedVersion: 1, notifiedVersion: 1 }).lean();
  const total: NotifyResult = { sent: 0, failed: 0, notSent: 0, skipped: 0, people: 0 };
  for (const r of rosters) {
    for (let v = (r.notifiedVersion ?? 0) + 1; v <= (r.publishedVersion ?? 0); v++) {
      const x = await notifyRosterVersion(actor, String(r._id), v);
      for (const k of Object.keys(total) as (keyof NotifyResult)[]) total[k] += x[k];
    }
  }
  return total;
}

export async function listRosterEmails(actor: Actor, limit = 50) {
  assert(can.readEmailLog(actor));
  await connectDb();
  const docs = await EmailLog.find({}).sort({ createdAt: -1 }).limit(limit).lean();
  return docs.map((d) => ({
    id: String(d._id),
    to: d.to,
    intendedFor: d.intendedFor ?? "",
    subject: d.subject,
    kind: d.kind,
    status: d.status as DeliveryStatus,
    error: d.error ?? "",
    testMode: Boolean(d.testMode),
    attempts: d.attempts ?? 1,
    createdAt: "createdAt" in d && d.createdAt ? new Date(d.createdAt as Date).toISOString() : "",
  }));
}

export async function pendingEmailRosters(actor: Actor) {
  assert(can.editRoster(actor));
  await connectDb();
  const rosters = await Roster.find({ status: "published", $expr: { $lt: ["$notifiedVersion", "$publishedVersion"] } }, { name: 1, publishedVersion: 1, notifiedVersion: 1 }).lean();
  return rosters.map((r) => ({ id: String(r._id), name: r.name, publishedVersion: r.publishedVersion ?? 0, notifiedVersion: r.notifiedVersion ?? 0 }));
}

export type OneClickEmailResult = {
  version: number;
  newlyPublished: boolean;
  needsWarningConfirm: boolean;
  warnings: { code: string; message: string }[];
  notify: NotifyResult | null;
};

/**
 * One-click action: if the roster is draft/checked/approved or has unpublished edits,
 * verify zero blockers, publish it, and email all rostered Receptionists, Sonographers & Radiographers.
 */
export async function emailRosterToAllStaff(
  actor: Actor,
  rosterId: string,
  opts: { confirmWarnings?: boolean } = {},
): Promise<OneClickEmailResult> {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  await connectDb();
  const roster = await Roster.findById(rosterId).lean();
  if (!roster) throw new NotFoundError("Roster");

  let version = roster.publishedVersion ?? 0;
  let newlyPublished = false;

  if (roster.status !== "published" || roster.hasUnpublishedChanges) {
    const checks = await checkRoster(actor, rosterId);
    if (checks.blockers.length > 0) {
      throw new UserError(
        `Cannot email roster yet: ${checks.blockers.length} blocker(s) found (${checks.blockers
          .slice(0, 2)
          .map((b) => b.message)
          .join("; ")}).`,
      );
    }
    if (checks.warnings.length > 0 && !opts.confirmWarnings) {
      return {
        version,
        newlyPublished: false,
        needsWarningConfirm: true,
        warnings: checks.warnings.map((w) => ({ code: w.code, message: w.message })),
        notify: null,
      };
    }
    const acked = checks.warnings.map(warningKey);
    if (roster.status !== "published" && checks.status !== "approved") {
      await approveRoster(actor, rosterId);
    }
    const pub = await publishRoster(actor, rosterId, { acknowledgedWarnings: acked });
    version = pub.version;
    newlyPublished = true;
  }

  const notify = await notifyRosterVersion(actor, rosterId, version);
  return {
    version,
    newlyPublished,
    needsWarningConfirm: false,
    warnings: [],
    notify,
  };
}
