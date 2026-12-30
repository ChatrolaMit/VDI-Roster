import { Types } from "mongoose";
import { z } from "zod";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { Availability, EmailLog, LeaveRequest, Roster, Staff } from "../models";
import { assert, can, isAdmin, type Actor } from "../permissions";
import { addDays, isHHMM, mondayOf, parseAnyDate, type DayNumber } from "../time";
import { audit } from "./audit";

const hhmm = z.string().refine(isHHMM, "Use HH:mm");

export function hasClinicalRole(roles: readonly string[]): boolean {
  return roles.some((r) => r === "Radiographer" || r === "Sonographer");
}

export type ResolvedDayStatus = "available" | "usual" | "everyday" | "unavailable" | "leave" | "unknown";

export function resolveStaffDayAvailability(params: {
  roles: readonly string[];
  day: DayNumber;
  usualDays: readonly { day: number; start: string; end: string }[];
  submittedDays?: readonly { day: number; available: boolean; start?: string | null; end?: string | null }[] | null;
  onLeave: boolean;
}): {
  status: ResolvedDayStatus;
  start: string | null;
  end: string | null;
  source: "leave" | "override" | "usual" | "everyday" | "none";
} {
  if (params.onLeave) {
    return { status: "leave", start: null, end: null, source: "leave" };
  }
  if (params.submittedDays) {
    const entry = params.submittedDays.find((d) => d.day === params.day);
    if (entry?.available) {
      return { status: "available", start: entry.start ?? null, end: entry.end ?? null, source: "override" };
    }
    return { status: "unavailable", start: null, end: null, source: "override" };
  }
  const usual = params.usualDays.find((u) => u.day === params.day);
  if (params.usualDays.length > 0) {
    if (usual) return { status: "usual", start: usual.start, end: usual.end, source: "usual" };
    return { status: "unavailable", start: null, end: null, source: "usual" };
  }
  if (hasClinicalRole(params.roles)) {
    return { status: "everyday", start: null, end: null, source: "everyday" };
  }
  return { status: "unknown", start: null, end: null, source: "none" };
}

export const availabilityInput = z.object({
  staffId: z
    .string()
    .refine((v) => Types.ObjectId.isValid(v), "Invalid staff id")
    .optional(),
  weekStart: z.string().transform((v, ctx) => {
    try {
      return mondayOf(parseAnyDate(v));
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid week date" });
      return z.NEVER;
    }
  }),
  maxDays: z.number().int().min(0).max(7).nullable().optional().default(null),
  days: z
    .array(
      z.object({
        day: z.number().int().min(1).max(7),
        available: z.boolean(),
        start: hhmm.nullable().default(null),
        end: hhmm.nullable().default(null),
      }),
    )
    .max(7)
    .superRefine((days, ctx) => {
      const seen = new Set<number>();
      for (const d of days) {
        if (seen.has(d.day)) ctx.addIssue({ code: "custom", message: "Duplicate day in availability" });
        seen.add(d.day);
        if (d.available) {
          if ((d.start == null) !== (d.end == null)) {
            ctx.addIssue({ code: "custom", message: "Enter both start and end times, or leave both blank" });
          } else if (d.start && d.end && d.end <= d.start) {
            ctx.addIssue({ code: "custom", message: "End time must be after start time" });
          }
        }
      }
    }),
  note: z.string().trim().max(500).default(""),
});

export type AvailabilityDayView = {
  day: DayNumber;
  available: boolean;
  start: string | null;
  end: string | null;
};

export type StaffAvailabilityView = {
  staffId: string;
  name: string;
  email: string;
  isAdmin: boolean;
  employmentType: string | null;
  roles: string[];
  clinicalDefault: boolean;
  weekStart: string;
  submitted: boolean;
  approved: boolean;
  approvedAt: string | null;
  rosterLocked: boolean;
  locked: boolean;
  maxDays: number | null;
  days: AvailabilityDayView[];
  note: string;
  usualDays: { day: DayNumber; start: string; end: string }[];
  leaveDates: string[];
  emailRequested: boolean;
  emailRequestedAt: string | null;
  emailStatus: "sent" | "failed" | "not_sent" | null;
};

