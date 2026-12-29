import mongoose, { Schema, type InferSchemaType, type Model, type Types } from "mongoose";
import {
  ACCESS_LEVELS,
  EMPLOYMENT_TYPES,
  JOB_ROLES,
  LEAVE_TYPES,
  PLAN_DAY_STATUSES,
  REQUEST_STATUSES,
  ROSTER_STATUSES,
  SHIFT_STATUSES,
  SITE_KINDS,
} from "./constants";
import { isHHMM, isIsoDate } from "./time";

/**
 * Every collection uses a strict schema: unknown fields throw, required fields
 * and enums are validated before anything is written. No patient information
 * is stored anywhere.
 */

const isoDate = {
  validator: (v: string | null | undefined) => v == null || isIsoDate(v),
  message: "Date must be YYYY-MM-DD",
};
const hhmm = {
  validator: (v: string | null | undefined) => v == null || isHHMM(v),
  message: "Time must be HH:mm",
};
const strict = { strict: "throw" as const, timestamps: true };

function model<T extends Schema>(name: string, schema: T, collection: string) {
  return (mongoose.models[name] as Model<InferSchemaType<T>>) ??
    mongoose.model(name, schema, collection);
}

// ---------------------------------------------------------------- staff

const usualDaySchema = new Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true },
    start: { type: String, validate: hhmm, required: true },
    end: { type: String, validate: hhmm, required: true },
  },
  { _id: false, strict: "throw" },
);

const staffSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email"],
    },
    phone: { type: String, trim: true, maxlength: 40, default: "" },
    image: { type: String, maxlength: 550_000, default: "" },
    roles: {
      type: [{ type: String, enum: JOB_ROLES }],
      validate: { validator: (v: string[]) => v.length > 0, message: "Pick at least one role" },
    },
    access: { type: String, enum: ACCESS_LEVELS, default: "staff", required: true },
    managedSiteIds: { type: [{ type: Schema.Types.ObjectId, ref: "Site" }], default: [] },
    siteIds: { type: [{ type: Schema.Types.ObjectId, ref: "Site" }], default: [] },
    usualDays: { type: [usualDaySchema], default: [] },
    employmentType: { type: String, enum: [...EMPLOYMENT_TYPES, null], default: null },
    registrationNumber: { type: String, trim: true, maxlength: 40, default: "" },
    registrationExpiry: { type: String, validate: isoDate, default: null },
    active: { type: Boolean, default: true },
    /** True while email/phone are made-up placeholders. */
    placeholderContact: { type: Boolean, default: false },
    /** Pairs of similar names an admin has confirmed are different people. */
    notSameAs: { type: [{ type: Schema.Types.ObjectId, ref: "Staff" }], default: [] },
    /**
     * Bumped inside every transaction that books this person. Two concurrent
     * transactions booking the same person both write this document, so
     * MongoDB aborts one of them and the double booking cannot slip through.
     */
    bookingVersion: { type: Number, default: 0 },
  },
  strict,
);
staffSchema.index({ email: 1 }, { unique: true });
staffSchema.index({ name: 1 });
staffSchema.index({ active: 1, roles: 1 });

// ---------------------------------------------------------------- sites

const hoursSchema = new Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true },
    open: { type: String, validate: hhmm, required: true },
    close: { type: String, validate: hhmm, required: true },
  },
  { _id: false, strict: "throw" },
);

const requirementSchema = new Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true },
    role: { type: String, enum: JOB_ROLES, required: true },
    count: { type: Number, min: 0, max: 20, required: true },
  },
  { _id: false, strict: "throw" },
);

const siteSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    kind: { type: String, enum: SITE_KINDS, default: "clinic" },
    address: { type: String, trim: true, maxlength: 300, default: "" },
    /** One entry per open day; a day with no entry is closed. */
    hours: { type: [hoursSchema], default: [] },
    requirements: { type: [requirementSchema], default: [] },
    /** Google Calendar id for this site (Phase 3). */
    calendarId: { type: String, default: null },
    active: { type: Boolean, default: true },
  },
  strict,
);
siteSchema.index({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });

// ---------------------------------------------------------------- rosters

const rosterSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    /** Monday the roster starts on. */
    startDate: { type: String, validate: isoDate, required: true },
    weeks: { type: Number, enum: [1, 2], required: true },
    status: { type: String, enum: ROSTER_STATUSES, default: "draft" },
    publishedVersion: { type: Number, default: 0 },
    publishedAt: { type: Date, default: null },
    /** Published, then edited: "Publish changes" creates the next version. */
    hasUnpublishedChanges: { type: Boolean, default: false },
    checkedAt: { type: Date, default: null },
    checkedBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    /** Last version whose staff emails have all been handled. */
    notifiedVersion: { type: Number, default: 0 },
    /** Version or roster this draft was copied from, if any. */
    copiedFrom: { type: String, default: "" },
    source: { type: String, default: "" },
    createdBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
  },
  strict,
);
rosterSchema.index({ startDate: 1 });

