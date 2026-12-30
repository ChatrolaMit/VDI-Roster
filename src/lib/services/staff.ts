import Papa from "papaparse";
import { Types } from "mongoose";
import { z } from "zod";
import { ACCESS_LEVELS, EMPLOYMENT_TYPES, JOB_ROLES } from "../constants";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { validateStaffImageDataUrl } from "../image";
import { Site, Staff } from "../models";
import {
  assert,
  can,
  isAdmin,
  isSiteManager,
  viewStaff,
  viewStaffFull,
  type Actor,
  type StaffFullView,
  type StaffView,
} from "../permissions";
import { isHHMM, parseAnyDate } from "../time";
import { audit } from "./audit";

const objectId = z.string().refine((v) => Types.ObjectId.isValid(v), "Invalid id");
const optionalDate = z
  .string()
  .trim()
  .optional()
  .default("")
  .transform((v, ctx) => {
    if (!v) return null;
    try {
      return parseAnyDate(v);
    } catch {
      ctx.addIssue({ code: "custom", message: "Use DD/MM/YYYY" });
      return z.NEVER;
    }
  });

export const staffInput = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email"),
    phone: z.string().trim().max(40).default(""),
    image: z
      .string()
      .optional()
      .default("")
      .transform((v) => validateStaffImageDataUrl(v)),
    roles: z.array(z.enum(JOB_ROLES)).min(1, "Pick at least one role"),
    access: z.enum(ACCESS_LEVELS).default("staff"),
    managedSiteIds: z.array(objectId).default([]),
    siteIds: z.array(objectId).default([]),
    usualDays: z
      .array(
        z.object({
          day: z.number().int().min(1).max(7),
          start: z.string().refine(isHHMM, "Use HH:mm"),
          end: z.string().refine(isHHMM, "Use HH:mm"),
        }),
      )
      .default([]),
    employmentType: z.enum(EMPLOYMENT_TYPES).nullable().default(null),
    registrationNumber: z.string().trim().max(40).default(""),
    registrationExpiry: optionalDate,
    active: z.boolean().default(true),
    placeholderContact: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    for (const d of v.usualDays) {
      if (d.end <= d.start) ctx.addIssue({ code: "custom", path: ["usualDays"], message: "End must be after start" });
    }
  })
  // Only site managers manage sites.
  .transform((v) => (v.access === "site_manager" ? v : { ...v, managedSiteIds: [] }));
export type StaffInput = z.input<typeof staffInput>;

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function listStaff(
  actor: Actor,
  opts: { q?: string; includeInactive?: boolean; role?: string } = {},
): Promise<StaffView[]> {
  assert(can.listStaff(actor));
  await connectDb();
  const filter: Record<string, unknown> = {};
  if (!opts.includeInactive || !isAdmin(actor)) filter.active = true;
  if (opts.role) filter.roles = opts.role;
  if (opts.q?.trim()) {
    const rx = new RegExp(escapeRegex(opts.q.trim()), "i");
    filter.$or = isAdmin(actor) ? [{ name: rx }, { email: rx }, { phone: rx }] : [{ name: rx }];
  }
  if (isSiteManager(actor)) {
    // Site managers only see people who work at the sites they manage.
    filter.siteIds = { $in: actor.managedSiteIds.map((id) => new Types.ObjectId(id)) };
  }
  const docs = await Staff.find(filter).sort({ name: 1 }).lean();
  return docs.map((d) => viewStaff(actor, d));
}

export async function getStaff(actor: Actor, id: string): Promise<StaffView> {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Staff member");
  assert(can.readOwnStaffRecord(actor, id));
  await connectDb();
  const doc = await Staff.findById(id).lean();
  if (!doc) throw new NotFoundError("Staff member");
  return viewStaff(actor, doc);
}

export async function getStaffFull(actor: Actor, id: string): Promise<StaffFullView> {
  assert(can.readFullStaffRecord(actor));
  await connectDb();
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Staff member");
  const doc = await Staff.findById(id).lean();
  if (!doc) throw new NotFoundError("Staff member");
  return viewStaffFull(actor, doc);
}

