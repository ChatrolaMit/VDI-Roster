import { createHash, timingSafeEqual } from "node:crypto";
import { connection, type NextRequest, NextResponse } from "next/server";
import { SYSTEM_ACTOR } from "@/lib/permissions";
import { syncAll } from "@/lib/services/calendar-sync";
import { sendPendingRosterEmails } from "@/lib/services/notify";

const digest = (v: string) => createHash("sha256").update(v).digest();

/**
 * Optional scheduled retry: call every 15 minutes with
 *   Authorization: Bearer <CRON_SECRET>
 * Retries failed calendar events that are due, and sends unfinished roster emails.
 * Disabled unless CRON_SECRET is set in .env.local.
 */
export async function GET(req: NextRequest) {
  await connection();
  const secret = process.env.CRON_SECRET?.trim();
  const given = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const ok = Boolean(secret) && timingSafeEqual(digest(given), digest(secret!));
  if (!ok) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const calendar = await syncAll(SYSTEM_ACTOR, { onlyDue: true });
  const emails = await sendPendingRosterEmails(SYSTEM_ACTOR);
  return NextResponse.json({ calendar, emails });
}
