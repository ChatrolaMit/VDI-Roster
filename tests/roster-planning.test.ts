import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approveRoster, checkRoster, publishRoster, warningKey } from "@/lib/services/workflow";
import { emailRosterToAllStaff } from "@/lib/services/notify";
import { EmailLog, LeaveRequest, Shift } from "@/lib/models";
import {
  approveAllSubmittedAvailability,
  clearAvailability,
  getStaffAvailability,
  listWeekAvailability,
  saveAvailability,
  setAvailabilityApproval,
} from "@/lib/services/availability";
import { getAvailabilityDeadline, sendReceptionAvailabilityEmails } from "@/lib/services/email";
import {
  autoAssignRoster,
  createOrOpenWeekRoster,
  createRosterWithAi,
  deleteShift,
  getRosterCalendar,
  listRosters,
  saveRosterPlan,
  updateRosterDayStatus,
} from "@/lib/services/roster";
import { saveShift } from "@/lib/services/shifts";
import { actorFor, clearDb, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe("weekly availability", () => {
  it("lets staff save their own availability and blocks reading or editing others", async () => {
    const adminDoc = await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] });
    const aliceDoc = await makeStaff({ name: "Alice", roles: ["Sonographer"] });
    const bobDoc = await makeStaff({ name: "Bob", roles: ["Radiographer"] });
    const admin = actorFor(adminDoc);
    const alice = actorFor(aliceDoc);
    const bob = actorFor(bobDoc);

    // Passing a Wednesday normalizes to Monday 2026-12-14.
    await saveAvailability(alice, {
      weekStart: "2026-12-16",
      days: [
        { day: 1, available: true, start: "08:30", end: "17:30" },
        { day: 2, available: true, start: null, end: null },
        { day: 3, available: false, start: null, end: null },
      ],
      note: "Prefer morning start",
    });

    const mine = await getStaffAvailability(alice, "2026-12-14");
    expect(mine.submitted).toBe(true);
    expect(mine.weekStart).toBe("2026-12-14");
    expect(mine.days[0]).toEqual({ day: 1, available: true, start: "08:30", end: "17:30" });
    expect(mine.days[1]).toEqual({ day: 2, available: true, start: null, end: null });
    expect(mine.days[2]).toEqual({ day: 3, available: false, start: null, end: null });
    expect(mine.note).toBe("Prefer morning start");

    await expect(getStaffAvailability(bob, "2026-12-14", String(aliceDoc._id))).rejects.toThrow(/permission/);
    await expect(
      saveAvailability(bob, {
        staffId: String(aliceDoc._id),
        weekStart: "2026-12-14",
        days: [{ day: 1, available: false, start: null, end: null }],
        note: "",
      }),
    ).rejects.toThrow(/permission/);

    const team = await listWeekAvailability(admin, "2026-12-14");
    expect(team.staff.find((s) => s.staffId === String(aliceDoc._id))?.submitted).toBe(true);
    expect(team.staff.find((s) => s.staffId === String(bobDoc._id))?.submitted).toBe(false);
  });

  it("keeps default hours active for receptionists with usualDays configured", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    const rec = await makeStaff({
      name: "Ruby",
      roles: ["Receptionist"],
      usualDays: [{ day: 1, start: "08:30", end: "17:30" }],
    });

    const team = await listWeekAvailability(admin, "2026-12-14");
    const ruby = team.staff.find((s) => s.staffId === String(rec._id));
    expect(ruby?.submitted).toBe(false);
    expect(ruby?.days[0]).toEqual({ day: 1, available: true, start: "08:30", end: "17:30" });
    expect(ruby?.days[1]).toEqual({ day: 2, available: false, start: null, end: null });
  });

  it("rejects invalid availability time windows", async () => {
    const alice = actorFor(await makeStaff({ name: "Alice", roles: ["Sonographer"] }));
    await expect(
      saveAvailability(alice, {
        weekStart: "2026-12-14",
        days: [{ day: 1, available: true, start: "17:00", end: "09:00" }],
        note: "",
      }),
    ).rejects.toThrow(/End time/);
  });
});

