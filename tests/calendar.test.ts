import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LeaveRequest, Shift } from "@/lib/models";
import { saveAvailability } from "@/lib/services/availability";
import { listShiftsInRange, moveShift, suggestStaffForShift } from "@/lib/services/calendar";
import { getVersion } from "@/lib/services/history";
import { shiftInstants, utcToMelbourne } from "@/lib/time";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);

let ctx: Awaited<ReturnType<typeof setup>>;
async function setup() {
  const rowville = await makeSite({ name: "Rowville" });
  const clyde = await makeSite({ name: "Clyde North" });
  const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
  const draft = await makeRoster({ startDate: "2027-02-01", name: "Draft" });
  const published = await makeRoster({ startDate: "2027-02-08", name: "Published", status: "published" });
  return { rowville, clyde, admin, draft, published };
}
beforeEach(async () => {
  await clearDb();
  ctx = await setup();
});

const add = (over: Record<string, unknown>) =>
  Shift.create({
    rosterId: ctx.draft._id,
    siteId: ctx.rowville._id,
    role: "Radiographer",
    status: "filled",
    localDate: "2027-02-02",
    ...shiftInstants((over.localDate as string) ?? "2027-02-02", "09:00", "17:00"),
    ...over,
  });

describe("moving a shift (drag and drop)", () => {
  it("keeps local times when moving across days and sites, and still prevents double booking", async () => {
    const p = await makeStaff({ name: "Rasha" });
    const s = await add({ staffId: p._id });
    await moveShift(ctx.admin, String(s._id), { siteId: String(ctx.clyde._id), localDate: "2027-02-04" });
    const moved = await Shift.findById(s._id).lean();
    expect(moved).toMatchObject({ localDate: "2027-02-04" });
    expect(String(moved!.siteId)).toBe(String(ctx.clyde._id));
    expect(utcToMelbourne(moved!.start!).time).toBe("09:00");

    await add({ staffId: p._id, localDate: "2027-02-05" });
    await expect(moveShift(ctx.admin, String(s._id), { siteId: String(ctx.rowville._id), localDate: "2027-02-05" })).rejects.toThrow(/already rostered/);
    await expect(moveShift(ctx.admin, String(s._id), { siteId: String(ctx.rowville._id), localDate: "2027-02-09" })).rejects.toThrow(/own roster/);
    await expect(moveShift(actorFor(p), String(s._id), { siteId: String(ctx.rowville._id), localDate: "2027-02-03" })).rejects.toThrow(/permission/);
  });
});

describe("suggestions for an unfilled shift", () => {
  it("ranks available people and leaves out anyone who would break a rule", async () => {
    const usual = await makeStaff({ name: "Usual", siteIds: [ctx.rowville._id], registrationExpiry: "2030-01-01" });
    const other = await makeStaff({ name: "Elsewhere", siteIds: [ctx.clyde._id], registrationExpiry: "2030-01-01" });
    const leave = await makeStaff({ name: "On Leave", registrationExpiry: "2030-01-01" });
    const expired = await makeStaff({ name: "Expired", registrationExpiry: "2027-01-01" });
    const busy = await makeStaff({ name: "Busy", registrationExpiry: "2030-01-01" });
    await makeStaff({ name: "Receptionist", roles: ["Receptionist"] });
    await makeStaff({ name: "Inactive", active: false });
    await makeStaff({ name: "Mondays only", usualDays: [{ day: 1, start: "09:00", end: "17:00" }] });
    await LeaveRequest.create({ staffId: leave._id, startDate: "2027-02-02", endDate: "2027-02-02", type: "annual", status: "approved" });
    await add({ staffId: busy._id, siteId: ctx.clyde._id, start: shiftInstants("2027-02-02", "12:00", "13:00").start, end: shiftInstants("2027-02-02", "12:00", "13:00").end });
    const open = await add({ staffId: null, status: "unfilled" });

    const list = await suggestStaffForShift(ctx.admin, String(open._id));
    expect(list.map((x) => x.name)).toEqual(["Usual", "Elsewhere"]);
    expect(list[0].reasons).toContain("Usual site");
    expect(list.map((x) => x.staffId)).not.toContain(String(expired._id));
    expect(list.map((x) => x.staffId)).toContain(String(other._id));
    expect(list.map((x) => x.staffId)).toContain(String(usual._id));
  });

  it("respects submitted maxDays and time-window constraints in suggestions", async () => {
    const capped = await makeStaff({ name: "Capped", roles: ["Receptionist"] });
    const narrow = await makeStaff({ name: "LateStart", roles: ["Receptionist"] });
    const good = await makeStaff({ name: "FitAllDay", roles: ["Receptionist"] });

    await saveAvailability(ctx.admin, {
      staffId: String(capped._id),
      weekStart: "2027-02-01",
      maxDays: 1,
      days: [
        { day: 1, available: true, start: "08:30", end: "17:30" },
        { day: 2, available: true, start: "08:30", end: "17:30" },
      ],
      note: "",
    });
    await saveAvailability(ctx.admin, {
      staffId: String(narrow._id),
      weekStart: "2027-02-01",
      maxDays: 5,
      days: [{ day: 2, available: true, start: "12:00", end: "17:30" }],
      note: "",
    });
    await saveAvailability(ctx.admin, {
      staffId: String(good._id),
      weekStart: "2027-02-01",
      maxDays: 5,
      days: [{ day: 2, available: true, start: "08:30", end: "17:30" }],
      note: "",
    });

    await add({ staffId: capped._id, role: "Receptionist", localDate: "2027-02-01" }); // already at 1-day limit
    const openRec = await add({ staffId: null, role: "Receptionist", status: "unfilled", localDate: "2027-02-02" });
    const list = await suggestStaffForShift(ctx.admin, String(openRec._id));
    expect(list[0].name).toBe("FitAllDay");
    expect(list.map((x) => x.name)).not.toContain("Capped");
    expect(list.map((x) => x.name)).not.toContain("LateStart");
  });
});

describe("range views", () => {
  it("staff only see their own published shifts and never drafts or colleagues", async () => {
    const me = await makeStaff({ name: "Me", roles: ["Receptionist"] });
    const mate = await makeStaff({ name: "Mate" });
    await add({ staffId: me._id, role: "Receptionist" }); // draft
    await add({ rosterId: ctx.published._id, staffId: me._id, role: "Receptionist", localDate: "2027-02-09" });
    await add({ rosterId: ctx.published._id, staffId: mate._id, localDate: "2027-02-09" });
    await add({ rosterId: ctx.published._id, staffId: mate._id, siteId: ctx.clyde._id, localDate: "2027-02-10" });

    const mine = await listShiftsInRange(actorFor(me), "2027-02-01", "2027-02-28");
    expect(mine.map((s) => `${s.staffName}@${s.localDate}`)).toEqual(["Me@2027-02-09"]);
    const all = await listShiftsInRange(ctx.admin, "2027-02-01", "2027-02-28");
    expect(all).toHaveLength(4);
    expect(all.find((s) => s.rosterId === String(ctx.draft._id))?.rosterStatus).toBe("draft");
    await expect(listShiftsInRange(ctx.admin, "2027-01-01", "2027-06-01")).rejects.toThrow(/two months/);
  });

  it("only admins can open or export a published version", async () => {
    const me = await makeStaff({ name: "Me", roles: ["Receptionist"] });
    await expect(getVersion(actorFor(me), "000000000000000000000000")).rejects.toThrow(/permission/);
  });
});