export type ReceptionAvailabilitySummary = {
  totalReceptionists: number;
  requestedCount: number;
  respondedCount: number;
  pendingNames: string[];
};

function defaultDaysForPerson(
  roles: readonly string[],
  usualDays: readonly { day: number; start: string; end: string }[],
): AvailabilityDayView[] {
  const usualByDay = new Map(usualDays.map((u) => [u.day, u]));
  const clinicalEveryday = hasClinicalRole(roles) && usualDays.length === 0;
  const out: AvailabilityDayView[] = [];
  for (let d = 1 as DayNumber; d <= 7; d = (d + 1) as DayNumber) {
    const usual = usualByDay.get(d);
    if (usual) out.push({ day: d, available: true, start: usual.start, end: usual.end });
    else if (clinicalEveryday) out.push({ day: d, available: true, start: null, end: null });
    else out.push({ day: d, available: false, start: null, end: null });
    if (d === 7) break;
  }
  return out;
}

function normalizeDays(
  rawDays: { day: number; available: boolean; start?: string | null; end?: string | null }[] | undefined,
  roles: readonly string[],
  usualDays: readonly { day: number; start: string; end: string }[],
  useDefaultWhenEmpty: boolean,
): AvailabilityDayView[] {
  if (!rawDays && useDefaultWhenEmpty) {
    return defaultDaysForPerson(roles, usualDays);
  }
  const byDay = new Map((rawDays ?? []).map((d) => [d.day, d]));
  const out: AvailabilityDayView[] = [];
  for (let d = 1 as DayNumber; d <= 7; d = (d + 1) as DayNumber) {
    const entry = byDay.get(d);
    if (entry) {
      out.push({
        day: d,
        available: entry.available,
        start: entry.available ? (entry.start ?? null) : null,
        end: entry.available ? (entry.end ?? null) : null,
      });
    } else {
      out.push({ day: d, available: false, start: null, end: null });
    }
    if (d === 7) break;
  }
  return out;
}

function datesOnLeave(weekStart: string, leaves: { startDate: string; endDate: string }[]): string[] {
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i);
    if (leaves.some((l) => l.startDate <= d && d <= l.endDate)) dates.push(d);
  }
  return dates;
}

async function isWeekRosterLocked(weekStart: string, session?: import("mongoose").ClientSession): Promise<boolean> {
  const q = Roster.exists({
    status: { $in: ["approved", "published"] },
    $or: [{ startDate: weekStart }, { startDate: addDays(weekStart, -7), weeks: 2 }],
  });
  if (session) q.session(session);
  return Boolean(await q);
}

