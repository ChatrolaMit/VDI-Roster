"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { EMPLOYMENT_TYPES, JOB_ROLES } from "@/lib/constants";
import { describeError } from "@/lib/errors";
import {
  getOnboardingDetailForAdmin,
  sendOnboardingInvite,
  updateOnboardingForAdmin,
  type AdminOnboardingUpdateInput,
  type OnboardingSensitiveAdminView,
  type OnboardingSummaryView,
} from "@/lib/services/onboarding";
import { requireApiActor } from "@/lib/session";
import { resolveAppBaseUrl } from "@/lib/url";

export type OnboardingInviteActionState = {
  error?: string;
  ok?: string;
  onboardingUrl?: string;
};

export async function sendOnboardingInviteAction(input: {
  email: string;
  name?: string;
  roles?: (typeof JOB_ROLES)[number][];
  employmentType?: (typeof EMPLOYMENT_TYPES)[number] | null;
}): Promise<OnboardingInviteActionState> {
  try {
    const actor = await requireApiActor();
    const h = await headers();
    const baseUrl = resolveAppBaseUrl(h);
    const res = await sendOnboardingInvite(actor, { ...input, baseUrl });
    revalidatePath("/staff");
    revalidatePath("/staff/onboarding");

    const modeNote =
      res.status === "sent"
        ? res.testMode
          ? ` (Test Mode: sent to ${res.deliveredTo})`
          : ` (sent to ${res.email})`
        : res.status === "not_sent"
          ? " (Test mode: logged only — copy link below to test)"
          : ` (${res.error || "failed"})`;

    return {
      error: res.status === "failed" ? `Invite created, but email failed: ${res.error}` : undefined,
      ok:
        res.status !== "failed"
          ? `Onboarding link ready for ${res.email}${modeNote}.`
          : undefined,
      onboardingUrl: res.onboardingUrl,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function revealOnboardingAction(
  onboardingId: string,
): Promise<{ error?: string; detail?: OnboardingSensitiveAdminView }> {
  try {
    const actor = await requireApiActor();
    return { detail: await getOnboardingDetailForAdmin(actor, onboardingId) };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function updateOnboardingAdminAction(
  staffId: string,
  input: AdminOnboardingUpdateInput,
): Promise<{ error?: string; ok?: string; summary?: OnboardingSummaryView }> {
  try {
    const actor = await requireApiActor();
    const summary = await updateOnboardingForAdmin(actor, staffId, input);
    revalidatePath("/staff");
    revalidatePath(`/staff/${staffId}`);
    revalidatePath("/staff/onboarding");
    revalidatePath("/profile");
    return { ok: "Onboarding details saved.", summary };
  } catch (err) {
    return { error: describeError(err).message };
  }
}
