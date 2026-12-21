"use server";

import { refresh, revalidatePath } from "next/cache";
import { describeError } from "@/lib/errors";
import {
  createOrOpenWeekRoster,
  createRosterWithAi,
  deleteShift,
  saveRosterPlan,
  updateRosterDayStatus,
  type DayStatusInput,
  type PlanItemInput,
} from "@/lib/services/roster";
import { emailRosterToAllStaff } from "@/lib/services/notify";
import { saveShift, type ShiftInput } from "@/lib/services/shifts";
import type { CheckResult } from "@/lib/services/checks";
import { moveShift, suggestStaffForShift, type Suggestion } from "@/lib/services/calendar";
import { approveRoster, checkRoster, publishRoster, returnToDraft } from "@/lib/services/workflow";
import { requireApiActor } from "@/lib/session";
import { after } from "next/server";
import { isTestMode } from "@/lib/google";
import { afterPublish, syncRoster } from "@/lib/services/calendar-sync";

export type RosterActionResult = { error?: string; ok?: string; rosterId?: string };

function revalidateRosterPaths() {
  revalidatePath("/roster");
  revalidatePath("/");
  refresh();
}

export async function openWeekRosterAction(weekDate: string, weeks: 1 | 2 = 1): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    const rosterId = await createOrOpenWeekRoster(actor, weekDate, { weeks });
    revalidateRosterPaths();
    return { ok: "Opened week roster.", rosterId };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function saveRosterPlanAction(
  rosterId: string,
  plans: PlanItemInput[],
  syncSlots: boolean,
): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    const res = await saveRosterPlan(actor, rosterId, plans, { syncSlots });
    revalidateRosterPaths();
    const extra = res.filledOnClosedDays > 0 ? ` (${res.filledOnClosedDays} filled shift(s) kept on closed days)` : "";
    return {
      ok: syncSlots
        ? `Saved site plan. Added ${res.createdSlots} open slot(s), removed ${res.removedSlots} unfilled slot(s).${extra}`
        : "Saved site plan.",
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function createRosterWithAiAction(rosterId: string, useUsualDaysFallback: boolean): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    const res = await createRosterWithAi(actor, rosterId, { useUsualDaysFallback });
    revalidateRosterPaths();
    const modeLabel = res.engine === "gemini" ? "Gemini AI + solver" : "Smart auto-scheduler";
    const slotNote = res.createdSlots > 0 ? `Generated ${res.createdSlots} slot(s) from site requirements · ` : "";
    const gaps =
      res.unfilledReasons.length > 0
        ? ` Unfilled: ${res.unfilledReasons.slice(0, 4).join("; ")}${res.unfilledReasons.length > 4 ? ` (+${res.unfilledReasons.length - 4} more)` : ""}.`
        : "";
    return {
      ok: `${modeLabel}: ${slotNote}Assigned ${res.assigned} shift(s), ${res.remainingUnfilled} still unfilled.${gaps}`,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function saveShiftAction(input: ShiftInput, shiftId?: string): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    await saveShift(actor, input, shiftId);
    revalidateRosterPaths();
    return { ok: shiftId ? "Shift updated." : "Shift added." };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function deleteShiftAction(shiftId: string): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    await deleteShift(actor, shiftId);
    revalidateRosterPaths();
    return { ok: "Shift deleted." };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function checkRosterAction(rosterId: string): Promise<RosterActionResult & { checks?: CheckResult & { status: string } }> {
  try {
    const actor = await requireApiActor();
    const checks = await checkRoster(actor, rosterId);
    revalidateRosterPaths();
    return {
      ok: checks.blockers.length
        ? `${checks.blockers.length} problem(s) must be fixed before this roster can be approved.`
        : `No blocking problems. ${checks.warnings.length} warning(s) to review.`,
      checks,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function approveRosterAction(rosterId: string): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    await approveRoster(actor, rosterId);
    revalidateRosterPaths();
    return { ok: "Roster approved. It can now be published." };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function returnToDraftAction(rosterId: string): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    await returnToDraft(actor, rosterId);
    revalidateRosterPaths();
    return { ok: "Roster returned to draft." };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function publishRosterAction(rosterId: string, acknowledgedWarnings: string[]): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    const res = await publishRoster(actor, rosterId, { acknowledgedWarnings });
    // Google Calendar and staff emails run after the reply; the Calendar & email page shows the outcome.
    after(() => afterPublish(actor, rosterId, res.version));
    revalidateRosterPaths();
    revalidatePath("/rosters");
    revalidatePath("/sync");
    return {
      ok: `Published as version ${res.version} (${res.shifts} shift(s)). Google Calendar and staff emails are being sent now${
        isTestMode() ? " in TEST MODE (test calendar, emails to you only)" : ""
      }. See Calendar & email for the result.`,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function updateRosterDayStatusAction(rosterId: string, input: DayStatusInput): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    const res = await updateRosterDayStatus(actor, rosterId, input);
    revalidateRosterPaths();
    const parts: string[] = [`Updated ${res.updatedSites} branch(es)`];
    if (res.updatedShiftTimes > 0) parts.push(`${res.updatedShiftTimes} shift time(s) updated`);
    if (res.removedShifts > 0) parts.push(`${res.removedShifts} shift(s) removed`);
    if (res.remainingFilled > 0) parts.push(`${res.remainingFilled} assigned shift(s) kept`);
    return { ok: `${parts.join(" · ")}.` };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function moveShiftAction(shiftId: string, siteId: string, localDate: string): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    await moveShift(actor, shiftId, { siteId, localDate });
    revalidateRosterPaths();
    return { ok: "Shift moved." };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function suggestStaffAction(shiftId: string): Promise<{ error?: string; suggestions?: Suggestion[] }> {
  try {
    const actor = await requireApiActor();
    return { suggestions: await suggestStaffForShift(actor, shiftId) };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function sendAllStaffRosterEmailsAction(
  rosterId: string,
  confirmWarnings = false,
): Promise<RosterActionResult & { needsWarningConfirm?: boolean; warnings?: { code: string; message: string }[] }> {
  try {
    const actor = await requireApiActor();
    const res = await emailRosterToAllStaff(actor, rosterId, { confirmWarnings });
    if (res.needsWarningConfirm) {
      return {
        needsWarningConfirm: true,
        warnings: res.warnings,
      };
    }
    if (res.newlyPublished) {
      after(() => syncRoster(actor, rosterId));
    }
    revalidateRosterPaths();
    revalidatePath("/rosters");
    revalidatePath("/sync");
    const n = res.notify!;
    const modeNote = isTestMode() ? " (Test mode: routed to TEST_MODE_EMAIL / logged only)" : "";
    if (n.sent === 0 && n.notSent === 0 && n.failed === 0 && n.skipped > 0) {
      return {
        ok: `Version ${res.version}: all ${n.skipped} rostered staff member(s) were already emailed.`,
      };
    }
    return {
      error: n.failed > 0 && n.sent === 0 ? `Failed to send ${n.failed} staff email(s)${modeNote}.` : undefined,
      ok: `Roster v${res.version}: ${n.sent} emailed, ${n.notSent} logged only, ${n.skipped} already sent, ${n.failed} failed (out of ${n.people} staff)${modeNote}.`,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}

export async function syncRosterAction(rosterId: string): Promise<RosterActionResult> {
  try {
    const actor = await requireApiActor();
    const r = await syncRoster(actor, rosterId);
    revalidateRosterPaths();
    revalidatePath("/sync");
    if (!r.ready) return { error: r.reason ?? "Google Calendar is not connected." };
    return {
      ok: `Google Calendar: ${r.created} created, ${r.updated} updated, ${r.cancelled} cancelled, ${r.unchanged} already up to date${
        r.failed ? `, ${r.failed} failed (will retry)` : ""
      }${r.conflicts ? `, ${r.conflicts} conflict(s) need you` : ""}.`,
    };
  } catch (err) {
    return { error: describeError(err).message };
  }
}
