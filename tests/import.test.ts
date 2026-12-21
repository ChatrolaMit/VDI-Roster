import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Roster, Shift, Site, Staff } from "@/lib/models";
import { SYSTEM_ACTOR } from "@/lib/permissions";
import { importRosterCsv, parseRosterCsv } from "@/lib/services/importRoster";
import {
  answerSiteQuestion,
  applySiteHours,
  getNeedsReview,
  markDifferentPeople,
  mergePeople,
  namesLookAlike,
} from "@/lib/services/review";
import { deletePlaceholder, mergeSite, renamePlaceholder } from "@/lib/services/sites";
import { setupAdminAndSites } from "@/lib/services/setup";
import { importStaffCsv } from "@/lib/services/staff";
import { utcToMelbourne } from "@/lib/time";
import { clearDb, startDb, stopDb } from "./helpers/db";

const SMALL = `date,site,role,person,start,end,status,note
2026-12-07,Rowville,Radiographer,Rasha,,,filled,
2026-12-07,Rowville,Sonographer,Amit,10:00,13:00,filled,
2026-12-07,Officer,Sonographer,,,,closed,
2026-12-12,Rowville,Radiographer,,,,unconfirmed,
2026-12-08,Carrum Downs,Sonographer,Diana,,,filled,At Evans
2026-12-08,Reception Location 2,Receptionist,Gagan,,,filled,
2026-12-09,Reception Location 2,Receptionist,Gagandeep,,,filled,
`;

const SEED = path.resolve(__dirname, "../data/roster-seed.csv");
const hasSeed = fs.existsSync(SEED);

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe("similar names are questioned, never merged", () => {
  it("spots the pairs from the brief", () => {
    expect(namesLookAlike("Arushni", "Arushini")).toBe(true);
    expect(namesLookAlike("Gagan", "Gagandeep")).toBe(true);
    expect(namesLookAlike("Amit", "Amar")).toBe(false);
    expect(namesLookAlike("Kali", "Kavya")).toBe(false);
  });
});

describe("parsing", () => {
  it("keeps blank times blank and names exactly as written", () => {
    const { rows, problems } = parseRosterCsv(SMALL);
    expect(problems).toEqual([]);
    expect(rows[0]).toMatchObject({ person: "Rasha", start: null, end: null, status: "filled" });
    expect(rows[1]).toMatchObject({ start: "10:00", end: "13:00" });
    expect(rows[4].note).toBe("At Evans");
  });

  it("reports bad rows with their line numbers", () => {
    const { problems } = parseRosterCsv(
      "date,site,role,person,start,end,status,note\n31/02/2026,Rowville,Radiographer,X,,,filled,\n2026-12-07,Rowville,Cleaner,X,,,filled,\n2026-12-07,Rowville,Radiographer,,,,filled,",
    );
    expect(problems.map((p) => p.line)).toEqual([2, 3, 4]);
  });
});

describe("importing", () => {
  it("previews without writing anything", async () => {
    const s = await importRosterCsv(SYSTEM_ACTOR, SMALL, { commit: false });
    expect(s.committed).toBe(false);
    expect(s.newStaff.map((p) => p.name).sort()).toEqual(["Amit", "Diana", "Gagan", "Gagandeep", "Rasha"]);
    expect(await Shift.countDocuments()).toBe(0);
  });

  it("creates draft rosters, made-up contacts and a needs-review list", async () => {
    await setupAdminAndSites("owner@example.org");
    const s = await importRosterCsv(SYSTEM_ACTOR, SMALL, { commit: true });
    expect(s.committed).toBe(true);
    expect(await Roster.countDocuments({ status: "draft" })).toBe(1);

    const gagan = await Staff.findOne({ name: "Gagan" }).lean();
    expect(gagan?.email).toBe("gagan@example.com");
    expect(gagan?.phone).toMatch(/^03 5550 /);
    expect(gagan?.placeholderContact).toBe(true);
    expect(gagan?.siteIds).toEqual([]);
    expect(await Staff.countDocuments({ name: /^Gagan/ })).toBe(2); // not merged

    const r = await getNeedsReview(SYSTEM_ACTOR);
    expect(r.missingTimes.map((x) => x.staffName).sort()).toEqual(["Diana", "Gagan", "Gagandeep", "Rasha"]);
    expect(r.unconfirmed).toHaveLength(1);
    expect(r.notes.map((x) => x.note)).toEqual(["At Evans"]);
    expect(r.similarNames.map((p) => [p.a.name, p.b.name].sort())).toEqual([["Gagan", "Gagandeep"]]);
    expect(r.placeholderSites.map((x) => x.name)).toEqual(["Reception Location 2"]);
    // Rowville came from the supplied hours list, so its Monday hours are proposed.
    expect(r.missingTimes.find((x) => x.staffName === "Rasha")?.proposed).toEqual({ start: "08:30", end: "17:30" });
  });

  it("refuses to import the same week twice", async () => {
    await importRosterCsv(SYSTEM_ACTOR, SMALL, { commit: true });
    const again = await importRosterCsv(SYSTEM_ACTOR, SMALL, { commit: true });
    expect(again.committed).toBe(false);
    expect(again.problems[0].message).toMatch(/already exists/);
  });
});

