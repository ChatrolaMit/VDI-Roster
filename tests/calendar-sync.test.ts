import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setCalendarApiForTests, googleCalendarApi } from "@/lib/google";
import { CalendarSync, EmailLog, Roster, Shift, Site } from "@/lib/models";
import { checkGoogleForEdits, eventIdFor, getSyncOverview, resolveConflictUseWebsite, syncAll, syncRoster } from "@/lib/services/calendar-sync";
import { notifyRosterVersion, sendPendingRosterEmails } from "@/lib/services/notify";
import { saveShift } from "@/lib/services/shifts";
import { deleteShift } from "@/lib/services/roster";
import { approveRoster, checkRoster, publishRoster, warningKey } from "@/lib/services/workflow";
import { shiftInstants } from "@/lib/time";
import { FakeCalendar } from "./helpers/fake-calendar";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);

const NOW = new Date("2027-01-01T00:00:00Z");
let fake: FakeCalendar;
let ctx: Awaited<ReturnType<typeof setup>>;

async function setup() {
  const rowville = await makeSite({ name: "Rowville", address: "1 Test St, Rowville VIC" });
  const clyde = await makeSite({ name: "Clyde North", address: "2 Test Rd, Clyde North VIC" });
  const rasha = await makeStaff({ name: "Rasha", email: "rasha@example.com", registrationExpiry: "2030-01-01" });
  const bakri = await makeStaff({ name: "Bakri", email: "bakri@example.com", registrationExpiry: "2030-01-01" });
  const ruby = await makeStaff({ name: "Ruby", email: "ruby@example.com", roles: ["Receptionist"] });
  const admin = actorFor(await makeStaff({ name: "Admin", access: "admin", roles: ["Receptionist"] }));
  const roster = await makeRoster({ startDate: "2027-02-01", name: "Week of 01/02/2027" });
  return { rowville, clyde, rasha, bakri, ruby, admin, rosterId: String(roster._id) };
}

