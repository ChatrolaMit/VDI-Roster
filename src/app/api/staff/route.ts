import type { NextRequest } from "next/server";
import { apiResponse } from "@/lib/api";
import { listStaff } from "@/lib/services/staff";
import { requireApiActor } from "@/lib/session";

/** GET /api/staff?q= – admins: full records; site managers: names at their sites; staff: forbidden. */
export async function GET(req: NextRequest) {
  return apiResponse(async () => {
    const actor = await requireApiActor();
    const q = req.nextUrl.searchParams.get("q") ?? undefined;
    return { staff: await listStaff(actor, { q }) };
  });
}