// ---------------------------------------------------------------- shifts

const googleSchema = new Schema(
  {
    eventId: { type: String, default: null },
    calendarId: { type: String, default: null },
    etag: { type: String, default: null },
    syncedAt: { type: Date, default: null },
  },
  { _id: false, strict: "throw" },
);

const shiftSchema = new Schema(
  {
    rosterId: { type: Schema.Types.ObjectId, ref: "Roster", required: true },
    siteId: { type: Schema.Types.ObjectId, ref: "Site", required: true },
    role: { type: String, enum: JOB_ROLES, required: true },
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    status: { type: String, enum: SHIFT_STATUSES, required: true },
    /** Melbourne calendar date. */
    localDate: { type: String, validate: isoDate, required: true },
    /** UTC instants; null when the time is not known yet. */
    start: { type: Date, default: null },
    end: { type: Date, default: null },
    note: { type: String, trim: true, maxlength: 500, default: "" },
    /** An admin has looked at the imported note. */
    noteReviewed: { type: Boolean, default: false },
    /** Name exactly as it appeared in an imported file. */
    importedName: { type: String, default: "" },
    /** Set when a shift in a published roster is changed (for short-notice warnings). */
    changedAfterPublishAt: { type: Date, default: null },
    google: { type: googleSchema, default: () => ({}) },
  },
  strict,
);
shiftSchema.index({ localDate: 1, siteId: 1 });
shiftSchema.index({ staffId: 1, localDate: 1 });
shiftSchema.index({ rosterId: 1, localDate: 1 });
shiftSchema.index(
  { "google.eventId": 1 },
  { unique: true, partialFilterExpression: { "google.eventId": { $type: "string" } } },
);

// ---------------------------------------------------------------- roster versions

/** Frozen copy taken at publish time. Never updated after insert. */
const rosterVersionSchema = new Schema(
  {
    rosterId: { type: Schema.Types.ObjectId, ref: "Roster", required: true },
    version: { type: Number, required: true },
    publishedAt: { type: Date, required: true },
    /** null when published by the system (tests, scripts). */
    publishedBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    publishedByName: { type: String, required: true },
    roster: {
      name: String,
      startDate: String,
      weeks: Number,
    },
    /** Warnings the publisher acknowledged when publishing. */
    acknowledgedWarnings: { type: [String], default: [] },
    shifts: [
      {
        _id: false,
        shiftId: Schema.Types.ObjectId,
        localDate: String,
        siteId: Schema.Types.ObjectId,
        siteName: String,
        siteAddress: String,
        role: String,
        staffId: Schema.Types.ObjectId,
        staffName: String,
        status: String,
        startLocal: String,
        endLocal: String,
        start: Date,
        end: Date,
        note: String,
      },
    ],
  },
  { strict: "throw", timestamps: false },
);
rosterVersionSchema.index({ rosterId: 1, version: 1 }, { unique: true });
// Read-only: no update or delete path exists in the app.
for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete", "findOneAndReplace"] as const) {
  rosterVersionSchema.pre(op, () => {
    throw new Error("Published roster versions are read-only.");
  });
}
rosterVersionSchema.index({ "shifts.localDate": 1 });
rosterVersionSchema.index({ "shifts.staffId": 1 });
rosterVersionSchema.index({ "shifts.siteId": 1 });

// ---------------------------------------------------------------- leave & swaps

const leaveSchema = new Schema(
  {
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", required: true },
    startDate: { type: String, validate: isoDate, required: true },
    endDate: { type: String, validate: isoDate, required: true },
    type: { type: String, enum: LEAVE_TYPES, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: "" },
    status: { type: String, enum: REQUEST_STATUSES, default: "pending" },
    decidedBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, trim: true, maxlength: 500, default: "" },
  },
  strict,
);
leaveSchema.index({ staffId: 1, startDate: 1 });
leaveSchema.index({ status: 1, startDate: 1 });

// ---------------------------------------------------------------- availability & weekly site plans

const availabilityDaySchema = new Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true },
    available: { type: Boolean, required: true },
    start: { type: String, validate: hhmm, default: null },
    end: { type: String, validate: hhmm, default: null },
  },
  { _id: false, strict: "throw" },
);

