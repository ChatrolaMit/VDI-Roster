import Papa from "papaparse";
import { Types } from "mongoose";
import { JOB_ROLES, SHIFT_STATUSES, type JobRole, type ShiftStatus } from "../constants";
import { connectDb, withTransaction } from "../db";
import { UserError } from "../errors";
import { Roster, Shift, Site, Staff } from "../models";
import { assert, can, type Actor } from "../permissions";
import { formatDate, isHHMM, mondayOf, parseAnyDate, shiftInstants } from "../time";
import { audit } from "./audit";
import { assertNoRosterOverlap, rosterEnd } from "./roster-state";
import { assertNoDoubleBooking, lockStaffForBooking } from "./shifts";

export type RosterCsvRow = {
  line: number;
  localDate: string;
  site: string;
  role: JobRole;
  person: string;
  start: string | null;
  end: string | null;
  status: ShiftStatus;
  note: string;
};

export type RowProblem = { line: number; message: string };

const REQUIRED = ["date", "site", "role", "person", "start", "end", "status", "note"];

/**
 * Parse a roster CSV exactly as written. Nothing is guessed: blank times stay
 * blank and names are kept character-for-character (trimmed only).
 */
export function parseRosterCsv(text: string): { rows: RosterCsvRow[]; problems: RowProblem[] } {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, "").trim(), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  const missing = REQUIRED.filter((c) => !parsed.meta.fields?.includes(c));
  if (missing.length) throw new UserError(`The CSV is missing column(s): ${missing.join(", ")}`);

  const rows: RosterCsvRow[] = [];
  const problems: RowProblem[] = [];
  parsed.data.forEach((raw, i) => {
    const line = i + 2;
    const fail = (message: string) => problems.push({ line, message });
    let localDate: string;
    try {
      localDate = parseAnyDate(raw.date ?? "");
    } catch {
      return fail(`Invalid date "${raw.date}"`);
    }
    const site = (raw.site ?? "").trim();
    if (!site) return fail("Site is blank");
    const role = (raw.role ?? "").trim() as JobRole;
    if (!JOB_ROLES.includes(role)) return fail(`Unknown role "${raw.role}"`);
    const status = (raw.status ?? "").trim().toLowerCase() as ShiftStatus;
    if (!SHIFT_STATUSES.includes(status)) return fail(`Unknown status "${raw.status}"`);
    const person = (raw.person ?? "").trim();
    if (status === "filled" && !person) return fail("Status is filled but no person is named");
    if (status !== "filled" && person) return fail(`Status is ${status} but a person is named`);
    const start = (raw.start ?? "").trim() || null;
    const end = (raw.end ?? "").trim() || null;
    if ((start == null) !== (end == null)) return fail("Only one of start/end is given");
    if (start && end) {
      if (!isHHMM(start) || !isHHMM(end)) return fail("Times must be HH:mm (24-hour)");
      try {
        shiftInstants(localDate, start, end);
      } catch (e) {
        return fail((e as Error).message);
      }
    }
    rows.push({ line, localDate, site, role, person, start, end, status, note: (raw.note ?? "").trim() });
  });
  return { rows, problems };
}

/** Australian fictitious-use range (ACMA): 03 5550 xxxx is never a real number. */
export function placeholderPhone(n: number) {
  return `03 5550 ${String(1000 + n).padStart(4, "0")}`;
}

function slug(name: string) {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "") || "staff";
}

export type ImportSummary = {
  committed: boolean;
  problems: RowProblem[];
  totals: Record<ShiftStatus, number>;
  rosters: { startDate: string; name: string; shifts: number; exists: boolean }[];
  newSites: string[];
  newStaff: { name: string; roles: JobRole[] }[];
};

/**
 * Import a roster CSV into one draft roster per week (Monday start).
 * Unknown sites and people are created (people get made-up contact details);
 * similar-looking names are NOT merged – they show on Needs review instead.
 */