async function checkSitesExist(ids: string[]) {
  if (ids.length === 0) return;
  const found = await Site.countDocuments({ _id: { $in: ids } });
  if (found !== new Set(ids).size) throw new UserError("One of the chosen sites no longer exists.");
}

export async function createStaff(actor: Actor, input: StaffInput) {
  assert(can.writeStaff(actor));
  const data = staffInput.parse(input);
  await connectDb();
  await checkSitesExist([...data.siteIds, ...data.managedSiteIds]);
  return withTransaction(async (session) => {
    const [doc] = await Staff.create([data], { session });
    await audit(actor, { action: "create", entity: "staff", entityId: doc._id, summary: `Added ${doc.name}`, after: doc }, session);
    return String(doc._id);
  });
}

export async function updateStaff(actor: Actor, id: string, input: StaffInput) {
  assert(can.writeStaff(actor));
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Staff member");
  const data = staffInput.parse(input);
  await connectDb();
  await checkSitesExist([...data.siteIds, ...data.managedSiteIds]);
  return withTransaction(async (session) => {
    const before = await Staff.findById(id).session(session).lean();
    if (!before) throw new NotFoundError("Staff member");
    if (String(before._id) === actor.staffId && data.access !== "admin") {
      throw new UserError("You cannot remove your own admin access.");
    }
    if (String(before._id) === actor.staffId && !data.active) {
      throw new UserError("You cannot deactivate yourself.");
    }
    const after = await Staff.findByIdAndUpdate(id, { $set: data }, { returnDocument: "after", runValidators: true, session }).lean();
    await audit(actor, { action: "update", entity: "staff", entityId: before._id, summary: `Edited ${data.name}`, before, after }, session);
    return String(before._id);
  });
}

const rolesInput = z.array(z.enum(JOB_ROLES)).min(1, "Pick at least one role");

/** Admin only: quickly update a staff member's assigned role(s) from the staff list. */
export async function updateStaffRoles(actor: Actor, id: string, rawRoles: string[]): Promise<string[]> {
  assert(can.writeStaff(actor));
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Staff member");
  const roles = [...new Set(rolesInput.parse(rawRoles))];
  await connectDb();
  return withTransaction(async (session) => {
    const before = await Staff.findById(id).session(session).lean();
    if (!before) throw new NotFoundError("Staff member");
    const after = await Staff.findByIdAndUpdate(
      id,
      { $set: { roles } },
      { returnDocument: "after", runValidators: true, session },
    ).lean();
    await audit(
      actor,
      {
        action: "update-roles",
        entity: "staff",
        entityId: before._id,
        summary: `Updated roles for ${before.name}: ${roles.join(", ")}`,
        before: { roles: before.roles },
        after: { roles: after?.roles ?? roles },
      },
      session,
    );
    return [...(after?.roles ?? roles)];
  });
}

// ---------------------------------------------------------------- CSV import

export const STAFF_CSV_COLUMNS = [
  "name",
  "email",
  "phone",
  "roles",
  "sites",
  "employment_type",
  "registration_expiry",
  "active",
  "access",
] as const;

export type StaffImportRow = {
  line: number;
  name: string;
  email: string;
  action: "create" | "update" | "error";
  error?: string;
};

const EMPLOYMENT_ALIASES: Record<string, (typeof EMPLOYMENT_TYPES)[number]> = {
  "full time": "full_time",
  "full-time": "full_time",
  full_time: "full_time",
  ft: "full_time",
  "part time": "part_time",
  "part-time": "part_time",
  part_time: "part_time",
  pt: "part_time",
  casual: "casual",
  contractor: "contractor",
};

