import { Types } from "mongoose";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { Availability, EmailLog, LeaveRequest, Roster, Shift, Site, Staff, StaffOnboarding, SwapRequest } from "../models";
import { assert, can, type Actor } from "../permissions";
import { SITE_NAME_QUESTIONS, SUPPLIED_SITE_HOURS, hoursArray } from "../seed-data";
import { dayOfWeek, shiftInstants, utcToMelbourne } from "../time";
import { audit } from "./audit";
import { markRosterEdited } from "./roster-state";
import { assertNoDoubleBooking, lockStaffForBooking, saveShift } from "./shifts";

// ---------------------------------------------------------------- similar names

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/**
 * Could these be the same person typed two ways? Only compared within the
 * same job role. Used to raise a question, never to merge automatically.
 */
export function namesLookAlike(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x === y) return true;
  const shorter = Math.min(x.length, y.length);
  if (shorter < 4) return false;
  if (x.startsWith(y) || y.startsWith(x)) return true;
  const d = levenshtein(x, y);
  return d <= 1 || (shorter >= 7 && d <= 2);
}

// ---------------------------------------------------------------- the list

export type ReviewShift = {
  id: string;
  rosterName: string;
  localDate: string;
  siteId: string;
  siteName: string;
  role: string;
  staffId: string | null;
  staffName: string | null;
  start: string | null;
  end: string | null;
  note: string;
  /** Times the site's opening hours would give, if it has hours that day. */
  proposed: { start: string; end: string } | null;
};

export type NeedsReview = {
  missingTimes: ReviewShift[];
  unconfirmed: ReviewShift[];
  notes: ReviewShift[];
  similarNames: { a: { id: string; name: string; shifts: number }; b: { id: string; name: string; shifts: number }; role: string }[];
  placeholderSites: { id: string; name: string; shifts: number }[];
  siteNameQuestions: { existingId: string; existing: string; suggested: string }[];
  sitesWithoutHours: { id: string; name: string }[];
  total: number;
};

