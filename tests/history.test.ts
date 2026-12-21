import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LeaveRequest, Roster, Shift, Site, Staff } from "@/lib/models";
import { compareVersions, copyToDraft, getVersion, listVersions } from "@/lib/services/history";
import { createOrOpenWeekRoster, getRosterCalendar } from "@/lib/services/roster";
import { saveShift } from "@/lib/services/shifts";
import { approveRoster, checkRoster, publishRoster, warningKey } from "@/lib/services/workflow";
import { shiftInstants, utcToMelbourne } from "@/lib/time";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);

const WEEKDAYS = [1, 2, 3, 4, 5].map((day) => ({ day, open: "08:30", close: "17:30" }));
const NOW = new Date("2027-01-01T00:00:00Z");

let ctx: Awaited<ReturnType<typeof setup>>;
async function setup() {
  const rowville = await makeSite({ name: "Rowville", hours: [...WEEKDAYS, { day: 6, open: "08:30", close: "13:30" }] });
  const cranE = await makeSite({ name: "Cranbourne East", hours: WEEKDAYS }); // Saturday closed
  const rasha = await makeStaff({ name: "Rasha", roles: ["Radiographer"], registrationExpiry: "2030-01-01" });
  const bakri = await makeStaff({ name: "Bakri", roles: ["Radiographer"], registrationExpiry: "2030-01-01" });
  const ruby = await makeStaff({ name: "Ruby", roles: ["Receptionist"] });
  const manager = await makeStaff({ name: "Manager", roles: ["Receptionist"], access: "site_manager", managedSiteIds: [cranE._id] });
  const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
  return { rowville, cranE, rasha, bakri, ruby, manager, admin };
}

beforeEach(async () => {
  await clearDb();
  ctx = await setup();
});

async function shift(rosterId: unknown, over: Record<string, unknown>): Promise<{ _id: unknown }> {
  const localDate = over.localDate as string;
  const [s, e] = [(over.s as string) ?? "08:30", (over.e as string) ?? "17:30"];
  const rest = { ...over };
  delete rest.s;
  delete rest.e;
  const doc: Record<string, unknown> = { rosterId, siteId: ctx.rowville._id, role: "Radiographer", staffId: ctx.rasha._id, status: "filled", ...shiftInstants(localDate, s, e), ...rest };
  return Shift.create(doc);
}

async function publish(rosterId: string) {
  const c = await checkRoster(ctx.admin, rosterId);
  expect(c.blockers).toEqual([]);
  if (c.status === "checked") await approveRoster(ctx.admin, rosterId);
  return publishRoster(ctx.admin, rosterId, { now: NOW, acknowledgedWarnings: c.warnings.map(warningKey) });
}

