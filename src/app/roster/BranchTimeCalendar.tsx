"use client";

import { useMemo } from "react";
import { RoleTag } from "@/components/ui";
import { PLAN_DAY_STATUS_LABELS, SHIFT_STATUS_LABELS, type JobRole } from "@/lib/constants";
import type { CalendarShiftView, RosterCalendarView } from "@/lib/services/roster";
import { DAY_SHORT, dayOfWeek, formatDate, formatTime } from "@/lib/time";

const ROLE_ORDER: Record<JobRole, number> = { Receptionist: 0, Radiographer: 1, Sonographer: 2 };
const PX_PER_HOUR = 56;

const ROLE_BLOCK_STYLE: Record<JobRole, string> = {
  Receptionist: "border-l-4 border-l-role-rec",
  Radiographer: "border-l-4 border-l-role-rad",
  Sonographer: "border-l-4 border-l-role-son",
};

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

type PositionedShift = {
  shift: CalendarShiftView;
  startMin: number;
  endMin: number;
  lane: number;
  laneCount: number;
};

function layoutDayShifts(shifts: CalendarShiftView[]): PositionedShift[] {
  const timed = shifts
    .filter((s) => s.start && s.end)
    .map((s) => ({
      shift: s,
      startMin: toMinutes(s.start!),
      endMin: Math.max(toMinutes(s.start!) + 30, toMinutes(s.end!)),
    }))
    .sort(
      (a, b) =>
        a.startMin - b.startMin ||
        a.endMin - b.endMin ||
        ROLE_ORDER[a.shift.role] - ROLE_ORDER[b.shift.role] ||
        (a.shift.staffName ?? "zzz").localeCompare(b.shift.staffName ?? "zzz"),
    );

  const clusters: (typeof timed)[] = [];
  let current: typeof timed = [];
  let clusterEnd = -1;

  for (const item of timed) {
    if (current.length === 0 || item.startMin < clusterEnd) {
      current.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMin);
    } else {
      clusters.push(current);
      current = [item];
      clusterEnd = item.endMin;
    }
  }
  if (current.length > 0) clusters.push(current);

  const out: PositionedShift[] = [];
  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assigned: { item: (typeof timed)[number]; lane: number }[] = [];
    for (const item of cluster) {
      let lane = laneEnds.findIndex((end) => end <= item.startMin);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.endMin);
      } else {
        laneEnds[lane] = item.endMin;
      }
      assigned.push({ item, lane });
    }
    const laneCount = laneEnds.length;
    for (const { item, lane } of assigned) {
      out.push({ ...item, lane, laneCount });
    }
  }
  return out;
}

