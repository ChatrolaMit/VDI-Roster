import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LeaveRequest, Roster, RosterVersion, Shift } from "@/lib/models";
import { SYSTEM_ACTOR } from "@/lib/permissions";
import { runRosterChecks } from "@/lib/services/checks";
import { saveShift } from "@/lib/services/shifts";
import { approveRoster, checkRoster, publishRoster, returnToDraft, warningKey } from "@/lib/services/workflow";
import { shiftInstants } from "@/lib/time";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);

// A roster far enough ahead that the "less than 2 weeks" warning does not fire.
const START = "2027-03-01"; // Monday
const NOW = new Date("2027-01-15T00:00:00Z");

let ctx: Awaited<ReturnType<typeof setup>>;
async function setup() {
  const rowville = await makeSite({ name: "Rowville", address: "1 Test St, Rowville" });
  const clyde = await makeSite({ name: "Clyde North" });
  const rasha = await makeStaff({ name: "Rasha", roles: ["Radiographer"], registrationExpiry: "2030-01-01", siteIds: [rowville._id] });
  const ruby = await makeStaff({ name: "Ruby", roles: ["Receptionist"], siteIds: [rowville._id] });
  const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
  const roster = await makeRoster({ startDate: START, name: "Week of 01/03/2027" });
  return { rowville, clyde, rasha, ruby, admin, rosterId: String(roster._id) };
}

beforeEach(async () => {
  await clearDb();
  ctx = await setup();
});

/** Insert directly, bypassing saveShift's own guard, to prove the checks catch it. */
async function rawShift(over: Record<string, unknown>) {
  const localDate = (over.localDate as string) ?? START;
  const times = over.noTimes ? { start: null, end: null } : shiftInstants(localDate, (over.startT as string) ?? "09:00", (over.endT as string) ?? "17:00");
  const rest = { ...over };
  for (const k of ["noTimes", "startT", "endT"]) delete rest[k];
  const [doc] = await Shift.create([
    { rosterId: ctx.rosterId, siteId: ctx.rowville._id, role: "Radiographer", staffId: ctx.rasha._id, status: "filled", localDate, ...times, ...rest },
  ]);
  return doc;
}

const codes = (xs: { code: string }[]) => xs.map((x) => x.code).sort();

