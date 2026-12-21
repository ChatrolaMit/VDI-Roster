import { connectDb, withTransaction } from "../db";
import { UserError } from "../errors";
import { Site, Staff } from "../models";
import { SYSTEM_ACTOR } from "../permissions";
import { SITE_NAME_QUESTIONS, SUPPLIED_SITE_HOURS, hoursArray } from "../seed-data";
import { audit } from "./audit";

/**
 * First-time setup, run from the command line (npm run seed):
 * creates the admin account and the clinics with their supplied hours.
 * Sites whose name is still a question (e.g. "Hampton Park – CT & Echo")
 * are left for an admin to decide on the Needs review page.
 */
export async function setupAdminAndSites(adminEmail: string, adminName = "Admin") {
  const email = adminEmail.trim().toLowerCase();
  if (!email.includes("@")) throw new UserError("Set ADMIN_EMAIL in .env.local first.");
  await connectDb();
  const pending = new Set(SITE_NAME_QUESTIONS.map((q) => q.suggested));
  return withTransaction(async (session) => {
    const created: string[] = [];
    const existingAdmin = await Staff.findOne({ email }).session(session);
    if (!existingAdmin) {
      const [doc] = await Staff.create(
        [{ name: adminName, email, roles: ["Receptionist"], access: "admin", employmentType: null }],
        { session },
      );
      await audit(SYSTEM_ACTOR, { action: "create", entity: "staff", entityId: doc._id, summary: `Created admin account ${email}` }, session);
      created.push(`admin ${email}`);
    } else if (existingAdmin.access !== "admin" || !existingAdmin.active) {
      existingAdmin.access = "admin";
      existingAdmin.active = true;
      await existingAdmin.save({ session });
    }
    for (const [name, h] of Object.entries(SUPPLIED_SITE_HOURS)) {
      if (pending.has(name)) continue;
      const site = await Site.findOne({ name }).collation({ locale: "en", strength: 2 }).session(session);
      if (!site) {
        await Site.create([{ name, kind: "clinic", hours: hoursArray(h) }], { session });
        created.push(`site ${name}`);
      } else if (site.hours.length === 0) {
        site.set("hours", hoursArray(h));
        await site.save({ session });
      }
    }
    return created;
  });
}
