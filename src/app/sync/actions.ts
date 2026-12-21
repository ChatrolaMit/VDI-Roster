"use server";

import { revalidatePath } from "next/cache";
import { describeError, UserError } from "@/lib/errors";
import { checkGoogleForEdits, resolveConflictUseWebsite, syncAll, syncRoster } from "@/lib/services/calendar-sync";
import { sendPendingRosterEmails } from "@/lib/services/notify";
import { requireApiActor } from "@/lib/session";

export type SyncActionResult = { ok?: string; error?: string };

async function run(work: () => Promise<string>): Promise<SyncActionResult> {
  try {
    const msg = await work();
    revalidatePath("/sync");
    revalidatePath("/roster");
    return { ok: msg };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

const describe = (r: { ready: boolean; reason?: string; created: number; updated: number; cancelled: number; unchanged: number; failed: number; conflicts: number }) => {
  if (!r.ready) throw new UserError(r.reason ?? "Google Calendar is not connected.");
  return `${r.created} created, ${r.updated} updated, ${r.cancelled} cancelled, ${r.unchanged} already up to date, ${r.failed} failed, ${r.conflicts} conflict(s).`;
};

export async function syncAllAction() {
  return run(async () => `Synced every published roster: ${describe(await syncAll(await requireApiActor()))}`);
}

export async function syncOneAction(rosterId: string) {
  return run(async () => `Synced: ${describe(await syncRoster(await requireApiActor(), rosterId))}`);
}

export async function checkGoogleAction() {
  return run(async () => {
    const r = await checkGoogleForEdits(await requireApiActor());
    if (!r.ready) throw new UserError(r.reason || "Google Calendar is not connected.");
    return `Checked ${r.checked} event(s) in Google: ${r.conflicts} changed there.`;
  });
}

export async function useWebsiteVersionAction(shiftId: string) {
  return run(async () => {
    const r = await resolveConflictUseWebsite(await requireApiActor(), shiftId);
    if (!r.ready) throw new UserError(r.reason ?? "Google Calendar is not connected.");
    return r.failed ? "Google did not accept the change; it will be retried." : "Google now shows the website version.";
  });
}

export async function sendPendingEmailsAction() {
  return run(async () => {
    const r = await sendPendingRosterEmails(await requireApiActor());
    return `Emails: ${r.sent} sent, ${r.notSent} logged only, ${r.failed} failed, ${r.skipped} already done.`;
  });
}