export async function getNeedsReview(actor: Actor): Promise<NeedsReview> {
  assert(can.viewNeedsReview(actor));
  await connectDb();
  const [sites, staff, rosters] = await Promise.all([
    Site.find({}).lean(),
    Staff.find({}, { name: 1, roles: 1, notSameAs: 1, active: 1 }).lean(),
    Roster.find({}, { name: 1 }).lean(),
  ]);
  const siteById = new Map(sites.map((s) => [String(s._id), s]));
  const staffById = new Map(staff.map((s) => [String(s._id), s]));
  const rosterById = new Map(rosters.map((r) => [String(r._id), r]));

  const shifts = await Shift.find({
    $or: [
      { status: "filled", start: null },
      { status: "unconfirmed" },
      { note: { $ne: "" }, noteReviewed: false },
    ],
  })
    .sort({ localDate: 1 })
    .lean();

  const toReview = (s: (typeof shifts)[number]): ReviewShift => {
    const site = siteById.get(String(s.siteId));
    const hours = site?.hours.find((h) => h.day === dayOfWeek(s.localDate));
    return {
      id: String(s._id),
      rosterName: rosterById.get(String(s.rosterId))?.name ?? "",
      localDate: s.localDate,
      siteId: String(s.siteId),
      siteName: site?.name ?? "(deleted site)",
      role: s.role,
      staffId: s.staffId ? String(s.staffId) : null,
      staffName: s.staffId ? (staffById.get(String(s.staffId))?.name ?? "(unknown)") : null,
      start: s.start ? utcToMelbourne(s.start).time : null,
      end: s.end ? utcToMelbourne(s.end).time : null,
      note: s.note ?? "",
      proposed: hours ? { start: hours.open, end: hours.close } : null,
    };
  };
  const all = shifts.map((s) => ({ raw: s, view: toReview(s) }));

  // Shift counts per person and site, for context.
  const counts = await Shift.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { staffId: { $ne: null } } },
    { $group: { _id: "$staffId", n: { $sum: 1 } } },
  ]);
  const shiftsByStaff = new Map(counts.map((c) => [String(c._id), c.n]));
  const siteCounts = await Shift.aggregate<{ _id: Types.ObjectId; n: number }>([{ $group: { _id: "$siteId", n: { $sum: 1 } } }]);
  const shiftsBySite = new Map(siteCounts.map((c) => [String(c._id), c.n]));

  const similarNames: NeedsReview["similarNames"] = [];
  const active = staff.filter((s) => s.active);
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      const sharedRole = (a.roles as string[]).find((r) => (b.roles as string[]).includes(r));
      if (!sharedRole || !namesLookAlike(a.name, b.name)) continue;
      const dismissed = a.notSameAs.some((x) => String(x) === String(b._id)) || b.notSameAs.some((x) => String(x) === String(a._id));
      if (dismissed) continue;
      similarNames.push({
        a: { id: String(a._id), name: a.name, shifts: shiftsByStaff.get(String(a._id)) ?? 0 },
        b: { id: String(b._id), name: b.name, shifts: shiftsByStaff.get(String(b._id)) ?? 0 },
        role: sharedRole,
      });
    }
  }

  const lowerNames = new Set(sites.map((s) => s.name.toLowerCase()));
  const siteNameQuestions = SITE_NAME_QUESTIONS.flatMap((q) => {
    const existing = sites.find((s) => s.name === q.existing);
    if (!existing || lowerNames.has(q.suggested.toLowerCase())) return [];
    return [{ existingId: String(existing._id), existing: q.existing, suggested: q.suggested }];
  });

  const result: NeedsReview = {
    missingTimes: all.filter((x) => x.raw.status === "filled" && !x.raw.start).map((x) => x.view),
    unconfirmed: all.filter((x) => x.raw.status === "unconfirmed").map((x) => x.view),
    notes: all.filter((x) => x.raw.note && !x.raw.noteReviewed).map((x) => x.view),
    similarNames,
    placeholderSites: sites
      .filter((s) => s.kind === "placeholder")
      .map((s) => ({ id: String(s._id), name: s.name, shifts: shiftsBySite.get(String(s._id)) ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })),
    siteNameQuestions,
    sitesWithoutHours: sites
      .filter((s) => s.kind === "clinic" && s.active && s.hours.length === 0)
      .map((s) => ({ id: String(s._id), name: s.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    total: 0,
  };
  result.total =
    result.missingTimes.length +
    result.unconfirmed.length +
    result.notes.length +
    result.similarNames.length +
    result.placeholderSites.length +
    result.siteNameQuestions.length +
    result.sitesWithoutHours.length;
  return result;
}

// ---------------------------------------------------------------- fixes

async function loadShiftInput(shiftId: string) {
  if (!Types.ObjectId.isValid(shiftId)) throw new NotFoundError("Shift");
  const s = await Shift.findById(shiftId).lean();
  if (!s) throw new NotFoundError("Shift");
  return {
    doc: s,
    input: {
      rosterId: String(s.rosterId),
      siteId: String(s.siteId),
      role: s.role,
      staffId: s.staffId ? String(s.staffId) : null,
      status: s.status,
      localDate: s.localDate,
      start: s.start ? utcToMelbourne(s.start).time : null,
      end: s.end ? utcToMelbourne(s.end).time : null,
      note: s.note ?? "",
    },
  };
}

/** Set times on one shift (with the usual double-booking checks). */
export async function setShiftTimes(actor: Actor, shiftId: string, start: string, end: string) {
  assert(can.editRoster(actor));
  await connectDb();
  const { input } = await loadShiftInput(shiftId);
  return saveShift(actor, { ...input, start, end }, shiftId);
}

/**
 * Fill in missing times from each site's opening hours, for the shifts the
 * admin ticked. Shifts whose site has no hours that day are skipped.
 */
export async function applySiteHours(actor: Actor, shiftIds: string[]) {
  assert(can.editRoster(actor));
  await connectDb();
  const applied: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const id of shiftIds) {
    try {
      const { doc, input } = await loadShiftInput(id);
      if (doc.start) {
        skipped.push({ id, reason: "Already has times" });
        continue;
      }
      const site = await Site.findById(doc.siteId).lean();
      const hours = site?.hours.find((h) => h.day === dayOfWeek(doc.localDate));
      if (!hours) {
        skipped.push({ id, reason: `${site?.name ?? "Site"} has no opening hours for that day` });
        continue;
      }
      shiftInstants(doc.localDate, hours.open, hours.close);
      await saveShift(actor, { ...input, start: hours.open, end: hours.close }, id);
      applied.push(id);
    } catch (err) {
      skipped.push({ id, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return { applied, skipped };
}

/** Decide an "unconfirmed" position: assign someone, mark unfilled, or closed. */
export async function resolveUnconfirmed(
  actor: Actor,
  shiftId: string,
  decision: { status: "filled" | "unfilled" | "closed"; staffId?: string | null },
) {
  assert(can.editRoster(actor));
  await connectDb();
  const { input } = await loadShiftInput(shiftId);
  return saveShift(
    actor,
    { ...input, status: decision.status, staffId: decision.status === "filled" ? (decision.staffId ?? null) : null },
    shiftId,
  );
}

export async function markNoteReviewed(actor: Actor, shiftId: string) {
  assert(can.editRoster(actor));
  if (!Types.ObjectId.isValid(shiftId)) throw new NotFoundError("Shift");
  await connectDb();
  return withTransaction(async (session) => {
    const before = await Shift.findById(shiftId).session(session).lean();
    if (!before) throw new NotFoundError("Shift");
    await Shift.updateOne({ _id: before._id }, { $set: { noteReviewed: true } }, { session });
    await audit(actor, { action: "review-note", entity: "shift", entityId: before._id, summary: `Note reviewed: "${before.note}"` }, session);
  });
}

/** Two similar names are different people: stop asking. */
export async function markDifferentPeople(actor: Actor, aId: string, bId: string) {
  assert(can.writeStaff(actor));
  if (!Types.ObjectId.isValid(aId) || !Types.ObjectId.isValid(bId)) throw new NotFoundError("Staff member");
  await connectDb();
  return withTransaction(async (session) => {
    const a = await Staff.findById(aId).session(session).lean();
    const b = await Staff.findById(bId).session(session).lean();
    if (!a || !b) throw new NotFoundError("Staff member");
    await Staff.updateOne({ _id: a._id }, { $addToSet: { notSameAs: b._id } }, { session });
    await Staff.updateOne({ _id: b._id }, { $addToSet: { notSameAs: a._id } }, { session });
    await audit(actor, { action: "different-people", entity: "staff", entityId: a._id, summary: `${a.name} and ${b.name} are different people` }, session);
  });
}

/**
 * Two names are the same person: move every shift from `dropId` to `keepId`
 * (each move re-checked for double bookings) and retire the duplicate.
 */
export async function mergePeople(actor: Actor, keepId: string, dropId: string) {
  assert(can.writeStaff(actor));
  if (keepId === dropId) throw new UserError("Choose two different people.");
  if (!Types.ObjectId.isValid(keepId) || !Types.ObjectId.isValid(dropId)) throw new NotFoundError("Staff member");
  await connectDb();
  return withTransaction(async (session) => {
    const keep = await Staff.findById(keepId).session(session).lean();
    const drop = await Staff.findById(dropId).session(session).lean();
    if (!keep || !drop) throw new NotFoundError("Staff member");
    await lockStaffForBooking(keep._id, session);
    const shifts = await Shift.find({ staffId: drop._id }).session(session).lean();
    for (const s of shifts) {
      await assertNoDoubleBooking(session, { _id: s._id, rosterId: s.rosterId, staffId: keep._id, localDate: s.localDate, start: s.start ?? null, end: s.end ?? null });
      await Shift.updateOne({ _id: s._id }, { $set: { staffId: keep._id } }, { session });
    }
    for (const r of new Set(shifts.map((s) => String(s.rosterId)))) {
      await markRosterEdited(session, r, shifts.filter((s) => String(s.rosterId) === r).map((s) => s._id));
    }

    // Migrate related records so nothing is orphaned when merging duplicates.
    await LeaveRequest.updateMany({ staffId: drop._id }, { $set: { staffId: keep._id } }, { session });
    await SwapRequest.updateMany({ requesterId: drop._id }, { $set: { requesterId: keep._id } }, { session });
    await SwapRequest.updateMany({ targetStaffId: drop._id }, { $set: { targetStaffId: keep._id } }, { session });
    await EmailLog.updateMany({ staffId: drop._id }, { $set: { staffId: keep._id } }, { session });

    const dropAvail = await Availability.find({ staffId: drop._id }).session(session).lean();
    for (const a of dropAvail) {
      const keepHasWeek = await Availability.exists({ staffId: keep._id, weekStart: a.weekStart }).session(session);
      if (!keepHasWeek) {
        await Availability.updateOne({ _id: a._id }, { $set: { staffId: keep._id } }, { session });
      }
    }

    const keepHasOnboarding = await StaffOnboarding.exists({ staffId: keep._id }).session(session);
    if (!keepHasOnboarding) {
      await StaffOnboarding.updateMany({ staffId: drop._id }, { $set: { staffId: keep._id } }, { session });
    }

    await Staff.updateOne(
      { _id: keep._id },
      { $addToSet: { siteIds: { $each: drop.siteIds }, roles: { $each: drop.roles } } },
      { session },
    );

    const remainingRefs =
      (await StaffOnboarding.countDocuments({ staffId: drop._id }).session(session)) +
      (await LeaveRequest.countDocuments({ staffId: drop._id }).session(session)) +
      (await SwapRequest.countDocuments({ $or: [{ requesterId: drop._id }, { targetStaffId: drop._id }] }).session(session)) +
      (await Availability.countDocuments({ staffId: drop._id }).session(session));

    if (drop.placeholderContact && remainingRefs === 0) {
      await Staff.deleteOne({ _id: drop._id }, { session });
    } else {
      await Staff.updateOne({ _id: drop._id }, { $set: { active: false }, $addToSet: { notSameAs: keep._id } }, { session });
    }
    await audit(
      actor,
      { action: "merge", entity: "staff", entityId: keep._id, summary: `Merged ${drop.name} into ${keep.name} (${shifts.length} shifts moved)`, before: drop },
      session,
    );
    return { moved: shifts.length };
  });
}

/** Answer a "is this the same site?" question. */
export async function answerSiteQuestion(actor: Actor, existingId: string, suggested: string, same: boolean) {
  assert(can.writeSites(actor));
  if (!Types.ObjectId.isValid(existingId)) throw new NotFoundError("Site");
  await connectDb();
  const q = SITE_NAME_QUESTIONS.find((x) => x.suggested === suggested);
  if (!q) throw new UserError("Unknown question.");
  const hours = SUPPLIED_SITE_HOURS[suggested] ? hoursArray(SUPPLIED_SITE_HOURS[suggested]) : [];
  return withTransaction(async (session) => {
    const existing = await Site.findById(existingId).session(session).lean();
    if (!existing) throw new NotFoundError("Site");
    if (same) {
      await Site.updateOne(
        { _id: existing._id },
        { $set: { name: suggested, ...(existing.hours.length ? {} : { hours }) } },
        { session, runValidators: true },
      );
      await audit(actor, { action: "rename", entity: "site", entityId: existing._id, summary: `${existing.name} is ${suggested}: renamed` }, session);
    } else {
      const [doc] = await Site.create([{ name: suggested, kind: "clinic", hours }], { session });
      await audit(actor, { action: "create", entity: "site", entityId: doc._id, summary: `${suggested} added as a separate site from ${existing.name}` }, session);
    }
  });
}