describe("fixing review items", () => {
  beforeEach(async () => {
    await setupAdminAndSites("owner@example.org");
    await importRosterCsv(SYSTEM_ACTOR, SMALL, { commit: true });
  });

  it("applies site hours only to the shifts ticked, and only where the site has hours", async () => {
    const r = await getNeedsReview(SYSTEM_ACTOR);
    const res = await applySiteHours(SYSTEM_ACTOR, r.missingTimes.map((x) => x.id));
    expect(res.applied).toHaveLength(2); // Rasha at Rowville, Diana at Carrum Downs
    expect(res.skipped.map((x) => x.reason).every((m) => /no opening hours/.test(m))).toBe(true);
    const rasha = await Shift.findOne({ importedName: "Rasha" }).lean();
    expect(utcToMelbourne(rasha!.start!).time).toBe("08:30");
    expect(utcToMelbourne(rasha!.end!).time).toBe("17:30");
  });

  it("merges two names only when an admin says they are the same person", async () => {
    const r = await getNeedsReview(SYSTEM_ACTOR);
    const pair = r.similarNames[0];
    const keep = pair.a.name === "Gagandeep" ? pair.a : pair.b;
    const drop = keep === pair.a ? pair.b : pair.a;
    await mergePeople(SYSTEM_ACTOR, keep.id, drop.id);
    expect(await Staff.countDocuments({ name: "Gagan" })).toBe(0);
    expect(await Shift.countDocuments({ staffId: keep.id })).toBe(2);
    expect((await getNeedsReview(SYSTEM_ACTOR)).similarNames).toHaveLength(0);
  });

  it("stops asking once two names are marked as different people", async () => {
    const pair = (await getNeedsReview(SYSTEM_ACTOR)).similarNames[0];
    await markDifferentPeople(SYSTEM_ACTOR, pair.a.id, pair.b.id);
    expect((await getNeedsReview(SYSTEM_ACTOR)).similarNames).toHaveLength(0);
  });

  it("renames, merges, or deletes placeholder reception locations", async () => {
    const loc = await Site.findOne({ name: "Reception Location 2" }).lean();
    await renamePlaceholder(SYSTEM_ACTOR, String(loc!._id), "Rowville Reception");
    expect((await Site.findById(loc!._id).lean())?.kind).toBe("clinic");

    const rowville = await Site.findOne({ name: "Rowville" }).lean();
    await mergeSite(SYSTEM_ACTOR, String(loc!._id), String(rowville!._id));
    expect(await Site.countDocuments({ _id: loc!._id })).toBe(0);
    expect(await Shift.countDocuments({ siteId: rowville!._id, role: "Receptionist" })).toBe(2);
  });

  it("deletes a placeholder location along with its shifts and staff links", async () => {
    const loc = await Site.findOne({ name: "Reception Location 2" }).lean();
    await Staff.updateMany({ name: { $in: ["Gagan", "Gagandeep"] } }, { $addToSet: { siteIds: loc!._id } });
    expect(await Shift.countDocuments({ siteId: loc!._id })).toBe(2);
    expect(await Staff.countDocuments({ siteIds: loc!._id })).toBe(2);

    const res = await deletePlaceholder(SYSTEM_ACTOR, String(loc!._id));
    expect(res.removedShifts).toBe(2);
    expect(await Site.countDocuments({ _id: loc!._id })).toBe(0);
    expect(await Shift.countDocuments({ siteId: loc!._id })).toBe(0);
    expect(await Staff.countDocuments({ siteIds: loc!._id })).toBe(0);

    const rowville = await Site.findOne({ name: "Rowville" }).lean();
    await expect(deletePlaceholder(SYSTEM_ACTOR, String(rowville!._id))).rejects.toThrow(/Only placeholder/);
  });

  it("refuses to delete a placeholder that has shifts synced to Google Calendar", async () => {
    const loc = await Site.findOne({ name: "Reception Location 2" }).lean();
    await Shift.updateOne({ siteId: loc!._id }, { $set: { "google.eventId": "evt-123" } });
    await expect(deletePlaceholder(SYSTEM_ACTOR, String(loc!._id))).rejects.toThrow(/Google Calendar/);
    expect(await Site.countDocuments({ _id: loc!._id })).toBe(1);
  });
});

