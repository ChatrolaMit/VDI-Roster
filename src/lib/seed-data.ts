/**
 * Opening hours supplied by VDI (10/12/2026). These are starting values only:
 * everything here can be changed on the Sites page, and new clinics added.
 */
type Hours = { weekday: [string, string]; saturday: [string, string] | null };

export const SUPPLIED_SITE_HOURS: Record<string, Hours> = {
  "Carrum Downs": { weekday: ["08:30", "17:30"], saturday: ["08:30", "13:30"] },
  Rowville: { weekday: ["08:30", "17:30"], saturday: ["08:30", "13:30"] },
  "Clyde North": { weekday: ["08:30", "17:30"], saturday: ["08:30", "13:30"] },
  "Glen Waverley": { weekday: ["08:30", "17:30"], saturday: ["08:30", "13:30"] },
  Croydon: { weekday: ["08:30", "17:30"], saturday: ["08:30", "13:30"] },
  "Hampton Park": { weekday: ["09:00", "17:00"], saturday: ["09:00", "13:00"] },
  "Cranbourne East": { weekday: ["09:00", "17:00"], saturday: null },
  "Hampton Park – CT & Echo": { weekday: ["08:30", "17:30"], saturday: ["08:30", "13:30"] },
};

/** Sites in the hours list that are not in the roster file: created as new clinics. */
export const NEW_CLINICS_FROM_HOURS = ["Croydon", "Cranbourne East"];

/**
 * Names that look like they may be the same site. They are never merged
 * automatically; an admin decides on the Needs review page.
 */
export const SITE_NAME_QUESTIONS: { existing: string; suggested: string }[] = [
  { existing: "HP CT", suggested: "Hampton Park – CT & Echo" },
];

export function hoursArray(h: Hours) {
  const out: { day: number; open: string; close: string }[] = [];
  for (let day = 1; day <= 5; day++) out.push({ day, open: h.weekday[0], close: h.weekday[1] });
  if (h.saturday) out.push({ day: 6, open: h.saturday[0], close: h.saturday[1] });
  return out;
}
