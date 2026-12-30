import { Types } from "mongoose";
import { z } from "zod";
import { JOB_ROLES, PLAN_DAY_STATUSES, type JobRole, type PlanDayStatus } from "../constants";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { Availability, LeaveRequest, Roster, RosterPlan, Shift, Site, Staff } from "../models";
import { assert, can, isAdmin, isSiteManager, type Actor } from "../permissions";
import { addDays, dayOfWeek, formatDate, isHHMM, isIsoDate, mondayOf, parseAnyDate, shiftInstants, utcToMelbourne, type DayNumber } from "../time";
import { audit } from "./audit";
import { hasClinicalRole, resolveStaffDayAvailability, type ResolvedDayStatus } from "./availability";
import { assertNoRosterOverlap, loadPublishedShifts, markRosterEdited } from "./roster-state";
import { visibleShifts } from "./visibility";
import { assertNoDoubleBooking, lockStaffForBooking, overlaps } from "./shifts";

export type RosterSummaryView = {
  id: string;
  name: string;
  startDate: string;
  weeks: number;
  status: string;
  publishedVersion: number;
  hasUnpublishedChanges: boolean;
};

export type SitePlanView = {
  siteId: string;
  localDate: string;
  working: boolean;
  dayStatus: PlanDayStatus;
  open: string | null;
  close: string | null;
  note: string;
  requirements: { role: JobRole; count: number }[];
};

