import { apiResponse } from "@/lib/api";
import { listSites } from "@/lib/services/sites";
import { requireApiActor } from "@/lib/session";

/** GET /api/sites – any signed-in user (addresses and hours are needed for shifts). */
export async function GET() {
  return apiResponse(async () => ({ sites: await listSites(await requireApiActor()) }));
}
