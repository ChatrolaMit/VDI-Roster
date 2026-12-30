/**
 * Access rules, tested by calling the real API route handlers directly – the
 * way someone with a browser console or curl could – not through the screens.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NotSignedInError, type Actor } from "@/lib/permissions";
import { LeaveRequest, RosterVersion } from "@/lib/models";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/session", () => ({
  getActor: async () => session.actor,
  requireActor: async () => session.actor,
  requireApiActor: async () => {
    if (!session.actor) throw new NotSignedInError();
    return session.actor;
  },
}));

// connection() only marks a request as dynamic inside Next.js; outside it, a no-op.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => {},
}));

// Imported after the mock so the routes use it.
const staffRoute = await import("@/app/api/staff/route");
const staffIdRoute = await import("@/app/api/staff/[id]/route");
const leaveRoute = await import("@/app/api/leave/route");
const leaveIdRoute = await import("@/app/api/leave/[id]/route");
const sitesRoute = await import("@/app/api/sites/route");
const exportRoute = await import("@/app/api/rosters/versions/[id]/export/route");
const cronSyncRoute = await import("@/app/api/cron/sync/route");
const { createStaff } = await import("@/lib/services/staff");

const req = (path: string) => new NextRequest(`http://localhost${path}`);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

let admin: Actor, manager: Actor, alice: Actor, bob: Actor;
let ids: { alice: string; bob: string; outsider: string; aliceLeave: string; bobLeave: string };

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  const rowville = await makeSite({ name: "Rowville" });
  const officer = await makeSite({ name: "Officer" });
  const a = await makeStaff({ name: "Admin", access: "admin", phone: "03 5550 0001" });
  const m = await makeStaff({ name: "Manager", access: "site_manager", managedSiteIds: [rowville._id], phone: "03 5550 0002" });
  const al = await makeStaff({ name: "Alice", siteIds: [rowville._id], phone: "03 5550 1111" });
  const bo = await makeStaff({ name: "Bob", siteIds: [rowville._id], phone: "03 5550 2222" });
  const out = await makeStaff({ name: "Outsider", siteIds: [officer._id], phone: "03 5550 3333" });
  const [al1, bo1] = await LeaveRequest.create([
    { staffId: al._id, startDate: "2026-12-14", endDate: "2026-12-18", type: "annual", reason: "Alice's holiday" },
    { staffId: bo._id, startDate: "2026-12-21", endDate: "2026-12-22", type: "personal", reason: "Bob's private medical reason" },
  ]);
  admin = actorFor(a);
  manager = actorFor(m);
  alice = actorFor(al);
  bob = actorFor(bo);
  ids = { alice: String(al._id), bob: String(bo._id), outsider: String(out._id), aliceLeave: String(al1._id), bobLeave: String(bo1._id) };
});

/** Sign in as `as`, THEN make the request. */
async function call(as: Actor | null, request: () => Promise<Response>) {
  session.actor = as;
  const r = await request();
  return { status: r.status, text: await r.clone().text(), body: await r.json() };
}

describe("signed-out callers", () => {
  it("get 401 from every endpoint", async () => {
    session.actor = null;
    for (const r of [
      staffRoute.GET(req("/api/staff")),
      staffIdRoute.GET(req("/api/staff/x"), ctx(ids.alice)),
      leaveRoute.GET(req("/api/leave")),
      leaveIdRoute.GET(req("/api/leave/x"), ctx(ids.aliceLeave)),
      sitesRoute.GET(),
    ]) {
      expect((await r).status).toBe(401);
    }
  });
});

describe("staff cannot read other people's records or phone numbers", () => {
  it("cannot list staff", async () => {
    const r = await call(alice, () => staffRoute.GET(req("/api/staff")));
    expect(r.status).toBe(403);
    expect(r.text).not.toContain("5550");
  });

  it("cannot open another person's record by id", async () => {
    const r = await call(alice, () => staffIdRoute.GET(req(`/api/staff/${ids.bob}`), ctx(ids.bob)));
    expect(r.status).toBe(403);
    expect(r.text).not.toContain("Bob");
    expect(r.text).not.toContain("2222");
  });

  it("sees their own record, but without phone, access level or registration number", async () => {
    const r = await call(alice, () => staffIdRoute.GET(req(`/api/staff/${ids.alice}`), ctx(ids.alice)));
    expect(r.status).toBe(200);
    expect(r.body.staff.name).toBe("Alice");
    expect(r.body.staff).not.toHaveProperty("phone");
    expect(r.body.staff).not.toHaveProperty("access");
    expect(r.body.staff).not.toHaveProperty("registrationNumber");
    expect(r.text).not.toContain("1111");
  });

  it("cannot search for phone numbers", async () => {
    const r = await call(alice, () => staffRoute.GET(req("/api/staff?q=5550")));
    expect(r.status).toBe(403);
  });
});

