import { MongoMemoryReplSet } from "mongodb-memory-server";
import { Types } from "mongoose";
import { connectTestDb, disconnectDb } from "@/lib/db";
import { ALL_MODELS, Roster, Site, Staff } from "@/lib/models";
import type { Actor } from "@/lib/permissions";

let rs: MongoMemoryReplSet | null = null;

/** A real single-node replica set, so transactions behave as on Atlas. */
export async function startDb() {
  rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await connectTestDb(rs.getUri(), "vdi_roster_test");
  for (const m of ALL_MODELS) {
    await m.createCollection();
    await m.syncIndexes();
  }
}

export async function stopDb() {
  await disconnectDb();
  await rs?.stop();
  rs = null;
}

export async function clearDb() {
  for (const m of ALL_MODELS) await m.collection.deleteMany({});
}

let n = 0;
export async function makeStaff(over: Record<string, unknown> = {}) {
  n++;
  const doc = await Staff.create({
    name: `Person ${n}`,
    email: `person${n}@example.com`,
    phone: `03 5550 ${String(2000 + n)}`,
    roles: ["Radiographer"],
    ...over,
  });
  return doc.toObject();
}

export async function makeSite(over: Record<string, unknown> = {}) {
  n++;
  const doc = await Site.create({ name: `Site ${n}`, ...over });
  return doc.toObject();
}

export async function makeRoster(over: Record<string, unknown> = {}) {
  const doc = await Roster.create({ name: "Test week", startDate: "2026-12-07", weeks: 1, ...over });
  return doc.toObject();
}

export function actorFor(s: { _id: Types.ObjectId; name: string; email: string; access: string; managedSiteIds?: Types.ObjectId[] }): Actor {
  return {
    staffId: String(s._id),
    name: s.name,
    email: s.email,
    access: s.access as Actor["access"],
    managedSiteIds: (s.managedSiteIds ?? []).map(String),
  };
}
