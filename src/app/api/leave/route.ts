import type { NextRequest } from "next/server";
import { apiResponse } from "@/lib/api";
import { listLeave } from "@/lib/services/leave";
import { requireApiActor } from "@/lib/session";

/** GET /api/leave?staffId= – admins: everyone's leave; everyone else: only their own. */
export async function GET(req: NextRequest) {
  return apiResponse(async () => {
    const actor = await requireApiActor();
    const staffId = req.nextUrl.searchParams.get("staffId") ?? undefined;
    return { leave: await listLeave(actor, { staffId }) };
  });
}
