import { Types } from "mongoose";
import { z } from "zod";
import { JOB_ROLES, SITE_KINDS } from "../constants";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { Shift, Site, Staff } from "../models";
import { assert, can, isAdmin, type Actor } from "../permissions";
import { isHHMM, type DayNumber } from "../time";
import { audit } from "./audit";
import { markRosterEdited } from "./roster-state";

const hhmm = z.string().refine(isHHMM, "Use HH:mm");

export const siteInput = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    kind: z.enum(SITE_KINDS).default("clinic"),
    address: z.string().trim().max(300).default(""),
    hours: z.array(z.object({ day: z.number().int().min(1).max(7), open: hhmm, close: hhmm })).default([]),
    requirements: z
      .array(z.object({ day: z.number().int().min(1).max(7), role: z.enum(JOB_ROLES), count: z.number().int().min(0).max(20) }))
      .default([]),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const days = new Set<number>();
    for (const h of v.hours) {
      if (days.has(h.day)) ctx.addIssue({ code: "custom", path: ["hours"], message: "A day is listed twice" });
      days.add(h.day);
      if (h.close <= h.open) ctx.addIssue({ code: "custom", path: ["hours"], message: "Closing time must be after opening time" });
    }
  })
  // Requirements of 0 are noise; drop them.
  .transform((v) => ({ ...v, requirements: v.requirements.filter((r) => r.count > 0) }));
export type SiteInput = z.input<typeof siteInput>;

export type SiteView = {
  id: string;
  name: string;
  kind: "clinic" | "placeholder";
  address: string;
  hours: { day: DayNumber; open: string; close: string }[];
  requirements: { day: DayNumber; role: string; count: number }[];
  active: boolean;
};

function toView(d: {
  _id: unknown;
  name: string;
  kind?: string | null;
  address?: string | null;
  hours?: { day: number; open: string; close: string }[];
  requirements?: { day: number; role: string; count: number }[];
  active?: boolean | null;
}): SiteView {
  return {
    id: String(d._id),
    name: d.name,
    kind: (d.kind ?? "clinic") as SiteView["kind"],
    address: d.address ?? "",
    hours: (d.hours ?? [])
      .map((h) => ({ day: h.day as DayNumber, open: h.open, close: h.close }))
      .sort((a, b) => a.day - b.day),
    requirements: (d.requirements ?? []).map((r) => ({ day: r.day as DayNumber, role: r.role, count: r.count })),
    active: d.active ?? true,
  };
}

export async function listSites(actor: Actor, opts: { includeInactive?: boolean } = {}): Promise<SiteView[]> {
  assert(can.readSites(actor));
  await connectDb();
  const filter = opts.includeInactive && isAdmin(actor) ? {} : { active: true };
  const docs = await Site.find(filter).collation({ locale: "en" }).sort({ kind: 1, name: 1 }).lean();
  return docs.map(toView);
}

export async function getSite(actor: Actor, id: string): Promise<SiteView> {
  assert(can.readSites(actor));
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Site");
  await connectDb();
  const doc = await Site.findById(id).lean();
  if (!doc) throw new NotFoundError("Site");
  return toView(doc);
}

export async function createSite(actor: Actor, input: SiteInput) {
  assert(can.writeSites(actor));
  const data = siteInput.parse(input);
  return withTransaction(async (session) => {
    const [doc] = await Site.create([data], { session });
    await audit(actor, { action: "create", entity: "site", entityId: doc._id, summary: `Added site ${doc.name}`, after: doc }, session);
    return String(doc._id);
  });
}

export async function updateSite(actor: Actor, id: string, input: SiteInput) {
  assert(can.writeSites(actor));
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Site");
  const data = siteInput.parse(input);
  return withTransaction(async (session) => {
    const before = await Site.findById(id).session(session).lean();
    if (!before) throw new NotFoundError("Site");
    const after = await Site.findByIdAndUpdate(id, { $set: data }, { returnDocument: "after", runValidators: true, session }).lean();
    await audit(actor, { action: "update", entity: "site", entityId: before._id, summary: `Edited site ${data.name}`, before, after }, session);
    return id;
  });
}

