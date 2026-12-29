import { Types } from "mongoose";
import type { JobRole } from "../constants";
import { connectDb } from "../db";
import { NotFoundError, UserError } from "../errors";
import { Availability, LeaveRequest, Roster, Shift, Site, Staff } from "../models";
import { assert, can, isAdmin, type Actor } from "../permissions";
import { addDays, dayOfWeek, isIsoDate, minutesBetween, mondayOf, utcToMelbourne } from "../time";
import { resolveStaffDayAvailability } from "./availability";
import { CLINICAL_ROLES } from "./checks";
import { overlaps, saveShift } from "./shifts";
import { loadPublishedShifts } from "./roster-state";
import { visibleShifts } from "./visibility";

/**
 * Calendar data across rosters, for the month and per-person views.
 * Non-admins only ever see published rosters, filtered by visibleShifts().
 */

export type RangeShiftView = {
  id: string;
  rosterId: string;
  rosterStatus: string;
  siteId: string;
  siteName: string;
  role: JobRole;
  staffId: string | null;
  staffName: string | null;
  status: string;
  localDate: string;
  start: string | null;
  end: string | null;
  note: string;
};

const MAX_RANGE_DAYS = 62;

export async function listShiftsInRange(
  actor: Actor,
  from: string,
  to: string,
  filter: { staffId?: string; siteId?: string } = {},
): Promise<RangeShiftView[]> {
  assert(can.readPublishedRosters(actor));
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) throw new UserError("Choose a valid date range.");
  if (from < addDays(to, -MAX_RANGE_DAYS)) throw new UserError("Choose a range of two months or less.");
  await connectDb();
  const admin = isAdmin(actor);
  const rosters = await Roster.find(admin ? {} : { status: "published" }, { status: 1, hasUnpublishedChanges: 1, publishedVersion: 1 }).lean();
  const statusById = new Map(rosters.map((r) => [String(r._id), r.status as string]));
  const q: Record<string, unknown> = { rosterId: { $in: rosters.map((r) => r._id) }, localDate: { $gte: from, $lte: to } };
  if (filter.siteId) {
    if (!Types.ObjectId.isValid(filter.siteId)) throw new NotFoundError("Site");
    q.siteId = new Types.ObjectId(filter.siteId);
  }
  const all = admin
    ? await Shift.find(q).sort({ localDate: 1, start: 1 }).lean()
    : (await loadPublishedShifts(rosters, { from, to })).filter((x) => !filter.siteId || String(x.siteId) === filter.siteId);
  let shifts = visibleShifts(actor, all);
  if (filter.staffId) shifts = shifts.filter((s) => String(s.staffId) === filter.staffId);

  const [sites, people] = await Promise.all([
    Site.find({ _id: { $in: [...new Set(shifts.map((s) => String(s.siteId)))] } }, { name: 1 }).lean(),
    Staff.find({ _id: { $in: [...new Set(shifts.filter((s) => s.staffId).map((s) => String(s.staffId)))] } }, { name: 1 }).lean(),
  ]);
  const siteName = new Map(sites.map((s) => [String(s._id), s.name]));
  const personName = new Map(people.map((p) => [String(p._id), p.name]));
  return shifts.map((s) => ({
    id: String(s._id),
    rosterId: String(s.rosterId),
    rosterStatus: statusById.get(String(s.rosterId)) ?? "draft",
    siteId: String(s.siteId),
    siteName: siteName.get(String(s.siteId)) ?? "",
    role: s.role as JobRole,
    staffId: s.staffId ? String(s.staffId) : null,
    staffName: s.staffId ? (personName.get(String(s.staffId)) ?? "") : null,
    status: s.status,
    localDate: s.localDate,
    start: s.start ? utcToMelbourne(s.start).time : null,
    end: s.end ? utcToMelbourne(s.end).time : null,
    note: s.note ?? "",
  }));
}

// ---------------------------------------------------------------- suggestions

export type Suggestion = {
  staffId: string;
  name: string;
  score: number;
  reasons: string[];
};

/**
 * Who could fill this shift? Excludes anyone who would trigger a publishing
 * blocker (wrong role, inactive, on approved leave, expired registration,
 * already booked at an overlapping time). Ranks the rest by availability,
 * usual site, and how many days they already work that week.
 */
