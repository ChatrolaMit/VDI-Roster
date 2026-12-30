import { Types, type ClientSession } from "mongoose";
import { connectDb } from "../db";
import { NotFoundError } from "../errors";
import { Availability, LeaveRequest, Roster, RosterPlan, Shift, Site, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { addDays, dayOfWeek, formatDate, minutesBetween, mondayOf, todayInMelbourne, utcToMelbourne } from "../time";
import { overlaps } from "./shifts";

/**
 * Roster checks, in one place. Used by the "Run checks" button, by the
 * workflow (draft → checked → approved → published) and again INSIDE the
 * publishing transaction, so nothing can slip in between check and publish.
 *
 * Blockers stop publishing. Warnings must be acknowledged before publishing.
 */

export type CheckIssue = {
  code: string;
  severity: "block" | "warn";
  message: string;
  shiftId?: string;
  staffId?: string;
  siteId?: string;
  localDate?: string;
};

export type CheckResult = {
  rosterId: string;
  blockers: CheckIssue[];
  warnings: CheckIssue[];
};

export const CLINICAL_ROLES = new Set(["Radiographer", "Sonographer"]);
const MAX_MINUTES_PER_DAY = 10 * 60;
const MAX_DAYS_PER_WEEK = 5;
const SHORT_NOTICE_DAYS = 7;
const PUBLISH_LEAD_DAYS = 14;

type Ses = ClientSession | undefined;
const withSession = <T extends { session: (s: ClientSession | null) => T }>(q: T, s: Ses) => (s ? q.session(s) : q);

type ShiftLike = {
  _id: Types.ObjectId;
  rosterId: Types.ObjectId;
  siteId: Types.ObjectId;
  role: string;
  staffId?: Types.ObjectId | null;
  status: string;
  localDate: string;
  start?: Date | null;
  end?: Date | null;
  note?: string | null;
  noteReviewed?: boolean | null;
  changedAfterPublishAt?: Date | null;
};

/** Run every check for a roster. Pass `session` to run inside a transaction. */
export async function runRosterChecks(
  actor: Actor,
  rosterId: string,
  opts: { session?: ClientSession; now?: Date } = {},
): Promise<CheckResult> {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  await connectDb();
  const s = opts.session;
  const now = opts.now ?? new Date();
  const today = todayInMelbourne(now);

  // Sequential reads: a transaction cannot run queries in parallel.
  const roster = await withSession(Roster.findById(rosterId), s).lean();
  if (!roster) throw new NotFoundError("Roster");
  const dates = Array.from({ length: (roster.weeks ?? 1) * 7 }, (_, i) => addDays(roster.startDate, i));
  const first = dates[0];
  const last = dates[dates.length - 1];
  // Weeks are counted Monday–Sunday, so look one week either side for day counts.
  const widerFrom = addDays(mondayOf(first), 0);
  const widerTo = addDays(mondayOf(last), 6);

  const shifts = (await withSession(Shift.find({ rosterId: roster._id }), s).lean()) as ShiftLike[];
  const plans = await withSession(RosterPlan.find({ rosterId: roster._id }), s).lean();
  const otherPublished = await withSession(Roster.find({ status: "published", _id: { $ne: roster._id } }, { _id: 1 }), s).lean();
  const otherShifts = otherPublished.length
    ? ((await withSession(
        Shift.find({
          rosterId: { $in: otherPublished.map((r) => r._id) },
          status: "filled",
          staffId: { $ne: null },
          localDate: { $gte: widerFrom, $lte: widerTo },
        }),
        s,
      ).lean()) as ShiftLike[])
    : [];

  const staffIds = [...new Set(shifts.filter((x) => x.staffId).map((x) => String(x.staffId)))];
  const staff = await withSession(
    Staff.find({ _id: { $in: staffIds } }, { name: 1, roles: 1, active: 1, registrationExpiry: 1, siteIds: 1 }),
    s,
  ).lean();
  const siteIds = [...new Set([...shifts, ...otherShifts].map((x) => String(x.siteId)))];
  const sites = await withSession(Site.find({ _id: { $in: siteIds } }, { name: 1 }), s).lean();
  const leave = await withSession(
    LeaveRequest.find({ staffId: { $in: staffIds }, status: "approved", startDate: { $lte: last }, endDate: { $gte: first } }),
    s,
  ).lean();
  const availability = await withSession(
    Availability.find({ staffId: { $in: staffIds }, weekStart: { $in: [...new Set(dates.map(mondayOf))] } }),
    s,
  ).lean();

  const staffById = new Map(staff.map((p) => [String(p._id), p]));
  const siteName = (id: unknown) => sites.find((x) => String(x._id) === String(id))?.name ?? "a site";
  const who = (id: unknown) => staffById.get(String(id))?.name ?? "Someone";
  const when = (d: string) => `${formatDate(d)}`;

  const blockers: CheckIssue[] = [];
  const warnings: CheckIssue[] = [];
  const add = (list: CheckIssue[], severity: CheckIssue["severity"], issue: Omit<CheckIssue, "severity">) =>
    list.push({ severity, ...issue });
  const block = (i: Omit<CheckIssue, "severity">) => add(blockers, "block", i);
  const warn = (i: Omit<CheckIssue, "severity">) => add(warnings, "warn", i);
  const ref = (x: ShiftLike) => ({
    shiftId: String(x._id),
    siteId: String(x.siteId),
    localDate: x.localDate,
    ...(x.staffId ? { staffId: String(x.staffId) } : {}),
  });

  // ---------------------------------------------------------- per shift
  const once = new Set<string>(); // warnings shown once per person, not per shift
  for (const x of shifts) {
    const where = `${siteName(x.siteId)} ${x.role} on ${when(x.localDate)}`;
    if (x.status === "unfilled" || x.status === "unconfirmed") {
      block({ code: "position_open", message: `${where} is ${x.status}: fill it or mark it closed.`, ...ref(x) });
      continue;
    }
    if (x.note && !x.noteReviewed) {
      block({ code: "note_unreviewed", message: `${where} has a note to check: "${x.note}".`, ...ref(x) });
    }
    if (x.status !== "filled" || !x.staffId) continue;

    const person = staffById.get(String(x.staffId));
    const name = who(x.staffId);
    if (!x.start || !x.end) {
      block({ code: "no_times", message: `${name} at ${where} has no start or end time.`, ...ref(x) });
    }
    if (!person) {
      block({ code: "unknown_staff", message: `${where}: the rostered person no longer exists.`, ...ref(x) });
      continue;
    }
    if (!person.active) {
      block({ code: "inactive_staff", message: `${name} is inactive but rostered at ${where}.`, ...ref(x) });
    }
    if (!(person.roles as string[]).includes(x.role)) {
      block({ code: "wrong_role", message: `${name} is not a ${x.role} but is rostered at ${where}.`, ...ref(x) });
    }
    if (CLINICAL_ROLES.has(x.role)) {
      if (person.registrationExpiry && person.registrationExpiry < x.localDate) {
        block({
          code: "registration_expired",
          message: `${name}'s registration expired ${formatDate(person.registrationExpiry)}, before their shift at ${where}.`,
          ...ref(x),
        });
      } else if (!person.registrationExpiry && !once.has(`reg|${x.staffId}`)) {
        once.add(`reg|${x.staffId}`);
        warn({ code: "registration_unknown", message: `${name} has no registration expiry recorded. Add it on their staff record.`, ...ref(x) });
      }
    }
    const onLeave = leave.find((l) => String(l.staffId) === String(x.staffId) && l.startDate <= x.localDate && x.localDate <= l.endDate);
    if (onLeave) {
      block({ code: "on_leave", message: `${name} is on approved leave on ${when(x.localDate)} (${where}).`, ...ref(x) });
    }
    const usualSites = (person.siteIds ?? []).map(String);
    if (usualSites.length > 0 && !usualSites.includes(String(x.siteId)) && !once.has(`site|${x.staffId}|${x.siteId}`)) {
      once.add(`site|${x.staffId}|${x.siteId}`);
      const days = shifts.filter((y) => String(y.staffId) === String(x.staffId) && String(y.siteId) === String(x.siteId) && y.status === "filled").map((y) => formatDate(y.localDate));
      warn({ code: "unusual_site", message: `${name} does not usually work at ${siteName(x.siteId)} (${days.join(", ")}).`, ...ref(x) });
    }
    const avail = availability.find((a) => String(a.staffId) === String(x.staffId) && a.weekStart === mondayOf(x.localDate));
    const availDay = avail?.days.find((d) => d.day === dayOfWeek(x.localDate));
    if (avail && !availDay?.available) {
      warn({ code: "marked_unavailable", message: `${name} said they are not available on ${when(x.localDate)} (${where}).`, ...ref(x) });
    } else if (availDay?.available && availDay.start && availDay.end && x.start && x.end) {
      const sTime = utcToMelbourne(x.start).time;
      const eTime = utcToMelbourne(x.end).time;
      if (sTime < availDay.start || eTime > availDay.end) {
        warn({
          code: "outside_availability_hours",
          message: `${name} is rostered ${sTime}–${eTime} on ${when(x.localDate)}, outside their available window (${availDay.start}–${availDay.end}).`,
          ...ref(x),
        });
      }
    }
    const plan = plans.find((p) => String(p.siteId) === String(x.siteId) && p.localDate === x.localDate);
    if (plan && !plan.working) {
      warn({ code: "site_not_working", message: `${name} is rostered at ${siteName(x.siteId)} on ${when(x.localDate)}, which is marked not working.`, ...ref(x) });
    } else if (plan?.working && plan.dayStatus === "reduced_hours" && plan.open && plan.close && x.start && x.end) {
      const sTime = utcToMelbourne(x.start).time;
      const eTime = utcToMelbourne(x.end).time;
      if (sTime < plan.open || eTime > plan.close) {
        warn({
          code: "outside_clinic_hours",
          message: `${name} is rostered ${sTime}–${eTime} at ${siteName(x.siteId)} on ${when(x.localDate)}, outside reduced hours (${plan.open}–${plan.close}).`,
          ...ref(x),
        });
      }
    }
    if (
      roster.status === "published" &&
      x.changedAfterPublishAt &&
      x.localDate <= addDays(today, SHORT_NOTICE_DAYS)
    ) {
      warn({
        code: "short_notice_change",
        message: `${where} (${name}) was changed less than ${SHORT_NOTICE_DAYS} days before the shift.`,
        ...ref(x),
      });
    }
  }

  // ---------------------------------------------------------- per person per day / week
  const filledHere = shifts.filter((x) => x.status === "filled" && x.staffId);
  const all = [...filledHere, ...otherShifts];
  const byPersonDay = new Map<string, ShiftLike[]>();
  for (const x of all) {
    const k = `${String(x.staffId)}|${x.localDate}`;
    byPersonDay.set(k, [...(byPersonDay.get(k) ?? []), x]);
  }
  const reportedPairs = new Set<string>();
  for (const [k, list] of byPersonDay) {
    const [staffId, localDate] = k.split("|");
    const inThisRoster = list.some((x) => String(x.rosterId) === String(roster._id));
    if (!inThisRoster) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (!overlaps({ start: a.start ?? null, end: a.end ?? null }, { start: b.start ?? null, end: b.end ?? null })) continue;
        const pair = [String(a._id), String(b._id)].sort().join("|");
        if (reportedPairs.has(pair)) continue;
        reportedPairs.add(pair);
        const mine = String(a.rosterId) === String(roster._id) ? a : b;
        const other = mine === a ? b : a;
        block({
          code: "double_booked",
          message: `${who(staffId)} is double booked on ${when(localDate)}: ${siteName(a.siteId)} and ${siteName(b.siteId)}${
            String(other.rosterId) !== String(roster._id) ? " (in another published roster)" : ""
          }.`,
          ...ref(mine),
        });
      }
    }
    const minutes = list.reduce((sum, x) => (x.start && x.end ? sum + minutesBetween(x.start, x.end) : sum), 0);
    if (minutes > MAX_MINUTES_PER_DAY) {
      warn({
        code: "over_10_hours",
        message: `${who(staffId)} is rostered ${(minutes / 60).toFixed(1)} hours on ${when(localDate)} (more than 10).`,
        staffId,
        localDate,
      });
    }
  }

  const daysByPersonWeek = new Map<string, Set<string>>();
  for (const x of all) {
    const k = `${String(x.staffId)}|${mondayOf(x.localDate)}`;
    daysByPersonWeek.set(k, (daysByPersonWeek.get(k) ?? new Set()).add(x.localDate));
  }
  for (const [k, days] of daysByPersonWeek) {
    const [staffId, weekStart] = k.split("|");
    if (!filledHere.some((x) => String(x.staffId) === staffId && mondayOf(x.localDate) === weekStart)) continue;
    const avail = availability.find((a) => String(a.staffId) === staffId && a.weekStart === weekStart);
    if (avail?.maxDays != null && days.size > avail.maxDays) {
      warn({
        code: "over_max_days",
        message: `${who(staffId)} is rostered ${days.size} day(s) in the week of ${formatDate(weekStart)} (max available is ${avail.maxDays}).`,
        staffId,
        localDate: weekStart,
      });
    } else if (days.size > MAX_DAYS_PER_WEEK) {
      warn({
        code: "over_5_days",
        message: `${who(staffId)} is rostered ${days.size} days in the week of ${formatDate(weekStart)} (more than 5).`,
        staffId,
        localDate: weekStart,
      });
    }
  }

  // ---------------------------------------------------------- staffing requirements
  for (const p of plans) {
    if (!p.working) continue;
    for (const r of p.requirements ?? []) {
      const positions = shifts.filter(
        (x) => String(x.siteId) === String(p.siteId) && x.localDate === p.localDate && x.role === r.role && x.status !== "closed",
      ).length;
      if (positions < r.count) {
        warn({
          code: "requirement_short",
          message: `${siteName(p.siteId)} needs ${r.count} ${r.role}(s) on ${when(p.localDate)} but has ${positions} position(s). Add a position, or ignore if intended.`,
          siteId: String(p.siteId),
          localDate: p.localDate,
        });
      }
    }
  }

  // ---------------------------------------------------------- roster as a whole
  if (roster.startDate < addDays(today, PUBLISH_LEAD_DAYS)) {
    warn({
      code: "publish_short_notice",
      message: `This roster starts ${formatDate(roster.startDate)}, less than 2 weeks away.`,
    });
  }
  if (shifts.length === 0) {
    block({ code: "empty", message: "This roster has no shifts." });
  }

  return { rosterId: String(roster._id), blockers, warnings };
}

/** Hours for display, e.g. 8.5 */
export function shiftHours(x: { start?: Date | null; end?: Date | null }) {
  return x.start && x.end ? minutesBetween(x.start, x.end) / 60 : 0;
}

export function localTimes(x: { start?: Date | null; end?: Date | null }) {
  return {
    start: x.start ? utcToMelbourne(x.start).time : null,
    end: x.end ? utcToMelbourne(x.end).time : null,
  };
}
