/**
 * First-time setup:  npm run seed
 *   1. creates the admin account (ADMIN_EMAIL) and the clinics with their hours
 *   2. imports data/roster-seed.csv as draft rosters
 * Add --reset to wipe a DEVELOPMENT database first (refuses on a live one).
 */
import fs from "node:fs";
import mongoose from "mongoose";
import { connectDb, databaseName, disconnectDb } from "../src/lib/db";
import { ALL_MODELS } from "../src/lib/models";
import { SYSTEM_ACTOR } from "../src/lib/permissions";
import { importRosterCsv } from "../src/lib/services/importRoster";
import { setupAdminAndSites } from "../src/lib/services/setup";

const reset = process.argv.includes("--reset");
const csvPath = "data/roster-seed.csv";

await connectDb();
const db = databaseName();
console.log(`Database: ${db}`);
if (reset) {
  if (/live|prod/i.test(db)) throw new Error("Refusing to reset a live database.");
  await mongoose.connection.dropDatabase();
  console.log("Wiped.");
}
for (const m of ALL_MODELS) {
  await m.createCollection();
  await m.syncIndexes();
}
const created = await setupAdminAndSites(process.env.ADMIN_EMAIL ?? "", process.env.ADMIN_NAME || "Admin");
console.log(created.length ? `Created: ${created.join(", ")}` : "Admin and sites already set up.");

if (fs.existsSync(csvPath)) {
  const summary = await importRosterCsv(SYSTEM_ACTOR, fs.readFileSync(csvPath, "utf8"), { commit: true, source: "roster-seed.csv" });
  if (summary.committed) {
    console.log(`Imported ${summary.rosters.map((r) => r.name).join(" and ")}:`, summary.totals);
    console.log(`New people: ${summary.newStaff.length}. New sites: ${summary.newSites.join(", ")}`);
  } else {
    console.log("Roster not imported:");
    for (const p of summary.problems) console.log(`  ${p.line ? `line ${p.line}: ` : ""}${p.message}`);
  }
} else {
  console.log(`${csvPath} not found; skipped roster import.`);
}
await disconnectDb();