export type CalendarShiftView = {
  id: string;
  rosterId: string;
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

export type StaffAvailabilityOnDate = ResolvedDayStatus;

export type CalendarStaffOption = {
  id: string;
  name: string;
  roles: JobRole[];
  submittedWeekStarts: string[];
  maxDaysByWeek: Record<string, number | null>;
  byDate: Record<
    string,
    {
      status: StaffAvailabilityOnDate;
      availStart: string | null;
      availEnd: string | null;
      bookedAt: string[];
    }
  >;
};

export type RosterCalendarView = {
  roster: RosterSummaryView;
  dates: string[];
  sites: {
    id: string;
    name: string;
    active: boolean;
    hours: { day: DayNumber; open: string; close: string }[];
    requirements: { day: DayNumber; role: JobRole; count: number }[];
  }[];
  plans: SitePlanView[];
  shifts: CalendarShiftView[];
  staffOptions: CalendarStaffOption[];
};

export async function listRosters(actor: Actor): Promise<RosterSummaryView[]> {
  assert(can.readPublishedRosters(actor));
  await connectDb();
  const filter = can.readDraftRosters(actor) ? {} : { status: "published" as const };
  const docs = await Roster.find(filter).sort({ startDate: -1 }).lean();
  return docs.map((r) => ({
    id: String(r._id),
    name: r.name,
    startDate: r.startDate,
    weeks: r.weeks,
    status: r.status ?? "draft",
    publishedVersion: r.publishedVersion ?? 0,
    hasUnpublishedChanges: Boolean(r.hasUnpublishedChanges),
  }));
}

export function defaultPlansForSiteWeek(
  site: {
    _id: unknown;
    hours?: { day: number; open: string; close: string }[];
    requirements?: { day: number; role: string; count: number }[];
  },
  dates: string[],
) {
  return dates.map((localDate) => {
    const day = dayOfWeek(localDate);
    const hours = (site.hours ?? []).find((h) => h.day === day);
    const reqs = (site.requirements ?? [])
      .filter((r) => r.day === day && r.count > 0)
      .map((r) => ({ role: r.role as JobRole, count: r.count }));
    const working = Boolean(hours) || reqs.length > 0;
    return {
      siteId: String(site._id),
      localDate,
      working,
      dayStatus: (working ? "working" : "closed") as PlanDayStatus,
      open: hours?.open ?? null,
      close: hours?.close ?? null,
      note: "",
      requirements: reqs,
    };
  });
}

/**
 * Find the roster covering the week of weekInput, or create a draft (weekly or
 * fortnightly) starting that Monday, seeding site plans from site defaults.
 */
export async function createOrOpenWeekRoster(actor: Actor, weekInput: string, opts: { weeks?: 1 | 2 } = {}): Promise<string> {
  assert(can.editRoster(actor));
  const weekStart = mondayOf(parseAnyDate(weekInput));
  const weeks = opts.weeks ?? 1;

  return withTransaction(async (session) => {
    const covering = await Roster.find({ startDate: { $in: [weekStart, addDays(weekStart, -7)] } })
      .session(session)
      .lean();
    let roster = covering.find((r) => r.startDate === weekStart || r.weeks === 2) ?? null;
    if (!roster) {
      await assertNoRosterOverlap(weekStart, weeks, session);
      const [created] = await Roster.create(
        [
          {
            name: `${weeks === 2 ? "Fortnight" : "Week"} of ${formatDate(weekStart)}`,
            startDate: weekStart,
            weeks,
            status: "draft",
            source: "Planner",
            createdBy: actor.staffId ? new Types.ObjectId(actor.staffId) : null,
          },
        ],
        { session },
      );
      roster = created.toObject();
      await audit(
        actor,
        { action: "create", entity: "roster", entityId: created._id, summary: `Created ${created.name}` },
        session,
      );
    }
    const dates = Array.from({ length: roster.weeks * 7 }, (_, i) => addDays(roster!.startDate, i));

    const clinics = await Site.find({ active: true, kind: "clinic" }).session(session).lean();
    const existingPlans = await RosterPlan.find({ rosterId: roster._id }).session(session).lean();
    const existingKeys = new Set(existingPlans.map((p) => `${String(p.siteId)}_${p.localDate}`));

    const toInsert: {
      rosterId: Types.ObjectId;
      siteId: Types.ObjectId;
      localDate: string;
      working: boolean;
      dayStatus: PlanDayStatus;
      open: string | null;
      close: string | null;
      note: string;
      requirements: { role: JobRole; count: number }[];
    }[] = [];

    for (const site of clinics) {
      for (const plan of defaultPlansForSiteWeek(site, dates)) {
        if (existingKeys.has(`${plan.siteId}_${plan.localDate}`)) continue;
        toInsert.push({
          rosterId: roster._id,
          siteId: site._id,
          localDate: plan.localDate,
          working: plan.working,
          dayStatus: plan.dayStatus,
          open: plan.open,
          close: plan.close,
          note: plan.note,
          requirements: plan.requirements,
        });
      }
    }
    if (toInsert.length > 0) {
      await RosterPlan.insertMany(toInsert, { session });
    }

    return String(roster._id);
  });
}

/** Full calendar data for a roster: sites, daily working/requirements plans, shifts, and (for admins) staff availability. */
export async function getRosterCalendar(actor: Actor, rosterId: string): Promise<RosterCalendarView> {
  assert(can.readPublishedRosters(actor));
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  await connectDb();

  const roster = await Roster.findById(rosterId).lean();
  if (!roster) throw new NotFoundError("Roster");
  if (roster.status !== "published") assert(can.readDraftRosters(actor));

  const numDays = (roster.weeks ?? 1) * 7;
  const dates = Array.from({ length: numDays }, (_, i) => addDays(roster.startDate, i));
  const endDate = dates[dates.length - 1];

  const admin = isAdmin(actor);
  const managedSiteIds = new Set(isSiteManager(actor) ? actor.managedSiteIds.map(String) : []);
  const [allShiftDocs, planDocs, allClinics] = await Promise.all([
    admin ? Shift.find({ rosterId: roster._id }).sort({ localDate: 1, role: 1 }).lean() : loadPublishedShifts([roster]),
    RosterPlan.find({ rosterId: roster._id }).lean(),
    Site.find({ active: true, kind: "clinic" }).collation({ locale: "en" }).sort({ name: 1 }).lean(),
  ]);

  // Non-admins only receive the shifts they are allowed to see, and only those sites.
  const isPublished = roster.status === "published";
  const visibleShiftsRaw = visibleShifts(actor, allShiftDocs);
  const visibleSiteIds = new Set([...visibleShiftsRaw.map((s) => String(s.siteId)), ...actor.managedSiteIds.map(String)]);
  const activeClinics = admin ? allClinics : allClinics.filter((s) => visibleSiteIds.has(String(s._id)));
  const activeSiteIds = new Set(activeClinics.map((s) => String(s._id)));

  // Inactive sites never appear on draft/un-published calendars or in clinic needs.
  // For historical published rosters, keep them only to display existing past shifts (flagged active: false).
  const extraSiteIds = isPublished
    ? [...new Set(visibleShiftsRaw.map((s) => String(s.siteId)))].filter((id) => !activeSiteIds.has(id))
    : [];
  const extraSites = extraSiteIds.length > 0 ? await Site.find({ _id: { $in: extraSiteIds } }).lean() : [];
  const allSites = [...activeClinics, ...extraSites];
  const allowedSiteIds = new Set(allSites.map((s) => String(s._id)));
  const shiftDocs = isPublished ? visibleShiftsRaw : visibleShiftsRaw.filter((s) => allowedSiteIds.has(String(s.siteId)));
  const siteById = new Map(allSites.map((s) => [String(s._id), s]));

  const planByKey = new Map(planDocs.map((p) => [`${String(p.siteId)}_${p.localDate}`, p]));
  const plans: SitePlanView[] = [];
  for (const site of activeClinics) {
    const defaults = defaultPlansForSiteWeek(site, dates);
    for (const def of defaults) {
      const saved = planByKey.get(`${def.siteId}_${def.localDate}`);
      if (saved) {
        const dayStatus = (saved.dayStatus ?? (saved.working ? "working" : "closed")) as PlanDayStatus;
        plans.push({
          siteId: def.siteId,
          localDate: def.localDate,
          working: saved.working,
          dayStatus,
          open: saved.open ?? (saved.working ? def.open : null),
          close: saved.close ?? (saved.working ? def.close : null),
          note: saved.note ?? "",
          requirements: admin || managedSiteIds.has(def.siteId)
            ? (saved.requirements ?? []).map((r) => ({ role: r.role as JobRole, count: r.count }))
            : [],
        });
      } else {
        const dayShifts = shiftDocs.filter((s) => String(s.siteId) === def.siteId && s.localDate === def.localDate);
        const hasNonClosed = dayShifts.some((s) => s.status !== "closed");
        const working = dayShifts.length > 0 ? hasNonClosed : def.working;
        plans.push({
          ...def,
          requirements: admin || managedSiteIds.has(def.siteId) ? def.requirements : [],
          working,
          dayStatus: working ? "working" : "closed",
        });
      }
    }
  }

  const staffIdsInShifts = [...new Set(shiftDocs.map((s) => s.staffId).filter(Boolean).map(String))];

  const shiftStaffDocs =
    !admin && staffIdsInShifts.length > 0
      ? await Staff.find({ _id: { $in: staffIdsInShifts } }, { name: 1 }).lean()
      : [];
  const staffNameById = new Map(shiftStaffDocs.map((s) => [String(s._id), s.name]));

  let staffOptions: CalendarStaffOption[] = [];
  if (admin) {
    const weekStarts = [...new Set(dates.map((d) => mondayOf(d)))];
    const [activeStaff, availDocs, leaveDocs, otherPublishedRosters] = await Promise.all([
      Staff.find({ active: true }, { name: 1, roles: 1, usualDays: 1 }).sort({ name: 1 }).lean(),
      Availability.find({ weekStart: { $in: weekStarts } }).lean(),
      LeaveRequest.find({ status: "approved", startDate: { $lte: endDate }, endDate: { $gte: roster.startDate } }).lean(),
      Roster.find({ status: "published", _id: { $ne: roster._id } }, { _id: 1 }).lean(),
    ]);
    for (const s of activeStaff) staffNameById.set(String(s._id), s.name);

    // Also resolve names of any inactive staff that happen to have shifts in this roster.
    const missingNames = staffIdsInShifts.filter((id) => !staffNameById.has(id));
    if (missingNames.length > 0) {
      const extraStaff = await Staff.find({ _id: { $in: missingNames } }, { name: 1 }).lean();
      for (const s of extraStaff) staffNameById.set(String(s._id), s.name);
    }

    const otherShifts =
      otherPublishedRosters.length > 0
        ? await Shift.find({
            rosterId: { $in: otherPublishedRosters.map((r) => r._id) },
            localDate: { $in: dates },
            status: "filled",
            staffId: { $ne: null },
          }).lean()
        : [];
    const allBookedShifts = [...shiftDocs.filter((s) => s.status === "filled" && s.staffId), ...otherShifts];

    const availMap = new Map<string, (typeof availDocs)[number]>();
    for (const a of availDocs) availMap.set(`${String(a.staffId)}_${a.weekStart}`, a);

    staffOptions = activeStaff.map((person) => {
      const pid = String(person._id);
      const personLeaves = leaveDocs.filter((l) => String(l.staffId) === pid);
      const submittedWeekStarts = weekStarts.filter((w) => availMap.has(`${pid}_${w}`));
      const maxDaysByWeek: Record<string, number | null> = {};
      for (const w of weekStarts) {
        maxDaysByWeek[w] = availMap.get(`${pid}_${w}`)?.maxDays ?? null;
      }
      const byDate: CalendarStaffOption["byDate"] = {};

      for (const d of dates) {
        const w = mondayOf(d);
        const dow = dayOfWeek(d);
        const onLeave = personLeaves.some((l) => l.startDate <= d && d <= l.endDate);
        const availDoc = availMap.get(`${pid}_${w}`);
        const bookedAt = allBookedShifts
          .filter((s) => String(s.staffId) === pid && s.localDate === d)
          .map((s) => siteById.get(String(s.siteId))?.name ?? "Other site");

        const resolved = resolveStaffDayAvailability({
          roles: person.roles as string[],
          day: dow,
          usualDays: person.usualDays ?? [],
          submittedDays: availDoc?.days,
          onLeave,
        });

        byDate[d] = {
          status: resolved.status,
          availStart: resolved.start,
          availEnd: resolved.end,
          bookedAt,
        };
      }

      return {
        id: pid,
        name: person.name,
        roles: [...(person.roles as JobRole[])],
        submittedWeekStarts,
        maxDaysByWeek,
        byDate,
      };
    });
  }

  const shifts: CalendarShiftView[] = shiftDocs.map((s) => ({
    id: String(s._id),
    rosterId: String(s.rosterId),
    siteId: String(s.siteId),
    siteName: siteById.get(String(s.siteId))?.name ?? "(deleted site)",
    role: s.role as JobRole,
    staffId: s.staffId ? String(s.staffId) : null,
    staffName: s.staffId ? (staffNameById.get(String(s.staffId)) ?? "(unknown)") : null,
    status: s.status,
    localDate: s.localDate,
    start: s.start ? utcToMelbourne(s.start).time : null,
    end: s.end ? utcToMelbourne(s.end).time : null,
    note: s.note ?? "",
  }));

  return {
    roster: {
      id: String(roster._id),
      name: roster.name,
      startDate: roster.startDate,
      weeks: roster.weeks,
      status: roster.status ?? "draft",
      publishedVersion: roster.publishedVersion ?? 0,
      hasUnpublishedChanges: Boolean(roster.hasUnpublishedChanges),
    },
    dates,
    sites: allSites.map((s) => ({
      id: String(s._id),
      name: s.name,
      active: s.active !== false,
      hours: (s.hours ?? []).map((h) => ({ day: h.day as DayNumber, open: h.open, close: h.close })),
      requirements: (s.requirements ?? []).map((r) => ({ day: r.day as DayNumber, role: r.role as JobRole, count: r.count })),
    })),
    plans,
    shifts,
    staffOptions,
  };
}

const hhmmOpt = z.string().refine(isHHMM, "Use HH:mm").nullable().optional();

const planItemSchema = z.object({
  siteId: z.string().refine((v) => Types.ObjectId.isValid(v), "Invalid site id"),
  localDate: z.string().refine(isIsoDate, "Invalid date"),
  working: z.boolean(),
  dayStatus: z.enum(PLAN_DAY_STATUSES).optional(),
  open: hhmmOpt,
  close: hhmmOpt,
  note: z.string().trim().max(200).optional(),
  requirements: z
    .array(
      z.object({
        role: z.enum(JOB_ROLES),
        count: z.number().int().min(0).max(20),
      }),
    )
    .default([]),
});

export type PlanItemInput = z.input<typeof planItemSchema>;

const RECEPTION_STAGGER_MINUTES = 8 * 60 + 30;

function hhmmToMinutes(v: string): number {
  const [h, m] = v.split(":").map(Number);
  return h * 60 + m;
}

function minutesToHhmm(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * When a clinic requires 2 Receptionists on a day longer than 8h 30m (e.g. 08:30–17:30),
 * split into one 8h 30m opening shift (08:30–17:00) and one 8h 30m closing shift (09:00–17:30)
 * so both opening and closing always have reception coverage.
 */
function plannedShiftTimes(
  localDate: string,
  role: JobRole,
  targetCount: number,
  open: string | null,
  close: string | null,
): { start: Date | null; end: Date | null }[] {
  if (!open || !close) {
    return Array.from({ length: targetCount }, () => ({ start: null, end: null }));
  }
  if (role === "Receptionist" && targetCount === 2) {
    const openMin = hhmmToMinutes(open);
    const closeMin = hhmmToMinutes(close);
    if (closeMin - openMin > RECEPTION_STAGGER_MINUTES) {
      return [
        shiftInstants(localDate, open, minutesToHhmm(openMin + RECEPTION_STAGGER_MINUTES)),
        shiftInstants(localDate, minutesToHhmm(closeMin - RECEPTION_STAGGER_MINUTES), close),
      ];
    }
  }
  const full = shiftInstants(localDate, open, close);
  return Array.from({ length: targetCount }, () => full);
}

/**
 * Save site working status & role staffing requirements for a roster week.
 * When syncSlots is true, generates missing unfilled shift slots (using plan/site hours)
 * and trims excess unfilled slots when requirements decrease or a site is marked not working.
 */
export async function saveRosterPlan(
  actor: Actor,
  rosterId: string,
  rawPlans: PlanItemInput[],
  opts: { syncSlots?: boolean } = {},
) {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  const plans = z.array(planItemSchema).parse(rawPlans);

  return withTransaction(async (session) => {
    const roster = await Roster.findById(rosterId).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");

    const siteIds = [...new Set(plans.map((p) => p.siteId))];
    const sites = await Site.find({ _id: { $in: siteIds } }).session(session).lean();
    const siteById = new Map(sites.map((s) => [String(s._id), s]));

    let createdSlots = 0;
    let removedSlots = 0;
    let filledOnClosedDays = 0;

    for (const p of plans) {
      const site = siteById.get(p.siteId);
      if (!site) throw new NotFoundError("Site");
      // Never create plans or shift slots for inactive sites.
      if (site.active === false) continue;

      const dayStatus: PlanDayStatus = p.dayStatus ?? (p.working ? "working" : "closed");
      const open = p.working ? (p.open ?? null) : null;
      const close = p.working ? (p.close ?? null) : null;
      if (open && close && close <= open) {
        throw new UserError(`${site.name} (${formatDate(p.localDate)}): closing time must be after opening time.`);
      }

      const cleanedReqs = p.working
        ? JOB_ROLES.map((role) => ({
            role,
            count: p.requirements.find((r) => r.role === role)?.count ?? 0,
          })).filter((r) => r.count > 0)
        : [];

      await RosterPlan.updateOne(
        { rosterId: roster._id, siteId: site._id, localDate: p.localDate },
        {
          $set: {
            working: p.working,
            dayStatus,
            open,
            close,
            ...(p.note !== undefined ? { note: p.note } : {}),
            requirements: cleanedReqs,
          },
        },
        { upsert: true, runValidators: true, session },
      );

      if (!opts.syncSlots) continue;

      const existing = await Shift.find({
        rosterId: roster._id,
        siteId: site._id,
        localDate: p.localDate,
      })
        .session(session)
        .lean();

      if (!p.working) {
        const removableIds = existing.filter((s) => s.status !== "filled").map((s) => s._id);
        if (removableIds.length > 0) {
          const del = await Shift.deleteMany({ _id: { $in: removableIds } }, { session });
          removedSlots += del.deletedCount;
        }
        filledOnClosedDays += existing.filter((s) => s.status === "filled").length;
        continue;
      }

      const defaultHours = site.hours?.find((h) => h.day === dayOfWeek(p.localDate));
      const effectiveOpen = open ?? defaultHours?.open ?? null;
      const effectiveClose = close ?? defaultHours?.close ?? null;

      for (const role of JOB_ROLES) {
        const target = cleanedReqs.find((r) => r.role === role)?.count ?? 0;
        const forRole = existing.filter((s) => s.role === role && s.status !== "closed");
        const diff = target - forRole.length;
        const windows = plannedShiftTimes(p.localDate, role, target, effectiveOpen, effectiveClose);

        if (diff > 0) {
          // If bumping an existing 1 unfilled slot to 2 staggered reception shifts, align the existing slot to the opening shift.
          let startIdx = forRole.length;
          if (role === "Receptionist" && target === 2 && forRole.length === 1) {
            const first = forRole[0];
            if (first.status === "unfilled") {
              await Shift.updateOne(
                { _id: first._id },
                { $set: { start: windows[0].start, end: windows[0].end } },
                { session },
              );
              startIdx = 1;
            } else {
              const firstStart = first.start ? utcToMelbourne(first.start).time : null;
              const pickIdx = firstStart === effectiveOpen ? 1 : 0;
              await Shift.insertMany(
                [
                  {
                    rosterId: roster._id,
                    siteId: site._id,
                    role,
                    staffId: null,
                    status: "unfilled" as const,
                    localDate: p.localDate,
                    ...windows[pickIdx],
                    note: "",
                    importedName: "",
                  },
                ],
                { session },
              );
              createdSlots += 1;
              continue;
            }
          }
          const docs = Array.from({ length: diff }, (_, i) => {
            const win = windows[Math.min(startIdx + i, windows.length - 1)];
            return {
              rosterId: roster._id,
              siteId: site._id,
              role,
              staffId: null,
              status: "unfilled" as const,
              localDate: p.localDate,
              ...win,
              note: "",
              importedName: "",
            };
          });
          await Shift.insertMany(docs, { session });
          createdSlots += diff;
        } else if (diff < 0) {
          const removable = forRole.filter((s) => s.status === "unfilled").slice(0, -diff);
          if (removable.length > 0) {
            const del = await Shift.deleteMany({ _id: { $in: removable.map((s) => s._id) } }, { session });
            removedSlots += del.deletedCount;
          }
          // When reducing Receptionist target from 2 down to 1, restore full site opening hours on a remaining unfilled slot.
          if (role === "Receptionist" && target === 1 && windows[0]) {
            const removedIds = new Set(removable.map((r) => String(r._id)));
            const remaining = forRole.filter((s) => !removedIds.has(String(s._id)));
            for (const s of remaining) {
              if (s.status === "unfilled") {
                await Shift.updateOne(
                  { _id: s._id },
                  { $set: { start: windows[0].start, end: windows[0].end } },
                  { session },
                );
              }
            }
          }
        }
      }
    }

    await markRosterEdited(session, roster._id);

    await audit(
      actor,
      {
        action: "plan",
        entity: "roster",
        entityId: roster._id,
        summary: `Updated site working plan for ${roster.name} (+${createdSlots} slots, -${removedSlots} slots)`,
      },
      session,
    );

    return { updatedPlans: plans.length, createdSlots, removedSlots, filledOnClosedDays };
  });
}

const dayStatusInputSchema = z
  .object({
    siteId: z.string().refine((v) => Types.ObjectId.isValid(v), "Invalid site id"),
    localDate: z.string().refine(isIsoDate, "Invalid date"),
    dayStatus: z.enum(PLAN_DAY_STATUSES),
    working: z.boolean(),
    open: hhmmOpt.default(null),
    close: hhmmOpt.default(null),
    note: z.string().trim().max(200).default(""),
    applyToAllSites: z.boolean().default(false),
    removeUnfilled: z.boolean().default(true),
    removeFilled: z.boolean().default(false),
    updateShiftTimes: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.dayStatus === "reduced_hours") {
      if (!v.open || !v.close) {
        ctx.addIssue({ code: "custom", message: "Enter both opening and closing times for reduced hours." });
      }
    }
    if (v.working && (v.open != null || v.close != null)) {
      if (!v.open || !v.close) {
        ctx.addIssue({ code: "custom", message: "Enter both opening and closing times." });
      } else if (v.close <= v.open) {
        ctx.addIssue({ code: "custom", message: "Closing time must be after opening time." });
      }
    }
  });

export type DayStatusInput = z.input<typeof dayStatusInputSchema>;

/**
 * Mark a specific date on the calendar as Working, Reduced hours, Not working (Closed),
 * or Public holiday (for one branch or all branches), optionally adjusting existing shifts.
 */
export async function updateRosterDayStatus(actor: Actor, rosterId: string, rawInput: DayStatusInput) {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  const input = dayStatusInputSchema.parse(rawInput);

  const working =
    input.dayStatus === "closed"
      ? false
      : input.dayStatus === "working" || input.dayStatus === "reduced_hours"
        ? true
        : input.working;

  return withTransaction(async (session) => {
    const roster = await Roster.findById(rosterId).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");

    const primarySite = await Site.findById(input.siteId).session(session).lean();
    if (!primarySite) throw new NotFoundError("Site");

    const targetSites = input.applyToAllSites
      ? await Site.find({
          $or: [{ active: true, kind: "clinic" }, { _id: primarySite._id }],
        })
          .session(session)
          .lean()
      : [primarySite];

    let updatedSites = 0;
    let removedShifts = 0;
    let updatedShiftTimes = 0;
    let remainingFilled = 0;

    for (const site of targetSites) {
      const existingPlan = await RosterPlan.findOne({
        rosterId: roster._id,
        siteId: site._id,
        localDate: input.localDate,
      })
        .session(session)
        .lean();

      const dow = dayOfWeek(input.localDate);
      const siteDefaultHours = site.hours?.find((h) => h.day === dow);
      const siteDefaultReqs = (site.requirements ?? [])
        .filter((r) => r.day === dow && r.count > 0)
        .map((r) => ({ role: r.role as JobRole, count: r.count }));

      const requirements = working
        ? existingPlan?.requirements?.length
          ? existingPlan.requirements.map((r) => ({ role: r.role as JobRole, count: r.count }))
          : siteDefaultReqs
        : [];

      const open = working ? (input.open ?? siteDefaultHours?.open ?? null) : null;
      const close = working ? (input.close ?? siteDefaultHours?.close ?? null) : null;

      await RosterPlan.updateOne(
        { rosterId: roster._id, siteId: site._id, localDate: input.localDate },
        {
          $set: {
            working,
            dayStatus: input.dayStatus,
            open: input.dayStatus === "working" && !input.open ? null : open,
            close: input.dayStatus === "working" && !input.close ? null : close,
            note: input.note,
            requirements,
          },
        },
        { upsert: true, runValidators: true, session },
      );
      updatedSites++;

      const dayShifts = await Shift.find({
        rosterId: roster._id,
        siteId: site._id,
        localDate: input.localDate,
      })
        .session(session)
        .lean();

      if (!working) {
        if (input.removeFilled) {
          const synced = dayShifts.some((s) => s.status === "filled" && s.google?.eventId);
          if (synced) {
            throw new UserError(`${site.name} has shifts already in Google Calendar on ${formatDate(input.localDate)}.`);
          }
        }
        const toDelete = dayShifts.filter((s) => {
          if (s.status === "filled") return input.removeFilled;
          return input.removeUnfilled;
        });
        if (toDelete.length > 0) {
          const del = await Shift.deleteMany({ _id: { $in: toDelete.map((s) => s._id) } }, { session });
          removedShifts += del.deletedCount;
        }
        remainingFilled += dayShifts.filter((s) => s.status === "filled" && !input.removeFilled).length;
      } else if (input.updateShiftTimes && open && close) {
        const activeRecs = dayShifts.filter((s) => s.status !== "closed" && s.role === "Receptionist");
        const recWindows = plannedShiftTimes(input.localDate, "Receptionist", activeRecs.length, open, close);
        const recIdxById = new Map(activeRecs.map((s, idx) => [String(s._id), idx]));
        const defaultTimes = shiftInstants(input.localDate, open, close);

        for (const s of dayShifts) {
          if (s.status === "closed") continue;
          const recIdx = recIdxById.get(String(s._id));
          const times = recIdx !== undefined ? recWindows[recIdx] : defaultTimes;
          if (s.status === "filled" && s.staffId) {
            await lockStaffForBooking(s.staffId, session);
            await assertNoDoubleBooking(session, {
              _id: s._id,
              rosterId: roster._id,
              staffId: s.staffId,
              localDate: s.localDate,
              ...times,
            });
          }
          await Shift.updateOne({ _id: s._id }, { $set: times }, { session });
          updatedShiftTimes++;
        }
      }
    }

    await markRosterEdited(session, roster._id);

    await audit(
      actor,
      {
        action: "day-status",
        entity: "roster",
        entityId: roster._id,
        summary: `Marked ${input.applyToAllSites ? "all branches" : primarySite.name} on ${formatDate(input.localDate)} as ${input.dayStatus}${input.note ? ` (${input.note})` : ""}`,
      },
      session,
    );

    return { updatedSites, removedShifts, updatedShiftTimes, remainingFilled };
  });
}

/**
 * Automatically assign available staff to unfilled shifts in a roster using a
 * minimum-remaining-values (most-constrained-first) solver, optional Gemini AI
 * preference matching, and transactional double-booking checks.
 */
export async function autoAssignRoster(
  actor: Actor,
  rosterId: string,
  opts: {
    useUsualDaysFallback?: boolean;
    roles?: JobRole[];
    preferredPairings?: Record<string, string>;
  } = {},
) {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(rosterId)) throw new NotFoundError("Roster");
  const useFallback = opts.useUsualDaysFallback ?? true;
  const preferred = opts.preferredPairings ?? {};

  return withTransaction(async (session) => {
    const roster = await Roster.findById(rosterId).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");

    const numDays = (roster.weeks ?? 1) * 7;
    const dates = Array.from({ length: numDays }, (_, i) => addDays(roster.startDate, i));
    const weekStarts = [...new Set(dates.map((d) => mondayOf(d)))];
    const endDate = dates[dates.length - 1];

    // One operation at a time: a MongoDB transaction cannot run queries in parallel.
    const unfilled = await Shift.find({
      rosterId: roster._id,
      status: "unfilled",
      ...(opts.roles?.length ? { role: { $in: opts.roles } } : {}),
    })
      .sort({ localDate: 1, siteId: 1, role: 1 })
      .session(session)
      .lean();
    const existingFilled = await Shift.find({ rosterId: roster._id, status: "filled", staffId: { $ne: null } })
      .session(session)
      .lean();
    const publishedRosters = await Roster.find({ status: "published", _id: { $ne: roster._id } }, { _id: 1 })
      .session(session)
      .lean();
    const staffDocs = await Staff.find({ active: true }, { name: 1, roles: 1, usualDays: 1, registrationExpiry: 1 })
      .sort({ name: 1 })
      .session(session)
      .lean();
    const availDocs = await Availability.find({ weekStart: { $in: weekStarts } })
      .session(session)
      .lean();
    const leaveDocs = await LeaveRequest.find({
      status: "approved",
      startDate: { $lte: endDate },
      endDate: { $gte: roster.startDate },
    })
      .session(session)
      .lean();
    const siteDocs = await Site.find({}, { name: 1 }).session(session).lean();

    const otherPublishedShifts =
      publishedRosters.length > 0
        ? await Shift.find({
            rosterId: { $in: publishedRosters.map((r) => r._id) },
            localDate: { $in: dates },
            status: "filled",
            staffId: { $ne: null },
          })
            .session(session)
            .lean()
        : [];

    const siteNameById = new Map(siteDocs.map((s) => [String(s._id), s.name]));
    const availByStaffWeek = new Map(availDocs.map((a) => [`${String(a.staffId)}_${a.weekStart}`, a]));
    const leavesByStaff = new Map<string, { startDate: string; endDate: string }[]>();
    for (const l of leaveDocs) {
      const k = String(l.staffId);
      leavesByStaff.set(k, [...(leavesByStaff.get(k) ?? []), { startDate: l.startDate, endDate: l.endDate }]);
    }

    const bookingsByStaffDate = new Map<string, { start: Date | null; end: Date | null }[]>();
    const rosterCountByStaff = new Map<string, number>();
    const weekDaysByStaff = new Map<string, Set<string>>();

    const recordBooking = (staffId: string, localDate: string, start: Date | null, end: Date | null, countTowardWeek: boolean) => {
      const key = `${staffId}_${localDate}`;
      bookingsByStaffDate.set(key, [...(bookingsByStaffDate.get(key) ?? []), { start, end }]);
      const wk = `${staffId}_${mondayOf(localDate)}`;
      let daysSet = weekDaysByStaff.get(wk);
      if (!daysSet) {
        daysSet = new Set();
        weekDaysByStaff.set(wk, daysSet);
      }
      daysSet.add(localDate);
      if (countTowardWeek) rosterCountByStaff.set(staffId, (rosterCountByStaff.get(staffId) ?? 0) + 1);
    };

    for (const s of existingFilled) {
      recordBooking(String(s.staffId), s.localDate, s.start ?? null, s.end ?? null, true);
    }
    for (const s of otherPublishedShifts) {
      recordBooking(String(s.staffId), s.localDate, s.start ?? null, s.end ?? null, false);
    }

    const getCandidatesForShift = (shift: (typeof unfilled)[number]) => {
      const shiftWeek = mondayOf(shift.localDate);
      const dow = dayOfWeek(shift.localDate);
      const shiftSiteName = (siteNameById.get(String(shift.siteId)) ?? "").toLowerCase();
      const shiftTimes =
        shift.start && shift.end
          ? { start: utcToMelbourne(shift.start).time, end: utcToMelbourne(shift.end).time }
          : null;

      type Candidate = {
        staff: (typeof staffDocs)[number];
        aiMatch: number;
        noteMatch: number;
        priority: number;
        weekCount: number;
      };
      const candidates: Candidate[] = [];

      for (const person of staffDocs) {
        if (!(person.roles as string[]).includes(shift.role)) continue;
        if (hasClinicalRole([shift.role]) && person.registrationExpiry && person.registrationExpiry < shift.localDate) {
          continue;
        }
        const pid = String(person._id);

        const onLeave = (leavesByStaff.get(pid) ?? []).some((l) => l.startDate <= shift.localDate && shift.localDate <= l.endDate);
        if (onLeave) continue;

        const existing = bookingsByStaffDate.get(`${pid}_${shift.localDate}`) ?? [];
        if (existing.some((b) => overlaps(b, { start: shift.start ?? null, end: shift.end ?? null }))) continue;

        const submitted = availByStaffWeek.get(`${pid}_${shiftWeek}`);
        if (submitted?.maxDays != null) {
          const workedDays = weekDaysByStaff.get(`${pid}_${shiftWeek}`);
          const alreadyWorkingThatDay = workedDays?.has(shift.localDate) ?? false;
          if (!alreadyWorkingThatDay && (workedDays?.size ?? 0) >= submitted.maxDays) continue;
        }
        const resolved = resolveStaffDayAvailability({
          roles: person.roles as string[],
          day: dow,
          usualDays: person.usualDays ?? [],
          submittedDays: submitted?.days,
          onLeave,
        });
        if (resolved.status === "leave" || resolved.status === "unavailable" || resolved.status === "unknown") continue;
        if (resolved.status === "usual" && !hasClinicalRole(person.roles as string[]) && !useFallback) continue;

        const windowStart = resolved.start;
        const windowEnd = resolved.end;
        if (shiftTimes && windowStart && windowEnd) {
          if (windowStart > shiftTimes.start || windowEnd < shiftTimes.end) continue;
        }

        const aiMatch = preferred[String(shift._id)] === pid ? 0 : 1;
        const noteText = (submitted?.note ?? "").toLowerCase();
        const noteMatch = shiftSiteName && noteText.includes(shiftSiteName) ? 0 : 1;
        const priority = resolved.source === "override" ? 0 : resolved.source === "usual" ? 1 : 2;

        candidates.push({
          staff: person,
          aiMatch,
          noteMatch,
          priority,
          weekCount: rosterCountByStaff.get(pid) ?? 0,
        });
      }

      candidates.sort(
        (a, b) =>
          a.aiMatch - b.aiMatch ||
          a.noteMatch - b.noteMatch ||
          a.weekCount - b.weekCount ||
          a.priority - b.priority ||
          a.staff.name.localeCompare(b.staff.name),
      );
      return candidates;
    };

    const remaining = [...unfilled];
    let assigned = 0;
    const assignedIds: Types.ObjectId[] = [];
    const unfilledReasons: string[] = [];

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestCandidates = getCandidatesForShift(remaining[0]);

      for (let i = 1; i < remaining.length; i++) {
        const c = getCandidatesForShift(remaining[i]);
        if (c.length < bestCandidates.length) {
          bestIdx = i;
          bestCandidates = c;
          if (c.length === 0) break;
        }
      }

      const [shift] = remaining.splice(bestIdx, 1);
      const chosen = bestCandidates[0];
      if (!chosen) {
        const siteLabel = siteNameById.get(String(shift.siteId)) ?? "Site";
        unfilledReasons.push(`${siteLabel} · ${formatDate(shift.localDate)} · ${shift.role}`);
        continue;
      }

      await lockStaffForBooking(chosen.staff._id, session);
      await assertNoDoubleBooking(session, {
        _id: shift._id,
        rosterId: roster._id,
        staffId: chosen.staff._id,
        localDate: shift.localDate,
        start: shift.start ?? null,
        end: shift.end ?? null,
      });

      await Shift.updateOne(
        { _id: shift._id },
        { $set: { staffId: chosen.staff._id, status: "filled" } },
        { session },
      );

      recordBooking(String(chosen.staff._id), shift.localDate, shift.start ?? null, shift.end ?? null, true);
      assignedIds.push(shift._id);
      assigned++;
    }

    await markRosterEdited(session, roster._id, assignedIds);

    await audit(
      actor,
      {
        action: "auto-assign",
        entity: "roster",
        entityId: roster._id,
        summary: `Auto-assigned ${assigned} shifts in ${roster.name} (${unfilledReasons.length} still unfilled)`,
      },
      session,
    );

    return { assigned, remainingUnfilled: unfilledReasons.length, unfilledReasons };
  });
}

