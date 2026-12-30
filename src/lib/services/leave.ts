import { Types } from "mongoose";
import { z } from "zod";
import { LEAVE_TYPES } from "../constants";
import { connectDb, withTransaction } from "../db";
import { NotFoundError, UserError } from "../errors";
import { LeaveRequest } from "../models";
import { assert, can, leaveScope, type Actor } from "../permissions";
import { parseAnyDate } from "../time";
import { audit } from "./audit";

const date = z.string().transform((v, ctx) => {
  try {
    return parseAnyDate(v);
  } catch {
    ctx.addIssue({ code: "custom", message: "Use DD/MM/YYYY" });
    return z.NEVER;
  }
});

export const leaveInput = z
  .object({
    startDate: date,
    endDate: date,
    type: z.enum(LEAVE_TYPES),
    reason: z.string().trim().max(500).default(""),
  })
  .refine((v) => v.endDate >= v.startDate, { path: ["endDate"], message: "End date must be on or after start date" });

export type LeaveView = {
  id: string;
  staffId: string;
  startDate: string;
  endDate: string;
  type: string;
  reason: string;
  status: string;
};

/** Leave the actor may see: admins see all, everyone else only their own. */
export async function listLeave(actor: Actor, opts: { staffId?: string } = {}): Promise<LeaveView[]> {
  await connectDb();
  const filter: Record<string, unknown> = { ...leaveScope(actor) };
  if (opts.staffId) {
    assert(can.readLeave(actor, opts.staffId));
    if (!Types.ObjectId.isValid(opts.staffId)) throw new UserError("Invalid staff id.");
    filter.staffId = new Types.ObjectId(opts.staffId);
  }
  const docs = await LeaveRequest.find(filter).sort({ startDate: -1 }).lean();
  return docs.map((d) => ({
    id: String(d._id),
    staffId: String(d.staffId),
    startDate: d.startDate,
    endDate: d.endDate,
    type: d.type,
    reason: d.reason ?? "",
    status: d.status ?? "pending",
  }));
}

export async function getLeave(actor: Actor, id: string): Promise<LeaveView> {
  await connectDb();
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Leave request");
  const d = await LeaveRequest.findById(id).lean();
  // Same "not found" for missing and forbidden, so ids cannot be probed.
  if (!d || !can.readLeave(actor, d.staffId)) throw new NotFoundError("Leave request");
  return {
    id: String(d._id),
    staffId: String(d.staffId),
    startDate: d.startDate,
    endDate: d.endDate,
    type: d.type,
    reason: d.reason ?? "",
    status: d.status ?? "pending",
  };
}

/** Staff request leave for themselves only. */
export async function requestLeave(actor: Actor, input: z.input<typeof leaveInput>) {
  assert(can.createOwnRequest(actor));
  const data = leaveInput.parse(input);
  return withTransaction(async (session) => {
    const [doc] = await LeaveRequest.create([{ ...data, staffId: actor.staffId!, status: "pending" as const }], { session });
    await audit(actor, { action: "request", entity: "leave", entityId: doc._id, summary: "Leave requested" }, session);
    return String(doc._id);
  });
}
