import type { ClientSession, Types } from "mongoose";
import { ConflictError } from "../errors";
import { addDays, formatDate } from "../time";
import { Roster, RosterVersion, Shift } from "../models";

/**
 * Call inside the same transaction as any roster edit.
 * - A checked or approved roster goes back to draft: it must be checked again.
 * - A published roster stays published but is flagged "has unpublished changes",
 *   and the edited shifts are stamped for the short-notice warning.
 */
export async function markRosterEdited(
  session: ClientSession,
  rosterId: Types.ObjectId | string,
  shiftIds: (Types.ObjectId | string)[] = [],
) {
  const roster = await Roster.findById(rosterId, { status: 1 }).session(session).lean();
  if (!roster) return;
  if (roster.status === "published") {
    await Roster.updateOne({ _id: roster._id }, { $set: { hasUnpublishedChanges: true } }, { session });
    if (shiftIds.length) {
      await Shift.updateMany({ _id: { $in: shiftIds } }, { $set: { changedAfterPublishAt: new Date() } }, { session });
    }
  } else if (roster.status === "checked" || roster.status === "approved") {
    await Roster.updateOne(
      { _id: roster._id },
      { $set: { status: "draft", checkedAt: null, checkedBy: null, approvedAt: null, approvedBy: null } },
      { session },
    );
  }
}

/** Last date a roster covers. */
export const rosterEnd = (startDate: string, weeks: number) => addDays(startDate, weeks * 7 - 1);

/** Fail if any roster already covers part of [startDate, startDate + weeks). */
export async function assertNoRosterOverlap(startDate: string, weeks: number, session?: ClientSession, exceptId?: string) {
  const end = rosterEnd(startDate, weeks);
  const q = Roster.find({ startDate: { $gte: addDays(startDate, -13), $lte: end } }, { name: 1, startDate: 1, weeks: 1 });
  const candidates = await (session ? q.session(session) : q).lean();
  const clash = candidates.find((r) => String(r._id) !== exceptId && r.startDate <= end && rosterEnd(r.startDate, r.weeks) >= startDate);
  if (clash) {
    throw new ConflictError(`"${clash.name}" already covers ${formatDate(clash.startDate)}–${formatDate(rosterEnd(clash.startDate, clash.weeks))}. Open that roster instead.`);
  }
}


/**
 * Shifts as staff should see them: for a published roster with edits that are
 * not yet published, the last published version — never the work in progress.
 */
export async function loadPublishedShifts(
  rosters: { _id: Types.ObjectId; hasUnpublishedChanges?: boolean | null; publishedVersion?: number | null }[],
  dateRange?: { from: string; to: string },
) {
  const live = rosters.filter((r) => !r.hasUnpublishedChanges).map((r) => r._id);
  const frozen = rosters.filter((r) => r.hasUnpublishedChanges);
  const inRange = (d: string) => !dateRange || (d >= dateRange.from && d <= dateRange.to);
  const out = live.length
    ? await Shift.find({ rosterId: { $in: live }, ...(dateRange ? { localDate: { $gte: dateRange.from, $lte: dateRange.to } } : {}) })
        .sort({ localDate: 1, start: 1 })
        .lean()
    : [];
  for (const r of frozen) {
    const v = await RosterVersion.findOne({ rosterId: r._id, version: r.publishedVersion }).lean();
    for (const s of v?.shifts ?? []) {
      if (!s.localDate || !inRange(s.localDate)) continue;
      out.push({
        _id: s.shiftId as Types.ObjectId,
        rosterId: r._id,
        siteId: s.siteId as Types.ObjectId,
        role: s.role as (typeof out)[number]["role"],
        staffId: (s.staffId as Types.ObjectId) ?? null,
        status: s.status as (typeof out)[number]["status"],
        localDate: s.localDate,
        start: s.start ?? null,
        end: s.end ?? null,
        note: s.note ?? "",
      } as (typeof out)[number]);
    }
  }
  return out;
}