function splitList(v: string | undefined) {
  return (v ?? "")
    .split(/[;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Import staff from CSV. Rows are matched to existing staff by email only
 * (never by similar names). With commit=false nothing is written and the
 * returned rows show what would happen.
 */
export async function importStaffCsv(actor: Actor, csvText: string, commit: boolean) {
  assert(can.importData(actor));
  await connectDb();
  const parsed = Papa.parse<Record<string, string>>(csvText.trim(), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, "_"),
  });
  const missing = ["name", "email", "roles"].filter((c) => !parsed.meta.fields?.includes(c));
  if (missing.length) throw new UserError(`The CSV is missing column(s): ${missing.join(", ")}`);

  const sites = await Site.find({}, { name: 1 }).lean();
  const siteByName = new Map(sites.map((s) => [s.name.toLowerCase(), String(s._id)]));
  const seenEmails = new Set<string>();
  const rows: StaffImportRow[] = [];
  const valid: { line: number; data: z.output<typeof staffInput>; existingId: string | null }[] = [];

  for (const [i, raw] of parsed.data.entries()) {
    const line = i + 2;
    const name = (raw.name ?? "").trim();
    const email = (raw.email ?? "").trim().toLowerCase();
    try {
      if (seenEmails.has(email)) throw new UserError("Email appears twice in this file");
      seenEmails.add(email);
      const siteNames = splitList(raw.sites);
      const unknown = siteNames.filter((n) => !siteByName.has(n.toLowerCase()));
      if (unknown.length) throw new UserError(`Unknown site(s): ${unknown.join(", ")}`);
      const roles = splitList(raw.roles).map((r) => r[0].toUpperCase() + r.slice(1).toLowerCase());
      const emp = (raw.employment_type ?? "").trim().toLowerCase();
      if (emp && !EMPLOYMENT_ALIASES[emp]) throw new UserError(`Unknown employment type "${raw.employment_type}"`);
      const activeRaw = (raw.active ?? "").trim().toLowerCase();
      const data = staffInput.parse({
        name,
        email,
        phone: raw.phone ?? "",
        roles,
        access: (raw.access ?? "").trim().toLowerCase().replace(" ", "_") || "staff",
        siteIds: siteNames.map((n) => siteByName.get(n.toLowerCase())!),
        employmentType: emp ? EMPLOYMENT_ALIASES[emp] : null,
        registrationExpiry: raw.registration_expiry ?? "",
        active: activeRaw === "" ? true : ["yes", "y", "true", "1", "active"].includes(activeRaw),
      });
      const existing = await Staff.findOne({ email: data.email }, { _id: 1 }).lean();
      valid.push({ line, data, existingId: existing ? String(existing._id) : null });
      rows.push({ line, name, email, action: existing ? "update" : "create" });
    } catch (err) {
      const message =
        err instanceof z.ZodError
          ? err.issues.map((x) => `${x.path.join(".") || "row"}: ${x.message}`).join("; ")
          : err instanceof Error
            ? err.message
            : String(err);
      rows.push({ line, name, email, action: "error", error: message });
    }
  }

  const hasErrors = rows.some((r) => r.action === "error");
  if (!commit || hasErrors) return { rows, committed: false };

  await withTransaction(async (session) => {
    for (const v of valid) {
      if (v.existingId) {
        const before = await Staff.findById(v.existingId).session(session).lean();
        // Keep the existing access level of whoever is importing.
        const data = v.existingId === actor.staffId ? { ...v.data, access: "admin" as const, active: true } : v.data;
        const after = await Staff.findByIdAndUpdate(v.existingId, { $set: data }, { returnDocument: "after", runValidators: true, session }).lean();
        await audit(actor, { action: "import-update", entity: "staff", entityId: v.existingId, summary: `CSV line ${v.line}`, before, after }, session);
      } else {
        const [doc] = await Staff.create([v.data], { session });
        await audit(actor, { action: "import-create", entity: "staff", entityId: doc._id, summary: `CSV line ${v.line}`, after: doc }, session);
      }
    }
  });
  return { rows, committed: true };
}

/** Staff names and roles for pickers (admins only; includes inactive flag). */
export async function staffOptions(actor: Actor) {
  assert(can.editRoster(actor));
  await connectDb();
  const docs = await Staff.find({}, { name: 1, roles: 1, active: 1 }).sort({ name: 1 }).lean();
  return docs.map((d) => ({ id: String(d._id), name: d.name, roles: d.roles as string[], active: d.active }));
}