describe("staff cannot read other people's leave", () => {
  it("only gets their own leave from the list", async () => {
    const r = await call(alice, () => leaveRoute.GET(req("/api/leave")));
    expect(r.status).toBe(200);
    expect(r.body.leave).toHaveLength(1);
    expect(r.body.leave[0].staffId).toBe(ids.alice);
    expect(r.text).not.toContain("Bob's private medical reason");
  });

  it("cannot ask for another person's leave by staffId", async () => {
    const r = await call(alice, () => leaveRoute.GET(req(`/api/leave?staffId=${ids.bob}`)));
    expect(r.status).toBe(403);
    expect(r.text).not.toContain("medical");
  });

  it("cannot open another person's leave by id (looks like it doesn't exist)", async () => {
    const r = await call(alice, () => leaveIdRoute.GET(req("/api/leave/x"), ctx(ids.bobLeave)));
    expect(r.status).toBe(404);
    expect(r.text).not.toContain("medical");
  });

  it("can open their own leave by id", async () => {
    const r = await call(alice, () => leaveIdRoute.GET(req("/api/leave/x"), ctx(ids.aliceLeave)));
    expect(r.status).toBe(200);
  });
});

describe("site managers", () => {
  it("see names at their own site only – no phones, emails or leave", async () => {
    const r = await call(manager, () => staffRoute.GET(req("/api/staff")));
    expect(r.status).toBe(200);
    const names = r.body.staff.map((s: { name: string }) => s.name).sort();
    expect(names).toEqual(["Alice", "Bob"]);
    expect(r.text).not.toContain("5550");
    expect(r.text).not.toContain("@example.com");
    expect(r.text).not.toContain("Outsider");
  });

  it("cannot open a full staff record", async () => {
    const r = await call(manager, () => staffIdRoute.GET(req(`/api/staff/${ids.alice}`), ctx(ids.alice)));
    expect(r.status).toBe(403);
  });

  it("cannot see anyone else's leave", async () => {
    const r = await call(manager, () => leaveRoute.GET(req("/api/leave")));
    expect(r.body.leave).toHaveLength(0);
    const one = await call(manager, () => leaveIdRoute.GET(req("/api/leave/x"), ctx(ids.aliceLeave)));
    expect(one.status).toBe(404);
  });
});

describe("admins", () => {
  it("see full records including phone numbers", async () => {
    const r = await call(admin, () => staffIdRoute.GET(req(`/api/staff/${ids.bob}`), ctx(ids.bob)));
    expect(r.status).toBe(200);
    expect(r.body.staff.phone).toBe("03 5550 2222");
  });

  it("see everyone's leave", async () => {
    const r = await call(admin, () => leaveRoute.GET(req("/api/leave")));
    expect(r.body.leave).toHaveLength(2);
  });
});

describe("writes are checked on the server too", () => {
  it("staff and site managers cannot create staff records", async () => {
    for (const who of [alice, manager]) {
      await expect(createStaff(who, { name: "Sneaky", email: "sneaky@example.com", roles: ["Sonographer"], access: "admin" })).rejects.toThrow(/permission/);
    }
  });

  it("everyone signed in can read site addresses", async () => {
    const r = await call(bob, () => sitesRoute.GET());
    expect(r.status).toBe(200);
    expect(r.body.sites.length).toBe(2);
  });

  it("returns 400 instead of 500 for malformed staffId query param (admin)", async () => {
    const r = await call(admin, () => leaveRoute.GET(req("/api/leave?staffId=not-an-id")));
    expect(r.status).toBe(400);
  });
});

describe("export and cron endpoints", () => {
  it("restricts roster version export to admins only", async () => {
    const roster = await makeRoster({ status: "published" });
    const [ver] = await RosterVersion.create([
      {
        rosterId: roster._id,
        version: 1,
        publishedAt: new Date(),
        publishedByName: "Admin",
        roster: { name: roster.name, startDate: roster.startDate, weeks: 1 },
        shifts: [],
      },
    ]);
    const verId = String(ver._id);
    const makeExportReq = () => new NextRequest(`http://localhost/api/rosters/versions/${verId}/export?format=xlsx`);

    session.actor = null;
    expect((await exportRoute.GET(makeExportReq(), ctx(verId))).status).toBe(401);

    session.actor = alice;
    expect((await exportRoute.GET(makeExportReq(), ctx(verId))).status).toBe(403);

    session.actor = manager;
    expect((await exportRoute.GET(makeExportReq(), ctx(verId))).status).toBe(403);

    session.actor = admin;
    const okRes = await exportRoute.GET(makeExportReq(), ctx(verId));
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toContain("spreadsheetml");
  });

  it("rejects /api/cron/sync when CRON_SECRET is unset or wrong", async () => {
    const prev = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      expect((await cronSyncRoute.GET(new NextRequest("http://localhost/api/cron/sync"))).status).toBe(401);

      process.env.CRON_SECRET = "super-secret-value";
      const wrong = new NextRequest("http://localhost/api/cron/sync", {
        headers: { authorization: "Bearer wrong-value" },
      });
      expect((await cronSyncRoute.GET(wrong)).status).toBe(401);
    } finally {
      if (prev !== undefined) process.env.CRON_SECRET = prev;
      else delete process.env.CRON_SECRET;
    }
  });
});
