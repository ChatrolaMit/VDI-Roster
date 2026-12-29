"use server";

import { revalidatePath } from "next/cache";
import { describeError } from "@/lib/errors";
import { updateOwnProfileImage } from "@/lib/services/profile";
import { requireApiActor } from "@/lib/session";

export type ProfileImageActionState = { ok?: string; error?: string; image?: string };

export async function updateOwnProfileImageAction(imageDataUrl: string): Promise<ProfileImageActionState> {
  try {
    const actor = await requireApiActor();
    const saved = await updateOwnProfileImage(actor, imageDataUrl);
    revalidatePath("/profile");
    revalidatePath("/staff");
    revalidatePath("/");
    return { ok: saved ? "Profile photo updated." : "Profile photo removed.", image: saved };
  } catch (err) {
    return { error: describeError(err).message };
  }
}