async function suggestPairingsWithGemini(cal: RosterCalendarView): Promise<Record<string, string>> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return {};

  const unfilled = cal.shifts.filter((s) => s.status === "unfilled");
  if (unfilled.length === 0) return {};

  try {
    const staffSummary = cal.staffOptions.map((s) => ({
      id: s.id,
      roles: s.roles,
      maxDaysByWeek: s.maxDaysByWeek,
      availableDates: Object.entries(s.byDate)
        .filter(([, info]) => info.status === "available" || info.status === "usual" || info.status === "everyday")
        .map(([d, info]) => ({ date: d, status: info.status, start: info.availStart, end: info.availEnd })),
    }));
    const shiftSummary = unfilled.map((s) => ({
      shiftId: s.id,
      site: s.siteName,
      date: s.localDate,
      role: s.role,
      start: s.start,
      end: s.end,
    }));

    const prompt = [
      "You are a clinic roster scheduler. Match each unfilled shift to one eligible staffId.",
      "Rules: staffId must have the shift's role, be available on that date, and not be assigned twice on overlapping times on the same date.",
      "Balance shifts evenly across staff. Return ONLY a JSON array of { shiftId, staffId }.",
      `Shifts: ${JSON.stringify(shiftSummary)}`,
      `Staff: ${JSON.stringify(staffSummary)}`,
    ].join("\n");

    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
        }),
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!res.ok) return {};
    const body = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = body.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return {};
    const parsed = z.array(z.object({ shiftId: z.string(), staffId: z.string() })).parse(JSON.parse(text));
    return Object.fromEntries(parsed.map((p) => [p.shiftId, p.staffId]));
  } catch {
    return {};
  }
}

