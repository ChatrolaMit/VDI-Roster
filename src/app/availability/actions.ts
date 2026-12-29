"use server";

import { refresh, revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { describeError } from "@/lib/errors";
import {
  approveAllSubmittedAvailability,
  clearAvailability,
  getStaffAvailability,
  saveAvailability,
  setAvailabilityApproval,
  type StaffAvailabilityView,
} from "@/lib/services/availability";
import { sendReceptionAvailabilityEmails, type ReceptionEmailSummary } from "@/lib/services/email";
import { requireApiActor } from "@/lib/session";
import { resolveAppBaseUrl } from "@/lib/url";

export type AvailabilityActionState = {
  error?: string;
  ok?: string;
  view?: StaffAvailabilityView;
  emailSummary?: ReceptionEmailSummary;
};

export async function saveAvailabilityAction(input: {
  staffId?: string;
  weekStart: string;
  maxDays?: number | null;
  days: { day: number; available: boolean; start: string | null; end: string | null }[];
  note: string;
}): Promise<AvailabilityActionState> {
  try {
    const actor = await requireApiActor();
    await saveAvailability(actor, input);
    const view = await getStaffAvailability(actor, input.weekStart, input.staffId);
    revalidatePath("/availability");
    revalidatePath("/roster");
    refresh();
    return { ok: "Availability saved.", view };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function clearAvailabilityAction(staffId: string, weekStart: string): Promise<AvailabilityActionState> {
  try {
    const actor = await requireApiActor();
    await clearAvailability(actor, staffId, weekStart);
    const view = await getStaffAvailability(actor, weekStart, staffId);
    revalidatePath("/availability");
    revalidatePath("/roster");
    refresh();
    return { ok: "Reset to default schedule.", view };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function setAvailabilityApprovalAction(
  staffId: string,
  weekStart: string,
  approved: boolean,
): Promise<AvailabilityActionState> {
  try {
    const actor = await requireApiActor();
    await setAvailabilityApproval(actor, staffId, weekStart, approved);
    const view = await getStaffAvailability(actor, weekStart, staffId);
    revalidatePath("/availability");
    revalidatePath("/roster");
    refresh();
    return { ok: approved ? "Availability approved and locked." : "Availability unlocked for editing.", view };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function approveAllAvailabilityAction(weekStart: string): Promise<AvailabilityActionState> {
  try {
    const actor = await requireApiActor();
    const res = await approveAllSubmittedAvailability(actor, weekStart);
    revalidatePath("/availability");
    revalidatePath("/roster");
    refresh();
    return {
      ok:
        res.approvedCount > 0
          ? `Approved and locked ${res.approvedCount} submitted availability response(s).`
          : "All submitted responses are already approved.",
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function sendReceptionAvailabilityEmailsAction(
  weekStart: string,
  onlyPending: boolean,
  opts: { includeClinical?: boolean; staffIds?: string[] } = {},
): Promise<AvailabilityActionState> {
  try {
    const actor = await requireApiActor();
    const h = await headers();
    const baseUrl = resolveAppBaseUrl(h);
    const summary = await sendReceptionAvailabilityEmails(actor, weekStart, {
      baseUrl,
      onlyPending,
      includeClinical: opts.includeClinical,
      staffIds: opts.staffIds,
    });
    revalidatePath("/availability");
    revalidatePath("/roster");
    refresh();

    if (summary.totalMatched === 0) {
      return { ok: "No matching active receptionists to email.", emailSummary: summary };
    }
    const modeNote =
      summary.mode === "test_log"
        ? " (Test Mode: logged in EmailLog — configure RESEND_API_KEY in .env.local for live email delivery)"
        : summary.mode === "test_delivery"
          ? " (Test Mode: redirected to TEST_MODE_EMAIL)"
          : summary.mode === "unconfigured"
            ? " (Email delivery not configured — set RESEND_API_KEY in .env.local)"
            : "";
    const skipNote = summary.skippedPlaceholder > 0 ? ` · ${summary.skippedPlaceholder} placeholder email(s) skipped` : "";
    return {
      error: summary.failedCount > 0 && summary.sentCount === 0 ? `Failed to send ${summary.failedCount} email(s)${modeNote}.` : undefined,
      ok:
        summary.sentCount > 0
          ? `Sent ${summary.sentCount} availability email(s) (due ${summary.deadlineLabel})${skipNote}${modeNote}.`
          : summary.notSentCount > 0
            ? `Test mode: ${summary.notSentCount} email(s) recorded in the email log but not delivered (no provider or no TEST_MODE_EMAIL set).`
            : undefined,
      emailSummary: summary,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}
