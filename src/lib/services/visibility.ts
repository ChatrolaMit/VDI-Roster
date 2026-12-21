import { isAdmin, isSiteManager, type Actor } from "../permissions";

type ShiftLike = { siteId: unknown; staffId?: unknown; localDate: string; note?: string | null };

/**
 * Which published shifts a person may see (server-side; the screen never gets the rest).
 * - Admin: everything.
 * - Site manager: every shift at the sites they manage, plus their own.
 * - Staff: their own shifts, plus who else is on at the same site on the days they work there.
 */
export function visibleShifts<T extends ShiftLike>(actor: Actor, shifts: T[]): T[] {
  if (isAdmin(actor)) return shifts;
  const me = actor.staffId;
  const mine = shifts.filter((s) => s.staffId != null && String(s.staffId) === me);
  const managed = new Set(isSiteManager(actor) ? actor.managedSiteIds.map(String) : []);
  const mySiteDays = new Set(mine.map((s) => `${String(s.siteId)}|${s.localDate}`));
  return shifts
    .filter(
      (s) =>
        (s.staffId != null && String(s.staffId) === me) ||
        managed.has(String(s.siteId)) ||
        mySiteDays.has(`${String(s.siteId)}|${s.localDate}`),
    )
    .map((s) =>
      // Notes on other people's shifts can mention personal matters: admins and managers only.
      managed.has(String(s.siteId)) || (s.staffId != null && String(s.staffId) === me) ? s : { ...s, note: "" },
    );
}
