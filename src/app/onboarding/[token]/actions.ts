"use server";

import { revalidatePath } from "next/cache";
import { describeError } from "@/lib/errors";
import {
  submitOnboardingByToken,
  type OnboardingPortalView,
  type OnboardingSubmitInput,
} from "@/lib/services/onboarding";

export type OnboardingSubmitState = {
  error?: string;
  ok?: string;
  view?: OnboardingPortalView;
};

export async function submitOnboardingAction(
  token: string,
  input: OnboardingSubmitInput,
): Promise<OnboardingSubmitState> {
  try {
    const view = await submitOnboardingByToken(token, input);
    revalidatePath("/staff");
    revalidatePath("/staff/onboarding");
    return {
      ok: "Your onboarding details have been saved securely. Thank you!",
      view,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}