describe("copy into a new draft", () => {
  it("applies leave, site closures, inactive staff and clashes", async () => {
    const src = await makeRoster({ startDate: "2027-02-01", name: "Source" });
    await shift(src._id, { localDate: "2027-02-01" }); // Mon: Rasha → on leave next time
    await shift(src._id, { localDate: "2027-02-02", staffId: ctx.bakri._id }); // Tue: Bakri → inactive
    await shift(src._id, { localDate: "2027-02-03" }); // Wed: Rasha → stays
    await shift(src._id, { localDate: "2027-02-06", siteId: ctx.cranE._id, s: "08:30", e: "13:30" }); // Sat at a site closed Saturdays
    await shift(src._id, { localDate: "2027-02-04", staffId: ctx.ruby._id, role: "Receptionist" }); // Thu: Ruby → already booked
    await LeaveRequest.create({ staffId: ctx.rasha._id, startDate: "2027-02-08", endDate: "2027-02-08", type: "annual", status: "approved" });
    await Staff.updateOne({ _id: ctx.bakri._id }, { $set: { active: false } });
    const other = await makeRoster({ startDate: "2027-02-08", name: "Elsewhere", status: "published", weeks: 1 });
    await Roster.updateOne({ _id: other._id }, { $set: { startDate: "2027-01-25" } }); // not overlapping by dates, but has a published shift
    await shift(other._id, { localDate: "2027-02-11", staffId: ctx.ruby._id, role: "Receptionist", s: "12:00", e: "14:00" });

    const res = await copyToDraft(ctx.admin, { rosterId: String(src._id), startDate: "10/02/2027" }); // any day in the week
    const copy = await Roster.findById(res.rosterId).lean();
    expect(copy).toMatchObject({ startDate: "2027-02-08", status: "draft", weeks: 1, copiedFrom: "Source" });
    const shifts = await Shift.find({ rosterId: res.rosterId }).sort({ localDate: 1 }).lean();
    const by = (d: string) => shifts.find((s) => s.localDate === d)!;
    expect(by("2027-02-08")).toMatchObject({ status: "unfilled", staffId: null });
    expect(by("2027-02-08").note).toMatch(/on approved leave/);
    expect(by("2027-02-09")).toMatchObject({ status: "unfilled", staffId: null });
    expect(by("2027-02-09").note).toMatch(/no longer active/);
    expect(by("2027-02-10")).toMatchObject({ status: "filled" });
    expect(String(by("2027-02-10").staffId)).toBe(String(ctx.rasha._id));
    expect(by("2027-02-11").note).toMatch(/already rostered/);
    expect(by("2027-02-13")).toMatchObject({ status: "closed", staffId: null });
    expect(res.adjustments).toHaveLength(4);
  });

  it("keeps local times across a daylight-saving change and clears times that do not exist", async () => {
    const sunday = { day: 7, open: "02:00", close: "06:00" };
    await Site.updateOne({ _id: ctx.rowville._id }, { $push: { hours: sunday } });
    const src = await makeRoster({ startDate: "2027-09-20", name: "AEST week" });
    await shift(src._id, { localDate: "2027-09-21", s: "09:00", e: "17:00" }); // Tue, UTC+10
    await shift(src._id, { localDate: "2027-09-26", s: "02:30", e: "06:00" }); // Sun 02:30 exists in September

    const res = await copyToDraft(ctx.admin, { rosterId: String(src._id), startDate: "2027-09-27" }); // DST starts Sun 03/10/2027
    const shifts = await Shift.find({ rosterId: res.rosterId }).sort({ localDate: 1 }).lean();
    expect(utcToMelbourne(shifts[0].start!).time).toBe("09:00");
    expect(shifts[0].start!.toISOString()).toBe("2027-09-27T23:00:00.000Z"); // still UTC+10 on 28/09
    expect(shifts[1].localDate).toBe("2027-10-03");
    expect(shifts[1].start).toBeNull();
    expect(res.adjustments.join(" ")).toMatch(/daylight saving/);
  });

  it("repeats a weekly roster into a fortnight and refuses overlapping rosters", async () => {
    const src = await makeRoster({ startDate: "2027-02-01", name: "Source" });
    await shift(src._id, { localDate: "2027-02-03" });
    const res = await copyToDraft(ctx.admin, { rosterId: String(src._id), startDate: "2027-03-01", weeks: 2 });
    const dates = (await Shift.find({ rosterId: res.rosterId }).lean()).map((s) => s.localDate).sort();
    expect(dates).toEqual(["2027-03-03", "2027-03-10"]);
    await expect(copyToDraft(ctx.admin, { rosterId: String(src._id), startDate: "2027-03-08" })).rejects.toThrow(/already covers/);
    // Opening the second week of the fortnight opens the fortnight, not a new roster.
    expect(await createOrOpenWeekRoster(ctx.admin, "2027-03-09")).toBe(res.rosterId);
    await expect(createOrOpenWeekRoster(ctx.admin, "2027-02-22", { weeks: 2 })).rejects.toThrow(/already covers/);
  });

  it("copies from a published version, not the live roster", async () => {
    const r = await makeRoster({ startDate: "2027-02-01", name: "Live" });
    const s = await shift(r._id, { localDate: "2027-02-01" });
    await publish(String(r._id));
    const [v1] = await listVersions(ctx.admin);
    await saveShift(ctx.admin, { rosterId: String(r._id), siteId: String(ctx.rowville._id), role: "Radiographer", staffId: String(ctx.bakri._id), status: "filled", localDate: "2027-02-01", start: "08:30", end: "17:30", note: "" }, String(s._id));
    const res = await copyToDraft(ctx.admin, { versionId: v1.id, startDate: "2027-02-15" });
    const [copied] = await Shift.find({ rosterId: res.rosterId }).lean();
    expect(String(copied.staffId)).toBe(String(ctx.rasha._id));
  });
});

describe("previous rosters", () => {
  it("lists, searches by date/person/site, and compares versions", async () => {
    const r = await makeRoster({ startDate: "2027-02-01", name: "Week of 01/02/2027" });
    const s = await shift(r._id, { localDate: "2027-02-01" });
    await shift(r._id, { localDate: "2027-02-02", siteId: ctx.cranE._id, staffId: ctx.bakri._id });
    await publish(String(r._id));
    await saveShift(ctx.admin, { rosterId: String(r._id), siteId: String(ctx.rowville._id), role: "Radiographer", staffId: String(ctx.rasha._id), status: "filled", localDate: "2027-02-01", start: "10:00", end: "17:30", note: "" }, String(s._id));
    await shift(r._id, { localDate: "2027-02-03", staffId: ctx.bakri._id });
    await publish(String(r._id));

    const all = await listVersions(ctx.admin);
    expect(all.map((v) => [v.version, v.isLatest])).toEqual([[2, true], [1, false]]);
    expect(await listVersions(ctx.admin, { date: "2027-02-03" })).toHaveLength(1);
    expect((await listVersions(ctx.admin, { staffId: String(ctx.bakri._id) }))[0].matchCount).toBe(2);
    expect(await listVersions(ctx.admin, { siteId: String(ctx.cranE._id) })).toHaveLength(2);
    expect(await listVersions(ctx.admin, { date: "2027-03-01" })).toHaveLength(0);

    const v = await getVersion(ctx.admin, all[1].id);
    expect(v.shifts.map((x) => x.staffName)).toEqual(["Rasha", "Bakri"]);

    const diff = await compareVersions(ctx.admin, all[1].id, all[0].id);
    expect(diff.changes.map((c) => [c.kind, c.fields.join(",")])).toEqual([
      ["changed", "start"],
      ["added", ""],
    ]);
  });

  it("is admin only", async () => {
    await expect(listVersions(actorFor(ctx.ruby))).rejects.toThrow(/permission/);
    await expect(listVersions(actorFor(ctx.manager))).rejects.toThrow(/permission/);
    await expect(copyToDraft(actorFor(ctx.manager), { rosterId: "x", startDate: "2027-01-01" })).rejects.toThrow(/permission/);
  });
});

