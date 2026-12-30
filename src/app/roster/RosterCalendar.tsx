"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Alert, Badge, Button, Card, Field, RoleTag, inputCls } from "@/components/ui";
import { JOB_ROLES, PLAN_DAY_STATUS_LABELS, SHIFT_STATUSES, SHIFT_STATUS_LABELS, type JobRole, type PlanDayStatus } from "@/lib/constants";
import type { ReceptionAvailabilitySummary, StaffAvailabilityView } from "@/lib/services/availability";
import type { CalendarShiftView, RosterCalendarView, RosterSummaryView } from "@/lib/services/roster";
import { DAY_SHORT, addDays, dayOfWeek, formatDate, mondayOf, todayInMelbourne } from "@/lib/time";
import {
  createRosterWithAiAction,
  deleteShiftAction,
  moveShiftAction,
  sendAllStaffRosterEmailsAction,
  suggestStaffAction,
  openWeekRosterAction,
  saveShiftAction,
  updateRosterDayStatusAction,
  type RosterActionResult,
} from "./actions";
import { AvailabilityRequestsPanel, type EmailConfigView } from "./AvailabilityRequestsPanel";
import { BranchTimeCalendar } from "./BranchTimeCalendar";
import { WeekSetupPanel } from "./WeekSetupPanel";
import { WeekMatrix } from "./WeekMatrix";
import { WorkflowPanel } from "./WorkflowPanel";
import type { Suggestion } from "@/lib/services/calendar";

export type RosterTab = "setup" | "availability" | "build" | "publish";

type ShiftDraft = {
  id?: string;
  siteId: string;
  localDate: string;
  role: JobRole;
  status: (typeof SHIFT_STATUSES)[number];
  staffId: string;
  start: string;
  end: string;
  note: string;
};

type DayDraft = {
  siteId: string;
  localDate: string;
  dayStatus: PlanDayStatus;
  working: boolean;
  open: string;
  close: string;
  note: string;
  applyToAllSites: boolean;
  removeUnfilled: boolean;
  removeFilled: boolean;
  updateShiftTimes: boolean;
};

