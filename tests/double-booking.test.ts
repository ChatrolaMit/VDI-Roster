import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "@/lib/errors";
import { Roster, Shift } from "@/lib/models";
import { SYSTEM_ACTOR } from "@/lib/permissions";
import { overlaps, saveShift } from "@/lib/services/shifts";
import { actorFor, clearDb, makeRoster, makeSite, makeStaff, startDb, stopDb } from "./helpers/db";

beforeAll(startDb);
afterAll(stopDb);

let ctx: {
  rosterId: string;
  siteA: string;
  siteB: string;
  person: string;
  other: string;
};

beforeEach(async () => {
  await clearDb();
  const roster = await makeRoster();
  const a = await makeSite({ name: "Rowville" });
  const b = await makeSite({ name: "Clyde North" });
  const p = await makeStaff({ name: "Rasha" });
  const o = await makeStaff({ name: "Bakri" });
  ctx = { rosterId: String(roster._id), siteA: String(a._id), siteB: String(b._id), person: String(p._id), other: String(o._id) };
});

const shift = (over: Partial<Parameters<typeof saveShift>[1]> = {}) => ({
  rosterId: ctx.rosterId,
  siteId: ctx.siteA,
  role: "Radiographer" as const,
  staffId: ctx.person,
  status: "filled" as const,
  localDate: "2026-12-08",
  start: "09:00",
  end: "17:00",
  ...over,
});

describe("overlap rule", () => {
  const t = (h: number) => new Date(Date.UTC(2026, 11, 8, h));
  it("treats touching shifts as not overlapping", () => {
    expect(overlaps({ start: t(1), end: t(4) }, { start: t(4), end: t(6) })).toBe(false);
  });
  it("treats unknown times as overlapping (cannot prove they don't)", () => {
    expect(overlaps({ start: null, end: null }, { start: t(4), end: t(6) })).toBe(true);
  });
});

describe("double bookings are blocked", () => {
  it("rejects a second overlapping shift at another site", async () => {
    await saveShift(SYSTEM_ACTOR, shift());
    await expect(saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB, start: "12:00", end: "18:00" }))).rejects.toThrow(ConflictError);
    await expect(saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB }))).rejects.toThrow(/already rostered at Rowville on 08\/12\/2026/);
  });

  it("allows a morning and an afternoon shift that do not overlap", async () => {
    await saveShift(SYSTEM_ACTOR, shift({ start: "08:00", end: "12:00" }));
    await expect(saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB, start: "12:30", end: "17:00" }))).resolves.toBeTypeOf("string");
  });

  it("treats a shift with no times as clashing with any other that day", async () => {
    await saveShift(SYSTEM_ACTOR, shift({ start: null, end: null }));
    await expect(saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB, start: "06:00", end: "07:00" }))).rejects.toThrow(ConflictError);
  });

  it("allows the same times on a different day, or for a different person", async () => {
    await saveShift(SYSTEM_ACTOR, shift());
    await expect(saveShift(SYSTEM_ACTOR, shift({ localDate: "2026-12-09" }))).resolves.toBeTypeOf("string");
    await expect(saveShift(SYSTEM_ACTOR, shift({ staffId: ctx.other }))).resolves.toBeTypeOf("string");
  });

  it("rejects editing an existing shift into a clash", async () => {
    await saveShift(SYSTEM_ACTOR, shift({ start: "08:00", end: "12:00" }));
    const id = await saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB, start: "13:00", end: "17:00" }));
    await expect(saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB, start: "11:00", end: "17:00" }), id)).rejects.toThrow(ConflictError);
    // Editing a shift without moving it must not clash with itself.
    await expect(saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB, start: "13:00", end: "16:00" }), id)).resolves.toBe(id);
  });

  it("checks against published rosters as well as the same draft", async () => {
    const published = await Roster.create({ name: "Published", startDate: "2026-12-07", weeks: 1, status: "published" });
    await saveShift(SYSTEM_ACTOR, shift({ rosterId: String(published._id) }));
    await expect(saveShift(SYSTEM_ACTOR, shift({ siteId: ctx.siteB }))).rejects.toThrow(ConflictError);
  });

  it("ignores unfilled and closed positions", async () => {
    await saveShift(SYSTEM_ACTOR, shift({ staffId: null, status: "unfilled" }));
    await saveShift(SYSTEM_ACTOR, shift({ staffId: null, status: "closed" }));
    await expect(saveShift(SYSTEM_ACTOR, shift())).resolves.toBeTypeOf("string");
  });

  it("only admins can save shifts", async () => {
    const staff = await makeStaff({ name: "Staffer" });
    await expect(saveShift(actorFor(staff), shift())).rejects.toThrow(/permission/);
  });
});

describe("two admins saving at the same moment", () => {
  it("never double books, across 10 races", async () => {
    for (let round = 0; round < 10; round++) {
      await Shift.deleteMany({});
      const date = `2026-12-${String(7 + (round % 6)).padStart(2, "0")}`;
      const results = await Promise.allSettled([
        saveShift(SYSTEM_ACTOR, shift({ localDate: date, siteId: ctx.siteA })),
        saveShift(SYSTEM_ACTOR, shift({ localDate: date, siteId: ctx.siteB, start: "10:00", end: "15:00" })),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled");
      const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(failed[0].reason).toBeInstanceOf(ConflictError);
      expect(await Shift.countDocuments({ staffId: ctx.person, localDate: date })).toBe(1);
    }
  });

  it("lets both through when they book different people", async () => {
    const results = await Promise.allSettled([
      saveShift(SYSTEM_ACTOR, shift()),
      saveShift(SYSTEM_ACTOR, shift({ staffId: ctx.other, siteId: ctx.siteB })),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
  });
});
