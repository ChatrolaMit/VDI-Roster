import { Types } from "mongoose";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { Roster, RosterVersion, Shift, Site, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { formatDate, utcToMelbourne } from "../time";
import { audit } from "./audit";
import { runRosterChecks, type CheckResult } from "./checks";
import { lockStaffForBooking } from "./shifts";

/**
 * Roster workflow: draft → checked → approved → published.
 *
 * - "Check" runs every rule; it only moves to "checked" with no blockers.
 * - "Approve" re-runs the checks; only a checked roster can be approved.
 * - "Publish" locks every rostered person, re-runs the checks INSIDE the
 *   transaction (so a second admin cannot sneak in a double booking), requires
 *   every warning to be acknowledged, then writes a read-only RosterVersion.
 * - Editing a checked/approved roster sends it back to draft (markRosterEdited).
 * - Editing a published roster flags "unpublished changes"; publishing again
 *   creates the next version.
 */

function oid(id: string, what: string) {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError(what);
  return new Types.ObjectId(id);
}

export async function checkRoster(actor: Actor, rosterId: string): Promise<CheckResult & { status: string }> {
  assert(can.editRoster(actor));
  const id = oid(rosterId, "Roster");
  await connectDb();
  return withTransaction(async (session) => {
    const roster = await Roster.findById(id).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");
    const result = await runRosterChecks(actor, rosterId, { session });
    let status: string = roster.status;
    if (roster.status === "draft" && result.blockers.length === 0) {
      await Roster.updateOne(
        { _id: id },
        { $set: { status: "checked", checkedAt: new Date(), checkedBy: actor.staffId } },
        { session },
      );
      status = "checked";
      await audit(actor, { action: "check", entity: "roster", entityId: id, summary: `Checked ${roster.name}: ${result.warnings.length} warning(s)` }, session);
    }
    return { ...result, status };
  });
}

export async function approveRoster(actor: Actor, rosterId: string) {
  assert(can.editRoster(actor));
  const id = oid(rosterId, "Roster");
  await connectDb();
  return withTransaction(async (session) => {
    const roster = await Roster.findById(id).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");
    if (roster.status !== "checked") {
      throw new UserError(roster.status === "draft" ? "Run the checks before approving." : `This roster is already ${roster.status}.`);
    }
    const result = await runRosterChecks(actor, rosterId, { session });
    if (result.blockers.length) {
      throw new UserError(`Cannot approve: ${result.blockers.length} problem(s) must be fixed first. Run the checks again.`);
    }
    await Roster.updateOne({ _id: id }, { $set: { status: "approved", approvedAt: new Date(), approvedBy: actor.staffId } }, { session });
    await audit(actor, { action: "approve", entity: "roster", entityId: id, summary: `Approved ${roster.name}` }, session);
  });
}

/** Send a checked/approved roster back to draft (no effect on published rosters). */
export async function returnToDraft(actor: Actor, rosterId: string) {
  assert(can.editRoster(actor));
  const id = oid(rosterId, "Roster");
  await connectDb();
  return withTransaction(async (session) => {
    const roster = await Roster.findById(id).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");
    if (roster.status === "published") throw new UserError("A published roster stays published. Edit it and publish the changes.");
    await Roster.updateOne(
      { _id: id },
      { $set: { status: "draft", checkedAt: null, checkedBy: null, approvedAt: null, approvedBy: null } },
      { session },
    );
    await audit(actor, { action: "update", entity: "roster", entityId: id, summary: `Returned ${roster.name} to draft` }, session);
  });
}

export type PublishResult = { version: number; shifts: number; warnings: number };

/**
 * Publish an approved roster, or publish the changes made to a published one.
 * `acknowledgedWarnings` must list the `code|message` key of every current warning.
 */
export async function publishRoster(
  actor: Actor,
  rosterId: string,
  opts: { acknowledgedWarnings?: string[]; now?: Date } = {},
): Promise<PublishResult> {
  assert(can.editRoster(actor));
  const id = oid(rosterId, "Roster");
  await connectDb();
  return withTransaction(async (session) => {
    const roster = await Roster.findById(id).session(session).lean();
    if (!roster) throw new NotFoundError("Roster");
    const republish = roster.status === "published";
    if (republish && !roster.hasUnpublishedChanges) throw new UserError("Nothing has changed since this roster was published.");
    if (!republish && roster.status !== "approved") {
      throw new UserError("Only an approved roster can be published. Check it, then approve it.");
    }

    // Lock everyone rostered, so concurrent bookings of the same people wait or fail.
    const people = await Shift.distinct("staffId", { rosterId: id, staffId: { $ne: null } }).session(session);
    for (const staffId of people) await lockStaffForBooking(String(staffId), session);

    const result = await runRosterChecks(actor, rosterId, { session, now: opts.now });
    if (result.blockers.length) {
      throw new UserError(
        `Cannot publish: ${result.blockers.length} problem(s) found. ${result.blockers
          .slice(0, 3)
          .map((b) => b.message)
          .join(" ")}`,
      );
    }
    const acked = new Set(opts.acknowledgedWarnings ?? []);
    const missing = result.warnings.filter((w) => !acked.has(warningKey(w)));
    if (missing.length) {
      throw new UserError(`Please confirm ${missing.length} warning(s) before publishing.`);
    }

    const shifts = await Shift.find({ rosterId: id }).sort({ localDate: 1, siteId: 1, role: 1 }).session(session).lean();
    const sites = await Site.find({ _id: { $in: [...new Set(shifts.map((s) => String(s.siteId)))] } }, { name: 1, address: 1 })
      .session(session)
      .lean();
    const staff = await Staff.find({ _id: { $in: people } }, { name: 1 }).session(session).lean();
    const siteById = new Map(sites.map((s) => [String(s._id), s]));
    const nameById = new Map(staff.map((p) => [String(p._id), p.name]));

    const version = (roster.publishedVersion ?? 0) + 1;
    const publishedAt = opts.now ?? new Date();
    await RosterVersion.create(
      [
        {
          rosterId: id,
          version,
          publishedAt,
          publishedBy: actor.staffId,
          publishedByName: actor.name,
          roster: { name: roster.name, startDate: roster.startDate, weeks: roster.weeks },
          acknowledgedWarnings: result.warnings.map((w) => w.message),
          shifts: shifts.map((s) => ({
            shiftId: s._id,
            localDate: s.localDate,
            siteId: s.siteId,
            siteName: siteById.get(String(s.siteId))?.name ?? "",
            siteAddress: siteById.get(String(s.siteId))?.address ?? "",
            role: s.role,
            staffId: s.staffId ?? null,
            staffName: s.staffId ? (nameById.get(String(s.staffId)) ?? "") : "",
            status: s.status,
            startLocal: s.start ? utcToMelbourne(s.start).time : "",
            endLocal: s.end ? utcToMelbourne(s.end).time : "",
            start: s.start ?? null,
            end: s.end ?? null,
            note: s.note ?? "",
          })),
        },
      ],
      { session },
    );
    await Roster.updateOne(
      { _id: id },
      { $set: { status: "published", publishedAt, publishedVersion: version, hasUnpublishedChanges: false } },
      { session },
    );
    await audit(
      actor,
      {
        action: "publish",
        entity: "roster",
        entityId: id,
        summary: `Published ${roster.name} (week of ${formatDate(roster.startDate)}) as version ${version}${
          result.warnings.length ? ` with ${result.warnings.length} acknowledged warning(s)` : ""
        }`,
      },
      session,
    );
    return { version, shifts: shifts.length, warnings: result.warnings.length };
  });
}

export function warningKey(w: { code: string; message: string }) {
  return `${w.code}|${w.message}`;
}
