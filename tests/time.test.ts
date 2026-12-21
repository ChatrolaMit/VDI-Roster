import { describe, expect, it } from "vitest";
import {
  InvalidTimeError,
  addDays,
  dayOfWeek,
  formatDate,
  melbourneOffsetMinutes,
  melbourneToUtc,
  minutesBetween,
  mondayOf,
  parseAuDate,
  shiftInstants,
  utcToMelbourne,
} from "@/lib/time";

// Melbourne daylight saving 2026–27:
//   starts Sunday 04/10/2026 at 2:00 am (clocks jump to 3:00 am, UTC+10 -> +11)
//   ends   Sunday 04/04/2027 at 3:00 am (clocks go back to 2:00 am, UTC+11 -> +10)

describe("Melbourne time (machine timezone is deliberately not Melbourne)", () => {
  it("runs the suite outside Melbourne", () => {
    expect(process.env.TZ).toBe("America/New_York");
  });

  it("converts summer (AEDT, UTC+11) times", () => {
    expect(melbourneToUtc("2026-12-10", "09:00").toISOString()).toBe("2026-12-09T22:00:00.000Z");
  });

  it("converts winter (AEST, UTC+10) times", () => {
    expect(melbourneToUtc("2026-07-01", "09:00").toISOString()).toBe("2026-06-30T23:00:00.000Z");
  });

  it("knows the offset either side of the October change", () => {
    expect(melbourneOffsetMinutes(new Date("2026-10-03T15:59:00Z"))).toBe(600);
    expect(melbourneOffsetMinutes(new Date("2026-10-03T16:00:00Z"))).toBe(660);
  });

  it("rejects times skipped when clocks go forward", () => {
    expect(() => melbourneToUtc("2026-10-04", "02:30")).toThrow(InvalidTimeError);
    expect(melbourneToUtc("2026-10-04", "01:59").toISOString()).toBe("2026-10-03T15:59:00.000Z");
    expect(melbourneToUtc("2026-10-04", "03:00").toISOString()).toBe("2026-10-03T16:00:00.000Z");
  });

  it("picks the first of the two 2:30 am's when clocks go back", () => {
    expect(melbourneToUtc("2027-04-04", "02:30").toISOString()).toBe("2027-04-03T15:30:00.000Z");
    expect(melbourneToUtc("2027-04-04", "03:00").toISOString()).toBe("2027-04-03T17:00:00.000Z");
  });

  it("counts real hours worked across a change", () => {
    const back = shiftInstants("2027-04-04", "01:00", "05:00");
    expect(minutesBetween(back.start, back.end)).toBe(5 * 60);
    const forward = shiftInstants("2026-10-04", "01:00", "05:00");
    expect(minutesBetween(forward.start, forward.end)).toBe(3 * 60);
  });

  it("keeps the same wall-clock times across the week daylight saving starts", () => {
    const sat = melbourneToUtc("2026-10-03", "08:30");
    const mon = melbourneToUtc("2026-10-05", "08:30");
    expect(sat.toISOString()).toBe("2026-10-02T22:30:00.000Z");
    expect(mon.toISOString()).toBe("2026-10-04T21:30:00.000Z");
    expect(utcToMelbourne(sat)).toEqual({ date: "2026-10-03", time: "08:30" });
    expect(utcToMelbourne(mon)).toEqual({ date: "2026-10-05", time: "08:30" });
  });

  it("round-trips every half hour of a normal day", () => {
    for (let h = 0; h < 24; h++) {
      for (const m of ["00", "30"]) {
        const t = `${String(h).padStart(2, "0")}:${m}`;
        expect(utcToMelbourne(melbourneToUtc("2026-12-07", t))).toEqual({ date: "2026-12-07", time: t });
      }
    }
  });

  it("formats and parses DD/MM/YYYY", () => {
    expect(formatDate("2026-12-07")).toBe("07/12/2026");
    expect(parseAuDate("7/12/2026")).toBe("2026-12-07");
    expect(() => parseAuDate("31/02/2026")).toThrow();
    expect(() => parseAuDate("2026-12-07")).toThrow();
  });

  it("works out weekdays and weeks", () => {
    expect(dayOfWeek("2026-12-07")).toBe(1); // Monday
    expect(dayOfWeek("2026-12-12")).toBe(6); // Saturday
    expect(dayOfWeek("2026-12-13")).toBe(7); // Sunday
    expect(mondayOf("2026-12-12")).toBe("2026-12-07");
    expect(mondayOf("2026-08-31")).toBe("2026-08-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("rejects a shift that ends before it starts", () => {
    expect(() => shiftInstants("2026-12-07", "17:00", "09:00")).toThrow(InvalidTimeError);
  });
});