/** Rename a placeholder (e.g. "Reception Location 3") into a real site. */
export async function renamePlaceholder(actor: Actor, id: string, newName: string, address = "") {
  assert(can.writeSites(actor));
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Site");
  const name = newName.trim();
  if (!name) throw new UserError("Enter the new site name.");
  return withTransaction(async (session) => {
    const before = await Site.findById(id).session(session).lean();
    if (!before) throw new NotFoundError("Site");
    if (before.kind !== "placeholder") throw new UserError("Only placeholder locations can be renamed here.");
    const after = await Site.findByIdAndUpdate(
      id,
      { $set: { name, kind: "clinic", ...(address.trim() ? { address: address.trim() } : {}) } },
      { returnDocument: "after", runValidators: true, session },
    ).lean();
    await audit(actor, { action: "rename", entity: "site", entityId: before._id, summary: `Renamed ${before.name} to ${name}`, before, after }, session);
    return id;
  });
}

/**
 * Merge one site into another: every shift and staff link moves across and
 * the old site is removed. Used for placeholder reception locations.
 */
export async function mergeSite(actor: Actor, fromId: string, intoId: string) {
  assert(can.writeSites(actor));
  if (!Types.ObjectId.isValid(fromId) || !Types.ObjectId.isValid(intoId)) throw new NotFoundError("Site");
  if (fromId === intoId) throw new UserError("Choose a different site to merge into.");
  return withTransaction(async (session) => {
    const from = await Site.findById(fromId).session(session).lean();
    const into = await Site.findById(intoId).session(session).lean();
    if (!from || !into) throw new NotFoundError("Site");
    const published = await Shift.countDocuments({ siteId: from._id, "google.eventId": { $type: "string" } }).session(session);
    if (published > 0) {
      throw new UserError(`${from.name} has shifts already in Google Calendar. Cancel or move them first.`);
    }
    const affected = await Shift.distinct("rosterId", { siteId: from._id }).session(session);
    const movedIds = (await Shift.find({ siteId: from._id }, { _id: 1 }).session(session).lean()).map((x) => x._id);
    const moved = await Shift.updateMany({ siteId: from._id }, { $set: { siteId: into._id } }, { session });
    for (const r of affected) await markRosterEdited(session, r, movedIds);
    await Staff.updateMany({ siteIds: from._id }, { $addToSet: { siteIds: into._id } }, { session });
    await Staff.updateMany({ siteIds: from._id }, { $pull: { siteIds: from._id } }, { session });
    await Staff.updateMany({ managedSiteIds: from._id }, { $addToSet: { managedSiteIds: into._id } }, { session });
    await Staff.updateMany({ managedSiteIds: from._id }, { $pull: { managedSiteIds: from._id } }, { session });
    await Site.deleteOne({ _id: from._id }, { session });
    await audit(
      actor,
      {
        action: "merge",
        entity: "site",
        entityId: into._id,
        summary: `Merged ${from.name} into ${into.name} (${moved.modifiedCount} shifts moved)`,
        before: from,
      },
      session,
    );
    return { moved: moved.modifiedCount };
  });
}

/**
 * Remove a placeholder reception location along with its shifts and staff links.
 * Real clinics cannot be deleted this way.
 */
export async function deletePlaceholder(actor: Actor, id: string) {
  assert(can.writeSites(actor));
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Site");
  return withTransaction(async (session) => {
    const before = await Site.findById(id).session(session).lean();
    if (!before) throw new NotFoundError("Site");
    if (before.kind !== "placeholder") throw new UserError("Only placeholder locations can be deleted here.");
    const published = await Shift.countDocuments({ siteId: before._id, "google.eventId": { $type: "string" } }).session(session);
    if (published > 0) {
      throw new UserError(`${before.name} has shifts already in Google Calendar. Cancel or move them first.`);
    }
    const affected = await Shift.distinct("rosterId", { siteId: before._id }).session(session);
    const removedShifts = await Shift.deleteMany({ siteId: before._id }, { session });
    for (const r of affected) await markRosterEdited(session, r);
    await Staff.updateMany({ siteIds: before._id }, { $pull: { siteIds: before._id } }, { session });
    await Staff.updateMany({ managedSiteIds: before._id }, { $pull: { managedSiteIds: before._id } }, { session });
    await Site.deleteOne({ _id: before._id }, { session });
    await audit(
      actor,
      {
        action: "delete",
        entity: "site",
        entityId: before._id,
        summary: `Deleted placeholder ${before.name} (${removedShifts.deletedCount} shifts removed)`,
        before,
      },
      session,
    );
    return { removedShifts: removedShifts.deletedCount };
  });
}

/** Opening hours for a site on a weekday, or null when closed / unknown. */
export function hoursFor(site: Pick<SiteView, "hours">, day: DayNumber) {
  return site.hours.find((h) => h.day === day) ?? null;
}
