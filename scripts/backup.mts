/**
 * Save a copy of every collection to backups/<date-time>/ (npm run backup).
 * The free Atlas tier has no automatic backups, so run this regularly
 * (e.g. weekly, and always before publishing a big change) and keep the
 * folder somewhere safe. Files are Extended JSON, readable by mongoimport.
 */
import fs from "node:fs";
import path from "node:path";
import { EJSON } from "bson";
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB;
if (!uri || !dbName) throw new Error("MONGODB_URI and MONGODB_DB must be set in .env.local");

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const dir = path.resolve("backups", `${dbName}-${stamp}`);
fs.mkdirSync(dir, { recursive: true });

const client = await MongoClient.connect(uri);
const db = client.db(dbName);
for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
  const docs = await db.collection(name).find({}).toArray();
  fs.writeFileSync(path.join(dir, `${name}.json`), docs.map((d) => EJSON.stringify(d, { relaxed: false })).join("\n"));
  console.log(`${name}: ${docs.length}`);
}
await client.close();
console.log(`Backup saved to ${dir}`);