beforeEach(async () => {
  await clearDb();
  ctx = await setup();
  fake = new FakeCalendar();
  setCalendarApiForTests(fake);
  vi.stubEnv("TEST_MODE", "true");
  vi.stubEnv("TEST_MODE_EMAIL", "owner@example.org");
  vi.stubEnv("GOOGLE_TEST_CALENDAR_ID", "test-cal");
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_PROVIDER", "resend");
});
afterEach(() => {
  setCalendarApiForTests(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function add(over: Record<string, unknown>) {
  const localDate = (over.localDate as string) ?? "2027-02-01";
  const [s, e] = [(over.s as string) ?? "08:30", (over.e as string) ?? "17:30"];
  const rest = { ...over };
  delete rest.s;
  delete rest.e;
  const doc: Record<string, unknown> = {
    rosterId: ctx.rosterId,
    siteId: ctx.rowville._id,
    role: "Radiographer",
    staffId: ctx.rasha._id,
    status: "filled",
    localDate,
    ...shiftInstants(localDate, s, e),
    ...rest,
  };
  return Shift.create(doc);
}

async function publish() {
  const c = await checkRoster(ctx.admin, ctx.rosterId);
  expect(c.blockers).toEqual([]);
  if (c.status === "checked") await approveRoster(ctx.admin, ctx.rosterId);
  return publishRoster(ctx.admin, ctx.rosterId, { now: NOW, acknowledgedWarnings: c.warnings.map(warningKey) });
}

const edit = (id: unknown, over: Record<string, unknown>) =>
  saveShift(
    ctx.admin,
    {
      rosterId: ctx.rosterId,
      siteId: String(ctx.rowville._id),
      role: "Radiographer",
      staffId: String(ctx.rasha._id),
      status: "filled",
      localDate: "2027-02-01",
      start: "08:30",
      end: "17:30",
      note: "",
      ...over,
    } as Parameters<typeof saveShift>[1],
    String(id),
  );

describe("Google Calendar sync", () => {
  it("never sends drafts to Google", async () => {
    await add({});
    const r = await syncRoster(ctx.admin, ctx.rosterId);
    expect(r).toMatchObject({ created: 0 });
    expect(fake.calls).toEqual([]);
  });

  it("creates one event per filled shift, with role, address and notes, and never duplicates on re-sync", async () => {
    const a = await add({ note: "Bring ID badge", noteReviewed: true });
    await add({ localDate: "2027-02-02", staffId: ctx.bakri._id });
    await add({ localDate: "2027-02-03", staffId: null, status: "closed" });
    await publish();

    expect(await syncRoster(ctx.admin, ctx.rosterId)).toMatchObject({ created: 2, failed: 0 });
    const events = fake.live("test-cal");
    expect(events).toHaveLength(2);
    const ev = events.find((e) => e.id === eventIdFor(String(a._id)))!;
    expect(ev.summary).toBe("Rowville: Rasha – Radiographer");
    expect(ev.location).toBe("1 Test St, Rowville VIC");
    expect(ev.description).toContain("Note: Bring ID badge");
    expect(ev.start).toEqual({ dateTime: "2027-01-31T21:30:00.000Z", timeZone: "Australia/Melbourne" }); // 08:30 AEDT
    // Test mode: nobody is invited.
    expect(ev.attendees).toEqual([]);
    expect(ev.description).toContain("TEST MODE: would invite Rasha");

    // Running again makes no calls at all.
    const before = fake.calls.length;
    expect(await syncRoster(ctx.admin, ctx.rosterId)).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    expect(fake.calls.length).toBe(before);
    expect(fake.live()).toHaveLength(2);
    expect((await Shift.findById(a._id).lean())?.google?.eventId).toBe(eventIdFor(String(a._id)));
  });

  it("does not duplicate when Google created the event but the reply was lost", async () => {
    await add({});
    await publish();
    fake.failNext({ op: "insert", status: 503, afterApply: true });
    expect(await syncRoster(ctx.admin, ctx.rosterId)).toMatchObject({ failed: 1 });
    const rec = await CalendarSync.findOne().lean();
    expect(rec).toMatchObject({ status: "failed", attempts: 1 });
    expect(rec?.nextAttemptAt).toBeInstanceOf(Date);

    // Retry: insert answers 409, so the same event is updated instead.
    expect(await syncAll(ctx.admin)).toMatchObject({ failed: 0 });
    expect(fake.live()).toHaveLength(1);
    expect(fake.count("insert")).toBe(2);
    expect((await CalendarSync.findOne().lean())?.status).toBe("synced");
  });

  it("does not duplicate when two syncs run at the same time", async () => {
    for (const d of ["2027-02-01", "2027-02-02", "2027-02-03"]) await add({ localDate: d });
    await publish();
    await Promise.all([syncRoster(ctx.admin, ctx.rosterId), syncRoster(ctx.admin, ctx.rosterId), syncRoster(ctx.admin, ctx.rosterId)]);
    expect(fake.live()).toHaveLength(3);
    expect(await CalendarSync.countDocuments({ status: "synced" })).toBe(3);
  });

  it("updates the same event on changes and cancels removed shifts", async () => {
    const a = await add({});
    const b = await add({ localDate: "2027-02-02", staffId: ctx.bakri._id });
    await publish();
    await syncRoster(ctx.admin, ctx.rosterId);

    await edit(a._id, { start: "10:00", end: "15:00", note: "Late start" });
    await deleteShift(ctx.admin, String(b._id));
    // Edits are not in Google until they are published.
    await syncRoster(ctx.admin, ctx.rosterId);
    expect(fake.live()).toHaveLength(2);

    await publish();
    expect(await syncRoster(ctx.admin, ctx.rosterId)).toMatchObject({ updated: 1, cancelled: 1, created: 0 });
    const live = fake.live();
    expect(live).toHaveLength(1);
    expect(live[0].id).toBe(eventIdFor(String(a._id)));
    expect(live[0].start?.dateTime).toBe("2027-01-31T23:00:00.000Z");
    expect(live[0].description).toContain("Late start");
    const updates = fake.calls.filter((c) => c.op === "update");
    expect(updates[0].ifMatch).toBeTruthy(); // guarded by etag
  });

  it("shows edits made directly in Google as a conflict instead of overwriting them", async () => {
    const a = await add({});
    await publish();
    await syncRoster(ctx.admin, ctx.rosterId);
    const id = eventIdFor(String(a._id));
    fake.editInGoogle("test-cal", id, { summary: "Swapped with Bakri" });

    await edit(a._id, { start: "09:00" });
    await publish();
    expect(await syncRoster(ctx.admin, ctx.rosterId)).toMatchObject({ conflicts: 1, updated: 0 });
    expect(fake.live()[0].summary).toBe("Swapped with Bakri"); // not overwritten
    const overview = await getSyncOverview(ctx.admin);
    expect(overview.problems[0]).toMatchObject({ status: "conflict", remote: { summary: "Swapped with Bakri" } });
    expect(overview.problems[0].shift).toMatchObject({ staffName: "Rasha", siteName: "Rowville" });

    // Re-running does not hammer Google while waiting for an admin.
    const calls = fake.calls.length;
    await syncRoster(ctx.admin, ctx.rosterId);
    expect(fake.calls.length).toBe(calls);

    await resolveConflictUseWebsite(ctx.admin, String(a._id));
    expect(fake.live()[0].summary).toBe("Rowville: Rasha – Radiographer");
    expect((await CalendarSync.findOne().lean())?.status).toBe("synced");
  });

  it("finds Google edits and deletions with 'Check Google', and ignores guest replies", async () => {
    const a = await add({});
    const b = await add({ localDate: "2027-02-02" });
    const c = await add({ localDate: "2027-02-03" });
    await publish();
    await syncRoster(ctx.admin, ctx.rosterId);
    fake.guestReplies("test-cal", eventIdFor(String(a._id)));
    fake.editInGoogle("test-cal", eventIdFor(String(b._id)), { start: { dateTime: "2027-02-01T22:00:00.000Z" } });
    await fake.deleteEvent("test-cal", eventIdFor(String(c._id)));

    expect(await checkGoogleForEdits(ctx.admin)).toMatchObject({ checked: 3, conflicts: 2 });
    const statuses = Object.fromEntries((await CalendarSync.find().lean()).map((r) => [String(r.shiftId), r.status]));
    expect(statuses).toEqual({ [String(a._id)]: "synced", [String(b._id)]: "conflict", [String(c._id)]: "conflict" });
    expect((await CalendarSync.findOne({ shiftId: c._id }).lean())?.remote).toMatchObject({ deleted: true });

    // Putting the website version back restores the deleted event (same id).
    await resolveConflictUseWebsite(ctx.admin, String(c._id));
    expect(fake.live().map((e) => e.id)).toContain(eventIdFor(String(c._id)));
    expect(fake.live()).toHaveLength(3);
  });

  it("live mode: one calendar per site (created once), the staff member invited, placeholders not invited", async () => {
    vi.stubEnv("TEST_MODE", "false");
    await add({});
    await add({ localDate: "2027-02-02", siteId: ctx.clyde._id });
    const ph = await makeStaff({ name: "Placeholder", email: "ph@example.com", placeholderContact: true, registrationExpiry: "2030-01-01" });
    await add({ localDate: "2027-02-03", staffId: ph._id });
    await publish();
    await syncRoster(ctx.admin, ctx.rosterId);
    expect(fake.count("createCalendar")).toBe(2);
    expect((await Site.findById(ctx.rowville._id).lean())?.calendarId).toBe("cal-VDI Roster – Rowville");
    const row = fake.live("cal-VDI Roster – Rowville");
    expect(row).toHaveLength(2);
    expect(row.find((e) => e.summary === "Rasha – Radiographer")?.attendees).toEqual([{ email: "rasha@example.com", displayName: "Rasha" }]);
    expect(row.find((e) => e.summary === "Placeholder – Radiographer")?.attendees).toEqual([]);
    await syncRoster(ctx.admin, ctx.rosterId);
    expect(fake.count("createCalendar")).toBe(2);
  });

  it("switching test mode off moves events from the test calendar to the site calendars", async () => {
    await add({});
    await publish();
    await syncRoster(ctx.admin, ctx.rosterId);
    expect(fake.live("test-cal")).toHaveLength(1);
    vi.stubEnv("TEST_MODE", "false");
    await syncRoster(ctx.admin, ctx.rosterId);
    expect(fake.live("test-cal")).toHaveLength(0);
    expect(fake.live("cal-VDI Roster – Rowville")).toHaveLength(1);
  });

  it("does nothing and says why when Google is not connected", async () => {
    setCalendarApiForTests(null);
    vi.stubEnv("GOOGLE_REFRESH_TOKEN", "");
    await add({});
    await publish();
    const r = await syncRoster(ctx.admin, ctx.rosterId);
    expect(r.ready).toBe(false);
    expect(r.reason).toMatch(/not connected|missing/);
  });

  it("only admins can sync", async () => {
    await expect(syncRoster(actorFor(ctx.ruby), ctx.rosterId)).rejects.toThrow(/permission/);
  });

  it("the real Google client turns off Google's own emails and sends the etag", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    vi.stubEnv("GOOGLE_REFRESH_TOKEN", "refresh");
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("oauth2")
        ? new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 })
        : new Response(JSON.stringify({ id: "x", etag: '"1"' }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await googleCalendarApi.insertEvent("test-cal", { id: "vdiabc" });
    await googleCalendarApi.updateEvent("test-cal", "vdiabc", { id: "vdiabc" }, '"1"');
    const calls = fetchMock.mock.calls.map((c) => c as unknown as [string, RequestInit]).filter(([u]) => u.includes("calendar/v3"));
    expect(calls.every(([u]) => u.includes("sendUpdates=none"))).toBe(true);
    expect((calls[1][1].headers as Record<string, string>)["If-Match"]).toBe('"1"');
  });
});

describe("roster emails", () => {
  const sentBodies = () => {
    const mock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    return mock.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));
  };
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  });

  it("on publish, each person gets only their own shifts, delivered to the test address", async () => {
    await add({ note: "Bring ID badge", noteReviewed: true });
    await add({ localDate: "2027-02-02", staffId: ctx.bakri._id, siteId: ctx.clyde._id });
    await publish();
    const r = await notifyRosterVersion(ctx.admin, ctx.rosterId);
    expect(r).toMatchObject({ sent: 2, failed: 0 });
    const bodies = sentBodies();
    expect(bodies.every((b) => b.to[0] === "owner@example.org")).toBe(true);
    const rasha = bodies.find((b) => b.subject.includes("[TEST for Rasha]"))!;
    expect(rasha.text).toContain("Mon 01/02/2027, 08:30–17:30, Radiographer at Rowville (1 Test St, Rowville VIC). Note: Bring ID badge");
    expect(rasha.text).not.toContain("Clyde North");
    expect(rasha.text).not.toContain("Bakri");
    expect(await EmailLog.countDocuments({ kind: "publish", status: "sent", intendedFor: "rasha@example.com" })).toBe(1);
    expect((await Roster.findById(ctx.rosterId).lean())?.notifiedVersion).toBe(1);

    // Running again sends nothing.
    await notifyRosterVersion(ctx.admin, ctx.rosterId);
    expect(sentBodies()).toHaveLength(2);
  });

  it("on changes, emails only the people affected, with old and new details", async () => {
    const a = await add({});
    const b = await add({ localDate: "2027-02-02", staffId: ctx.bakri._id });
    await add({ localDate: "2027-02-03", staffId: ctx.ruby._id, role: "Receptionist" });
    await publish();
    await notifyRosterVersion(ctx.admin, ctx.rosterId);
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockClear();

    await edit(a._id, { start: "10:00" }); // Rasha: changed
    await edit(b._id, { staffId: String(ctx.rasha._id), localDate: "2027-02-02" }); // Bakri removed, Rasha added
    await publish(); // Ruby unaffected
    await notifyRosterVersion(ctx.admin, ctx.rosterId);
    const bodies = sentBodies();
    expect(bodies.map((x) => x.subject.match(/TEST for (\w+)/)![1]).sort()).toEqual(["Bakri", "Rasha"]);
    const rasha = bodies.find((x) => x.subject.includes("Rasha"))!;
    expect(rasha.text).toContain("Before: Mon 01/02/2027, 08:30–17:30");
    expect(rasha.text).toContain("Now:    Mon 01/02/2027, 10:00–17:30");
    expect(rasha.text).toContain("New shifts:\n- Tue 02/02/2027");
    const bakri = bodies.find((x) => x.subject.includes("Bakri"))!;
    expect(bakri.text).toContain("Cancelled (you are no longer rostered):\n- Tue 02/02/2027");
    expect(await EmailLog.findOne({ intendedFor: "bakri@example.com", kind: "cancel" }).lean()).toBeTruthy();
  });

  it("never contacts real staff in test mode, logs failures, and retries them", async () => {
    await add({});
    await publish();
    vi.stubEnv("TEST_MODE_EMAIL", "");
    expect(await notifyRosterVersion(ctx.admin, ctx.rosterId)).toMatchObject({ notSent: 1 });
    expect(globalThis.fetch).not.toHaveBeenCalled();

    await EmailLog.deleteMany({});
    await Roster.updateOne({ _id: ctx.rosterId }, { $set: { notifiedVersion: 0 } });
    vi.stubEnv("TEST_MODE_EMAIL", "owner@example.org");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 500 })));
    expect(await notifyRosterVersion(ctx.admin, ctx.rosterId)).toMatchObject({ failed: 1 });
    expect((await EmailLog.findOne().lean())?.error).toMatch(/500/);
    expect((await Roster.findById(ctx.rosterId).lean())?.notifiedVersion).toBe(0);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    expect(await sendPendingRosterEmails(ctx.admin)).toMatchObject({ sent: 1 });
    const log = await EmailLog.findOne().lean();
    expect(log).toMatchObject({ status: "sent", attempts: 2, to: "owner@example.org", intendedFor: "rasha@example.com" });
    expect(await EmailLog.countDocuments()).toBe(1);
  });
});
