import { connection, type NextRequest, NextResponse } from "next/server";
import { describeError } from "@/lib/errors";
import { exportFileName, versionToPdf, versionToXlsx } from "@/lib/services/exports";
import { getVersion } from "@/lib/services/history";
import { requireApiActor } from "@/lib/session";

/** GET /api/rosters/versions/:id/export?format=xlsx|pdf – admins only. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/rosters/versions/[id]/export">) {
  await connection();
  try {
    const actor = await requireApiActor();
    const { id } = await ctx.params;
    const format = req.nextUrl.searchParams.get("format") === "pdf" ? "pdf" : "xlsx";
    const version = await getVersion(actor, id);
    const body = format === "pdf" ? await versionToPdf(version) : await versionToXlsx(version);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type":
          format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${exportFileName(version, format)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const { status, message } = describeError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
