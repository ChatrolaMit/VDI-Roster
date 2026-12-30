"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { describeError } from "@/lib/errors";
import { createStaff, importStaffCsv, updateStaff, updateStaffRoles, type StaffInput } from "@/lib/services/staff";
import { requireApiActor } from "@/lib/session";
import type { StaffFormValues } from "./form-values";

export type StaffFormState = { error?: string; values?: StaffFormValues };

function toInput(v: StaffFormValues): StaffInput {
  return {
    name: v.name,
    email: v.email,
    phone: v.phone,
    image: v.image,
    roles: v.roles as StaffInput["roles"],
    access: v.access as StaffInput["access"],
    siteIds: v.siteIds,
    managedSiteIds: v.managedSiteIds,
    usualDays: v.usualDays.filter((d) => d.on).map(({ day, start, end }) => ({ day, start, end })),
    employmentType: (v.employmentType || null) as StaffInput["employmentType"],
    registrationNumber: v.registrationNumber,
    registrationExpiry: v.registrationExpiry,
    active: v.active,
    placeholderContact: v.placeholderContact,
  };
}

function fromForm(fd: FormData): StaffFormValues {
  const s = (k: string) => String(fd.get(k) ?? "");
  return {
    name: s("name"),
    email: s("email"),
    phone: s("phone"),
    image: s("image"),
    roles: fd.getAll("roles").map(String),
    access: s("access") || "staff",
    siteIds: fd.getAll("siteIds").map(String),
    managedSiteIds: fd.getAll("managedSiteIds").map(String),
    usualDays: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
      day,
      on: fd.get(`day${day}`) === "on",
      start: s(`day${day}_start`) || "08:30",
      end: s(`day${day}_end`) || "17:30",
    })),
    employmentType: s("employmentType"),
    registrationNumber: s("registrationNumber"),
    registrationExpiry: s("registrationExpiry"),
    active: fd.get("active") === "on",
    placeholderContact: fd.get("placeholderContact") === "on",
  };
}

export async function saveStaffAction(_prev: StaffFormState, fd: FormData): Promise<StaffFormState> {
  const values = fromForm(fd);
  const id = String(fd.get("id") ?? "");
  try {
    const actor = await requireApiActor();
    if (id) await updateStaff(actor, id, toInput(values));
    else await createStaff(actor, toInput(values));
  } catch (err) {
    return { error: describeError(err).message, values };
  }
  revalidatePath("/staff");
  if (id) revalidatePath(`/staff/${id}`);
  revalidatePath("/profile");
  revalidatePath("/");
  redirect("/staff?saved=1");
}

export async function updateStaffRolesAction(
  staffId: string,
  roles: string[],
): Promise<{ ok?: boolean; roles?: string[]; error?: string }> {
  try {
    const actor = await requireApiActor();
    const updated = await updateStaffRoles(actor, staffId, roles);
    revalidatePath("/staff");
    revalidatePath(`/staff/${staffId}`);
    revalidatePath("/profile");
    revalidatePath("/roster");
    return { ok: true, roles: updated };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function staffImportAction(csv: string, commit: boolean) {
  try {
    const actor = await requireApiActor();
    return { ok: true as const, ...(await importStaffCsv(actor, csv, commit)) };
  } catch (err) {
    return { ok: false as const, error: describeError(err).message };
  }
}
