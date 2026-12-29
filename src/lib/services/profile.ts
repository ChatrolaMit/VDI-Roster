import { Types } from "mongoose";
import type { AccessLevel } from "../constants";
import { connectDb, withTransaction } from "../db";
import { NotFoundError } from "../errors";
import { validateStaffImageDataUrl } from "../image";
import { Roster, Shift, Site, Staff, StaffOnboarding } from "../models";
import { assert, type Actor } from "../permissions";
import { todayInMelbourne, utcToMelbourne } from "../time";
import { audit } from "./audit";

export type OwnProfileView = {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string;
  roles: string[];
  access: AccessLevel;
  employmentType: string | null;
  registrationNumber: string;
  registrationExpiry: string | null;
  active: boolean;
  usualDays: { day: number; start: string; end: string }[];
  assignedSites: { id: string; name: string; address: string }[];
  managedSites: { id: string; name: string; address: string }[];
  onboarding: { status: "pending" | "submitted"; submittedAt: string | null } | null;
  upcomingShifts: {
    id: string;
    localDate: string;
    siteName: string;
    role: string;
    start: string | null;
    end: string | null;
    note: string;
  }[];
};

/**
 * Load the signed-in person's own profile, usual schedule, sites, onboarding status,
 * and upcoming published shifts. Accessible to every active signed-in user.
 */
export async function getOwnProfile(actor: Actor): Promise<OwnProfileView> {
  assert(actor.staffId != null && Types.ObjectId.isValid(actor.staffId), "No staff profile linked to your login.");
  await connectDb();

  const staff = await Staff.findOne({ _id: actor.staffId, active: true }).lean();
  if (!staff) throw new NotFoundError("Profile");

  const allSiteIds = [
    ...new Set([
      ...(staff.siteIds ?? []).map(String),
      ...(staff.managedSiteIds ?? []).map(String),
    ]),
  ];

  const today = todayInMelbourne();

  const [siteDocs, pubRosters, onboardingDoc] = await Promise.all([
    allSiteIds.length > 0
      ? Site.find({ _id: { $in: allSiteIds } }, { name: 1, address: 1 }).lean()
      : Promise.resolve([]),
    Roster.find({ status: "published" }, { _id: 1 }).lean(),
    StaffOnboarding.findOne(
      { staffId: staff._id },
      { status: 1, submittedAt: 1 },
    )
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const pubRosterIds = pubRosters.map((r) => r._id);
  const upcomingDocs =
    pubRosterIds.length > 0
      ? await Shift.find({
          rosterId: { $in: pubRosterIds },
          staffId: staff._id,
          status: "filled",
          localDate: { $gte: today },
        })
          .sort({ localDate: 1, start: 1 })
          .limit(20)
          .lean()
      : [];

  const shiftSiteIds = [...new Set(upcomingDocs.map((s) => String(s.siteId)).filter(Boolean))];
  const shiftSites =
    shiftSiteIds.length > 0
      ? await Site.find({ _id: { $in: shiftSiteIds } }, { name: 1, address: 1 }).lean()
      : [];

  const siteById = new Map<string, { id: string; name: string; address: string }>();
  for (const s of [...siteDocs, ...shiftSites]) {
    siteById.set(String(s._id), {
      id: String(s._id),
      name: s.name,
      address: s.address ?? "",
    });
  }

  return {
    id: String(staff._id),
    name: staff.name,
    email: staff.email,
    phone: staff.phone ?? "",
    image: staff.image ?? "",
    roles: [...(staff.roles ?? [])],
    access: staff.access,
    employmentType: staff.employmentType ?? null,
    registrationNumber: staff.registrationNumber ?? "",
    registrationExpiry: staff.registrationExpiry ?? null,
    active: Boolean(staff.active),
    usualDays: (staff.usualDays ?? []).map(({ day, start, end }) => ({ day, start, end })),
    assignedSites: (staff.siteIds ?? [])
      .map((id) => siteById.get(String(id)))
      .filter((x): x is { id: string; name: string; address: string } => Boolean(x)),
    managedSites: (staff.managedSiteIds ?? [])
      .map((id) => siteById.get(String(id)))
      .filter((x): x is { id: string; name: string; address: string } => Boolean(x)),
    onboarding: onboardingDoc
      ? {
          status: onboardingDoc.status,
          submittedAt: onboardingDoc.submittedAt ? new Date(onboardingDoc.submittedAt).toISOString() : null,
        }
      : null,
    upcomingShifts: upcomingDocs.map((sh) => ({
      id: String(sh._id),
      localDate: sh.localDate,
      siteName: siteById.get(String(sh.siteId))?.name ?? "Clinic",
      role: sh.role,
      start: sh.start ? utcToMelbourne(sh.start).time : null,
      end: sh.end ? utcToMelbourne(sh.end).time : null,
      note: sh.note ?? "",
    })),
  };
}

/**
 * Let any signed-in staff member upload or remove their own profile photo.
 * Strictly updates only `actor.staffId` and never alters roles, access, or email.
 */
export async function updateOwnProfileImage(actor: Actor, rawImage: string): Promise<string> {
  assert(actor.staffId != null && Types.ObjectId.isValid(actor.staffId), "No staff profile linked to your login.");
  const cleanImage = validateStaffImageDataUrl(rawImage);
  await connectDb();

  return withTransaction(async (session) => {
    const updated = await Staff.findOneAndUpdate(
      { _id: actor.staffId, active: true },
      { $set: { image: cleanImage } },
      { new: true, runValidators: true, session },
    ).lean();
    if (!updated) throw new NotFoundError("Profile");

    await audit(
      actor,
      {
        action: "update-profile-image",
        entity: "staff",
        entityId: updated._id,
        summary: cleanImage ? `${updated.name} updated their profile photo` : `${updated.name} removed their profile photo`,
      },
      session,
    );
    return updated.image ?? "";
  });
}