/** Get one person's availability for a week (defaults to actor's own staffId). */
export async function getStaffAvailability(
  actor: Actor,
  weekStartInput: string,
  targetStaffId?: string,
): Promise<StaffAvailabilityView> {
  const staffId = targetStaffId ?? actor.staffId;
  if (!staffId || !Types.ObjectId.isValid(staffId)) {
    throw new UserError("No staff profile is linked to this account.");
  }
  assert(can.readAvailability(actor, staffId));
  const weekStart = mondayOf(parseAnyDate(weekStartInput));
  const weekEnd = addDays(weekStart, 6);
  await connectDb();

  const [staff, avail, leaves, emailLogs, rosterLocked] = await Promise.all([
    Staff.findById(staffId, { name: 1, email: 1, access: 1, employmentType: 1, roles: 1, usualDays: 1 }).lean(),
    Availability.findOne({ staffId, weekStart }).lean(),
    LeaveRequest.find({
      staffId,
      status: "approved",
      startDate: { $lte: weekEnd },
      endDate: { $gte: weekStart },
    }).lean(),
    EmailLog.find({ kind: "availability", weekStart, staffId }, { status: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(1).lean(),
    isWeekRosterLocked(weekStart),
  ]);
  if (!staff) throw new NotFoundError("Staff member");

  const roles = [...(staff.roles as string[])];
  const usualDays = (staff.usualDays ?? []).map((u) => ({ day: u.day as DayNumber, start: u.start, end: u.end }));
  const latestReq = emailLogs[0];
  const submitted = Boolean(avail);
  const approved = Boolean(avail?.approvedAt) || (submitted && rosterLocked);
  return {
    staffId: String(staff._id),
    name: staff.name,
    email: staff.email ?? "",
    isAdmin: staff.access === "admin",
    employmentType: staff.employmentType ?? null,
    roles,
    clinicalDefault: hasClinicalRole(roles),
    weekStart,
    submitted,
    approved,
    approvedAt: avail?.approvedAt ? new Date(avail.approvedAt).toISOString() : null,
    rosterLocked,
    locked: submitted && approved,
    maxDays: avail?.maxDays ?? null,
    days: normalizeDays(avail?.days, roles, usualDays, !avail),
    note: avail?.note ?? "",
    usualDays,
    leaveDates: datesOnLeave(weekStart, leaves),
    emailRequested: Boolean(latestReq),
    emailRequestedAt: latestReq && "createdAt" in latestReq && latestReq.createdAt ? new Date(latestReq.createdAt as Date).toISOString() : null,
    emailStatus: latestReq ? (latestReq.status as "sent" | "failed" | "not_sent") : null,
  };
}

/** Admin view: availability of every active staff member for a week + receptionist request/response tracking. */
export async function listWeekAvailability(
  actor: Actor,
  weekStartInput: string,
): Promise<{ weekStart: string; staff: StaffAvailabilityView[]; receptionSummary: ReceptionAvailabilitySummary }> {
  assert(can.listAllAvailability(actor));
  const weekStart = mondayOf(parseAnyDate(weekStartInput));
  const weekEnd = addDays(weekStart, 6);
  await connectDb();

  const [staffDocs, availDocs, leaveDocs, emailLogs, rosterLocked] = await Promise.all([
    Staff.find({ active: true }, { name: 1, email: 1, access: 1, employmentType: 1, roles: 1, usualDays: 1 }).sort({ name: 1 }).lean(),
    Availability.find({ weekStart }).lean(),
    LeaveRequest.find({
      status: "approved",
      startDate: { $lte: weekEnd },
      endDate: { $gte: weekStart },
    }).lean(),
    EmailLog.find({ kind: "availability", weekStart }, { staffId: 1, intendedFor: 1, status: 1, createdAt: 1 })
      .sort({ createdAt: -1 })
      .lean(),
    isWeekRosterLocked(weekStart),
  ]);

  const availByStaff = new Map(availDocs.map((a) => [String(a.staffId), a]));
  const leavesByStaff = new Map<string, { startDate: string; endDate: string }[]>();
  for (const l of leaveDocs) {
    const key = String(l.staffId);
    leavesByStaff.set(key, [...(leavesByStaff.get(key) ?? []), { startDate: l.startDate, endDate: l.endDate }]);
  }

  const emailByStaffId = new Map<string, { status: "sent" | "failed" | "not_sent"; createdAt: string | null }>();
  const emailByAddress = new Map<string, { status: "sent" | "failed" | "not_sent"; createdAt: string | null }>();
  for (const log of emailLogs) {
    const info = {
      status: log.status as "sent" | "failed" | "not_sent",
      createdAt: "createdAt" in log && log.createdAt ? new Date(log.createdAt as Date).toISOString() : null,
    };
    if (log.staffId && !emailByStaffId.has(String(log.staffId))) {
      emailByStaffId.set(String(log.staffId), info);
    }
    if (log.intendedFor && !emailByAddress.has(log.intendedFor)) {
      emailByAddress.set(log.intendedFor, info);
    }
  }

  const receptionRows: { name: string; requested: boolean; submitted: boolean }[] = [];
  const staff = staffDocs.map((s) => {
    const id = String(s._id);
    const roles = [...(s.roles as string[])];
    const avail = availByStaff.get(id);
    const usualDays = (s.usualDays ?? []).map((u) => ({ day: u.day as DayNumber, start: u.start, end: u.end }));
    const clinicalDefault = hasClinicalRole(roles);
    const reqInfo = emailByStaffId.get(id) ?? (s.email ? emailByAddress.get(s.email) : undefined);
    const isFullTime = s.employmentType === "full_time";
    if (roles.includes("Receptionist") && s.access !== "admin" && !isFullTime) {
      receptionRows.push({ name: s.name, requested: Boolean(reqInfo), submitted: Boolean(avail) });
    }
    const submitted = Boolean(avail);
    const approved = Boolean(avail?.approvedAt) || (submitted && rosterLocked);
    return {
      staffId: id,
      name: s.name,
      email: s.email ?? "",
      isAdmin: s.access === "admin",
      employmentType: s.employmentType ?? null,
      roles,
      clinicalDefault,
      weekStart,
      submitted,
      approved,
      approvedAt: avail?.approvedAt ? new Date(avail.approvedAt).toISOString() : null,
      rosterLocked,
      locked: submitted && approved,
      maxDays: avail?.maxDays ?? null,
      days: normalizeDays(avail?.days, roles, usualDays, !avail),
      note: avail?.note ?? "",
      usualDays,
      leaveDates: datesOnLeave(weekStart, leavesByStaff.get(id) ?? []),
      emailRequested: Boolean(reqInfo),
      emailRequestedAt: reqInfo?.createdAt ?? null,
      emailStatus: reqInfo?.status ?? null,
    };
  });

  const receptionSummary: ReceptionAvailabilitySummary = {
    totalReceptionists: receptionRows.length,
    requestedCount: receptionRows.filter((r) => r.requested).length,
    respondedCount: receptionRows.filter((r) => r.submitted).length,
    pendingNames: receptionRows.filter((r) => !r.submitted).map((r) => r.name),
  };

  return { weekStart, staff, receptionSummary };
}

/** Save weekly availability (staff can save their own; admins can save anyone's). */
export async function saveAvailability(actor: Actor, input: z.input<typeof availabilityInput>) {
  const data = availabilityInput.parse(input);
  const staffId = data.staffId ?? actor.staffId;
  if (!staffId || !Types.ObjectId.isValid(staffId)) {
    throw new UserError("No staff profile is linked to this account.");
  }
  assert(can.writeAvailability(actor, staffId));

  const days = normalizeDays(data.days, [], [], false).map((d) => ({
    day: d.day,
    available: d.available,
    start: d.available ? d.start : null,
    end: d.available ? d.end : null,
  }));

  return withTransaction(async (session) => {
    const staff = await Staff.findById(staffId, { name: 1, active: 1 }).session(session).lean();
    if (!staff) throw new NotFoundError("Staff member");
    if (!staff.active) throw new UserError("Inactive staff members cannot submit availability.");

    const existing = await Availability.findOne({ staffId: staff._id, weekStart: data.weekStart }).session(session).lean();
    if (!isAdmin(actor)) {
      if (existing?.approvedAt) {
        throw new UserError("Your availability has already been approved and locked for this week. Contact your manager if anything urgent changes.");
      }
      if (await isWeekRosterLocked(data.weekStart, session)) {
        throw new UserError("Availability is locked for this week because the roster has been approved or published. Contact your manager if anything urgent changes.");
      }
    }

    await Availability.updateOne(
      { staffId: staff._id, weekStart: data.weekStart },
      {
        $set: {
          maxDays: data.maxDays ?? null,
          days,
          note: data.note,
          updatedBy: actor.staffId ? new Types.ObjectId(actor.staffId) : null,
        },
      },
      { upsert: true, runValidators: true, session },
    );

    await audit(
      actor,
      {
        action: "availability",
        entity: "staff",
        entityId: staff._id,
        summary: `Updated availability for ${staff.name} (week of ${data.weekStart})`,
      },
      session,
    );
  });
}

/** Remove a week-specific availability override so the person returns to their default schedule. */
export async function clearAvailability(actor: Actor, staffId: string, weekStartInput: string) {
  if (!Types.ObjectId.isValid(staffId)) throw new NotFoundError("Staff member");
  assert(can.writeAvailability(actor, staffId));
  const weekStart = mondayOf(parseAnyDate(weekStartInput));

  return withTransaction(async (session) => {
    const staff = await Staff.findById(staffId, { name: 1 }).session(session).lean();
    if (!staff) throw new NotFoundError("Staff member");
    const existing = await Availability.findOne({ staffId: staff._id, weekStart }).session(session).lean();
    if (!isAdmin(actor)) {
      if (existing?.approvedAt) {
        throw new UserError("Your availability has already been approved and locked for this week. Contact your manager if anything urgent changes.");
      }
      if (await isWeekRosterLocked(weekStart, session)) {
        throw new UserError("Availability is locked for this week because the roster has been approved or published. Contact your manager if anything urgent changes.");
      }
    }
    await Availability.deleteOne({ staffId: staff._id, weekStart }, { session });
    await audit(
      actor,
      {
        action: "availability-reset",
        entity: "staff",
        entityId: staff._id,
        summary: `Reset ${staff.name} to default schedule for week of ${weekStart}`,
      },
      session,
    );
  });
}

/** Admin only: approve (lock) or unlock one person's submitted availability for a week. */
export async function setAvailabilityApproval(
  actor: Actor,
  staffId: string,
  weekStartInput: string,
  approved: boolean,
) {
  assert(can.writeStaff(actor));
  if (!Types.ObjectId.isValid(staffId)) throw new NotFoundError("Staff member");
  const weekStart = mondayOf(parseAnyDate(weekStartInput));

  return withTransaction(async (session) => {
    const staff = await Staff.findById(staffId, { name: 1 }).session(session).lean();
    if (!staff) throw new NotFoundError("Staff member");
    const avail = await Availability.findOne({ staffId: staff._id, weekStart }).session(session);
    if (!avail) throw new UserError(`${staff.name} has not submitted availability for this week yet.`);

    avail.approvedAt = approved ? new Date() : null;
    avail.approvedBy = approved && actor.staffId ? new Types.ObjectId(actor.staffId) : null;
    await avail.save({ session });

    await audit(
      actor,
      {
        action: approved ? "availability-approve" : "availability-unlock",
        entity: "staff",
        entityId: staff._id,
        summary: `${approved ? "Approved and locked" : "Unlocked"} ${staff.name}'s availability for week of ${weekStart}`,
      },
      session,
    );
  });
}

/** Admin only: approve (lock) all submitted availability entries for a week. */
export async function approveAllSubmittedAvailability(actor: Actor, weekStartInput: string) {
  assert(can.writeStaff(actor));
  const weekStart = mondayOf(parseAnyDate(weekStartInput));

  return withTransaction(async (session) => {
    const now = new Date();
    const res = await Availability.updateMany(
      { weekStart, approvedAt: null },
      {
        $set: {
          approvedAt: now,
          approvedBy: actor.staffId ? new Types.ObjectId(actor.staffId) : null,
        },
      },
      { session },
    );
    await audit(
      actor,
      {
        action: "availability-approve-all",
        entity: "staff",
        summary: `Approved ${res.modifiedCount} submitted availability response(s) for week of ${weekStart}`,
      },
      session,
    );
    return { approvedCount: res.modifiedCount };
  });
}