export async function importRosterCsv(
  actor: Actor,
  csvText: string,
  opts: { commit: boolean; source?: string },
): Promise<ImportSummary> {
  assert(can.importData(actor));
  await connectDb();
  const { rows, problems } = parseRosterCsv(csvText);

  const totals = Object.fromEntries(SHIFT_STATUSES.map((s) => [s, 0])) as Record<ShiftStatus, number>;
  for (const r of rows) totals[r.status]++;

  const weeks = new Map<string, RosterCsvRow[]>();
  for (const r of rows) {
    const monday = mondayOf(r.localDate);
    weeks.set(monday, [...(weeks.get(monday) ?? []), r]);
  }
  const allRosters = await Roster.find({}, { name: 1, startDate: 1, weeks: 1 }).lean();
  const overlapsAny = (startDate: string) => {
    const end = rosterEnd(startDate, 1);
    return allRosters.find((r) => r.startDate <= end && rosterEnd(r.startDate, r.weeks) >= startDate) ?? null;
  };
  const rosters = [...weeks.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([startDate, list]) => {
      const clash = overlapsAny(startDate);
      return {
        startDate,
        name: `Week of ${formatDate(startDate)}`,
        shifts: list.length,
        exists: Boolean(clash),
        clashLabel: clash ? `"${clash.name}" (${formatDate(clash.startDate)}–${formatDate(rosterEnd(clash.startDate, clash.weeks))})` : "",
      };
    });
  for (const r of rosters) {
    if (r.exists) problems.push({ line: 0, message: `A roster covering ${formatDate(r.startDate)} already exists: ${r.clashLabel}. Delete it first or remove those rows.` });
  }

  const sites = await Site.find({}, { name: 1 }).lean();
  const siteByName = new Map(sites.map((s) => [s.name.toLowerCase(), s._id]));
  const newSites = [...new Set(rows.map((r) => r.site))].filter((n) => !siteByName.has(n.toLowerCase()));

  // Exact (case-sensitive) name matches only.
  const staff = await Staff.find({}, { name: 1 }).lean();
  const staffByName = new Map<string, Types.ObjectId[]>();
  for (const s of staff) staffByName.set(s.name, [...(staffByName.get(s.name) ?? []), s._id]);
  const newStaffMap = new Map<string, Set<JobRole>>();
  for (const r of rows) {
    if (!r.person) continue;
    const matches = staffByName.get(r.person) ?? [];
    if (matches.length > 1) problems.push({ line: r.line, message: `More than one staff member is called "${r.person}"` });
    if (matches.length === 0) newStaffMap.set(r.person, (newStaffMap.get(r.person) ?? new Set()).add(r.role));
  }
  const newStaff = [...newStaffMap.entries()].map(([name, roles]) => ({ name, roles: [...roles] }));

  const summary: ImportSummary = {
    committed: false,
    problems,
    totals,
    rosters: rosters.map(({ startDate, name, shifts, exists }) => ({ startDate, name, shifts, exists })),
    newSites,
    newStaff,
  };
  if (!opts.commit || problems.length > 0) return summary;

  await withTransaction(async (session) => {
    // Sites
    const siteIds = new Map(siteByName);
    for (const name of newSites) {
      const kind = /^reception location\b/i.test(name) ? "placeholder" : "clinic";
      const [doc] = await Site.create([{ name, kind }], { session });
      siteIds.set(name.toLowerCase(), doc._id);
      await audit(actor, { action: "import-create", entity: "site", entityId: doc._id, summary: `Created site ${name} from roster import`, after: doc }, session);
    }

    // People
    const personIds = new Map<string, Types.ObjectId>();
    for (const [name, ids] of staffByName) if (ids.length === 1) personIds.set(name, ids[0]);
    const usedEmails = new Set((await Staff.find({}, { email: 1 }).session(session).lean()).map((s) => s.email));
    let phoneCounter = await Staff.countDocuments({ placeholderContact: true }).session(session);
    for (const { name, roles } of newStaff) {
      let email = `${slug(name)}@example.com`;
      for (let n = 2; usedEmails.has(email); n++) email = `${slug(name)}${n}@example.com`;
      usedEmails.add(email);
      const [doc] = await Staff.create(
        [
          {
            name,
            email,
            phone: placeholderPhone(++phoneCounter),
            roles,
            access: "staff",
            placeholderContact: true,
          },
        ],
        { session },
      );
      personIds.set(name, doc._id);
      await audit(actor, { action: "import-create", entity: "staff", entityId: doc._id, summary: `Created ${name} from roster import (made-up contact details)` }, session);
    }

    // Rosters and shifts
    for (const r of rosters) {
      await assertNoRosterOverlap(r.startDate, 1, session);
      const [roster] = await Roster.create(
        [{ name: r.name, startDate: r.startDate, weeks: 1, status: "draft", source: opts.source ?? "CSV import", createdBy: actor.staffId }],
        { session },
      );
      for (const row of weeks.get(r.startDate)!) {
        const staffId = row.person ? personIds.get(row.person)! : null;
        const times = row.start && row.end ? shiftInstants(row.localDate, row.start, row.end) : { start: null, end: null };
        if (staffId) {
          await lockStaffForBooking(staffId, session);
          await assertNoDoubleBooking(session, { rosterId: roster._id, staffId, localDate: row.localDate, ...times });
        }
        await Shift.create(
          [
            {
              rosterId: roster._id,
              siteId: siteIds.get(row.site.toLowerCase()),
              role: row.role,
              staffId,
              status: row.status,
              localDate: row.localDate,
              ...times,
              note: row.note,
              importedName: row.person,
            },
          ],
          { session },
        );
      }
      await audit(actor, { action: "import", entity: "roster", entityId: roster._id, summary: `Imported ${r.name} (${r.shifts} rows) as a draft` }, session);
    }
  });
  return { ...summary, committed: true };
}