const availabilitySchema = new Schema(
  {
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", required: true },
    /** Monday of the week (YYYY-MM-DD). */
    weekStart: { type: String, validate: isoDate, required: true },
    /** Maximum number of working days this person wants for the week (null = no cap). */
    maxDays: { type: Number, min: 0, max: 7, default: null },
    days: { type: [availabilityDaySchema], default: [] },
    note: { type: String, trim: true, maxlength: 500, default: "" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
  },
  strict,
);
availabilitySchema.index({ staffId: 1, weekStart: 1 }, { unique: true });
availabilitySchema.index({ weekStart: 1 });

const planRequirementSchema = new Schema(
  {
    role: { type: String, enum: JOB_ROLES, required: true },
    count: { type: Number, min: 0, max: 20, required: true },
  },
  { _id: false, strict: "throw" },
);

const rosterPlanSchema = new Schema(
  {
    rosterId: { type: Schema.Types.ObjectId, ref: "Roster", required: true },
    siteId: { type: Schema.Types.ObjectId, ref: "Site", required: true },
    localDate: { type: String, validate: isoDate, required: true },
    working: { type: Boolean, required: true },
    dayStatus: { type: String, enum: PLAN_DAY_STATUSES, default: "working" },
    open: { type: String, validate: hhmm, default: null },
    close: { type: String, validate: hhmm, default: null },
    note: { type: String, trim: true, maxlength: 200, default: "" },
    requirements: { type: [planRequirementSchema], default: [] },
  },
  strict,
);
rosterPlanSchema.index({ rosterId: 1, siteId: 1, localDate: 1 }, { unique: true });
rosterPlanSchema.index({ rosterId: 1, localDate: 1 });

const swapSchema = new Schema(
  {
    requesterId: { type: Schema.Types.ObjectId, ref: "Staff", required: true },
    shiftId: { type: Schema.Types.ObjectId, ref: "Shift", required: true },
    /** Person taking the shift, or the person swapping with the requester. */
    targetStaffId: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    /** For a two-way swap, the shift the requester takes in return. */
    targetShiftId: { type: Schema.Types.ObjectId, ref: "Shift", default: null },
    reason: { type: String, trim: true, maxlength: 500, default: "" },
    status: { type: String, enum: REQUEST_STATUSES, default: "pending" },
    decidedBy: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    decidedAt: { type: Date, default: null },
  },
  strict,
);
swapSchema.index({ requesterId: 1, createdAt: -1 });
swapSchema.index({ status: 1 });

// ---------------------------------------------------------------- calendar, email, audit

/**
 * One document per shift that has (or had) a Google Calendar event.
 * The event id is fixed per shift ("vdi" + shift id), so retries can never
 * create a duplicate; this record says what was last pushed and how it went.
 */
const calendarSyncSchema = new Schema(
  {
    shiftId: { type: Schema.Types.ObjectId, ref: "Shift", required: true },
    rosterId: { type: Schema.Types.ObjectId, ref: "Roster", required: true },
    /** synced: Google matches; cancelled: event removed; failed: will retry; conflict: changed in Google, admin decides. */
    status: { type: String, enum: ["synced", "cancelled", "failed", "conflict"], required: true },
    calendarId: { type: String, default: null },
    eventId: { type: String, required: true },
    etag: { type: String, default: null },
    /** Hash and copy of the fields we manage, as last pushed. */
    pushedHash: { type: String, default: "" },
    pushed: { type: Schema.Types.Mixed, default: null },
    /** Hash of what we tried to push when it failed or conflicted. */
    wantedHash: { type: String, default: "" },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: null },
    error: { type: String, default: "" },
    /** What Google shows, when it differs from the website (conflicts). */
    remote: { type: Schema.Types.Mixed, default: null },
    syncedAt: { type: Date, default: null },
    testMode: { type: Boolean, required: true },
  },
  strict,
);
calendarSyncSchema.index({ shiftId: 1 }, { unique: true, name: "shiftId_unique" });
calendarSyncSchema.index({ rosterId: 1, status: 1 });
calendarSyncSchema.index({ status: 1, nextAttemptAt: 1 });

const emailLogSchema = new Schema(
  {
    to: { type: String, required: true },
    /** The staff member the email was meant for (differs in test mode). */
    intendedFor: { type: String, default: "" },
    subject: { type: String, required: true },
    kind: { type: String, enum: ["publish", "change", "cancel", "availability", "onboarding", "other"], required: true },
    /** Makes roster emails idempotent: one per roster version per person. */
    key: { type: String, default: null },
    rosterId: { type: Schema.Types.ObjectId, ref: "Roster", default: null },
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    weekStart: { type: String, validate: isoDate, default: null },
    attempts: { type: Number, default: 1 },
    /** not_sent: recorded only (test mode without a provider or test address). */
    status: { type: String, enum: ["sent", "failed", "not_sent"], required: true },
    error: { type: String, default: "" },
    testMode: { type: Boolean, required: true },
  },
  strict,
);
emailLogSchema.index({ createdAt: -1 });
emailLogSchema.index({ kind: 1, weekStart: 1 });
emailLogSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });

