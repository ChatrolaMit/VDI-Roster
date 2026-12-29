import { Types } from "mongoose";
import { connectDb } from "../db";
import { NotFoundError, UserError } from "../errors";
import { deliverEmail, escapeHtml, type DeliveryStatus } from "../mail";
import { infoCalloutHtml, renderBrandedEmail, roleBadgeHtml } from "../email-template";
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
  const rowCells = (s: Snap) => {
    const l = line(s);
    return `
      <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;font-weight:600;color:#0f172a;white-space:nowrap;">${escapeHtml(l.when)}</td>
      <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;color:#0f172a;white-space:nowrap;">${escapeHtml(l.time)}</td>
      <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;">${roleBadgeHtml(l.role)}</td>
      <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;color:#0f172a;">
        <div style="font-weight:600;">${escapeHtml(l.site)}</div>
        ${l.address ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(l.address)}</div>` : ""}
      </td>
      <td style="padding:11px 12px;border-bottom:1px solid #e2e8f0;vertical-align:top;font-size:13px;color:#475569;">${l.note ? escapeHtml(l.note) : "&mdash;"}</td>
    `.trim();
  };

  const thStyle =
    "padding:10px 12px;text-align:left;font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#475569;background-color:#f8fafc;border-bottom:2px solid #cbd5e1;";

  const shiftTable = (rows: string[], extraHeaderCol?: string) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 20px 0;border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;border-spacing:0;overflow:hidden;font-size:13px;">
      <thead>
        <tr>
          ${extraHeaderCol ? `<th style="${thStyle}">${extraHeaderCol}</th>` : ""}
          <th style="${thStyle}">Day</th>
          <th style="${thStyle}">Time</th>
          <th style="${thStyle}">Role</th>
          <th style="${thStyle}">Clinic</th>
          <th style="${thStyle}">Note</th>
        </tr>
      </thead>
      <tbody>${rows.join("")}</tbody>
    </table>`;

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
    let emailBodySection: string;
    if (first) {
      bodyText = [`Hi ${person.name},`, "", `Here are your shifts for the roster starting ${period}:`, "", ...list.map((c) => `- ${text(c.after!)}`)].join("\n");
      const rows = list.map((c, idx) => `<tr style="background-color:${idx % 2 === 1 ? "#f8fafc" : "#ffffff"};">${rowCells(c.after!)}</tr>`);
      emailBodySection = `
        <p style="margin:0 0 14px 0;">Here is your published shift schedule for the roster starting <strong>${escapeHtml(period)}</strong>.</p>
        ${shiftTable(rows)}
        ${infoCalloutHtml({
          tone: "brand",
          bodyHtml: "Please check your clinic locations and start times carefully. Contact the office right away if anything needs adjustment.",
        })}
      `.trim();
    } else {
      const parts: string[] = [];
      const htmlSections: string[] = [];
      const added = list.filter((c) => c.kind === "added");
      const removed = list.filter((c) => c.kind === "removed");
      const changed = list.filter((c) => c.kind === "changed");
      if (added.length) {
        parts.push("New shifts:", ...added.map((c) => `- ${text(c.after!)}`), "");
        const rows = added.map((c, idx) => `<tr style="background-color:${idx % 2 === 1 ? "#f8fafc" : "#ffffff"};">${rowCells(c.after!)}</tr>`);
        htmlSections.push(
          `<h2 style="margin:18px 0 8px 0;font-size:16px;font-weight:700;color:#065f46;">New shifts added</h2>${shiftTable(rows)}`,
        );
      }
      if (changed.length) {
        parts.push("Changed shifts:", ...changed.flatMap((c) => [`- Before: ${text(c.before!)}`, `  Now:    ${text(c.after!)}`]), "");
        const rows = changed.map(
          (c) => `
            <tr style="background-color:#fffbeb;">
              <td style="padding:11px 12px;border-bottom:1px solid #fde68a;vertical-align:top;font-size:12px;font-weight:700;color:#92400e;white-space:nowrap;">Before</td>
              ${rowCells(c.before!)}
            </tr>
            <tr style="background-color:#ecfdf5;">
              <td style="padding:11px 12px;border-bottom:1px solid #cbd5e1;vertical-align:top;font-size:12px;font-weight:700;color:#065f46;white-space:nowrap;">Now</td>
              ${rowCells(c.after!)}
            </tr>
          `.trim(),
        );
        htmlSections.push(
          `<h2 style="margin:18px 0 8px 0;font-size:16px;font-weight:700;color:#0a3550;">Updated shifts</h2>${shiftTable(rows, "Change")}`,
        );
      }
      if (removed.length) {
        parts.push("Cancelled (you are no longer rostered):", ...removed.map((c) => `- ${text(c.before!)}`), "");
        const rows = removed.map((c) => `<tr style="background-color:#fef2f2;">${rowCells(c.before!)}</tr>`);
        htmlSections.push(
          `<h2 style="margin:18px 0 8px 0;font-size:16px;font-weight:700;color:#991b1b;">Cancelled &mdash; no longer rostered</h2>${shiftTable(rows)}`,
        );
      }
      bodyText = [`Hi ${person.name},`, "", `Your roster starting ${period} has changed.`, "", ...parts].join("\n");
      emailBodySection = `
        <p style="margin:0 0 14px 0;">Your schedule for the roster starting <strong>${escapeHtml(period)}</strong> has been updated. Please review the changes below:</p>
        ${htmlSections.join("")}
        ${infoCalloutHtml({
          tone: "warn",
          bodyHtml: "Please contact the office if anything looks unexpected or if you cannot work an updated shift.",
        })}
      `.trim();
    }
    bodyText += "\nPlease contact the office if anything looks wrong.\n\nVictoria Diagnostic Imaging Roster";
    const bodyHtml = renderBrandedEmail({
      preheader: first ? `Your shifts for ${r.name}` : `Schedule update for ${r.name}`,
      category: first ? "Published Roster" : onlyRemoved ? "Shift Cancellation" : "Roster Update",
      title: first ? r.name : `Schedule update: ${r.name}`,
      subtitle: `Roster period starting ${period} · ${list.length} shift${list.length === 1 ? "" : "s"}`,
      greeting: `Hi ${person.name},`,
      bodyHtml: emailBodySection,
      footerNote: "Only your personal shifts are shown in this email.",
    });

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