describe("who can see which published shifts", () => {
  it("staff see their own shifts and colleagues at the same site that day; managers see their site", async () => {
    const r = await makeRoster({ startDate: "2027-02-01", name: "Week" });
    await shift(r._id, { localDate: "2027-02-01", note: "private note", noteReviewed: true }); // Rasha, Rowville Mon
    await shift(r._id, { localDate: "2027-02-01", staffId: ctx.ruby._id, role: "Receptionist" }); // Ruby, Rowville Mon
    await shift(r._id, { localDate: "2027-02-02", staffId: ctx.bakri._id }); // Bakri, Rowville Tue
    await shift(r._id, { localDate: "2027-02-03", siteId: ctx.cranE._id, staffId: ctx.bakri._id }); // Bakri, Cranbourne East Wed
    await publish(String(r._id));

    const ruby = await getRosterCalendar(actorFor(ctx.ruby), String(r._id));
    expect(ruby.shifts.map((s) => `${s.staffName}@${s.localDate}`).sort()).toEqual(["Rasha@2027-02-01", "Ruby@2027-02-01"]);
    expect(ruby.shifts.find((s) => s.staffName === "Rasha")?.note).toBe("");
    expect(ruby.sites.map((s) => s.name)).toEqual(["Rowville"]);
    expect(ruby.staffOptions).toEqual([]);

    const mgr = await getRosterCalendar(actorFor(ctx.manager), String(r._id));
    expect(mgr.shifts.map((s) => `${s.staffName}@${s.localDate}`)).toEqual(["Bakri@2027-02-03"]);
    expect(mgr.sites.map((s) => s.name)).toEqual(["Cranbourne East"]);
  });
});

describe("unpublished edits", () => {
  it("staff keep seeing the published version until the changes are published", async () => {
    const r = await makeRoster({ startDate: "2027-02-01", name: "Week" });
    const s = await shift(r._id, { localDate: "2027-02-01", staffId: ctx.ruby._id, role: "Receptionist" });
    await publish(String(r._id));
    await saveShift(ctx.admin, { rosterId: String(r._id), siteId: String(ctx.rowville._id), role: "Receptionist", staffId: String(ctx.ruby._id), status: "filled", localDate: "2027-02-01", start: "10:00", end: "14:00", note: "" }, String(s._id));
    await shift(r._id, { localDate: "2027-02-01" }); // Rasha added, not yet published

    const before = await getRosterCalendar(actorFor(ctx.ruby), String(r._id));
    expect(before.shifts.map((x) => `${x.staffName} ${x.start}`)).toEqual(["Ruby 08:30"]);
    const { listShiftsInRange } = await import("@/lib/services/calendar");
    expect((await listShiftsInRange(actorFor(ctx.ruby), "2027-02-01", "2027-02-07")).map((x) => x.start)).toEqual(["08:30"]);

    await publish(String(r._id));
    const after = await getRosterCalendar(actorFor(ctx.ruby), String(r._id));
    expect(after.shifts.map((x) => `${x.staffName} ${x.start}`).sort()).toEqual(["Rasha 08:30", "Ruby 10:00"]);
  });
});

describe("exports", () => {
  it("exports a version to Excel and PDF without contact details", async () => {
    const { versionToPdf, versionToXlsx } = await import("@/lib/services/exports");
    const ExcelJS = (await import("exceljs")).default;
    const r = await makeRoster({ startDate: "2027-02-01", name: "Week of 01/02/2027" });
    await shift(r._id, { localDate: "2027-02-01" });
    await publish(String(r._id));
    const [v] = await listVersions(ctx.admin);
    const detail = await getVersion(ctx.admin, v.id);

    const xlsx = await versionToXlsx(detail);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Roster")!;
    expect(ws.getRow(4).values).toEqual([undefined, "01/02/2027", "Mon", "Rowville", "Radiographer", "Rasha", "08:30", "17:30", "Filled", ""]);
    const all = JSON.stringify(ws.getSheetValues());
    expect(all).not.toContain("5550");
    expect(all).not.toContain("@example.com");

    const pdf = await versionToPdf(detail);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