/**
 * Create/generate any missing shift slots from the week's site requirements (when no shifts exist yet)
 * and run AI / constraint-based auto-assignment across all unfilled shifts.
 */
export async function createRosterWithAi(
  actor: Actor,
  rosterId: string,
  opts: { useUsualDaysFallback?: boolean } = {},
) {
  assert(can.editRoster(actor));
  const cal = await getRosterCalendar(actor, rosterId);

  let createdSlots = 0;
  if (cal.shifts.length === 0 && cal.plans.length > 0) {
    const sync = await saveRosterPlan(actor, rosterId, cal.plans, { syncSlots: true });
    createdSlots = sync.createdSlots;
  }

  const freshCal = createdSlots > 0 ? await getRosterCalendar(actor, rosterId) : cal;
  const preferredPairings = await suggestPairingsWithGemini(freshCal);
  const engine = Object.keys(preferredPairings).length > 0 ? ("gemini" as const) : ("solver" as const);
  const res = await autoAssignRoster(actor, rosterId, {
    useUsualDaysFallback: opts.useUsualDaysFallback ?? true,
    preferredPairings,
  });

  return {
    rosterId,
    engine,
    createdSlots,
    assigned: res.assigned,
    remainingUnfilled: res.remainingUnfilled,
    unfilledReasons: res.unfilledReasons,
  };
}

/**
 * Delete a shift. If it is already in Google Calendar, the event is cancelled
 * the next time the roster is published (Google only ever shows published versions).
 */
export async function deleteShift(actor: Actor, shiftId: string) {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(shiftId)) throw new NotFoundError("Shift");
  return withTransaction(async (session) => {
    const before = await Shift.findById(shiftId).session(session).lean();
    if (!before) throw new NotFoundError("Shift");
    await Shift.deleteOne({ _id: before._id }, { session });
    await markRosterEdited(session, before.rosterId);
    await audit(
      actor,
      { action: "delete", entity: "shift", entityId: before._id, summary: `Deleted shift on ${formatDate(before.localDate)}`, before },
      session,
    );
  });
}

export { publishRoster } from "./workflow";