describe("roster planning, auto-assignment, and site changes", () => {
  it("plans site working status & role counts, generates slots, and auto-assigns available staff", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    const rowville = await makeSite({
      name: "Rowville",
      hours: [
        { day: 1, open: "08:30", close: "17:30" },
        { day: 2, open: "08:30", close: "17:30" },
      ],
      requirements: [
        { day: 1, role: "Receptionist", count: 1 },
        { day: 1, role: "Sonographer", count: 1 },
      ],
    });
    const carrum = await makeSite({
      name: "Carrum Downs",
      hours: [{ day: 1, open: "08:30", close: "17:30" }],
      requirements: [{ day: 1, role: "Radiographer", count: 1 }],
    });

    const rec = await makeStaff({
      name: "Ruby",
      roles: ["Receptionist"],
      usualDays: [{ day: 1, start: "08:30", end: "17:30" }],
    });
    const son1 = await makeStaff({ name: "Diana", roles: ["Sonographer"] });
    await makeStaff({
      name: "Amanda",
      roles: ["Sonographer"],
      usualDays: [{ day: 1, start: "08:30", end: "17:30" }],
    });
    const rad = await makeStaff({ name: "Rasha", roles: ["Radiographer"] });

    // Receptionist Ruby has NOT submitted availability yet (relies on usualDays fallback).
    // Diana (Sonographer) has approved leave on Monday; Amanda (Sonographer) has usualDays Mon 08:30-17:30.
    // Rasha (Radiographer) gets a week override of 10:00-14:00 (doesn't cover 08:30-17:30).
    await saveAvailability(admin, {
      staffId: String(rad._id),
      weekStart: "2026-12-14",
      days: [{ day: 1, available: true, start: "10:00", end: "14:00" }],
      note: "",
    });
    await LeaveRequest.create({
      staffId: son1._id,
      startDate: "2026-12-14",
      endDate: "2026-12-14",
      type: "annual",
      status: "approved",
    });

    const rosterId = await createOrOpenWeekRoster(admin, "2026-12-14");
    const setup = await saveRosterPlan(
      admin,
      rosterId,
      [
        {
          siteId: String(rowville._id),
          localDate: "2026-12-14",
          working: true,
          requirements: [
            { role: "Receptionist", count: 1 },
            { role: "Sonographer", count: 1 },
            { role: "Radiographer", count: 0 },
          ],
        },
        {
          siteId: String(rowville._id),
          localDate: "2026-12-15",
          working: false,
          requirements: [],
        },
        {
          siteId: String(carrum._id),
          localDate: "2026-12-14",
          working: true,
          requirements: [{ role: "Radiographer", count: 1 }],
        },
      ],
      { syncSlots: true },
    );
    expect(setup.createdSlots).toBe(3);

    // Without usualDays fallback for receptionists: Amanda (Sonographer) is STILL assigned from her default days; Ruby waits; Rasha's override 10-14 doesn't cover 08:30-17:30.
    const firstPass = await autoAssignRoster(admin, rosterId, { useUsualDaysFallback: false });
    expect(firstPass.assigned).toBe(1);
    expect(firstPass.remainingUnfilled).toBe(2);

    // With usualDays fallback for receptionists: Ruby gets Receptionist.
    const secondPass = await autoAssignRoster(admin, rosterId, { useUsualDaysFallback: true });
    expect(secondPass.assigned).toBe(1);
    expect(secondPass.remainingUnfilled).toBe(1);

    const cal = await getRosterCalendar(admin, rosterId);
    const rowvilleRec = cal.shifts.find((s) => s.siteId === String(rowville._id) && s.role === "Receptionist");
    const rowvilleSon = cal.shifts.find((s) => s.siteId === String(rowville._id) && s.role === "Sonographer");
    const carrumRad = cal.shifts.find((s) => s.siteId === String(carrum._id) && s.role === "Radiographer");
    expect(rowvilleRec?.staffName).toBe("Ruby");
    expect(rowvilleSon?.staffName).toBe("Amanda");
    expect(carrumRad?.status).toBe("unfilled");

    // Move Ruby's shift to Carrum Downs directly on the calendar.
    await saveShift(
      admin,
      {
        rosterId,
        siteId: String(carrum._id),
        role: "Receptionist",
        staffId: String(rec._id),
        status: "filled",
        localDate: "2026-12-14",
        start: "08:30",
        end: "17:30",
        note: "Covering Carrum",
      },
      rowvilleRec!.id,
    );
    const updatedShift = await Shift.findById(rowvilleRec!.id).lean();
    expect(String(updatedShift?.siteId)).toBe(String(carrum._id));

    // Delete the remaining unfilled Radiographer slot, then publish.
    await deleteShift(admin, carrumRad!.id);
    const checked = await checkRoster(admin, rosterId);
    expect(checked.blockers.map((b) => b.code)).toEqual([]);
    await approveRoster(admin, rosterId);
    await publishRoster(admin, rosterId, { acknowledgedWarnings: checked.warnings.map(warningKey) });

    // Non-admin staff can read the published roster, without receiving colleagues' availability options.
    const staffActor = actorFor(rec);
    const staffRosters = await listRosters(staffActor);
    expect(staffRosters).toHaveLength(1);
    const staffCal = await getRosterCalendar(staffActor, rosterId);
    expect(staffCal.staffOptions).toEqual([]);
    expect(staffCal.shifts.some((s) => s.staffName === "Ruby")).toBe(true);
  });

  it("treats radiographers/sonographers without usualDays as working every day, unless overridden", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    const site = await makeSite({
      name: "Rowville",
      hours: [
        { day: 1, open: "08:30", close: "17:30" },
        { day: 2, open: "08:30", close: "17:30" },
      ],
    });
    const radEveryday = await makeStaff({ name: "Bakri", roles: ["Radiographer"] }); // no usualDays -> every day
    const radMonOnly = await makeStaff({
      name: "Alisa",
      roles: ["Radiographer"],
      usualDays: [{ day: 1, start: "08:30", end: "17:30" }],
    });

    const rosterId = await createOrOpenWeekRoster(admin, "2026-12-14");
    await saveRosterPlan(
      admin,
      rosterId,
      [
        { siteId: String(site._id), localDate: "2026-12-14", working: true, requirements: [{ role: "Radiographer", count: 1 }] },
        { siteId: String(site._id), localDate: "2026-12-15", working: true, requirements: [{ role: "Radiographer", count: 2 }] },
      ],
      { syncSlots: true },
    );

    // On Tuesday, only Bakri (everyday) is available; Alisa (Mon only) is not.
    const pass1 = await autoAssignRoster(admin, rosterId, { useUsualDaysFallback: false });
    expect(pass1.assigned).toBe(2);
    expect(pass1.remainingUnfilled).toBe(1);

    // Admin overrides Alisa for this week to also work Tuesday, then clears it back to default afterward.
    await saveAvailability(admin, {
      staffId: String(radMonOnly._id),
      weekStart: "2026-12-14",
      days: [
        { day: 1, available: true, start: "08:30", end: "17:30" },
        { day: 2, available: true, start: "08:30", end: "17:30" },
      ],
      note: "Extra Tuesday",
    });
    const pass2 = await autoAssignRoster(admin, rosterId, { useUsualDaysFallback: false });
    expect(pass2.assigned).toBe(1);
    expect(pass2.remainingUnfilled).toBe(0);

    await clearAvailability(admin, String(radMonOnly._id), "2026-12-14");
    const resetView = await getStaffAvailability(admin, "2026-12-14", String(radMonOnly._id));
    expect(resetView.submitted).toBe(false);
    expect(resetView.days[0].available).toBe(true);
    expect(resetView.days[1].available).toBe(false);

    const bakriView = await getStaffAvailability(admin, "2026-12-14", String(radEveryday._id));
    expect(bakriView.clinicalDefault).toBe(true);
    expect(bakriView.days.every((d) => d.available)).toBe(true);
  });

  it("marks days as reduced hours, not working, or public holiday from the calendar", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    const rowville = await makeSite({
      name: "Rowville",
      hours: [
        { day: 1, open: "08:30", close: "17:30" },
        { day: 2, open: "08:30", close: "17:30" },
      ],
    });
    const carrum = await makeSite({
      name: "Carrum Downs",
      hours: [
        { day: 1, open: "08:30", close: "17:30" },
        { day: 2, open: "08:30", close: "17:30" },
      ],
    });
    const rad = await makeStaff({ name: "Bakri", roles: ["Radiographer"] });

    const rosterId = await createOrOpenWeekRoster(admin, "2026-12-14");
    await saveRosterPlan(
      admin,
      rosterId,
      [
        { siteId: String(rowville._id), localDate: "2026-12-14", working: true, requirements: [{ role: "Radiographer", count: 1 }] },
        { siteId: String(rowville._id), localDate: "2026-12-15", working: true, requirements: [{ role: "Radiographer", count: 1 }] },
        { siteId: String(carrum._id), localDate: "2026-12-15", working: true, requirements: [{ role: "Radiographer", count: 1 }] },
      ],
      { syncSlots: true },
    );
    await autoAssignRoster(admin, rosterId);

    // 1. Reduce Rowville Monday hours to 09:00-13:00 and update shift times.
    const reduced = await updateRosterDayStatus(admin, rosterId, {
      siteId: String(rowville._id),
      localDate: "2026-12-14",
      dayStatus: "reduced_hours",
      working: true,
      open: "09:00",
      close: "13:00",
      note: "Half day",
      updateShiftTimes: true,
    });
    expect(reduced.updatedShiftTimes).toBe(1);

    let cal = await getRosterCalendar(admin, rosterId);
    const monPlan = cal.plans.find((p) => p.siteId === String(rowville._id) && p.localDate === "2026-12-14");
    expect(monPlan).toMatchObject({ working: true, dayStatus: "reduced_hours", open: "09:00", close: "13:00", note: "Half day" });
    const monShift = cal.shifts.find((s) => s.siteId === String(rowville._id) && s.localDate === "2026-12-14");
    expect(monShift).toMatchObject({ start: "09:00", end: "13:00" });

    // 2. Mark Tuesday 2026-12-15 as a Public holiday across all branches, keeping assigned shifts unless removeFilled=true.
    const holiday = await updateRosterDayStatus(admin, rosterId, {
      siteId: String(rowville._id),
      localDate: "2026-12-15",
      dayStatus: "public_holiday",
      working: false,
      note: "Public holiday",
      applyToAllSites: true,
      removeUnfilled: true,
      removeFilled: false,
    });
    expect(holiday.updatedSites).toBe(2);
    expect(holiday.removedShifts).toBe(1); // Carrum had 1 unfilled shift since Bakri was at Rowville.
    expect(holiday.remainingFilled).toBe(1);

    cal = await getRosterCalendar(admin, rosterId);
    expect(cal.plans.filter((p) => p.localDate === "2026-12-15").every((p) => !p.working && p.dayStatus === "public_holiday")).toBe(true);

    // 3. Remove the assigned shift when closing Rowville Tuesday completely.
    const closed = await updateRosterDayStatus(admin, rosterId, {
      siteId: String(rowville._id),
      localDate: "2026-12-15",
      dayStatus: "closed",
      working: false,
      note: "Closed",
      removeUnfilled: true,
      removeFilled: true,
    });
    expect(closed.removedShifts).toBe(1);
    expect(await Shift.countDocuments({ rosterId, siteId: rowville._id, localDate: "2026-12-15" })).toBe(0);

    await expect(
      updateRosterDayStatus(actorFor(rad), rosterId, {
        siteId: String(rowville._id),
        localDate: "2026-12-14",
        dayStatus: "closed",
        working: false,
      }),
    ).rejects.toThrow(/permission/);
  });

  it("sends one-click receptionist availability emails with Saturday 11:59 PM deadline", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    const rec1 = await makeStaff({ name: "Ruby", email: "ruby@vicimaging.com.au", roles: ["Receptionist"] });
    const rec2 = await makeStaff({ name: "Prachi", email: "prachi@vicimaging.com.au", roles: ["Receptionist"] });
    await makeStaff({ name: "Bakri", email: "bakri@vicimaging.com.au", roles: ["Radiographer"] });
    await makeStaff({ name: "Inactive", email: "old@vicimaging.com.au", roles: ["Receptionist"], active: false });

    const beforeDeadline = getAvailabilityDeadline("2026-12-14", new Date("2026-12-12T12:00:00Z")); // 11:00 pm Melbourne
    expect(beforeDeadline.deadlineDate).toBe("2026-12-12");
    expect(beforeDeadline.label).toBe("Saturday 12/12/2026, 11:59 pm");
    expect(beforeDeadline.passed).toBe(false);

    const afterDeadline = getAvailabilityDeadline("2026-12-14", new Date("2026-12-12T13:05:00Z")); // 12:05 am Sun Melbourne (AEDT +11)
    expect(afterDeadline.passed).toBe(true);

    // One receptionist submits availability; onlyPending should skip her.
    await saveAvailability(actorFor(rec1), {
      weekStart: "2026-12-14",
      days: [{ day: 1, available: true, start: "08:30", end: "17:30" }],
      note: "",
    });

    const allRes = await sendReceptionAvailabilityEmails(admin, "2026-12-14", { onlyPending: false });
    expect(allRes.totalMatched).toBe(2);
    // No email provider in tests: recorded in the log, honestly marked as not delivered.
    expect(allRes.sentCount).toBe(0);
    expect(allRes.notSentCount).toBe(2);
    expect(allRes.recipients.map((r) => r.name)).toEqual(["Prachi", "Ruby"]);
    expect(await EmailLog.countDocuments({ kind: "availability" })).toBe(2);

    const pendingRes = await sendReceptionAvailabilityEmails(admin, "2026-12-14", { onlyPending: true });
    expect(pendingRes.totalMatched).toBe(1);
    expect(pendingRes.recipients.map((r) => r.name)).toEqual(["Prachi"]);

    await expect(sendReceptionAvailabilityEmails(actorFor(rec2), "2026-12-14")).rejects.toThrow(/permission/);
  });

  it("never emails real staff in test mode, even with a provider key and no test address", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    await makeStaff({ name: "Ruby", email: "ruby@vicimaging.com.au", roles: ["Receptionist"] });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("TEST_MODE", "true");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    try {
      vi.stubEnv("TEST_MODE_EMAIL", "");
      const blank = await sendReceptionAvailabilityEmails(admin, "2026-12-14");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(blank.notSentCount).toBe(1);

      vi.stubEnv("TEST_MODE_EMAIL", "owner@example.org");
      const routed = await sendReceptionAvailabilityEmails(admin, "2026-12-14");
      expect(routed.sentCount).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
      expect(body.to).toEqual(["owner@example.org"]);
      expect(JSON.stringify(body)).not.toContain("ruby@vicimaging.com.au\"]");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("creates a roster with AI/solver using MRV constraint solving and site preference notes", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    // Carrum opens 09:00-17:00, Rowville opens 08:30-17:30.
    // Note: Rowville is alphabetically AFTER Carrum, so MRV must prioritize the tighter 08:30-17:30 shift!
    const carrum = await makeSite({
      name: "Carrum Downs",
      hours: [{ day: 1, open: "09:00", close: "17:00" }],
      requirements: [{ day: 1, role: "Receptionist", count: 1 }],
    });
    const rowville = await makeSite({
      name: "Rowville",
      hours: [{ day: 1, open: "08:30", close: "17:30" }],
      requirements: [{ day: 1, role: "Receptionist", count: 1 }],
    });

    const alice = await makeStaff({ name: "Alice", roles: ["Receptionist"] });
    const bob = await makeStaff({ name: "Bob", roles: ["Receptionist"] });

    // Alice can cover 08:30-17:30 (both sites); Bob can only cover 09:00-17:00 (Carrum only).
    await saveAvailability(actorFor(alice), {
      weekStart: "2026-12-14",
      days: [{ day: 1, available: true, start: "08:30", end: "17:30" }],
      note: "",
    });
    await saveAvailability(actorFor(bob), {
      weekStart: "2026-12-14",
      days: [{ day: 1, available: true, start: "09:00", end: "17:00" }],
      note: "",
    });

    const rosterId = await createOrOpenWeekRoster(admin, "2026-12-14");
    const res = await createRosterWithAi(admin, rosterId);
    expect(res.createdSlots).toBe(2);
    expect(res.assigned).toBe(2);
    expect(res.remainingUnfilled).toBe(0);

    const cal = await getRosterCalendar(admin, rosterId);
    expect(cal.shifts.find((s) => s.siteId === String(rowville._id))?.staffName).toBe("Alice");
    expect(cal.shifts.find((s) => s.siteId === String(carrum._id))?.staffName).toBe("Bob");
  });

  it("tracks reception requests vs responses, enforces maxDays, and emails all rostered staff in one click", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    const rowville = await makeSite({
      name: "Rowville",
      hours: [
        { day: 1, open: "08:30", close: "17:30" },
        { day: 2, open: "08:30", close: "17:30" },
      ],
      requirements: [
        { day: 1, role: "Receptionist", count: 1 },
        { day: 1, role: "Sonographer", count: 1 },
        { day: 2, role: "Receptionist", count: 1 },
        { day: 2, role: "Radiographer", count: 1 },
      ],
    });
    const rec1 = await makeStaff({ name: "Ruby", email: "ruby@vicimaging.com.au", roles: ["Receptionist"] });
    const rec2 = await makeStaff({ name: "Prachi", email: "prachi@vicimaging.com.au", roles: ["Receptionist"] });
    await makeStaff({ name: "Diana", email: "diana@vicimaging.com.au", roles: ["Sonographer"], registrationExpiry: "2028-01-01" });
    await makeStaff({ name: "Bakri", email: "bakri@vicimaging.com.au", roles: ["Radiographer"], registrationExpiry: "2028-01-01" });

    // Send availability request to receptionists for the week.
    await sendReceptionAvailabilityEmails(admin, "2026-12-14");

    // Ruby replies saying she can work Mon or Tue, but at most maxDays: 1 day total.
    await saveAvailability(actorFor(rec1), {
      weekStart: "2026-12-14",
      maxDays: 1,
      days: [
        { day: 1, available: true, start: "08:30", end: "17:30" },
        { day: 2, available: true, start: "08:30", end: "17:30" },
      ],
      note: "",
    });

    const weekSummary = await listWeekAvailability(admin, "2026-12-14");
    expect(weekSummary.receptionSummary).toEqual({
      totalReceptionists: 2,
      requestedCount: 2,
      respondedCount: 1,
      pendingNames: ["Prachi"],
    });
    expect(weekSummary.staff.find((s) => s.staffId === String(rec1._id))?.maxDays).toBe(1);
    expect(weekSummary.staff.find((s) => s.staffId === String(rec2._id))?.emailRequested).toBe(true);

    // Admin fills Prachi's availability for Mon & Tue too, with maxDays: 1.
    await saveAvailability(admin, {
      staffId: String(rec2._id),
      weekStart: "2026-12-14",
      maxDays: 1,
      days: [
        { day: 1, available: true, start: "08:30", end: "17:30" },
        { day: 2, available: true, start: "08:30", end: "17:30" },
      ],
      note: "",
    });

    const rosterId = await createOrOpenWeekRoster(admin, "2026-12-14");
    const created = await createRosterWithAi(admin, rosterId);
    expect(created.createdSlots).toBe(4);
    expect(created.assigned).toBe(4);
    expect(created.remainingUnfilled).toBe(0);

    const cal = await getRosterCalendar(admin, rosterId);
    const recShifts = cal.shifts.filter((s) => s.siteId === String(rowville._id) && s.role === "Receptionist");
    // Because both Ruby and Prachi capped maxDays at 1, each gets exactly 1 day instead of one getting both days.
    expect(new Set(recShifts.map((s) => s.staffName)).size).toBe(2);

    // One-click email roster: first flags short-notice warning (<2 weeks away), then confirms & emails all 4 rostered staff.
    const checkFirst = await emailRosterToAllStaff(admin, rosterId);
    expect(checkFirst.needsWarningConfirm).toBe(true);
    expect(checkFirst.warnings.some((w) => w.code === "publish_short_notice")).toBe(true);

    const emailed = await emailRosterToAllStaff(admin, rosterId, { confirmWarnings: true });
    expect(emailed.newlyPublished).toBe(true);
    expect(emailed.needsWarningConfirm).toBe(false);
    // 4 distinct staff: Ruby, Prachi, Diana, Bakri.
    expect(emailed.notify?.people).toBe(4);
  });

  it("creates staggered 8h30m opening and closing shifts when 2 receptionists are required", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    const site = await makeSite({
      name: "Carrum Downs",
      hours: [
        { day: 1, open: "08:30", close: "17:30" },
        { day: 6, open: "08:30", close: "13:30" },
      ],
      requirements: [
        { day: 1, role: "Receptionist", count: 2 },
        { day: 6, role: "Receptionist", count: 2 },
      ],
    });
    const rosterId = await createOrOpenWeekRoster(admin, "2026-12-21");
    await saveRosterPlan(
      admin,
      rosterId,
      [
        {
          siteId: String(site._id),
          localDate: "2026-12-21",
          working: true,
          requirements: [{ role: "Receptionist", count: 2 }],
        },
        {
          siteId: String(site._id),
          localDate: "2026-12-26",
          working: true,
          requirements: [{ role: "Receptionist", count: 2 }],
        },
      ],
      { syncSlots: true },
    );

    const cal = await getRosterCalendar(admin, rosterId);
    const monShifts = cal.shifts
      .filter((s) => s.localDate === "2026-12-21" && s.role === "Receptionist")
      .map((s) => `${s.start}-${s.end}`)
      .sort();
    expect(monShifts).toEqual(["08:30-17:00", "09:00-17:30"]);

    // Saturday span is 5h <= 8h30m, so both keep full Saturday hours.
    const satShifts = cal.shifts
      .filter((s) => s.localDate === "2026-12-26" && s.role === "Receptionist")
      .map((s) => `${s.start}-${s.end}`);
    expect(satShifts).toEqual(["08:30-13:30", "08:30-13:30"]);
  });

  it("never emails full-time staff for availability and excludes them from pending counts", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    await makeStaff({
      name: "FullTimeRec",
      email: "ft@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "full_time",
    });
    await makeStaff({
      name: "CasualRec",
      email: "casual@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "casual",
    });

    const emailRes = await sendReceptionAvailabilityEmails(admin, "2026-12-21");
    expect(emailRes.totalMatched).toBe(1);
    expect(emailRes.recipients.map((r) => r.name)).toEqual(["CasualRec"]);

    const weekSummary = await listWeekAvailability(admin, "2026-12-21");
    expect(weekSummary.receptionSummary).toEqual({
      totalReceptionists: 1,
      requestedCount: 1,
      respondedCount: 0,
      pendingNames: ["CasualRec"],
    });
  });

  it("handles full 3-site week with 10+ staff covering staggered reception, full-time skip, visa maxDays, leave, reduced hours, and republish emails", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    const weekdayHours = [1, 2, 3, 4, 5].map((day) => ({ day, open: "08:30", close: "17:30" }));

    // 3 clinics: Carrum Downs (2 REC on Mon/Tue -> staggered 8h30m), Rowville (reduced hours Wed + closed Fri), Clyde North (closed Fri).
    const carrum = await makeSite({
      name: "Carrum Downs",
      hours: [...weekdayHours, { day: 6, open: "08:30", close: "13:30" }],
      requirements: [
        { day: 1, role: "Receptionist", count: 2 },
        { day: 1, role: "Sonographer", count: 1 },
        { day: 1, role: "Radiographer", count: 1 },
        { day: 2, role: "Receptionist", count: 2 },
        { day: 2, role: "Sonographer", count: 1 },
        { day: 6, role: "Receptionist", count: 1 },
      ],
    });
    const rowville = await makeSite({
      name: "Rowville",
      hours: weekdayHours,
      requirements: [
        { day: 1, role: "Receptionist", count: 1 },
        { day: 1, role: "Radiographer", count: 1 },
        { day: 3, role: "Receptionist", count: 1 },
      ],
    });
    const clyde = await makeSite({
      name: "Clyde North",
      hours: weekdayHours,
      requirements: [
        { day: 1, role: "Receptionist", count: 1 },
        { day: 1, role: "Sonographer", count: 1 },
        { day: 4, role: "Radiographer", count: 1 },
      ],
    });

    // Onboard 10 staff across roles & employment types (week 2027-01-18..2027-01-24).
    const ftRec = await makeStaff({
      name: "Chloe FT",
      email: "chloe@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "full_time",
      usualDays: [1, 2, 3, 4, 5].map((day) => ({ day, start: "08:30", end: "17:30" })),
    });
    const visaRec = await makeStaff({
      name: "Meera Visa",
      email: "meera@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "part_time",
    });
    const openRec = await makeStaff({
      name: "Noah Opening",
      email: "noah@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "casual",
    });
    const closeRec = await makeStaff({
      name: "Olivia Closing",
      email: "olivia@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "casual",
    });
    const leaveRec = await makeStaff({
      name: "Priya Leave",
      email: "priya@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "casual",
    });
    const flexRec = await makeStaff({
      name: "Quinn Flex",
      email: "quinn@vicimaging.com.au",
      roles: ["Receptionist"],
      employmentType: "casual",
    });

    // Clinical staff (2 Sonographers, 2 Radiographers) with valid registrationExpiry.
    await makeStaff({
      name: "Son Everyday",
      email: "sone@vicimaging.com.au",
      roles: ["Sonographer"],
      employmentType: "full_time",
      registrationExpiry: "2028-06-01",
    });
    await makeStaff({
      name: "Son MonTue",
      email: "sonm@vicimaging.com.au",
      roles: ["Sonographer"],
      employmentType: "part_time",
      usualDays: [1, 2].map((day) => ({ day, start: "08:30", end: "17:30" })),
      registrationExpiry: "2028-06-01",
    });
    const rad1 = await makeStaff({
      name: "Rad Full",
      email: "rad1@vicimaging.com.au",
      roles: ["Radiographer"],
      employmentType: "full_time",
      registrationExpiry: "2028-06-01",
    });
    await makeStaff({
      name: "Rad Multi",
      email: "rad2@vicimaging.com.au",
      roles: ["Radiographer"],
      employmentType: "part_time",
      usualDays: [1, 2, 3, 4].map((day) => ({ day, start: "08:30", end: "17:30" })),
      registrationExpiry: "2028-06-01",
    });

    // Approved leave for Priya Leave on Tuesday 2027-01-19.
    await LeaveRequest.create({
      staffId: leaveRec._id,
      startDate: "2027-01-19",
      endDate: "2027-01-19",
      type: "annual",
      status: "approved",
    });

    // Step 1: Open future week (2027-01-18) and save site plans across all 3 clinics.
    const weekStart = "2027-01-18";
    const rosterId = await createOrOpenWeekRoster(admin, weekStart);

    // Adjust Rowville Wednesday to reduced hours (09:00-13:00) and Friday as public holiday.
    await updateRosterDayStatus(admin, rosterId, {
      siteId: String(rowville._id),
      localDate: "2027-01-20",
      dayStatus: "reduced_hours",
      working: true,
      open: "09:00",
      close: "13:00",
      note: "Reduced Wednesday",
      updateShiftTimes: true,
    });
    await updateRosterDayStatus(admin, rosterId, {
      siteId: String(rowville._id),
      localDate: "2027-01-22",
      dayStatus: "public_holiday",
      working: false,
      note: "Holiday",
      removeUnfilled: true,
    });

    // Step 2: Send availability emails -> must skip full-time Chloe FT and clinical staff, emailing only the 5 non-FT receptionists.
    const sentAll = await sendReceptionAvailabilityEmails(admin, weekStart);
    expect(sentAll.totalMatched).toBe(5);
    expect(sentAll.recipients.map((r) => r.name)).toEqual([
      "Meera Visa",
      "Noah Opening",
      "Olivia Closing",
      "Priya Leave",
      "Quinn Flex",
    ]);

    // Staff submit availability with visa maxDays & staggered window timings.
    await saveAvailability(actorFor(visaRec), {
      weekStart,
      maxDays: 2, // Visa cap: at most 2 working days for the whole week across all 3 clinics!
      days: [1, 2, 3, 4, 5, 6].map((day) => ({ day, available: true, start: "08:30", end: "17:30" })),
      note: "Visa max 2 days",
    });
    await saveAvailability(actorFor(openRec), {
      weekStart,
      maxDays: 4,
      days: [1, 2].map((day) => ({ day, available: true, start: "08:30", end: "17:00" })), // Exact opening shift window
      note: "Opening only",
    });
    await saveAvailability(actorFor(closeRec), {
      weekStart,
      maxDays: 4,
      days: [1, 2].map((day) => ({ day, available: true, start: "09:00", end: "17:30" })), // Exact closing shift window
      note: "Closing only",
    });

    // Check tracking summary before Priya & Quinn respond -> 5 requested, 3 responded, 2 pending!
    const midTracking = await listWeekAvailability(admin, weekStart);
    expect(midTracking.receptionSummary).toEqual({
      totalReceptionists: 5,
      requestedCount: 5,
      respondedCount: 3,
      pendingNames: ["Priya Leave", "Quinn Flex"],
    });

    // Reminder to pending should email ONLY Priya & Quinn.
    const reminders = await sendReceptionAvailabilityEmails(admin, weekStart, { onlyPending: true });
    expect(reminders.recipients.map((r) => r.name)).toEqual(["Priya Leave", "Quinn Flex"]);

    await saveAvailability(actorFor(leaveRec), {
      weekStart,
      maxDays: 3,
      days: [
        { day: 1, available: true, start: "08:30", end: "17:30" },
        { day: 2, available: true, start: "08:30", end: "17:30" }, // Even if ticked, Tuesday has approved Leave!
        { day: 6, available: true, start: "08:30", end: "13:30" },
      ],
      note: "",
    });
    await saveAvailability(actorFor(flexRec), {
      weekStart,
      maxDays: 5,
      days: [1, 2, 3, 6].map((day) => ({ day, available: true, start: "08:30", end: "17:30" })),
      note: "",
    });

    // Admin gives Rad Full Thursday off via week override.
    await saveAvailability(admin, {
      staffId: String(rad1._id),
      weekStart,
      days: [1, 2, 3, 5].map((day) => ({ day, available: true, start: "08:30", end: "17:30" })),
      note: "Admin set Thursday off",
    });

    // Step 3: Auto-create roster across all 3 clinics.
    const created = await createRosterWithAi(admin, rosterId);
    expect(created.remainingUnfilled).toBe(0);

    const cal = await getRosterCalendar(admin, rosterId);
    const filled = cal.shifts.filter((s) => s.status === "filled");
    expect(filled.length).toBeGreaterThanOrEqual(13);

    // Verify Carrum Downs Monday & Tuesday reception shifts are staggered 08:30-17:00 & 09:00-17:30 (8h30m each).
    for (const date of ["2027-01-18", "2027-01-19"]) {
      const carrumRecs = filled
        .filter((s) => s.siteId === String(carrum._id) && s.localDate === date && s.role === "Receptionist")
        .map((s) => `${s.start}-${s.end}`)
        .sort();
      expect(carrumRecs).toEqual(["08:30-17:00", "09:00-17:30"]);
    }

    // Verify Rowville Wednesday kept reduced hours (09:00-13:00).
    const rowWed = filled.find((s) => s.siteId === String(rowville._id) && s.localDate === "2027-01-20");
    expect(rowWed).toMatchObject({ start: "09:00", end: "13:00" });

    // Verify Meera Visa respects visa maxDays: 2 across all 3 sites combined.
    const meeraDays = new Set(filled.filter((s) => s.staffId === String(visaRec._id)).map((s) => s.localDate));
    expect(meeraDays.size).toBeLessThanOrEqual(2);

    // Verify Priya Leave is never assigned on Tuesday 2027-01-19 (approved leave).
    expect(filled.some((s) => s.staffId === String(leaveRec._id) && s.localDate === "2027-01-19")).toBe(false);

    // Verify full-time Chloe FT was rostered from her default days even without email/reply.
    expect(filled.some((s) => s.staffId === String(ftRec._id))).toBe(true);

    // Verify Rad Full was NOT assigned Thursday 2027-01-21 (admin override); Rad Multi covers Clyde North Thursday instead.
    const clydeThuRad = filled.find((s) => s.siteId === String(clyde._id) && s.localDate === "2027-01-21" && s.role === "Radiographer");
    expect(clydeThuRad?.staffName).toBe("Rad Multi");

    // Verify NO person is double-booked on the same date at two different clinics.
    const seenPersonDate = new Set<string>();
    for (const s of filled) {
      const k = `${s.staffId}_${s.localDate}`;
      expect(seenPersonDate.has(k)).toBe(false);
      seenPersonDate.add(k);
    }

    // Step 4: One-click publish & email everyone (v1), then edit a shift and verify incremental v2 change notification.
    const pub1 = await emailRosterToAllStaff(admin, rosterId);
    expect(pub1.needsWarningConfirm).toBe(false);
    expect(pub1.newlyPublished).toBe(true);
    expect(pub1.version).toBe(1);
    expect(pub1.notify?.people).toBeGreaterThanOrEqual(6);

    // Manual admin change: adjust Rowville Wed shift end time to 13:30 and re-email affected person only.
    await saveShift(
      admin,
      {
        rosterId,
        siteId: String(rowville._id),
        role: "Receptionist",
        staffId: rowWed!.staffId,
        status: "filled",
        localDate: "2027-01-20",
        start: "09:00",
        end: "13:30",
        note: "Extended 30m",
      },
      rowWed!.id,
    );
    const pub2 = await emailRosterToAllStaff(admin, rosterId, { confirmWarnings: true });
    expect(pub2.newlyPublished).toBe(true);
    expect(pub2.version).toBe(2);
    // Only the 1 person whose shift changed receives the v2 update email!
    expect(pub2.notify?.people).toBe(1);
  });

  it("deep edge cases: 1->2 staggered bump, day-status restore, maxDays=0, and over_max_days manual warning", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"], active: true }));
    const site = await makeSite({
      name: "Carrum Downs",
      hours: [
        { day: 1, open: "08:30", close: "17:30" },
        { day: 2, open: "08:30", close: "17:30" },
      ],
    });
    const recZero = await makeStaff({ name: "ZeroCap", roles: ["Receptionist"] });
    const recOne = await makeStaff({ name: "OneCap", roles: ["Receptionist"] });

    // ZeroCap sets maxDays: 0 despite ticking Monday -> must never be assigned.
    await saveAvailability(actorFor(recZero), {
      weekStart: "2027-02-01",
      maxDays: 0,
      days: [{ day: 1, available: true, start: "08:30", end: "17:30" }],
      note: "",
    });
    await saveAvailability(actorFor(recOne), {
      weekStart: "2027-02-01",
      maxDays: 1,
      days: [
        { day: 1, available: true, start: "08:30", end: "17:30" },
        { day: 2, available: true, start: "08:30", end: "17:30" },
      ],
      note: "",
    });

    const rosterId = await createOrOpenWeekRoster(admin, "2027-02-01");
    // Start with 1 Receptionist on Monday, then bump 1 -> 2 Receptionists.
    await saveRosterPlan(
      admin,
      rosterId,
      [{ siteId: String(site._id), localDate: "2027-02-01", working: true, requirements: [{ role: "Receptionist", count: 1 }] }],
      { syncSlots: true },
    );
    await saveRosterPlan(
      admin,
      rosterId,
      [{ siteId: String(site._id), localDate: "2027-02-01", working: true, requirements: [{ role: "Receptionist", count: 2 }] }],
      { syncSlots: true },
    );

    let cal = await getRosterCalendar(admin, rosterId);
    expect(
      cal.shifts.filter((s) => s.localDate === "2027-02-01").map((s) => `${s.start}-${s.end}`).sort(),
    ).toEqual(["08:30-17:00", "09:00-17:30"]);

    // Reduce Monday hours to 09:00-13:00, then restore to 08:30-17:30 -> must preserve staggered 8h30m windows.
    await updateRosterDayStatus(admin, rosterId, {
      siteId: String(site._id),
      localDate: "2027-02-01",
      dayStatus: "reduced_hours",
      working: true,
      open: "09:00",
      close: "13:00",
      updateShiftTimes: true,
    });
    cal = await getRosterCalendar(admin, rosterId);
    expect(cal.shifts.filter((s) => s.localDate === "2027-02-01").map((s) => `${s.start}-${s.end}`)).toEqual([
      "09:00-13:00",
      "09:00-13:00",
    ]);

    await updateRosterDayStatus(admin, rosterId, {
      siteId: String(site._id),
      localDate: "2027-02-01",
      dayStatus: "working",
      working: true,
      open: "08:30",
      close: "17:30",
      updateShiftTimes: true,
    });
    cal = await getRosterCalendar(admin, rosterId);
    expect(
      cal.shifts.filter((s) => s.localDate === "2027-02-01").map((s) => `${s.start}-${s.end}`).sort(),
    ).toEqual(["08:30-17:00", "09:00-17:30"]);

    // Auto-assign: ZeroCap gets 0 shifts (maxDays=0); OneCap gets 1 shift (maxDays=1).
    const ai = await autoAssignRoster(admin, rosterId);
    expect(ai.assigned).toBe(1);
    expect(ai.remainingUnfilled).toBe(1);

    // Manually book OneCap onto a 2nd day (Tuesday) -> checkRoster must warn with over_max_days!
    await saveShift(admin, {
      rosterId,
      siteId: String(site._id),
      role: "Receptionist",
      staffId: String(recOne._id),
      status: "filled",
      localDate: "2027-02-02",
      start: "08:30",
      end: "17:30",
      note: "",
    });
    const checked = await checkRoster(admin, rosterId);
    expect(checked.warnings.some((w) => w.code === "over_max_days" && w.staffId === String(recOne._id))).toBe(true);
  });

  it("skips clinicians with expired registration during auto-assign, restores full hours when reducing 2->1 receptionists, and rejects out-of-range dates in saveShift", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    const site = await makeSite({
      name: "Carrum Downs",
      hours: [{ day: 1, open: "08:30", close: "17:30" }],
    });
    const expiredRad = await makeStaff({
      name: "Expired Rad",
      roles: ["Radiographer"],
      registrationExpiry: "2027-01-31",
    });
    const validRad = await makeStaff({
      name: "Valid Rad",
      roles: ["Radiographer"],
      registrationExpiry: "2030-01-01",
    });

    const rosterId = await createOrOpenWeekRoster(admin, "2027-02-01");
    await saveRosterPlan(
      admin,
      rosterId,
      [
        {
          siteId: String(site._id),
          localDate: "2027-02-01",
          working: true,
          requirements: [
            { role: "Receptionist", count: 2 },
            { role: "Radiographer", count: 1 },
          ],
        },
      ],
      { syncSlots: true },
    );

    // Reducing 2 -> 1 receptionists restores full 08:30-17:30 coverage.
    await saveRosterPlan(
      admin,
      rosterId,
      [
        {
          siteId: String(site._id),
          localDate: "2027-02-01",
          working: true,
          requirements: [
            { role: "Receptionist", count: 1 },
            { role: "Radiographer", count: 1 },
          ],
        },
      ],
      { syncSlots: true },
    );
    const calBefore = await getRosterCalendar(admin, rosterId);
    const recShift = calBefore.shifts.find((s) => s.role === "Receptionist" && s.localDate === "2027-02-01");
    expect(`${recShift?.start}-${recShift?.end}`).toBe("08:30-17:30");

    // Auto-assign skips expiredRad and picks validRad.
    await autoAssignRoster(admin, rosterId);
    const calAfter = await getRosterCalendar(admin, rosterId);
    const radShift = calAfter.shifts.find((s) => s.role === "Radiographer" && s.localDate === "2027-02-01");
    expect(radShift?.staffId).toBe(String(validRad._id));
    expect(radShift?.staffId).not.toBe(String(expiredRad._id));

    // saveShift rejects shift dates outside the roster's own week.
    await expect(
      saveShift(admin, {
        rosterId,
        siteId: String(site._id),
        role: "Radiographer",
        staffId: String(validRad._id),
        status: "filled",
        localDate: "2027-02-15",
        start: "08:30",
        end: "17:30",
        note: "",
      }),
    ).rejects.toThrow(/within the roster/);
  });

  it("allows editing submitted availability until approved or roster is approved/published, then locks for staff", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    const site = await makeSite({
      name: "Carrum Downs",
      hours: [{ day: 1, open: "08:30", close: "17:30" }],
    });
    const recDoc = await makeStaff({ name: "Kiran", roles: ["Receptionist"] });
    const kiran = actorFor(recDoc);
    const week = "2027-02-08";

    await saveAvailability(kiran, {
      weekStart: week,
      maxDays: 3,
      days: [{ day: 1, available: true, start: "08:30", end: "17:00" }],
      note: "First draft",
    });

    // Not approved yet -> staff can still modify it.
    let view = await getStaffAvailability(kiran, week);
    expect(view.submitted).toBe(true);
    expect(view.approved).toBe(false);
    expect(view.locked).toBe(false);

    await saveAvailability(kiran, {
      weekStart: week,
      maxDays: 4,
      days: [
        { day: 1, available: true, start: "08:30", end: "17:00" },
        { day: 2, available: true, start: "09:00", end: "17:30" },
      ],
      note: "Updated before approval",
    });

    // Admin approves & locks it -> staff can no longer change or reset it.
    await setAvailabilityApproval(admin, String(recDoc._id), week, true);
    view = await getStaffAvailability(kiran, week);
    expect(view.approved).toBe(true);
    expect(view.locked).toBe(true);

    await expect(
      saveAvailability(kiran, {
        weekStart: week,
        maxDays: 1,
        days: [{ day: 1, available: true, start: "09:00", end: "13:00" }],
        note: "Should fail",
      }),
    ).rejects.toThrow(/approved and locked/);
    await expect(clearAvailability(kiran, String(recDoc._id), week)).rejects.toThrow(/approved and locked/);

    // Non-admin cannot unlock or approve.
    await expect(setAvailabilityApproval(kiran, String(recDoc._id), week, false)).rejects.toThrow(/permission/);
    await expect(approveAllSubmittedAvailability(kiran, week)).rejects.toThrow(/permission/);

    // Admin unlocks -> staff can edit again.
    await setAvailabilityApproval(admin, String(recDoc._id), week, false);
    view = await getStaffAvailability(kiran, week);
    expect(view.locked).toBe(false);

    await saveAvailability(kiran, {
      weekStart: week,
      maxDays: 2,
      days: [{ day: 1, available: true, start: "08:30", end: "17:30" }],
      note: "Unlocked change",
    });

    // Once the week's roster is approved, staff availability locks automatically even without explicit approve click.
    const rosterId = await createOrOpenWeekRoster(admin, week);
    await saveRosterPlan(
      admin,
      rosterId,
      [{ siteId: String(site._id), localDate: week, working: true, requirements: [{ role: "Receptionist", count: 1 }] }],
      { syncSlots: true },
    );
    await autoAssignRoster(admin, rosterId);
    const checked = await checkRoster(admin, rosterId);
    expect(checked.blockers).toEqual([]);
    await approveRoster(admin, rosterId);

    view = await getStaffAvailability(kiran, week);
    expect(view.rosterLocked).toBe(true);
    expect(view.locked).toBe(true);
    await expect(clearAvailability(kiran, String(recDoc._id), week)).rejects.toThrow(/approved and locked/);
  });

  it("blocks non-admins from reading draft rosters or modifying shifts", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    const worker = actorFor(await makeStaff({ name: "Worker", roles: ["Radiographer"] }));
    const rosterId = await createOrOpenWeekRoster(admin, "2026-12-21");

    expect(await listRosters(worker)).toEqual([]);
    await expect(getRosterCalendar(worker, rosterId)).rejects.toThrow(/permission/);
    await expect(saveRosterPlan(worker, rosterId, [], { syncSlots: false })).rejects.toThrow(/permission/);
    await expect(autoAssignRoster(worker, rosterId)).rejects.toThrow(/permission/);
  });
});
