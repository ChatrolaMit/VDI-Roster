export const JOB_ROLES = ["Radiographer", "Sonographer", "Receptionist"] as const;
export type JobRole = (typeof JOB_ROLES)[number];

/** Website access level, separate from the job someone does. */
export const ACCESS_LEVELS = ["admin", "site_manager", "staff"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export const ACCESS_LABELS: Record<AccessLevel, string> = {
  admin: "Admin",
  site_manager: "Site manager",
  staff: "Staff",
};

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "casual", "contractor"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  full_time: "Full time",
  part_time: "Part time",
  casual: "Casual",
  contractor: "Contractor",
};

/**
 * filled: someone is rostered.
 * unfilled: a position is needed but nobody is rostered yet.
 * unconfirmed: imported as "unconfirmed" – needs a decision before publishing.
 * closed: the position is deliberately not running that day.
 */
export const SHIFT_STATUSES = ["filled", "unfilled", "unconfirmed", "closed"] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];
export const SHIFT_STATUS_LABELS: Record<ShiftStatus, string> = {
  filled: "Filled",
  unfilled: "Unfilled",
  unconfirmed: "Unconfirmed",
  closed: "Closed",
};

export const ROSTER_STATUSES = ["draft", "checked", "approved", "published"] as const;
export type RosterStatus = (typeof ROSTER_STATUSES)[number];

export const SITE_KINDS = ["clinic", "placeholder"] as const;
export type SiteKind = (typeof SITE_KINDS)[number];

export const PLAN_DAY_STATUSES = ["working", "reduced_hours", "closed", "public_holiday"] as const;
export type PlanDayStatus = (typeof PLAN_DAY_STATUSES)[number];
export const PLAN_DAY_STATUS_LABELS: Record<PlanDayStatus, string> = {
  working: "Working",
  reduced_hours: "Reduced hours",
  closed: "Not working",
  public_holiday: "Public holiday",
};

export const REQUEST_STATUSES = ["pending", "approved", "declined", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const LEAVE_TYPES = ["annual", "personal", "unpaid", "other"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
