import { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { JOB_ROLES, SHIFT_STATUSES } from "../constants";
import { withTransaction } from "../db";
import { ConflictError, NotFoundError, UserError } from "../errors";
import { Roster, Shift, Site, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { addDays, formatDate, isHHMM, isIsoDate, shiftInstants, utcToMelbourne } from "../time";
import { audit } from "./audit";
import { markRosterEdited } from "./roster-state";

const objectId = z.string().refine((v) => Types.ObjectId.isValid(v), "Invalid id");

export const shiftInput = z
  .object({
    rosterId: objectId,
    siteId: objectId,
    role: z.enum(JOB_ROLES),
    staffId: objectId.nullable().default(null),
    status: z.enum(SHIFT_STATUSES),
    localDate: z.string().refine(isIsoDate, "Invalid date"),
    start: z.string().refine(isHHMM, "Use HH:mm").nullable().default(null),
    end: z.string().refine(isHHMM, "Use HH:mm").nullable().default(null),
    note: z.string().trim().max(500).default(""),
  })
  .superRefine((v, ctx) => {
    if (v.status === "filled" && !v.staffId) {
      ctx.addIssue({ code: "custom", path: ["staffId"], message: "Choose who is working this shift" });
    }
    if (v.status !== "filled" && v.staffId) {
      ctx.addIssue({ code: "custom", path: ["status"], message: "Only filled shifts can have a person" });
    }
    if ((v.start == null) !== (v.end == null)) {
      ctx.addIssue({ code: "custom", path: ["end"], message: "Enter both start and end times, or neither" });
    }
  });
export type ShiftInput = z.input<typeof shiftInput>;

type ClashCandidate = {
  _id: Types.ObjectId;
  start: Date | null;
  end: Date | null;
  siteId: Types.ObjectId;
};

/** Two shifts overlap if either has unknown times or their intervals intersect. */
export function overlaps(
  a: { start: Date | null; end: Date | null },
  b: { start: Date | null; end: Date | null },
): boolean {
  if (!a.start || !a.end || !b.start || !b.end) return true;
  return a.start < b.end && b.start < a.end;
}

/**
 * Lock a person for booking inside the current transaction. Writing to the
 * staff document means two transactions booking the same person conflict;
 * MongoDB aborts one and the driver retries it, by which time the first
 * booking is visible to its clash check.
 */
export async function lockStaffForBooking(staffId: string | Types.ObjectId, session: ClientSession) {
  const res = await Staff.updateOne({ _id: staffId }, { $inc: { bookingVersion: 1 } }, { session });
  if (res.matchedCount === 0) throw new UserError("That staff member no longer exists.");
}

/**
 * Throws ConflictError if the person already has an overlapping filled shift
 * on the same Melbourne date, in the same roster or in any published roster.
 * Must run inside the transaction, after lockStaffForBooking.
 */
export async function assertNoDoubleBooking(
  session: ClientSession,
  shift: {
    _id?: Types.ObjectId | string | null;
    rosterId: Types.ObjectId | string;
    staffId: Types.ObjectId | string;
    localDate: string;
    start: Date | null;
    end: Date | null;
  },
) {
  const published = await Roster.find({ status: "published" }, { _id: 1 }).session(session).lean();
  const rosterIds = [new Types.ObjectId(String(shift.rosterId)), ...published.map((r) => r._id)];
  const others = await Shift.find(
    {
      staffId: shift.staffId,
      localDate: shift.localDate,
      status: "filled",
      rosterId: { $in: rosterIds },
      ...(shift._id ? { _id: { $ne: shift._id } } : {}),
    },
    { start: 1, end: 1, siteId: 1 },
  )
    .session(session)
    .lean<ClashCandidate[]>();
  const clash = others.find((o) => overlaps(o, shift));
  if (clash) {
    const person = await Staff.findById(shift.staffId, { name: 1 }).session(session).lean();
    const site = await Site.findById(clash.siteId, { name: 1 }).session(session).lean();
    const when = clash.start && clash.end
      ? `${utcToMelbourne(clash.start).time}–${utcToMelbourne(clash.end).time}`
      : "(times not set)";
    throw new ConflictError(
      `${person?.name ?? "This person"} is already rostered at ${site?.name ?? "another site"} on ${formatDate(shift.localDate)} ${when}.`,
    );
  }
}

/** Create or update a shift, safely. Returns the shift id. */
export async function saveShift(actor: Actor, input: ShiftInput, shiftId?: string) {
  assert(can.editRoster(actor));
  const data = shiftInput.parse(input);
  const times = data.start && data.end ? shiftInstants(data.localDate, data.start, data.end) : { start: null, end: null };

  return withTransaction(async (session) => {
    const roster = await Roster.findById(data.rosterId).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");
    if (data.localDate < roster.startDate || data.localDate > addDays(roster.startDate, (roster.weeks ?? 1) * 7 - 1)) {
      throw new UserError("Shift date must be within the roster's dates.");
    }
    const site = await Site.findById(data.siteId).session(session).lean();
    if (!site) throw new NotFoundError("Site");

    const before = shiftId ? await Shift.findById(shiftId).session(session).lean() : null;
    if (shiftId && !before) throw new NotFoundError("Shift");
    if (site.active === false && (!before || String(before.siteId) !== data.siteId)) {
      throw new UserError(`${site.name} is inactive. Reactivate it on Sites before scheduling shifts there.`);
    }

    if (data.staffId) {
      await lockStaffForBooking(data.staffId, session);
      await assertNoDoubleBooking(session, {
        _id: shiftId ?? null,
        rosterId: data.rosterId,
        staffId: data.staffId,
        localDate: data.localDate,
        ...times,
      });
    }

    const noteReviewed = before ? (before.note === data.note ? before.noteReviewed : true) : true;
    const doc = { ...data, ...times, noteReviewed };
    let id: string;
    if (before) {
      await Shift.updateOne({ _id: before._id }, { $set: doc }, { session, runValidators: true });
      id = String(before._id);
    } else {
      const [created] = await Shift.create([doc], { session });
      id = String(created._id);
    }
    await markRosterEdited(session, data.rosterId, [id]);
    if (before && String(before.rosterId) !== data.rosterId) await markRosterEdited(session, before.rosterId);
    const after = await Shift.findById(id).session(session).lean();
    await audit(
      actor,
      { action: before ? "update" : "create", entity: "shift", entityId: id, summary: `${site.name} ${data.role} ${formatDate(data.localDate)}`, before, after },
      session,
    );
    return id;
  });
}