describe("roster checks", () => {
  it("passes a clean roster", async () => {
    await rawShift({});
    const r = await runRosterChecks(ctx.admin, ctx.rosterId, { now: NOW });
    expect(r.blockers).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("blocks unfilled and unconfirmed positions but not closed ones", async () => {
    await rawShift({ staffId: null, status: "unfilled" });
    await rawShift({ staffId: null, status: "unconfirmed", localDate: "2027-03-02" });
    await rawShift({ staffId: null, status: "closed", localDate: "2027-03-03" });
    const r = await runRosterChecks(ctx.admin, ctx.rosterId, { now: NOW });
    expect(codes(r.blockers)).toEqual(["position_open", "position_open"]);
  });

  it("blocks missing times, wrong role, expired registration, leave and inactive staff", async () => {
    await rawShift({ noTimes: true });
    await rawShift({ staffId: ctx.ruby._id, role: "Radiographer", localDate: "2027-03-02" }); // Ruby is a receptionist
    const expired = await makeStaff({ name: "Old Rego", roles: ["Sonographer"], registrationExpiry: "2027-03-02", siteIds: [ctx.rowville._id] });
    await rawShift({ staffId: expired._id, role: "Sonographer", localDate: "2027-03-03" });
    await LeaveRequest.create({ staffId: ctx.rasha._id, startDate: "2027-03-04", endDate: "2027-03-05", type: "annual", status: "approved" });
    await rawShift({ localDate: "2027-03-05" });
    await LeaveRequest.create({ staffId: ctx.rasha._id, startDate: "2027-03-06", endDate: "2027-03-06", type: "annual", status: "pending" });
    await rawShift({ localDate: "2027-03-06", startT: "08:30", endT: "13:30" });
    const gone = await makeStaff({ name: "Left", roles: ["Radiographer"], active: false, registrationExpiry: "2030-01-01" });
    await rawShift({ staffId: gone._id, localDate: "2027-03-02" });

    const r = await runRosterChecks(ctx.admin, ctx.rosterId, { now: NOW });
    expect(codes(r.blockers)).toEqual(["inactive_staff", "no_times", "on_leave", "registration_expired", "wrong_role"]);
    expect(r.blockers.find((b) => b.code === "registration_expired")?.message).toContain("02/03/2027");
  });

  it("blocks a double booking, including against another published roster", async () => {
    await rawShift({});
    await rawShift({ siteId: ctx.clyde._id, startT: "12:00", endT: "18:00" });
    let r = await runRosterChecks(ctx.admin, ctx.rosterId, { now: NOW });
    expect(codes(r.blockers)).toEqual(["double_booked"]);

    await Shift.deleteMany({});
    const other = await makeRoster({ startDate: START, name: "Other", status: "published" });
    await rawShift({ rosterId: other._id, siteId: ctx.clyde._id });
    await rawShift({ startT: "16:00", endT: "18:00" });
    r = await runRosterChecks(ctx.admin, ctx.rosterId, { now: NOW });
    expect(codes(r.blockers)).toEqual(["double_booked"]);
    expect(r.blockers[0].message).toMatch(/another published roster/);
  });

  it("warns about >10 hours, >5 days, unusual site and short notice", async () => {
    await rawShift({ startT: "07:00", endT: "18:30" }); // 11.5 h on Monday
    for (const d of ["2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05", "2027-03-06"]) await rawShift({ localDate: d });
    await rawShift({ staffId: ctx.ruby._id, role: "Receptionist", siteId: ctx.clyde._id });

    const r = await runRosterChecks(ctx.admin, ctx.rosterId, { now: new Date("2027-02-20T00:00:00Z") });
    expect(r.blockers).toEqual([]);
    expect(codes(r.warnings)).toEqual(["over_10_hours", "over_5_days", "publish_short_notice", "unusual_site"]);
  });

  it("counts hours across daylight-saving changes correctly", async () => {
    // Sunday 5 April 2026: clocks go back at 3am. 00:00–11:00 local is 12 real hours.
    const r1 = await makeRoster({ startDate: "2026-03-30", name: "DST" });
    await Shift.create([
      { rosterId: r1._id, siteId: ctx.rowville._id, role: "Radiographer", staffId: ctx.rasha._id, status: "filled", localDate: "2026-04-05", ...shiftInstants("2026-04-05", "00:00", "11:00") },
    ]);
    const r = await runRosterChecks(ctx.admin, String(r1._id), { now: new Date("2026-01-01T00:00:00Z") });
    expect(r.warnings.find((w) => w.code === "over_10_hours")?.message).toContain("12.0 hours");
  });
});

describe("workflow", () => {
  it("goes draft → checked → approved → published and saves a read-only version", async () => {
    await rawShift({});
    await expect(publishRoster(ctx.admin, ctx.rosterId, { now: NOW })).rejects.toThrow(/approved/);
    await expect(approveRoster(ctx.admin, ctx.rosterId)).rejects.toThrow(/checks/);

    const checked = await checkRoster(ctx.admin, ctx.rosterId);
    expect(checked.status).toBe("checked");
    await approveRoster(ctx.admin, ctx.rosterId);
    const res = await publishRoster(ctx.admin, ctx.rosterId, { now: NOW });
    expect(res.version).toBe(1);

    const roster = await Roster.findById(ctx.rosterId).lean();
    expect(roster?.status).toBe("published");
    const v = await RosterVersion.findOne({ rosterId: ctx.rosterId }).lean();
    expect(v?.shifts).toHaveLength(1);
    expect(v?.shifts[0]).toMatchObject({ staffName: "Rasha", siteName: "Rowville", siteAddress: "1 Test St, Rowville", startLocal: "09:00", endLocal: "17:00" });

    // The stored copy cannot be changed or deleted through the app's models.
    await expect(RosterVersion.updateOne({ _id: v!._id }, { $set: { version: 9 } })).rejects.toThrow(/read-only/);
    await expect(RosterVersion.deleteOne({ _id: v!._id })).rejects.toThrow(/read-only/);
  });

  it("will not check a roster that has blockers", async () => {
    await rawShift({ staffId: null, status: "unfilled" });
    const r = await checkRoster(ctx.admin, ctx.rosterId);
    expect(r.status).toBe("draft");
    expect(r.blockers).toHaveLength(1);
  });

  it("sends an approved roster back to draft when it is edited", async () => {
    const s = await rawShift({});
    await checkRoster(ctx.admin, ctx.rosterId);
    await approveRoster(ctx.admin, ctx.rosterId);
    await saveShift(
      ctx.admin,
      { rosterId: ctx.rosterId, siteId: String(ctx.rowville._id), role: "Radiographer", staffId: String(ctx.rasha._id), status: "filled", localDate: START, start: "09:00", end: "16:00", note: "" },
      String(s._id),
    );
    expect((await Roster.findById(ctx.rosterId).lean())?.status).toBe("draft");
    await checkRoster(ctx.admin, ctx.rosterId);
    await returnToDraft(ctx.admin, ctx.rosterId);
    expect((await Roster.findById(ctx.rosterId).lean())?.status).toBe("draft");
  });

  it("requires every warning to be acknowledged", async () => {
    await rawShift({ startT: "07:00", endT: "18:30" });
    const checked = await checkRoster(ctx.admin, ctx.rosterId);
    await approveRoster(ctx.admin, ctx.rosterId);
    await expect(publishRoster(ctx.admin, ctx.rosterId, { now: NOW })).rejects.toThrow(/confirm 1 warning/);
    await publishRoster(ctx.admin, ctx.rosterId, { now: NOW, acknowledgedWarnings: checked.warnings.map(warningKey) });
    const v = await RosterVersion.findOne({ rosterId: ctx.rosterId }).lean();
    expect(v?.acknowledgedWarnings[0]).toMatch(/11.5 hours/);
  });

  it("re-checks inside the publish transaction (a clash added after approval is caught)", async () => {
    await rawShift({});
    await checkRoster(ctx.admin, ctx.rosterId);
    await approveRoster(ctx.admin, ctx.rosterId);
    // Meanwhile another admin publishes a roster booking Rasha at the same time.
    const other = await makeRoster({ startDate: START, name: "Other", status: "published" });
    await rawShift({ rosterId: other._id, siteId: ctx.clyde._id });
    await expect(publishRoster(ctx.admin, ctx.rosterId, { now: NOW })).rejects.toThrow(/double booked/);
    expect(await RosterVersion.countDocuments()).toBe(0);
    expect((await Roster.findById(ctx.rosterId).lean())?.status).toBe("approved");
  });

  it("tracks edits after publishing and publishes them as a new version, keeping the old one", async () => {
    const s = await rawShift({});
    await checkRoster(ctx.admin, ctx.rosterId);
    await approveRoster(ctx.admin, ctx.rosterId);
    await publishRoster(ctx.admin, ctx.rosterId, { now: NOW });
    await expect(publishRoster(ctx.admin, ctx.rosterId, { now: NOW })).rejects.toThrow(/Nothing has changed/);

    await saveShift(
      ctx.admin,
      { rosterId: ctx.rosterId, siteId: String(ctx.rowville._id), role: "Radiographer", staffId: String(ctx.rasha._id), status: "filled", localDate: START, start: "10:00", end: "17:00", note: "" },
      String(s._id),
    );
    const roster = await Roster.findById(ctx.rosterId).lean();
    expect(roster).toMatchObject({ status: "published", hasUnpublishedChanges: true });
    expect((await Shift.findById(s._id).lean())?.changedAfterPublishAt).toBeInstanceOf(Date);

    // Changed within 7 days of the shift → short-notice warning.
    const close = await runRosterChecks(ctx.admin, ctx.rosterId, { now: new Date("2027-02-26T00:00:00Z") });
    expect(codes(close.warnings)).toContain("short_notice_change");

    await publishRoster(ctx.admin, ctx.rosterId, { now: NOW });
    const versions = await RosterVersion.find({ rosterId: ctx.rosterId }).sort({ version: 1 }).lean();
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
    expect(versions[0].shifts[0].startLocal).toBe("09:00");
    expect(versions[1].shifts[0].startLocal).toBe("10:00");
  });

  it("only admins can run the workflow", async () => {
    const staff = actorFor(ctx.ruby);
    await expect(checkRoster(staff, ctx.rosterId)).rejects.toThrow(/permission/);
    await expect(publishRoster(staff, ctx.rosterId)).rejects.toThrow(/permission/);
    await expect(publishRoster(SYSTEM_ACTOR, ctx.rosterId)).rejects.toThrow(/approved/);
  });
});