export function RosterCalendar({
  rosters,
  calendar,
  weekStaffAvailability = [],
  receptionSummary,
  emailConfig,
  isAdmin,
  initialTab,
}: {
  rosters: RosterSummaryView[];
  calendar: RosterCalendarView | null;
  weekStaffAvailability?: StaffAvailabilityView[];
  receptionSummary?: ReceptionAvailabilitySummary;
  emailConfig?: EmailConfigView;
  isAdmin: boolean;
  initialTab?: RosterTab;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<RosterTab>(
    initialTab ?? (calendar ? "build" : "setup"),
  );
  const switchTab = (next: RosterTab) => {
    setTab(next);
    if (calendar && typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("rosterId", calendar.roster.id);
      url.searchParams.set("tab", next);
      window.history.replaceState({}, "", url.pathname + url.search);
    }
  };
  const [siteFilter, setSiteFilter] = useState<string>(() => calendar?.sites[0]?.id ?? "all");
  const [roleFilter, setRoleFilter] = useState<"all" | JobRole>("all");
  const [showAvailability, setShowAvailability] = useState(false);
  const [useUsualFallback, setUseUsualFallback] = useState(true);
  const [planWeekDate, setPlanWeekDate] = useState(() => addDays(mondayOf(todayInMelbourne()), 7));
  const [editing, setEditing] = useState<ShiftDraft | null>(null);
  const [dayEditing, setDayEditing] = useState<DayDraft | null>(null);
  const [dayError, setDayError] = useState<string | null>(null);
  const [result, setResult] = useState<RosterActionResult | null>(null);
  const [shiftError, setShiftError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [view, setView] = useState<"branch" | "grid" | "day">("branch");
  const [dayDate, setDayDate] = useState<string>(() => {
    const today = todayInMelbourne();
    return calendar?.dates.includes(today) ? today : (calendar?.dates[0] ?? today);
  });
  const [personFilter, setPersonFilter] = useState("");
  const [planWeeks, setPlanWeeks] = useState<1 | 2>(1);
  const [suggestions, setSuggestions] = useState<{ shiftId: string; list: Suggestion[] } | null>(null);

  // Mon–Sat always; Sunday only when something happens on it.
  const gridDates = useMemo(() => {
    if (!calendar) return [];
    return calendar.dates.filter(
      (d) =>
        dayOfWeek(d) !== 7 ||
        calendar.shifts.some((s) => s.localDate === d) ||
        calendar.plans.some((p) => p.localDate === d && p.working),
    );
  }, [calendar]);

  const people = useMemo(() => {
    if (!calendar) return [];
    const m = new Map<string, string>();
    for (const p of calendar.staffOptions) m.set(p.id, p.name);
    for (const s of calendar.shifts) if (s.staffId && s.staffName) m.set(s.staffId, s.staffName);
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [calendar]);

  const moveShift = (shiftId: string, siteId: string, date: string) => {
    const s = calendar?.shifts.find((x) => x.id === shiftId);
    if (!s || (s.siteId === siteId && s.localDate === date)) return;
    start(async () => {
      setResult(await moveShiftAction(shiftId, siteId, date));
    });
  };

  const loadSuggestions = (shiftId: string) => {
    start(async () => {
      const res = await suggestStaffAction(shiftId);
      if (res.error) setShiftError(res.error);
      else setSuggestions({ shiftId, list: res.suggestions ?? [] });
    });
  };

  const planByKey = useMemo(() => {
    const m = new Map<string, RosterCalendarView["plans"][number]>();
    for (const p of calendar?.plans ?? []) m.set(`${p.siteId}_${p.localDate}`, p);
    return m;
  }, [calendar]);

  const visibleSites = useMemo(() => {
    if (!calendar) return [];
    return siteFilter === "all" ? calendar.sites : calendar.sites.filter((s) => s.id === siteFilter);
  }, [calendar, siteFilter]);

  const openShiftEditor = (shift: CalendarShiftView) => {
    if (!isAdmin) return;
    setDayEditing(null);
    setShiftError(null);
    setEditing({
      id: shift.id,
      siteId: shift.siteId,
      localDate: shift.localDate,
      role: shift.role,
      status: shift.status as ShiftDraft["status"],
      staffId: shift.staffId ?? "",
      start: shift.start ?? "",
      end: shift.end ?? "",
      note: shift.note,
    });
  };

  const openNewShift = (
    siteId?: string,
    localDate?: string,
    role: JobRole = "Receptionist",
    startOverride?: string,
    endOverride?: string,
  ) => {
    if (!calendar || !isAdmin) return;
    setDayEditing(null);
    const chosenSiteId = siteId ?? (siteFilter !== "all" ? siteFilter : calendar.sites[0]?.id ?? "");
    const chosenDate = localDate ?? calendar.dates[0];
    const site = calendar.sites.find((s) => s.id === chosenSiteId);
    const plan = planByKey.get(`${chosenSiteId}_${chosenDate}`);
    const hours = site?.hours.find((h) => h.day === dayOfWeek(chosenDate));
    setShiftError(null);
    setEditing({
      siteId: chosenSiteId,
      localDate: chosenDate,
      role,
      status: "unfilled",
      staffId: "",
      start: startOverride ?? plan?.open ?? hours?.open ?? "",
      end: endOverride ?? plan?.close ?? hours?.close ?? "",
      note: "",
    });
  };

  const openDayEditor = (siteId: string, localDate: string) => {
    if (!calendar || !isAdmin) return;
    setEditing(null);
    setDayError(null);
    const site = calendar.sites.find((s) => s.id === siteId);
    const plan = planByKey.get(`${siteId}_${localDate}`);
    const defaultHours = site?.hours.find((h) => h.day === dayOfWeek(localDate));
    const working = plan?.working ?? Boolean(defaultHours);
    const dayStatus = plan?.dayStatus ?? (working ? "working" : "closed");
    setDayEditing({
      siteId,
      localDate,
      dayStatus,
      working,
      open: plan?.open ?? defaultHours?.open ?? "08:30",
      close: plan?.close ?? defaultHours?.close ?? "17:30",
      note: plan?.note ?? "",
      applyToAllSites: false,
      removeUnfilled: true,
      removeFilled: false,
      updateShiftTimes: true,
    });
  };

  const submitDaySettings = () => {
    if (!dayEditing || !calendar) return;
    setDayError(null);
    start(async () => {
      const res = await updateRosterDayStatusAction(calendar.roster.id, {
        siteId: dayEditing.siteId,
        localDate: dayEditing.localDate,
        dayStatus: dayEditing.dayStatus,
        working: dayEditing.working,
        open: dayEditing.working ? dayEditing.open || null : null,
        close: dayEditing.working ? dayEditing.close || null : null,
        note: dayEditing.note,
        applyToAllSites: dayEditing.applyToAllSites,
        removeUnfilled: dayEditing.removeUnfilled,
        removeFilled: dayEditing.removeFilled,
        updateShiftTimes: dayEditing.updateShiftTimes,
      });
      if (res.error) setDayError(res.error);
      else {
        setDayEditing(null);
        setResult(res);
      }
    });
  };

  const applySiteHoursToDraft = () => {
    if (!editing || !calendar) return;
    const site = calendar.sites.find((s) => s.id === editing.siteId);
    const plan = planByKey.get(`${editing.siteId}_${editing.localDate}`);
    const hours = site?.hours.find((h) => h.day === dayOfWeek(editing.localDate));
    const open = plan?.working ? (plan.open ?? hours?.open) : hours?.open;
    const close = plan?.working ? (plan.close ?? hours?.close) : hours?.close;
    if (!open || !close) {
      setShiftError(`${site?.name ?? "Site"} has no default opening hours for ${DAY_SHORT[dayOfWeek(editing.localDate)]}.`);
      return;
    }
    setShiftError(null);
    setEditing({ ...editing, start: open, end: close });
  };

  const submitShift = () => {
    if (!editing || !calendar) return;
    setShiftError(null);
    start(async () => {
      const res = await saveShiftAction(
        {
          rosterId: calendar.roster.id,
          siteId: editing.siteId,
          role: editing.role,
          staffId: editing.status === "filled" ? editing.staffId || null : null,
          status: editing.status,
          localDate: editing.localDate,
          start: editing.start || null,
          end: editing.end || null,
          note: editing.note,
        },
        editing.id,
      );
      if (res.error) setShiftError(res.error);
      else {
        setEditing(null);
        setResult(res);
      }
    });
  };

  const removeShift = () => {
    if (!editing?.id) return;
    if (!confirm("Delete this shift?")) return;
    start(async () => {
      const res = await deleteShiftAction(editing.id!);
      if (res.error) setShiftError(res.error);
      else {
        setEditing(null);
        setResult(res);
      }
    });
  };

  const handleOpenWeek = () => {
    start(async () => {
      const res = await openWeekRosterAction(planWeekDate, planWeeks);
      if (res.error) setResult(res);
      else if (res.rosterId) {
        setResult(null);
        setTab("setup");
        router.push(`/roster?rosterId=${res.rosterId}&tab=setup`);
      }
    });
  };

  const handleAiAutoFill = () => {
    if (!calendar) return;
    start(async () => {
      setResult(await createRosterWithAiAction(calendar.roster.id, useUsualFallback));
    });
  };

  const handleEmailAllStaffRoster = () => {
    if (!calendar) return;
    start(async () => {
      const first = await sendAllStaffRosterEmailsAction(calendar.roster.id, false);
      if (first.needsWarningConfirm && first.warnings) {
        const list = first.warnings.map((w) => `• ${w.message}`).join("\n");
        if (!confirm(`Confirm ${first.warnings.length} warning(s) and email the roster to all staff?\n\n${list}`)) {
          return;
        }
        setResult(await sendAllStaffRosterEmailsAction(calendar.roster.id, true));
        return;
      }
      setResult(first);
    });
  };

  const eligibleOptions = useMemo(() => {
    if (!editing || !calendar) return [];
    return calendar.staffOptions
      .filter((p) => p.roles.includes(editing.role))
      .map((p) => {
        const info = p.byDate[editing.localDate];
        const statusLabel =
          info?.status === "available"
            ? info.availStart && info.availEnd
              ? `Available ${info.availStart}–${info.availEnd}`
              : "Available"
            : info?.status === "everyday"
              ? "Working every day (default)"
              : info?.status === "usual"
                ? `Default day (${info.availStart}–${info.availEnd})`
                : info?.status === "leave"
                  ? "On leave"
                  : info?.status === "unavailable"
                    ? "Not working"
                    : "Availability not submitted";
        const bookedNote = info?.bookedAt.length ? ` · Already at ${info.bookedAt.join(", ")}` : "";
        return { ...p, label: `${p.name} (${statusLabel}${bookedNote})`, booked: Boolean(info?.bookedAt.length), availStatus: info?.status };
      })
      .sort((a, b) => {
        const rank = (x: typeof a) =>
          x.booked
            ? 5
            : x.availStatus === "available"
              ? 0
              : x.availStatus === "usual" || x.availStatus === "everyday"
                ? 1
                : x.availStatus === "unknown"
                  ? 2
                  : 3;
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
      });
  }, [editing, calendar]);

  const unfilledCount = calendar?.shifts.filter((s) => s.status === "unfilled").length ?? 0;

  return (
    <div className="space-y-5">
      {isAdmin && (
        <div
          className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-xs"
          role="tablist"
          aria-label="Roster workflow steps"
        >
          {(
            [
              { id: "setup", label: "1. Week & clinic needs", disabled: false },
              {
                id: "availability",
                label: receptionSummary
                  ? `2. Availability & emails (${receptionSummary.respondedCount}/${receptionSummary.totalReceptionists})`
                  : "2. Availability & emails",
                disabled: !calendar,
              },
              {
                id: "build",
                label: calendar ? `3. Build & edit roster (${unfilledCount} open)` : "3. Build & edit roster",
                disabled: !calendar,
              },
              {
                id: "publish",
                label:
                  calendar?.roster.status === "published"
                    ? `4. Publish & email staff (v${calendar.roster.publishedVersion})`
                    : "4. Publish & email staff",
                disabled: !calendar,
              },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={item.disabled}
                onClick={() => switchTab(item.id)}
                className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                  active
                    ? "bg-brand-700 text-white shadow-xs"
                    : item.disabled
                      ? "cursor-not-allowed bg-slate-50 text-slate-400"
                      : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {result && <Alert tone={result.error ? "bad" : "ok"}>{result.error ?? result.ok}</Alert>}

      {/* STEP 1: Choose week & set clinic staff requirements */}
      {isAdmin && tab === "setup" && (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-end gap-3">
            {rosters.length > 0 && (
              <label className="min-w-52">
                <span className="block text-xs font-medium text-slate-600">Selected roster week</span>
                <select
                  value={calendar?.roster.id ?? rosters[0].id}
                  onChange={(e) => router.push(`/roster?rosterId=${e.target.value}&tab=setup`)}
                  className={`${inputCls} mt-1`}
                >
                  {rosters.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.status})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              <span className="block text-xs font-medium text-slate-600">Open or create week starting</span>
              <input
                type="date"
                value={planWeekDate}
                onChange={(e) => setPlanWeekDate(e.target.value)}
                className={`${inputCls} mt-1 w-44`}
              />
            </label>
            <label>
              <span className="block text-xs font-medium text-slate-600">Length</span>
              <select
                value={planWeeks}
                onChange={(e) => setPlanWeeks(e.target.value === "2" ? 2 : 1)}
                className={`${inputCls} mt-1 w-36`}
              >
                <option value={1}>Weekly</option>
                <option value={2}>Fortnightly</option>
              </select>
            </label>
            <Button disabled={pending} onClick={handleOpenWeek}>
              {pending ? "Opening…" : "Open week"}
            </Button>
          </Card>

          {calendar ? (
            <WeekSetupPanel
              calendar={calendar}
              selectedSiteId={siteFilter}
              onSavedNext={() => switchTab("availability")}
            />
          ) : (
            <Card>
              <p className="text-slate-600">
                Choose a week starting date above and click <strong>Open week</strong> to configure clinic working days
                and staff requirements.
              </p>
            </Card>
          )}
        </div>
      )}

      {/* STEP 2: One-click availability emails & live response tracking */}
      {isAdmin && tab === "availability" && calendar && (
        <AvailabilityRequestsPanel
          weekStart={calendar.roster.startDate}
          staff={weekStaffAvailability}
          summary={receptionSummary}
          emailConfig={emailConfig ?? { testMode: true, testRecipient: "", provider: null }}
          onBack={() => switchTab("setup")}
          onNext={() => switchTab("build")}
        />
      )}

      {/* STEP 4: Publish & one-click email to all rostered staff */}
      {isAdmin && tab === "publish" && calendar && (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center justify-between gap-3 border-brand-200 bg-brand-50/20">
            <div>
              <h2 className="text-lg font-semibold text-brand-900">
                Step 4: Publish &amp; email roster to all staff
              </h2>
              <p className="text-sm text-slate-700">
                Check for any conflicts, publish the roster, and email every Receptionist, Sonographer, and Radiographer in
                one click.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button kind="secondary" onClick={() => switchTab("build")}>
                ← Back: Edit roster
              </Button>
              <Button disabled={pending} onClick={handleEmailAllStaffRoster}>
                {pending ? "Sending…" : "Email roster to all staff"}
              </Button>
            </div>
          </Card>
          <WorkflowPanel
            roster={calendar.roster}
            onOpenShift={(id) => {
              const shift = calendar.shifts.find((x) => x.id === id);
              if (shift) {
                switchTab("build");
                openShiftEditor(shift);
                setSiteFilter(shift.siteId);
              }
            }}
          />
        </div>
      )}

      {/* STEP 3 (Admin) or Standard View (Non-admin): Interactive roster calendar */}
      {(!isAdmin || tab === "build") && (
        <>
          <Card className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              {rosters.length > 0 && (
                <label className="min-w-52">
                  <span className="block text-xs font-medium text-slate-600">Viewing roster</span>
                  <select
                    value={calendar?.roster.id ?? rosters[0].id}
                    onChange={(e) => router.push(`/roster?rosterId=${e.target.value}&tab=build`)}
                    className={`${inputCls} mt-1`}
                  >
                    {rosters.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.status})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {calendar && (
                <>
                  {(isAdmin || calendar.sites.length > 1) && (
                    <label className="min-w-48">
                      <span className="block text-xs font-medium text-slate-600">Branch / site</span>
                      <select value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)} className={`${inputCls} mt-1`}>
                        {calendar.sites.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}{s.active ? "" : " (Inactive)"}
                          </option>
                        ))}
                        <option value="all">All branches (overview)</option>
                      </select>
                    </label>
                  )}

                  {isAdmin && (
                    <label className="min-w-40">
                      <span className="block text-xs font-medium text-slate-600">Role / schedule</span>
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
                  )}

                  {(isAdmin || people.length > 1) && (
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

                  <fieldset className="flex flex-col">
                    <legend className="block text-xs font-medium text-slate-600">View</legend>
                    <div className="mt-1 flex overflow-hidden rounded-lg border border-slate-300 text-sm">
                      {(
                        [
                          ["branch", "Branch timeline"],
                          ["grid", "Week grid"],
                          ["day", "Day"],
                        ] as const
                      ).map(([v, label]) => (
                        <button
                          key={v}
                          type="button"
                          aria-pressed={view === v}
                          onClick={() => {
                            setView(v);
                            if (v === "branch" && siteFilter === "all") setSiteFilter(calendar.sites[0]?.id ?? "all");
                          }}
                          className={`px-3 py-2 ${view === v ? "bg-brand-700 font-semibold text-white" : "bg-white hover:bg-slate-50"}`}
                        >
                          {label}
                        </button>
                      ))}
                      <a href={`/roster/month?month=${calendar.roster.startDate.slice(0, 7)}`} className="bg-white px-3 py-2 hover:bg-slate-50">
                        Month
                      </a>
                      <a
                        href={`/roster/person?from=${calendar.roster.startDate}${personFilter ? `&staffId=${personFilter}` : ""}`}
                        className="bg-white px-3 py-2 hover:bg-slate-50"
                      >
                        Person
                      </a>
                    </div>
                  </fieldset>
                  {view === "day" && (
                    <label>
                      <span className="block text-xs font-medium text-slate-600">Day</span>
                      <select value={dayDate} onChange={(e) => setDayDate(e.target.value)} className={`${inputCls} mt-1`}>
                        {calendar.dates.map((d) => (
                          <option key={d} value={d}>
                            {DAY_SHORT[dayOfWeek(d)]} {formatDate(d)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </>
              )}
            </div>

            {isAdmin && calendar && (
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                <Button disabled={pending} onClick={handleAiAutoFill}>
                  {pending
                    ? "Creating…"
                    : calendar.shifts.length === 0
                      ? "Create roster automatically"
                      : `Auto-fill roster (${unfilledCount} open)`}
                </Button>
                <Button kind="secondary" onClick={() => openNewShift()}>
                  + Add shift
                </Button>
                <Button kind="secondary" onClick={() => setShowAvailability((v) => !v)}>
                  {showAvailability ? "Hide availability" : "Who is available?"}
                </Button>
                <label className="flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={useUsualFallback}
                    onChange={(e) => setUseUsualFallback(e.target.checked)}
                    className="h-3.5 w-3.5"
                  />
                  Use receptionist default hours when no reply
                </label>
                <div className="ml-auto flex items-center gap-2">
                  <Badge tone={calendar.roster.status === "published" ? "ok" : "info"}>
                    {calendar.roster.status === "published"
                      ? `Published v${calendar.roster.publishedVersion}`
                      : calendar.roster.status}
                  </Badge>
                  <Button kind="secondary" onClick={() => switchTab("publish")}>
                    Next: Publish &amp; email →
                  </Button>
                </div>
              </div>
            )}
          </Card>

          {!calendar && (
            <Card>
              <p className="text-slate-600">No published rosters yet.</p>
            </Card>
          )}

      {/* Quick Staff Availability Summary for the Week */}
      {isAdmin && calendar && tab === "build" && showAvailability && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Available staff by day</h2>
            <span className="text-xs text-slate-600">
              Clinical staff use their default schedule unless overridden · Receptionists submit weekly availability
            </span>
          </div>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            {calendar.dates.map((d) => {
              const avail = calendar.staffOptions.filter((p) => {
                const st = p.byDate[d]?.status;
                const isClinical = p.roles.some((r) => r === "Radiographer" || r === "Sonographer");
                return st === "available" || st === "everyday" || (st === "usual" && (isClinical || useUsualFallback));
              });
              return (
                <div key={d} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                  <div className="mb-1.5 font-semibold text-slate-900">
                    {DAY_SHORT[dayOfWeek(d)]} {formatDate(d).slice(0, 5)}
                  </div>
                  {avail.length === 0 ? (
                    <p className="text-slate-400">Nobody marked available</p>
                  ) : (
                    <ul className="space-y-1">
                      {avail.map((p) => {
                        const info = p.byDate[d];
                        const booked = info.bookedAt.length > 0;
                        return (
                          <li key={p.id} className="flex items-center justify-between gap-1">
                            <span className={booked ? "text-slate-400 line-through" : "font-medium text-slate-800"}>
                              {p.name}
                            </span>
                            <span className="flex items-center gap-1">
                              {p.roles.map((r) => (
                                <RoleTag key={r} role={r} />
                              ))}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Day Status / Hours / Holiday Settings */}
      {isAdmin && calendar && dayEditing && (() => {
        const site = calendar.sites.find((s) => s.id === dayEditing.siteId);
        const defaultHours = site?.hours.find((h) => h.day === dayOfWeek(dayEditing.localDate));
        const filledCount = calendar.shifts.filter(
          (s) => s.siteId === dayEditing.siteId && s.localDate === dayEditing.localDate && s.status === "filled",
        ).length;

        const chooseStatus = (status: PlanDayStatus) => {
          if (status === "working") {
            setDayEditing({
              ...dayEditing,
              dayStatus: status,
              working: true,
              open: defaultHours?.open ?? dayEditing.open,
              close: defaultHours?.close ?? dayEditing.close,
            });
          } else if (status === "reduced_hours") {
            setDayEditing({
              ...dayEditing,
              dayStatus: status,
              working: true,
              open: dayEditing.open || defaultHours?.open || "09:00",
              close: dayEditing.close || defaultHours?.close || "13:00",
            });
          } else if (status === "closed") {
            setDayEditing({ ...dayEditing, dayStatus: status, working: false });
          } else {
            setDayEditing({
              ...dayEditing,
              dayStatus: "public_holiday",
              working: false,
              note: dayEditing.note || "Public holiday",
            });
          }
        };

        return (
          <Card className="space-y-4 border-brand-600 ring-2 ring-brand-600/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-brand-900">
                  Day status &amp; hours · {site?.name} · {DAY_SHORT[dayOfWeek(dayEditing.localDate)]}{" "}
                  {formatDate(dayEditing.localDate)}
                </h2>
                <p className="text-sm text-slate-600">
                  Mark this day as working, reduced hours, not working, or a public holiday.
                </p>
              </div>
              <Button kind="secondary" onClick={() => setDayEditing(null)}>
                Cancel
              </Button>
            </div>

            {dayError && <Alert tone="bad">{dayError}</Alert>}

            <div className="flex flex-wrap gap-2">
              {(["working", "reduced_hours", "closed", "public_holiday"] as PlanDayStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => chooseStatus(st)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                    dayEditing.dayStatus === st
                      ? "bg-brand-700 text-white"
                      : "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                  }`}
                >
                  {PLAN_DAY_STATUS_LABELS[st]}
                </button>
              ))}
            </div>

            {dayEditing.dayStatus === "public_holiday" && (
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={dayEditing.working}
                  onChange={(e) => setDayEditing({ ...dayEditing, working: e.target.checked })}
                  className="h-4 w-4"
                />
                Branch is open on this public holiday (with custom/reduced hours)
              </label>
            )}

            {dayEditing.working && (
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Opens">
                  <input
                    type="time"
                    value={dayEditing.open}
                    onChange={(e) => setDayEditing({ ...dayEditing, open: e.target.value })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Closes">
                  <input
                    type="time"
                    value={dayEditing.close}
                    onChange={(e) => setDayEditing({ ...dayEditing, close: e.target.value })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Note / label (optional)">
                  <input
                    value={dayEditing.note}
                    onChange={(e) => setDayEditing({ ...dayEditing, note: e.target.value })}
                    placeholder="e.g. Closing early at 1pm"
                    className={inputCls}
                  />
                </Field>
              </div>
            )}

            {!dayEditing.working && (
              <div className="space-y-2">
                <Field label="Reason / label (optional)">
                  <input
                    value={dayEditing.note}
                    onChange={(e) => setDayEditing({ ...dayEditing, note: e.target.value })}
                    placeholder="e.g. Christmas Day, Not working"
                    className={inputCls}
                  />
                </Field>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={dayEditing.removeUnfilled}
                    onChange={(e) => setDayEditing({ ...dayEditing, removeUnfilled: e.target.checked })}
                    className="h-4 w-4"
                  />
                  Remove open / unfilled shift slots on this day
                </label>
                {filledCount > 0 && (
                  <label className="flex items-center gap-2 text-sm text-amber-900">
                    <input
                      type="checkbox"
                      checked={dayEditing.removeFilled}
                      onChange={(e) => setDayEditing({ ...dayEditing, removeFilled: e.target.checked })}
                      className="h-4 w-4"
                    />
                    Also remove the {filledCount} assigned shift(s) on this day
                  </label>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-sm text-slate-700">
              {dayEditing.working && (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={dayEditing.updateShiftTimes}
                    onChange={(e) => setDayEditing({ ...dayEditing, updateShiftTimes: e.target.checked })}
                    className="h-4 w-4"
                  />
                  Update existing shift times on this day to match
                </label>
              )}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={dayEditing.applyToAllSites}
                  onChange={(e) => setDayEditing({ ...dayEditing, applyToAllSites: e.target.checked })}
                  className="h-4 w-4"
                />
                Apply to all branches on {formatDate(dayEditing.localDate)}
              </label>
            </div>

            <div className="flex gap-2">
              <Button disabled={pending} onClick={submitDaySettings}>
                {pending ? "Saving…" : "Save day settings"}
              </Button>
            </div>
          </Card>
        );
      })()}

      {/* Shift Editor Drawer / Modal */}
      {isAdmin && calendar && editing && (
        <Card className="space-y-4 border-brand-600 ring-2 ring-brand-600/20">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-brand-900">{editing.id ? "Edit shift" : "Add shift"}</h2>
            <Button kind="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
          {shiftError && <Alert tone="bad">{shiftError}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Site (change location here)">
              <select
                value={editing.siteId}
                onChange={(e) => setEditing({ ...editing, siteId: e.target.value })}
                className={inputCls}
              >
                {calendar.sites
                  .filter((s) => s.active || s.id === editing.siteId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}{s.active ? "" : " (Inactive)"}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Date">
              <select
                value={editing.localDate}
                onChange={(e) => setEditing({ ...editing, localDate: e.target.value })}
                className={inputCls}
              >
                {calendar.dates.map((d) => (
                  <option key={d} value={d}>
                    {DAY_SHORT[dayOfWeek(d)]} {formatDate(d)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Role">
              <select
                value={editing.role}
                onChange={(e) => setEditing({ ...editing, role: e.target.value as JobRole, staffId: "" })}
                className={inputCls}
              >
                {JOB_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select
                value={editing.status}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    status: e.target.value as ShiftDraft["status"],
                    staffId: e.target.value === "filled" ? editing.staffId : "",
                  })
                }
                className={inputCls}
              >
                {SHIFT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {SHIFT_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Staff member" hint="Shows availability and any existing booking on this day.">
              <select
                value={editing.staffId}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    staffId: e.target.value,
                    status: e.target.value ? "filled" : editing.status === "filled" ? "unfilled" : editing.status,
                  })
                }
                className={inputCls}
              >
                <option value="">— Unassigned —</option>
                {eligibleOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Start time">
              <input
                type="time"
                value={editing.start}
                onChange={(e) => setEditing({ ...editing, start: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="End time">
              <div className="flex gap-2">
                <input
                  type="time"
                  value={editing.end}
                  onChange={(e) => setEditing({ ...editing, end: e.target.value })}
                  className={inputCls}
                />
                <Button kind="secondary" type="button" onClick={applySiteHoursToDraft} className="whitespace-nowrap px-2.5 text-xs">
                  Site hrs
                </Button>
              </div>
            </Field>
            <Field label="Note">
              <input
                value={editing.note}
                onChange={(e) => setEditing({ ...editing, note: e.target.value })}
                placeholder="Optional note"
                className={inputCls}
              />
            </Field>
          </div>
          {editing.id && editing.status !== "closed" && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button kind="secondary" type="button" disabled={pending} onClick={() => loadSuggestions(editing.id!)}>
                  Suggest available staff
                </Button>
                <span className="text-xs text-slate-600">
                  Leaves out anyone on leave, double booked, unavailable, in another role or with an expired registration.
                </span>
              </div>
              {suggestions?.shiftId === editing.id &&
                (suggestions.list.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-700">No one suitable is free for this shift.</p>
                ) : (
                  <ul className="mt-2 space-y-1">
                    {suggestions.list.map((sg) => (
                      <li key={sg.staffId} className="flex flex-wrap items-center gap-2 text-sm">
                        <button
                          type="button"
                          className="rounded border border-brand-600 bg-white px-2 py-0.5 font-medium text-brand-700 hover:bg-brand-50"
                          onClick={() => setEditing({ ...editing, staffId: sg.staffId, status: "filled" })}
                        >
                          Use {sg.name}
                        </button>
                        <span className="text-slate-600">{sg.reasons.join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={pending} onClick={submitShift}>
              {pending ? "Saving…" : "Save shift"}
            </Button>
            {editing.id && (
              <Button kind="danger" disabled={pending} onClick={removeShift}>
                Delete shift
              </Button>
            )}
          </div>
        </Card>
      )}

      {!isAdmin && calendar && calendar.shifts.length === 0 && (
        <Card>
          <p className="text-slate-600">You have no shifts scheduled in this published roster.</p>
        </Card>
      )}

      {/* Branch Quick-Switcher Pills */}
      {calendar && (!isAdmin || tab === "build") && (isAdmin || calendar.sites.length > 1) && (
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
                {s.name}{s.active ? "" : " (Inactive)"}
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

      {/* Calendar View: Single-Branch Time Calendar (default) or All-Branches Matrix */}
      {calendar && (!isAdmin || tab === "build") && view === "branch" && siteFilter !== "all" && visibleSites[0] && (
        <BranchTimeCalendar
          site={visibleSites[0]}
          dates={calendar.dates}
          shifts={personFilter ? calendar.shifts.filter((s) => s.staffId === personFilter) : calendar.shifts}
          plans={calendar.plans}
          roleFilter={roleFilter}
          isAdmin={isAdmin}
          onSelectShift={openShiftEditor}
          onAddShift={(siteId, date, start, end) =>
            openNewShift(siteId, date, roleFilter === "all" ? "Receptionist" : roleFilter, start, end)
          }
          onEditDay={openDayEditor}
        />
      )}

      {calendar && (!isAdmin || tab === "build") && (view === "grid" || view === "day" || siteFilter === "all") && calendar.sites.length > 0 && (
        <WeekMatrix
          calendar={calendar}
          dates={view === "day" ? [dayDate] : gridDates}
          sites={view === "day" || siteFilter === "all" ? calendar.sites : visibleSites}
          roleFilter={roleFilter}
          personFilter={personFilter}
          isAdmin={isAdmin}
          onSelectShift={openShiftEditor}
          onAddShift={(siteId, date, role) => openNewShift(siteId, date, role)}
          onEditDay={openDayEditor}
          onMoveShift={moveShift}
          onFocusSite={(id) => {
            setSiteFilter(id);
            setView("branch");
          }}
        />
      )}
        </>
      )}
    </div>
  );
}