const auditSchema = new Schema(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "Staff", default: null },
    actorName: { type: String, required: true },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: Schema.Types.ObjectId, default: null },
    summary: { type: String, default: "" },
    before: { type: Schema.Types.Mixed, default: null },
    after: { type: Schema.Types.Mixed, default: null },
  },
  { strict: "throw", timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.index({ createdAt: -1 });
auditSchema.index({ entity: 1, entityId: 1 });

const staffOnboardingSchema = new Schema(
  {
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", required: true },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email"],
    },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    status: { type: String, enum: ["pending", "submitted"], default: "pending", required: true },
    sentAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    fullName: { type: String, trim: true, maxlength: 120, default: "" },
    dateOfBirth: { type: String, validate: isoDate, default: null },
    phone: { type: String, trim: true, maxlength: 40, default: "" },
    image: { type: String, maxlength: 550_000, default: "" },
    currentAddress: { type: String, trim: true, maxlength: 300, default: "" },
    emergencyContactName: { type: String, trim: true, maxlength: 120, default: "" },
    emergencyContactRelation: { type: String, trim: true, maxlength: 60, default: "" },
    emergencyContactPhone: { type: String, trim: true, maxlength: 40, default: "" },
    tfnEncrypted: { type: String, default: "" },
    tfnLast3: { type: String, default: "" },
    superFundName: { type: String, trim: true, maxlength: 120, default: "" },
    superMemberNumber: { type: String, trim: true, maxlength: 80, default: "" },
    bankName: { type: String, trim: true, maxlength: 100, default: "" },
    bankAccountName: { type: String, trim: true, maxlength: 120, default: "" },
    bankBsbEncrypted: { type: String, default: "" },
    bankBsbLast3: { type: String, default: "" },
    bankAccountEncrypted: { type: String, default: "" },
    bankAccountLast3: { type: String, default: "" },
    visaOrWorkRights: { type: String, trim: true, maxlength: 200, default: "" },
    usualDays: { type: [usualDaySchema], default: [] },
    registrationNumber: { type: String, trim: true, maxlength: 40, default: "" },
    registrationExpiry: { type: String, validate: isoDate, default: null },
    additionalInfo: { type: String, trim: true, maxlength: 1000, default: "" },
  },
  strict,
);
staffOnboardingSchema.index({ tokenHash: 1 }, { unique: true });
staffOnboardingSchema.index({ staffId: 1 });
staffOnboardingSchema.index({ email: 1 });
staffOnboardingSchema.index({ createdAt: -1 });

// ---------------------------------------------------------------- exports

export const Staff = model("Staff", staffSchema, "staff");
export const Site = model("Site", siteSchema, "sites");
export const Roster = model("Roster", rosterSchema, "rosters");
export const Shift = model("Shift", shiftSchema, "shifts");
export const RosterVersion = model("RosterVersion", rosterVersionSchema, "rosterVersions");
export const LeaveRequest = model("LeaveRequest", leaveSchema, "leaveRequests");
export const Availability = model("Availability", availabilitySchema, "availability");
export const RosterPlan = model("RosterPlan", rosterPlanSchema, "rosterPlans");
export const SwapRequest = model("SwapRequest", swapSchema, "swapRequests");
export const CalendarSync = model("CalendarSync", calendarSyncSchema, "calendarSync");
export const EmailLog = model("EmailLog", emailLogSchema, "emailLog");
export const AuditLog = model("AuditLog", auditSchema, "auditLog");
export const StaffOnboarding = model("StaffOnboarding", staffOnboardingSchema, "staffOnboardings");

export const ALL_MODELS = [
  Staff,
  Site,
  Roster,
  Shift,
  RosterVersion,
  LeaveRequest,
  Availability,
  RosterPlan,
  SwapRequest,
  CalendarSync,
  EmailLog,
  AuditLog,
  StaffOnboarding,
];

export type StaffDoc = InferSchemaType<typeof staffSchema> & { _id: Types.ObjectId };
export type SiteDoc = InferSchemaType<typeof siteSchema> & { _id: Types.ObjectId };
export type ShiftDoc = InferSchemaType<typeof shiftSchema> & { _id: Types.ObjectId };
export type RosterDoc = InferSchemaType<typeof rosterSchema> & { _id: Types.ObjectId };
export type LeaveDoc = InferSchemaType<typeof leaveSchema> & { _id: Types.ObjectId };