export function BranchTimeCalendar({
  site,
  dates,
  shifts,
  plans,
  roleFilter,
  isAdmin,
  onSelectShift,
  onAddShift,
  onEditDay,
}: {
  site: RosterCalendarView["sites"][number];
  dates: string[];
  shifts: CalendarShiftView[];
  plans: RosterCalendarView["plans"];
  roleFilter: "all" | JobRole;
  isAdmin: boolean;
  onSelectShift: (shift: CalendarShiftView) => void;
  onAddShift: (siteId: string, localDate: string, startTime?: string, endTime?: string) => void;
  onEditDay: (siteId: string, localDate: string) => void;
}) {
  const siteShifts = useMemo(
    () =>
      shifts
        .filter((s) => s.siteId === site.id)
        .filter((s) => roleFilter === "all" || s.role === roleFilter),
    [shifts, site.id, roleFilter],
  );

  const planByDate = useMemo(() => {
    const m = new Map<string, RosterCalendarView["plans"][number]>();
    for (const p of plans) if (p.siteId === site.id) m.set(p.localDate, p);
    return m;
  }, [plans, site.id]);

  const { startHour, endHour } = useMemo(() => {
    let minMin = 8 * 60;
    let maxMin = 18 * 60;
    for (const h of site.hours) {
      minMin = Math.min(minMin, toMinutes(h.open));
      maxMin = Math.max(maxMin, toMinutes(h.close));
    }
    for (const p of planByDate.values()) {
      if (p.working && p.open && p.close) {
        minMin = Math.min(minMin, toMinutes(p.open));
        maxMin = Math.max(maxMin, toMinutes(p.close));
      }
    }
    for (const s of siteShifts) {
      if (s.start && s.end) {
        minMin = Math.min(minMin, toMinutes(s.start));
        maxMin = Math.max(maxMin, toMinutes(s.end));
      }
    }
    return {
      startHour: Math.max(0, Math.floor(minMin / 60)),
      endHour: Math.min(24, Math.ceil(maxMin / 60)),
    };
  }, [site.hours, planByDate, siteShifts]);

  const hours = useMemo(
    () => Array.from({ length: Math.max(1, endHour - startHour) }, (_, i) => startHour + i),
    [startHour, endHour],
  );
  const gridHeight = hours.length * PX_PER_HOUR;
  const startTotalMin = startHour * 60;

  const hasAnyUntimed = siteShifts.some((s) => !s.start || !s.end);

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="min-w-[980px]">
        {/* Day Headers */}
        <div
          className="grid border-b border-slate-200 bg-slate-50"
          style={{ gridTemplateColumns: `76px repeat(${dates.length}, minmax(130px, 1fr))` }}
        >
          <div className="border-r border-slate-200 px-2 py-3 text-xs font-semibold text-slate-600">
            Time
          </div>
          {dates.map((d) => {
            const dow = dayOfWeek(d);
            const plan = planByDate.get(d);
            const working = plan?.working ?? false;
            const dayStatus = plan?.dayStatus ?? (working ? "working" : "closed");
            const siteHours = site.hours.find((h) => h.day === dow);
            const effectiveOpen = working ? (plan?.open ?? siteHours?.open ?? null) : null;
            const effectiveClose = working ? (plan?.close ?? siteHours?.close ?? null) : null;

            const dayShifts = siteShifts.filter((s) => s.localDate === d);
            const reqBadges = (plan?.requirements ?? [])
              .filter((r) => r.count > 0 && (roleFilter === "all" || r.role === roleFilter))
              .map((r) => {
                const filled = dayShifts.filter((s) => s.role === r.role && s.status === "filled").length;
                const short = r.role === "Receptionist" ? "REC" : r.role === "Sonographer" ? "SON" : "RAD";
                return { role: r.role, label: `${short} ${filled}/${r.count}`, met: filled >= r.count };
              });

            const statusChipCls =
              dayStatus === "public_holiday"
                ? "bg-purple-100 text-purple-900"
                : dayStatus === "reduced_hours"
                  ? "bg-amber-100 text-amber-900"
                  : working
                    ? "bg-emerald-50 text-emerald-800"
                    : "bg-slate-200 text-slate-700";

            return (
              <div key={d} className="border-r border-slate-200 px-2.5 py-2.5 last:border-r-0">
                <div className="flex items-start justify-between gap-1">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {DAY_SHORT[dow]} <span className="font-normal text-slate-600">{formatDate(d).slice(0, 5)}</span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {!working
                        ? dayStatus === "public_holiday"
                          ? "Public holiday · Closed"
                          : "Not working"
                        : effectiveOpen && effectiveClose
                          ? `${formatTime(effectiveOpen)} – ${formatTime(effectiveClose)}`
                          : "Open (no hours set)"}
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => onAddShift(site.id, d)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                      title={`Add shift on ${formatDate(d)}`}
                    >
                      +
                    </button>
                  )}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  {isAdmin ? (
                    <button
                      type="button"
                      onClick={() => onEditDay(site.id, d)}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold underline-offset-2 hover:underline ${statusChipCls}`}
                      title="Change day status (working, reduced hours, not working, public holiday)"
                    >
                      {PLAN_DAY_STATUS_LABELS[dayStatus]} ✎
                    </button>
                  ) : (
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusChipCls}`}>
                      {PLAN_DAY_STATUS_LABELS[dayStatus]}
                    </span>
                  )}
                  {plan?.note && (
                    <span className="truncate text-[10px] text-slate-600" title={plan.note}>
                      {plan.note}
                    </span>
                  )}
                </div>

                {reqBadges.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {reqBadges.map((b) => (
                      <span
                        key={b.role}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          b.met ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"
                        }`}
                      >
                        {b.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Untimed shifts strip (if any shifts lack start/end times) */}
        {hasAnyUntimed && (
          <div
            className="grid border-b border-slate-200 bg-amber-50/40"
            style={{ gridTemplateColumns: `76px repeat(${dates.length}, minmax(130px, 1fr))` }}
          >
            <div className="border-r border-slate-200 px-2 py-2 text-[11px] font-medium text-amber-900">
              No time
            </div>
            {dates.map((d) => {
              const untimed = siteShifts
                .filter((s) => s.localDate === d && (!s.start || !s.end))
                .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
              return (
                <div key={d} className="space-y-1 border-r border-slate-200 p-1.5 last:border-r-0">
                  {untimed.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => onSelectShift(s)}
                      className={`flex w-full items-center gap-1 rounded border border-amber-300 bg-white px-1.5 py-1 text-left text-xs ${
                        ROLE_BLOCK_STYLE[s.role]
                      } ${isAdmin ? "cursor-pointer hover:border-brand-500" : "cursor-default"}`}
                    >
                      <RoleTag role={s.role} />
                      <span className="truncate font-medium">
                        {s.status === "filled"
                          ? s.staffName
                          : SHIFT_STATUS_LABELS[s.status as keyof typeof SHIFT_STATUS_LABELS] ?? s.status}
                      </span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        {/* Hourly Timeline Body */}
        <div
          className="grid"
          style={{ gridTemplateColumns: `76px repeat(${dates.length}, minmax(130px, 1fr))` }}
        >
          {/* Time Labels Column */}
          <div className="relative border-r border-slate-200 bg-slate-50/60" style={{ height: gridHeight }}>
            {hours.map((h, i) => (
              <div
                key={h}
                className="absolute inset-x-0 border-b border-slate-100 px-2 pt-1 text-right text-[11px] font-medium text-slate-500"
                style={{ top: i * PX_PER_HOUR, height: PX_PER_HOUR }}
              >
                {formatTime(`${pad2(h)}:00`)}
              </div>
            ))}
          </div>

          {/* Day Columns */}
          {dates.map((d) => {
            const dow = dayOfWeek(d);
            const plan = planByDate.get(d);
            const working = plan?.working ?? false;
            const siteHours = site.hours.find((h) => h.day === dow);
            const effectiveOpen = working ? (plan?.open ?? siteHours?.open ?? null) : null;
            const effectiveClose = working ? (plan?.close ?? siteHours?.close ?? null) : null;
            const openMin = effectiveOpen ? toMinutes(effectiveOpen) : null;
            const closeMin = effectiveClose ? toMinutes(effectiveClose) : null;
            const positioned = layoutDayShifts(siteShifts.filter((s) => s.localDate === d));

            return (
              <div
                key={d}
                className={`relative border-r border-slate-200 last:border-r-0 ${working ? "bg-slate-100/60" : "bg-slate-100"}`}
                style={{ height: gridHeight }}
              >
                {/* Clinic Opening Hours Highlight */}
                {openMin != null && closeMin != null && closeMin > openMin && (
                  <div
                    className="pointer-events-none absolute inset-x-0 bg-white"
                    style={{
                      top: ((openMin - startTotalMin) / 60) * PX_PER_HOUR,
                      height: ((closeMin - openMin) / 60) * PX_PER_HOUR,
                    }}
                  />
                )}

                {/* Hour Grid Lines / Clickable Empty Slots */}
                {hours.map((h, i) => (
                  <button
                    key={h}
                    type="button"
                    disabled={!isAdmin}
                    onClick={() => {
                      const start = `${pad2(h)}:00`;
                      const end = `${pad2(Math.min(23, h + 1))}:00`;
                      onAddShift(site.id, d, start, end);
                    }}
                    aria-label={`Add shift on ${formatDate(d)} at ${pad2(h)}:00`}
                    className={`absolute inset-x-0 border-b border-slate-200/70 text-left ${
                      isAdmin ? "hover:bg-brand-50/40" : "cursor-default"
                    }`}
                    style={{ top: i * PX_PER_HOUR, height: PX_PER_HOUR }}
                  />
                ))}

                {/* Shift Blocks */}
                {positioned.map(({ shift: s, startMin, endMin, lane, laneCount }) => {
                  const top = ((startMin - startTotalMin) / 60) * PX_PER_HOUR + 2;
                  const height = Math.max(32, ((endMin - startMin) / 60) * PX_PER_HOUR - 4);
                  const widthPct = 100 / laneCount;
                  const leftPct = lane * widthPct;

                  const toneCls =
                    s.status === "filled"
                      ? "border-slate-300 bg-white text-slate-900 shadow-xs hover:border-brand-600"
                      : s.status === "closed"
                        ? "border-slate-300 bg-slate-100 text-slate-500"
                        : "border-amber-400 bg-amber-50 text-amber-950 shadow-xs hover:border-amber-600";

                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={!isAdmin}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectShift(s);
                      }}
                      className={`absolute z-10 overflow-hidden rounded-md border p-1.5 text-left text-xs transition ${
                        ROLE_BLOCK_STYLE[s.role]
                      } ${toneCls} ${isAdmin ? "cursor-pointer" : "cursor-default"}`}
                      style={{
                        top,
                        height,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                      }}
                    >
                      <div className="flex items-center gap-1 font-semibold leading-tight">
                        <RoleTag role={s.role} />
                        <span className="truncate">
                          {s.status === "filled"
                            ? s.staffName
                            : s.status === "unfilled"
                              ? "Unfilled"
                              : SHIFT_STATUS_LABELS[s.status as keyof typeof SHIFT_STATUS_LABELS] ?? s.status}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-600">
                        {formatTime(s.start!).replace(" ", "")}–{formatTime(s.end!).replace(" ", "")}
                      </div>
                      {s.note && height >= 60 && (
                        <div className="mt-0.5 truncate text-[11px] text-slate-500">{s.note}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
