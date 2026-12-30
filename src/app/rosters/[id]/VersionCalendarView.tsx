"use client";

import { useMemo, useState } from "react";
import { BranchTimeCalendar } from "@/app/roster/BranchTimeCalendar";
import { WeekMatrix } from "@/app/roster/WeekMatrix";
import { Badge, Card, EmptyState, RoleTag, inputCls } from "@/components/ui";
import { JOB_ROLES, SHIFT_STATUS_LABELS, type JobRole } from "@/lib/constants";
import type { VersionDetail } from "@/lib/services/history";
import type { RosterCalendarView } from "@/lib/services/roster";
import { DAY_SHORT, addDays, dayOfWeek, formatDate } from "@/lib/time";

type ViewMode = "branch" | "grid" | "list";

const noop = () => {};

function buildCalendarFromVersion(v: VersionDetail): RosterCalendarView {
  const numDays = Math.max(1, (v.weeks ?? 1) * 7);
  const dates = Array.from({ length: numDays }, (_, i) => addDays(v.startDate, i));

  const siteMap = new Map<string, string>();
  for (const s of v.shifts) {
    if (s.siteId && !siteMap.has(s.siteId)) {
      siteMap.set(s.siteId, s.siteName || "Clinic");
    }
  }
  const sites = [...siteMap.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, name]) => ({
      id,
      name,
      active: true,
      hours: [] as RosterCalendarView["sites"][number]["hours"],
      requirements: [] as RosterCalendarView["sites"][number]["requirements"],
    }));

  const shifts: RosterCalendarView["shifts"] = v.shifts.map((s, i) => ({
    id: s.shiftId || `v-${i}`,
    rosterId: v.rosterId,
    siteId: s.siteId,
    siteName: s.siteName || "Clinic",
    role: s.role as JobRole,
    staffId: s.staffId,
    staffName: s.staffName || null,
    status: s.status,
    localDate: s.localDate,
    start: s.startLocal || null,
    end: s.endLocal || null,
    note: s.note,
  }));

  const plans: RosterCalendarView["plans"] = [];
  for (const site of sites) {
    for (const d of dates) {
      const dayShifts = shifts.filter((s) => s.siteId === site.id && s.localDate === d);
      const nonClosed = dayShifts.filter((s) => s.status !== "closed");
      const timed = nonClosed.filter((s) => s.start && s.end);
      const open = timed.length ? timed.map((s) => s.start!).sort()[0] : null;
      const close = timed.length ? timed.map((s) => s.end!).sort().at(-1)! : null;
      const working = nonClosed.length > 0;
      plans.push({
        siteId: site.id,
        localDate: d,
        working,
        dayStatus: working ? "working" : "closed",
        open,
        close,
        note: "",
        requirements: [],
      });
    }
  }

  return {
    roster: {
      id: v.rosterId,
      name: v.name,
      startDate: v.startDate,
      weeks: v.weeks,
      status: "published",
      publishedVersion: v.version,
      hasUnpublishedChanges: false,
    },
    dates,
    sites,
    plans,
    shifts,
    staffOptions: [],
  };
}

