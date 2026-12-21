import type { NextRequest } from "next/server";
import { apiResponse } from "@/lib/api";
import { getLeave } from "@/lib/services/leave";
import { requireApiActor } from "@/lib/session";

/** GET /api/leave/:id – only the owner or an admin. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/leave/[id]">) {
  return apiResponse(async () => {
    const actor = await requireApiActor();
    const { id } = await ctx.params;
    return { leave: await getLeave(actor, id) };
  });
}
