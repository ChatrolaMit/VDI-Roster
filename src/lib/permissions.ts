/**
 * THE single place that decides who may do what.
 *
 * MongoDB has no per-user row security, so every service function calls into
 * this module before reading or writing, and every response is shaped by the
 * redaction helpers below. Screens may hide buttons for convenience, but that
 * is never what protects the data.
 *
 * Access levels:
 *   admin        – everything.
 *   site_manager – view their own site(s) and request changes.
 *   staff        – their own shifts, who else is on at their site, their own requests.
 * Only admins see phone numbers, leave details and full staff records.
 */
import type { Types } from "mongoose";
import type { AccessLevel } from "./constants";

export type Actor = {
  /** null only for the built-in system actor used by setup scripts. */
  staffId: string | null;
  name: string;
  email: string;
  image?: string;
  access: AccessLevel;
  managedSiteIds: string[];
};

export const SYSTEM_ACTOR: Actor = Object.freeze({
  staffId: null,
  name: "System",
  email: "system@localhost",
  access: "admin",
  managedSiteIds: [],
}) as Actor;

export class NotSignedInError extends Error {
  status = 401 as const;
  constructor() {
    super("Please sign in.");
  }
}

export class ForbiddenError extends Error {
  status = 403 as const;
  constructor(message = "You do not have permission to do that.") {
    super(message);
  }
}

export const isAdmin = (a: Actor) => a.access === "admin";
export const isSiteManager = (a: Actor) => a.access === "site_manager";

type Id = string | Types.ObjectId | null | undefined;
const sameId = (a: Id, b: Id) => a != null && b != null && String(a) === String(b);

/** Every permission the app knows about. Admins pass every check. */
export const can = {
  // staff records
  listStaff: (a: Actor) => isAdmin(a) || isSiteManager(a),
  readFullStaffRecord: (a: Actor) => isAdmin(a),
  readOwnStaffRecord: (a: Actor, staffId: Id) => isAdmin(a) || sameId(a.staffId, staffId),
  seePhoneNumbers: (a: Actor) => isAdmin(a),
  writeStaff: (a: Actor) => isAdmin(a),

  // sites (addresses and hours are needed by everyone for their shifts)
  readSites: (a: Actor) => a != null,
  writeSites: (a: Actor) => isAdmin(a),
  viewSite: (a: Actor, siteId: Id) =>
    isAdmin(a) || a.managedSiteIds.some((s) => sameId(s, siteId)),

  // rosters and shifts
  readDraftRosters: (a: Actor) => isAdmin(a),
  readPublishedRosters: (a: Actor) => a != null,
  editRoster: (a: Actor) => isAdmin(a),
  importData: (a: Actor) => isAdmin(a),
  viewNeedsReview: (a: Actor) => isAdmin(a),
  requestRosterChange: (a: Actor, siteId: Id) =>
    isAdmin(a) || (isSiteManager(a) && a.managedSiteIds.some((s) => sameId(s, siteId))),

  // availability
  listAllAvailability: (a: Actor) => isAdmin(a),
  readAvailability: (a: Actor, staffId: Id) => isAdmin(a) || sameId(a.staffId, staffId),
  writeAvailability: (a: Actor, staffId: Id) => isAdmin(a) || (a.staffId != null && sameId(a.staffId, staffId)),

  // leave & swaps
  readAllLeave: (a: Actor) => isAdmin(a),
  readLeave: (a: Actor, ownerId: Id) => isAdmin(a) || sameId(a.staffId, ownerId),
  createOwnRequest: (a: Actor) => a.staffId != null,
  decideRequests: (a: Actor) => isAdmin(a),

  // admin-only areas
  readAuditLog: (a: Actor) => isAdmin(a),
  manageCalendarSync: (a: Actor) => isAdmin(a),
  readEmailLog: (a: Actor) => isAdmin(a),
  readReports: (a: Actor) => isAdmin(a),
} as const;

/** Throw ForbiddenError unless allowed. */
export function assert(allowed: boolean, message?: string): asserts allowed {
  if (!allowed) throw new ForbiddenError(message);
}

/** Mongo filter limiting leave requests to what the actor may read. */
export function leaveScope(a: Actor): Record<string, unknown> {
  if (isAdmin(a)) return {};
  if (!a.staffId) return { _id: null };
  return { staffId: a.staffId };
}

// ---------------------------------------------------------------- redaction

type StaffLike = {
  _id: Types.ObjectId | string;
  name: string;
  email: string;
  phone?: string | null;
  image?: string | null;
  roles: string[];
  access: AccessLevel;
  managedSiteIds?: (Types.ObjectId | string)[];
  siteIds?: (Types.ObjectId | string)[];
  usualDays?: { day: number; start: string; end: string }[];
  employmentType?: string | null;
  registrationNumber?: string | null;
  registrationExpiry?: string | null;
  active: boolean;
  placeholderContact?: boolean;
};

/** Name, photo and job only: what colleagues and site managers see. */
export type StaffBasicView = { id: string; name: string; image: string; roles: string[]; active: boolean };

/** A person's own record. No phone: only admins see phone numbers. */
export type StaffSelfView = StaffBasicView & {
  email: string;
  siteIds: string[];
  usualDays: { day: number; start: string; end: string }[];
  employmentType: string | null;
  registrationExpiry: string | null;
};

/** Everything, for admins. */
export type StaffFullView = StaffSelfView & {
  phone: string;
  access: AccessLevel;
  managedSiteIds: string[];
  registrationNumber: string;
  placeholderContact: boolean;
};

export type StaffView = StaffBasicView | StaffSelfView | StaffFullView;

function basic(s: StaffLike): StaffBasicView {
  return { id: String(s._id), name: s.name, image: s.image ?? "", roles: [...s.roles], active: s.active };
}

function self(s: StaffLike): StaffSelfView {
  return {
    ...basic(s),
    email: s.email,
    siteIds: (s.siteIds ?? []).map(String),
    usualDays: (s.usualDays ?? []).map(({ day, start, end }) => ({ day, start, end })),
    employmentType: s.employmentType ?? null,
    registrationExpiry: s.registrationExpiry ?? null,
  };
}

function full(s: StaffLike): StaffFullView {
  return {
    ...self(s),
    phone: s.phone ?? "",
    access: s.access,
    managedSiteIds: (s.managedSiteIds ?? []).map(String),
    registrationNumber: s.registrationNumber ?? "",
    placeholderContact: Boolean(s.placeholderContact),
  };
}

/** Shape a staff document for the actor. Never returns more than allowed. */
export function viewStaff(a: Actor, s: StaffLike): StaffView {
  if (can.readFullStaffRecord(a)) return full(s);
  if (can.readOwnStaffRecord(a, s._id)) return self(s);
  return basic(s);
}

export function viewStaffFull(a: Actor, s: StaffLike): StaffFullView {
  assert(can.readFullStaffRecord(a));
  return full(s);
}
