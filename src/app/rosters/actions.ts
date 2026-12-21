"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { describeError } from "@/lib/errors";
import { copyToDraft } from "@/lib/services/history";
import { requireApiActor } from "@/lib/session";

export type CopyState = { error?: string };

export async function copyVersionAction(_prev: CopyState, form: FormData): Promise<CopyState> {
  let rosterId: string;
  try {
    const actor = await requireApiActor();
    const weeks = form.get("weeks") === "2" ? 2 : 1;
    const res = await copyToDraft(actor, {
      versionId: String(form.get("versionId") ?? ""),
      startDate: String(form.get("startDate") ?? ""),
      weeks,
    });
    rosterId = res.rosterId;
  } catch (err) {
    return { error: describeError(err).message };
  }
  revalidatePath("/roster");
  redirect(`/roster?rosterId=${rosterId}&copied=1`);
}
