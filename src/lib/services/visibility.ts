import { isAdmin, isSiteManager, type Actor } from "../permissions";

type ShiftLike = { siteId: unknown; staffId?: unknown; localDate: string; note?: string | null };

/**
 * Which published shifts a person may see (server-side; the screen never gets the rest).
 * - Admin: everything.
 * - Site manager: every shift at the sites they manage, plus their own.
 * - Staff (receptionists, radiographers, sonographers): ONLY their own shifts — never anyone else's schedule.
 */
export function visibleShifts<T extends ShiftLike>(actor: Actor, shifts: T[]): T[] {
  if (isAdmin(actor)) return shifts;
  const me = actor.staffId;
  const managed = new Set(isSiteManager(actor) ? actor.managedSiteIds.map(String) : []);
  return shifts
    .filter((s) => (s.staffId != null && String(s.staffId) === me) || managed.has(String(s.siteId)))
    .map((s) =>
      managed.has(String(s.siteId)) || (s.staffId != null && String(s.staffId) === me) ? s : { ...s, note: "" },
    );
}
