import type { NextRequest } from "next/server";
import { apiResponse } from "@/lib/api";
import { getStaff } from "@/lib/services/staff";
import { requireApiActor } from "@/lib/session";

/** GET /api/staff/:id – admins: full record; the person themself: own record without phone; others: forbidden. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/staff/[id]">) {
  return apiResponse(async () => {
    const actor = await requireApiActor();
    const { id } = await ctx.params;
    return { staff: await getStaff(actor, id) };
  });
}