export async function suggestStaffForShift(actor: Actor, shiftId: string, limit = 5): Promise<Suggestion[]> {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(shiftId)) throw new NotFoundError("Shift");
  await connectDb();
  const shift = await Shift.findById(shiftId).lean();
  if (!shift) throw new NotFoundError("Shift");
  const date = shift.localDate;
  const week = mondayOf(date);

  const [candidates, leave, availability, published] = await Promise.all([
    Staff.find({ active: true, roles: shift.role }, { name: 1, roles: 1, usualDays: 1, siteIds: 1, registrationExpiry: 1 }).lean(),
    LeaveRequest.find({ status: "approved", startDate: { $lte: date }, endDate: { $gte: date } }, { staffId: 1 }).lean(),
    Availability.find({ weekStart: week }).lean(),
    Roster.find({ $or: [{ status: "published" }, { _id: shift.rosterId }] }, { _id: 1 }).lean(),
  ]);
  const weekShifts = await Shift.find({
    rosterId: { $in: published.map((r) => r._id) },
    status: "filled",
    staffId: { $ne: null },
    localDate: { $gte: week, $lte: addDays(week, 6) },
    _id: { $ne: shift._id },
  }).lean();
  const onLeave = new Set(leave.map((l) => String(l.staffId)));
  const availBy = new Map(availability.map((a) => [String(a.staffId), a]));
  const shiftTimes =
    shift.start && shift.end
      ? { start: utcToMelbourne(shift.start).time, end: utcToMelbourne(shift.end).time }
      : null;

  const out: Suggestion[] = [];
  for (const p of candidates) {
    const id = String(p._id);
    if (onLeave.has(id)) continue;
    if (CLINICAL_ROLES.has(shift.role) && p.registrationExpiry && p.registrationExpiry < date) continue;
    const mine = weekShifts.filter((s) => String(s.staffId) === id);
    if (mine.some((s) => s.localDate === date && overlaps({ start: s.start ?? null, end: s.end ?? null }, { start: shift.start ?? null, end: shift.end ?? null }))) continue;

    const availDoc = availBy.get(id);
    const days = new Set(mine.map((s) => s.localDate));
    if (availDoc?.maxDays != null && !days.has(date) && days.size >= availDoc.maxDays) continue;

    const resolved = resolveStaffDayAvailability({
      roles: p.roles as string[],
      day: dayOfWeek(date),
      usualDays: p.usualDays ?? [],
      submittedDays: availDoc?.days,
      onLeave: false,
    });
    if (resolved.status === "unavailable") continue;
    if (shiftTimes && resolved.start && resolved.end) {
      if (resolved.start > shiftTimes.start || resolved.end < shiftTimes.end) continue;
    }

    const reasons: string[] = [];
    let score = 0;
    if (resolved.status === "available") {
      score += 40;
      reasons.push(resolved.start && resolved.end ? `Available ${resolved.start}–${resolved.end}` : "Said they are available");
    } else if (resolved.status === "usual" || resolved.status === "everyday") {
      score += 30;
      reasons.push(resolved.status === "usual" ? "Usually works this day" : "Works any day");
    } else {
      reasons.push("Availability not given");
    }
    const usualSite = (p.siteIds ?? []).some((s) => String(s) === String(shift.siteId));
    if (usualSite) {
      score += 20;
      reasons.push("Usual site");
    } else if ((p.siteIds ?? []).length) {
      reasons.push("Not their usual site");
    }
    const hoursToday = mine.filter((s) => s.localDate === date).reduce((h, s) => (s.start && s.end ? h + minutesBetween(s.start, s.end) / 60 : h), 0);
    if (days.has(date)) {
      score -= 15;
      reasons.push(`Already working ${hoursToday.toFixed(1)} h that day`);
    }
    if (!days.has(date) && days.size >= 5) {
      score -= 30;
      reasons.push(`Already ${days.size} days that week`);
    } else {
      score += 5 - days.size; // spread the work
      reasons.push(`${days.size} day(s) that week`);
    }
    out.push({ staffId: id, name: p.name, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}


/** Move a shift to another day and/or site, keeping its local start and end times. */
export async function moveShift(actor: Actor, shiftId: string, to: { siteId: string; localDate: string }) {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(shiftId)) throw new NotFoundError("Shift");
  await connectDb();
  const s = await Shift.findById(shiftId).lean();
  if (!s) throw new NotFoundError("Shift");
  const roster = await Roster.findById(s.rosterId, { startDate: 1, weeks: 1 }).lean();
  if (!roster) throw new NotFoundError("Roster");
  if (to.localDate < roster.startDate || to.localDate > addDays(roster.startDate, roster.weeks * 7 - 1)) {
    throw new UserError("A shift can only be moved within its own roster's dates.");
  }
  return saveShift(
    actor,
    {
      rosterId: String(s.rosterId),
      siteId: to.siteId,
      role: s.role,
      staffId: s.staffId ? String(s.staffId) : null,
      status: s.status,
      localDate: to.localDate,
      start: s.start ? utcToMelbourne(s.start).time : null,
      end: s.end ? utcToMelbourne(s.end).time : null,
      note: s.note ?? "",
    },
    shiftId,
  );
}