export function VersionCalendarView({ version }: { version: VersionDetail }) {
  const calendar = useMemo(() => buildCalendarFromVersion(version), [version]);
  const [siteFilter, setSiteFilter] = useState<string>(() => calendar.sites[0]?.id ?? "all");
  const [roleFilter, setRoleFilter] = useState<"all" | JobRole>("all");
  const [personFilter, setPersonFilter] = useState("");
  const [view, setView] = useState<ViewMode>(() => (calendar.sites.length > 0 ? "branch" : "list"));

  const gridDates = useMemo(
    () =>
      calendar.dates.filter(
        (d) =>
          dayOfWeek(d) !== 7 ||
          calendar.shifts.some((s) => s.localDate === d) ||
          calendar.plans.some((p) => p.localDate === d && p.working),
      ),
    [calendar],
  );

  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of calendar.shifts) if (s.staffId && s.staffName) m.set(s.staffId, s.staffName);
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [calendar.shifts]);

  const visibleSites = useMemo(
    () => (siteFilter === "all" ? calendar.sites : calendar.sites.filter((s) => s.id === siteFilter)),
    [calendar.sites, siteFilter],
  );

  const filteredTableShifts = useMemo(
    () =>
      version.shifts.filter(
        (s) =>
          (siteFilter === "all" || s.siteId === siteFilter) &&
          (roleFilter === "all" || s.role === roleFilter) &&
          (!personFilter || s.staffId === personFilter),
      ),
    [version.shifts, siteFilter, roleFilter, personFilter],
  );

  if (version.shifts.length === 0) {
    return <EmptyState>No shifts in this published version.</EmptyState>;
  }

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3">
        {calendar.sites.length > 0 && (
          <label className="min-w-44">
            <span className="block text-xs font-medium text-slate-600">Branch / site</span>
            <select value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)} className={`${inputCls} mt-1`}>
              {calendar.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              <option value="all">All branches</option>
            </select>
          </label>
        )}

        <label className="min-w-40">
          <span className="block text-xs font-medium text-slate-600">Role</span>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as "all" | JobRole)}
            className={`${inputCls} mt-1`}
          >
            <option value="all">All roles</option>
            {JOB_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>

        {people.length > 0 && (
          <label className="min-w-44">
            <span className="block text-xs font-medium text-slate-600">Person</span>
            <select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} className={`${inputCls} mt-1`}>
              <option value="">Everyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <fieldset className="ml-auto flex flex-col">
          <legend className="block text-xs font-medium text-slate-600">View</legend>
          <div className="mt-1 flex overflow-hidden rounded-lg border border-slate-300 text-sm">
            {(
              [
                ["branch", "Calendar"],
                ["grid", "Week grid"],
                ["list", "Table list"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={view === mode}
                onClick={() => {
                  setView(mode);
                  if (mode === "branch" && siteFilter === "all" && calendar.sites[0]) {
                    setSiteFilter(calendar.sites[0].id);
                  }
                }}
                className={`px-3 py-2 ${view === mode ? "bg-brand-700 font-semibold text-white" : "bg-white hover:bg-slate-50"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </Card>

      {calendar.sites.length > 1 && view !== "list" && (
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Select branch">
          {calendar.sites.map((s) => {
            const active = siteFilter === s.id;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSiteFilter(s.id)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  active
                    ? "bg-brand-700 text-white shadow-xs"
                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {s.name}
              </button>
            );
          })}
          <button
            type="button"
            role="tab"
            aria-selected={siteFilter === "all"}
            onClick={() => setSiteFilter("all")}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              siteFilter === "all"
                ? "bg-brand-700 text-white shadow-xs"
                : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            All branches
          </button>
        </div>
      )}

      {view === "branch" && siteFilter !== "all" && visibleSites[0] && (
        <BranchTimeCalendar
          site={visibleSites[0]}
          dates={calendar.dates}
          shifts={personFilter ? calendar.shifts.filter((s) => s.staffId === personFilter) : calendar.shifts}
          plans={calendar.plans}
          roleFilter={roleFilter}
          isAdmin={false}
          onSelectShift={noop}
          onAddShift={noop}
          onEditDay={noop}
        />
      )}

      {(view === "grid" || (view === "branch" && siteFilter === "all")) && calendar.sites.length > 0 && (
        <WeekMatrix
          calendar={calendar}
          dates={gridDates}
          sites={visibleSites}
          roleFilter={roleFilter}
          personFilter={personFilter}
          isAdmin={false}
          onSelectShift={noop}
          onAddShift={noop}
          onEditDay={noop}
          onMoveShift={noop}
          onFocusSite={(id) => {
            setSiteFilter(id);
            setView("branch");
          }}
        />
      )}

      {view === "list" && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[820px] text-left text-sm">
            <caption className="sr-only">Shifts in this version</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-3 py-2 font-semibold">Date</th>
                <th className="px-3 py-2 font-semibold">Site</th>
                <th className="px-3 py-2 font-semibold">Role</th>
                <th className="px-3 py-2 font-semibold">Person</th>
                <th className="px-3 py-2 font-semibold">Time</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTableShifts.map((s, i) => (
                <tr
                  key={i}
                  className={i > 0 && filteredTableShifts[i - 1].localDate !== s.localDate ? "border-t-2 border-slate-300" : ""}
                >
                  <td className="whitespace-nowrap px-3 py-2">
                    {DAY_SHORT[dayOfWeek(s.localDate)]} {formatDate(s.localDate)}
                  </td>
                  <td className="px-3 py-2">{s.siteName}</td>
                  <td className="px-3 py-2">
                    <RoleTag role={s.role} full />
                  </td>
                  <td className="px-3 py-2">{s.status === "filled" ? s.staffName : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {s.startLocal && s.endLocal ? `${s.startLocal}–${s.endLocal}` : "—"}
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={s.status === "filled" ? "ok" : s.status === "closed" ? "muted" : "warn"}>
                      {SHIFT_STATUS_LABELS[s.status as keyof typeof SHIFT_STATUS_LABELS] ?? s.status}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-slate-700">{s.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
