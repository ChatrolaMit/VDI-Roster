import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Availability, LeaveRequest, RosterPlan, Shift, Staff, StaffOnboarding } from "@/lib/models";
import { saveAvailability } from "@/lib/services/availability";
import { runRosterChecks } from "@/lib/services/checks";
import { copyToDraft } from "@/lib/services/history";
import { importRosterCsv } from "@/lib/services/importRoster";
import { sendOnboardingInvite } from "@/lib/services/onboarding";
import { mergePeople } from "@/lib/services/review";
import { getRosterCalendar, saveRosterPlan } from "@/lib/services/roster";
import { saveShift } from "@/lib/services/shifts";
import { listStaff, updateStaffRoles } from "@/lib/services/staff";
import { shiftInstants } from "@/lib/time";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe("audit regression fixes", () => {
  it("S4: site manager working at another site does not see that site's staffing requirements", async () => {
    const managedSite = await makeSite({ name: "Rowville" });
    const otherSite = await makeSite({ name: "Clyde North" });
    const managerDoc = await makeStaff({
      name: "Manager",
      access: "site_manager",
      managedSiteIds: [managedSite._id],
      roles: ["Radiographer"],
    });
    const roster = await makeRoster({ status: "published", startDate: "2026-10-05" });
    await RosterPlan.create([
      {
        rosterId: roster._id,
        siteId: managedSite._id,
        localDate: "2026-10-05",
        working: true,
        dayStatus: "working",
        requirements: [{ role: "Radiographer", count: 2 }],
      },
      {
        rosterId: roster._id,
        siteId: otherSite._id,
        localDate: "2026-10-05",
        working: true,
        dayStatus: "working",
        requirements: [{ role: "Radiographer", count: 5 }],
      },
    ]);
    const t = shiftInstants("2026-10-05", "09:00", "17:00");
    await Shift.create({
      rosterId: roster._id,
      siteId: otherSite._id,
      role: "Radiographer",
      staffId: managerDoc._id,
      status: "filled",
      localDate: "2026-10-05",
      start: t.start,
      end: t.end,
    });

    const cal = await getRosterCalendar(actorFor(managerDoc), String(roster._id));
    const managedPlan = cal.plans.find((p) => p.siteId === String(managedSite._id) && p.localDate === "2026-10-05");
    const otherPlan = cal.plans.find((p) => p.siteId === String(otherSite._id) && p.localDate === "2026-10-05");
    expect(managedPlan?.requirements).toEqual([{ role: "Radiographer", count: 2 }]);
    expect(otherPlan?.requirements).toEqual([]);
  });

  it("B1: mergePeople migrates onboarding, leave, and availability records instead of orphaning them", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin" }));
    const keep = await makeStaff({ name: "Arushini", email: "arushini@vicimaging.com.au", roles: ["Radiographer"] });
    const drop = await makeStaff({ name: "Arushni", email: "arushni@example.com", roles: ["Radiographer"], placeholderContact: true });

    await sendOnboardingInvite(admin, { email: drop.email, roles: ["Radiographer"] });
    await LeaveRequest.create({
      staffId: drop._id,
      startDate: "2026-11-02",
      endDate: "2026-11-03",
      type: "annual",
      status: "approved",
    });
    await Availability.create({
      staffId: drop._id,
      weekStart: "2026-11-09",
      days: [{ day: 1, available: true, start: "09:00", end: "17:00" }],
    });

    await mergePeople(admin, String(keep._id), String(drop._id));

    expect(await Staff.findById(drop._id)).toBeNull();
    expect((await StaffOnboarding.findOne({ staffId: keep._id }))?.staffId.toString()).toBe(String(keep._id));
    expect(await LeaveRequest.countDocuments({ staffId: keep._id })).toBe(1);
    expect(await Availability.countDocuments({ staffId: keep._id })).toBe(1);
  });

  it("B2: copyToDraft keeps shifts open when a site has no opening hours configured", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin" }));
    const noHoursSite = await makeSite({ name: "HP CT", hours: [] });
    const worker = await makeStaff({ name: "Chris", roles: ["Radiographer"] });
    const src = await makeRoster({ status: "published", startDate: "2026-10-05" });
    const t = shiftInstants("2026-10-05", "09:00", "17:00");
    await Shift.create({
      rosterId: src._id,
      siteId: noHoursSite._id,
      role: "Radiographer",
      staffId: worker._id,
      status: "filled",
      localDate: "2026-10-05",
      start: t.start,
      end: t.end,
    });

    const copied = await copyToDraft(admin, { rosterId: String(src._id), startDate: "2026-10-12" });
    const copiedShifts = await Shift.find({ rosterId: copied.rosterId }).lean();
    expect(copiedShifts).toHaveLength(1);
    expect(copiedShifts[0].status).toBe("filled");
    expect(String(copiedShifts[0].staffId)).toBe(String(worker._id));
    expect(copied.adjustments.some((a) => a.includes("no opening hours configured"))).toBe(true);
  });

  it("B3: importRosterCsv rejects importing a week inside an existing fortnight roster", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin" }));
    await makeRoster({ name: "Fortnight Oct", startDate: "2026-10-05", weeks: 2, status: "draft" });
    const csv = [
      "date,site,role,person,start,end,status,note",
      "2026-10-12,Rowville,Receptionist,,08:30,17:00,unfilled,",
    ].join("\n");

    const res = await importRosterCsv(admin, csv, { commit: false });
    expect(res.committed).toBe(false);
    expect(res.problems.some((p) => p.message.includes("Fortnight Oct"))).toBe(true);
  });

  it("B4: staff cannot submit brand-new availability for a week with a published roster", async () => {
    const worker = await makeStaff({ name: "Alex", roles: ["Receptionist"] });
    await makeRoster({ startDate: "2026-10-05", status: "published" });

    await expect(
      saveAvailability(actorFor(worker), {
        weekStart: "2026-10-05",
        days: [{ day: 1, available: true, start: "09:00", end: "17:00" }],
        note: "",
      }),
    ).rejects.toThrow(/locked/);
  });

  it("B7: runRosterChecks warns on shifts outside partial-day availability or reduced clinic hours", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin" }));
    const site = await makeSite({ name: "Rowville" });
    const worker = await makeStaff({ name: "Taylor", roles: ["Receptionist"], siteIds: [site._id] });
    const roster = await makeRoster({ startDate: "2026-10-05", status: "draft" });
    await Availability.create({
      staffId: worker._id,
      weekStart: "2026-10-05",
      days: [{ day: 1, available: true, start: "09:00", end: "13:00" }],
    });
    await RosterPlan.create({
      rosterId: roster._id,
      siteId: site._id,
      localDate: "2026-10-05",
      working: true,
      dayStatus: "reduced_hours",
      open: "09:00",
      close: "15:00",
    });
    const t = shiftInstants("2026-10-05", "08:30", "17:00");
    await Shift.create({
      rosterId: roster._id,
      siteId: site._id,
      role: "Receptionist",
      staffId: worker._id,
      status: "filled",
      localDate: "2026-10-05",
      start: t.start,
      end: t.end,
    });

    const checks = await runRosterChecks(admin, String(roster._id));
    expect(checks.warnings.some((w) => w.code === "outside_availability_hours")).toBe(true);
    expect(checks.warnings.some((w) => w.code === "outside_clinic_hours")).toBe(true);
  });

  it("staff role filter and admin quick role modification enforce permissions and validation", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    const workerDoc = await makeStaff({ name: "Sam", roles: ["Receptionist"] });
    const worker = actorFor(workerDoc);

    await expect(updateStaffRoles(worker, String(workerDoc._id), ["Sonographer"])).rejects.toThrow(/permission/);
    await expect(updateStaffRoles(admin, String(workerDoc._id), [])).rejects.toThrow(/Pick at least one role/);

    const updated = await updateStaffRoles(admin, String(workerDoc._id), ["Receptionist", "Radiographer"]);
    expect(updated).toEqual(["Receptionist", "Radiographer"]);

    const rads = await listStaff(admin, { role: "Radiographer" });
    expect(rads.map((s) => s.name)).toEqual(["Sam"]);
  });

  it("excludes inactive sites from draft roster calendars, clinic needs, and new shift creation", async () => {
    const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
    const activeSite = await makeSite({ name: "Rowville", active: true });
    const inactiveSite = await makeSite({ name: "HP CT", active: false });
    const roster = await makeRoster({ startDate: "2026-10-05", status: "draft" });
    // Even if an old shift references the inactive site in DB, draft calendar must not show it.
    await Shift.create({
      rosterId: roster._id,
      siteId: inactiveSite._id,
      role: "Radiographer",
      staffId: null,
      status: "unfilled",
      localDate: "2026-10-05",
    });

    const cal = await getRosterCalendar(admin, String(roster._id));
    expect(cal.sites.map((s) => s.name)).toEqual(["Rowville"]);
    expect(cal.plans.every((p) => p.siteId === String(activeSite._id))).toBe(true);
    expect(cal.shifts).toHaveLength(0);

    // saveRosterPlan skips inactive sites and creates zero plans/slots for them.
    const planRes = await saveRosterPlan(
      admin,
      String(roster._id),
      [
        {
          siteId: String(inactiveSite._id),
          localDate: "2026-10-05",
          working: true,
          requirements: [{ role: "Receptionist", count: 2 }],
        },
      ],
      { syncSlots: true },
    );
    expect(planRes.createdSlots).toBe(0);
    expect(await RosterPlan.countDocuments({ rosterId: roster._id, siteId: inactiveSite._id })).toBe(0);

    // saveShift refuses creating new shifts at an inactive site.
    await expect(
      saveShift(admin, {
        rosterId: String(roster._id),
        siteId: String(inactiveSite._id),
        role: "Receptionist",
        staffId: null,
        status: "unfilled",
        localDate: "2026-10-05",
      }),
    ).rejects.toThrow(/inactive/);
  });
});