describe("site name questions", () => {
  it("renames HP CT only when told it is the same site", async () => {
    await setupAdminAndSites("owner@example.org");
    await importRosterCsv(SYSTEM_ACTOR, "date,site,role,person,start,end,status,note\n2026-12-07,HP CT,Radiographer,Alisa,,,filled,", { commit: true });
    const q = (await getNeedsReview(SYSTEM_ACTOR)).siteNameQuestions;
    expect(q).toHaveLength(1);
    await answerSiteQuestion(SYSTEM_ACTOR, q[0].existingId, q[0].suggested, true);
    const site = await Site.findById(q[0].existingId).lean();
    expect(site?.name).toBe("Hampton Park – CT & Echo");
    expect(site?.hours.find((h) => h.day === 6)).toMatchObject({ open: "08:30", close: "13:30" });
    expect((await getNeedsReview(SYSTEM_ACTOR)).siteNameQuestions).toHaveLength(0);
  });
});

describe("staff CSV import", () => {
  it("matches by email only and reports errors per line", async () => {
    await setupAdminAndSites("owner@example.org");
    const csv = `name,email,phone,roles,sites,employment_type,registration_expiry,active,access
Rasha,rasha@example.com,03 5550 0101,Radiographer,Rowville;Clyde North,Part time,30/06/2027,yes,staff
Bad,not-an-email,,Radiographer,,,,,
Who,who@example.com,,Radiographer,Nowhere,,,,`;
    const preview = await importStaffCsv(SYSTEM_ACTOR, csv, false);
    expect(preview.rows.map((r) => r.action)).toEqual(["create", "error", "error"]);
    expect(preview.rows[2].error).toMatch(/Unknown site/);
    const ok = await importStaffCsv(SYSTEM_ACTOR, csv.split("\n").slice(0, 2).join("\n"), true);
    expect(ok.committed).toBe(true);
    const rasha = await Staff.findOne({ email: "rasha@example.com" }).lean();
    expect(rasha?.registrationExpiry).toBe("2027-06-30");
    expect(rasha?.employmentType).toBe("part_time");
  });
});

describe.skipIf(!hasSeed)("the real roster-seed.csv", () => {
  it("imports all rows with the expected counts and review items", async () => {
    await setupAdminAndSites("owner@example.org");
    const text = fs.readFileSync(SEED, "utf8");
    const s = await importRosterCsv(SYSTEM_ACTOR, text, { commit: true });
    expect(s.problems).toEqual([]);
    expect(s.totals).toEqual({ filled: 89, unfilled: 0, unconfirmed: 7, closed: 17 });
    expect(s.rosters.map((r) => r.name)).toEqual(["Week of 31/08/2026"]);
    expect(await Shift.countDocuments({ status: "filled" })).toBe(89);

    const r = await getNeedsReview(SYSTEM_ACTOR);
    expect(r.missingTimes).toHaveLength(72);
    expect(r.unconfirmed).toHaveLength(7);
    expect(r.notes.map((n) => `${n.staffName}: ${n.note}`)).toEqual(["Diana: At Evans"]);
    expect(r.similarNames.map((p) => [p.a.name, p.b.name].sort().join("/")).sort()).toEqual(["Arushini/Arushni"]);
    expect(r.placeholderSites).toHaveLength(0);
    expect(r.siteNameQuestions.map((q) => q.existing)).toEqual(["HP CT"]);
    expect(r.sitesWithoutHours.map((x) => x.name)).toEqual(["BroadOak", "Duff Street", "HP CT", "Officer"]);
  });
});
