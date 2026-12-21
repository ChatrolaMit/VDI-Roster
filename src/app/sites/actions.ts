"use server";

import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { describeError } from "@/lib/errors";
import { createSite, deletePlaceholder, mergeSite, renamePlaceholder, updateSite, type SiteInput } from "@/lib/services/sites";
import { requireApiActor } from "@/lib/session";
import type { SiteFormValues } from "./form-values";

export type SiteFormState = { error?: string; values?: SiteFormValues };
export type SimpleState = { error?: string; ok?: string };

function fromForm(fd: FormData): SiteFormValues {
  const s = (k: string) => String(fd.get(k) ?? "");
  return {
    name: s("name"),
    address: s("address"),
    kind: s("kind") || "clinic",
    active: fd.get("active") === "on",
    hours: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
      day,
      open: fd.get(`open${day}`) === "on",
      from: s(`from${day}`) || "08:30",
      to: s(`to${day}`) || "17:30",
    })),
    requirements: Object.fromEntries(
      [...fd.entries()]
        .filter(([k]) => k.startsWith("need_"))
        .map(([k, v]) => [k.slice(5), String(v)]),
    ),
  };
}

function toInput(v: SiteFormValues): SiteInput {
  return {
    name: v.name,
    address: v.address,
    kind: v.kind as SiteInput["kind"],
    active: v.active,
    hours: v.hours.filter((h) => h.open).map((h) => ({ day: h.day, open: h.from, close: h.to })),
    requirements: Object.entries(v.requirements)
      .filter(([, n]) => n.trim() !== "")
      .map(([key, n]) => {
        const [role, day] = key.split("_");
        return { role: role as "Radiographer", day: Number(day), count: Number(n) };
      }),
  };
}

export async function saveSiteAction(_prev: SiteFormState, fd: FormData): Promise<SiteFormState> {
  const values = fromForm(fd);
  const id = String(fd.get("id") ?? "");
  try {
    const actor = await requireApiActor();
    if (id) await updateSite(actor, id, toInput(values));
    else await createSite(actor, toInput(values));
  } catch (err) {
    return { error: describeError(err).message, values };
  }
  revalidatePath("/sites");
  revalidatePath("/");
  redirect("/sites?saved=1");
}

export async function renamePlaceholderAction(_prev: SimpleState, fd: FormData): Promise<SimpleState> {
  try {
    const actor = await requireApiActor();
    await renamePlaceholder(actor, String(fd.get("id")), String(fd.get("name") ?? ""), String(fd.get("address") ?? ""));
  } catch (err) {
    return { error: describeError(err).message };
  }
  refresh();
  return { ok: "Renamed." };
}

export async function mergeSiteAction(_prev: SimpleState, fd: FormData): Promise<SimpleState> {
  try {
    const actor = await requireApiActor();
    const into = String(fd.get("into") ?? "");
    if (!into) return { error: "Choose a site to merge into." };
    const { moved } = await mergeSite(actor, String(fd.get("id")), into);
    revalidatePath("/sites");
    revalidatePath("/");
    refresh();
    return { ok: `Merged. ${moved} shifts moved.` };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function deletePlaceholderAction(_prev: SimpleState, fd: FormData): Promise<SimpleState> {
  try {
    const actor = await requireApiActor();
    const { removedShifts } = await deletePlaceholder(actor, String(fd.get("id")));
    revalidatePath("/sites");
    revalidatePath("/");
    refresh();
    return { ok: `Deleted. ${removedShifts} shifts removed.` };
  } catch (err) {
    return { error: describeError(err).message };
  }
}
