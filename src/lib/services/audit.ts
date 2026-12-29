import type { ClientSession, Types } from "mongoose";
import { connectDb } from "../db";
import { AuditLog } from "../models";
import { assert, can, type Actor } from "../permissions";

/** Strip internal fields so the log shows only meaningful changes. */
function clean(value: unknown): unknown {
  if (value == null) return null;
  const plain = JSON.parse(JSON.stringify(value));
  if (plain && typeof plain === "object") {
    delete plain.__v;
    delete plain.bookingVersion;
    delete plain.updatedAt;
    if (typeof plain.image === "string" && plain.image.length > 0) {
      plain.image = "[image]";
    }
  }
  return plain;
}

export async function audit(
  actor: Actor,
  entry: {
    action: string;
    entity: string;
    entityId?: Types.ObjectId | string | null;
    summary?: string;
    before?: unknown;
    after?: unknown;
  },
  session?: ClientSession,
) {
  await AuditLog.create(
    [
      {
        actorId: actor.staffId,
        actorName: actor.name,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        summary: entry.summary ?? "",
        before: clean(entry.before),
        after: clean(entry.after),
      },
    ],
    { session },
  );
}

export async function listAudit(actor: Actor, opts: { entity?: string; limit?: number } = {}) {
  assert(can.readAuditLog(actor));
  await connectDb();
  const filter = opts.entity ? { entity: opts.entity } : {};
  return AuditLog.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(opts.limit ?? 200, 1000))
    .lean();
}
