"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Alert, Badge, Button, Card, RoleTag, inputCls } from "@/components/ui";
import type { ReceptionAvailabilitySummary, StaffAvailabilityView } from "@/lib/services/availability";
import type { AvailabilityDeadline } from "@/lib/services/email";
import { addDays, DAY_SHORT, formatDate, formatTime, type DayNumber } from "@/lib/time";
import {
  clearAvailabilityAction,
  saveAvailabilityAction,
  sendReceptionAvailabilityEmailsAction,
  setAvailabilityApprovalAction,
  type AvailabilityActionState,
} from "./actions";

function statusBadge(person: StaffAvailabilityView) {
  if (person.submitted) {
    if (person.approved) return <Badge tone="ok">Approved · Locked</Badge>;
    return person.clinicalDefault || person.usualDays.length > 0 ? (
      <Badge tone="info">Submitted · Editable</Badge>
    ) : (
      <Badge tone="info">Submitted</Badge>
    );
  }
  if (person.usualDays.length > 0) return <Badge tone="ok">Default hours</Badge>;
  if (person.clinicalDefault) return <Badge tone="ok">Every day</Badge>;
  return <Badge tone="warn">Pending</Badge>;
}

function compactTime(hhmm: string): string {
  return formatTime(hhmm).replace(" ", "");
}

type RecentEmailItem = {
  id: string;
  to: string;
  intendedFor: string;
  subject: string;
  status: "sent" | "failed" | "not_sent";
  error: string;
  testMode: boolean;
  createdAt: string;
};

export function AvailabilityClient({
  weekStart,
  deadline,
  initialMine,
  team,
  receptionSummary,
  recentEmails,
  initialSelectedStaffId,
  isAdmin,
}: {
  weekStart: string;
  deadline: AvailabilityDeadline;
  initialMine: StaffAvailabilityView | null;
  team: StaffAvailabilityView[];
  receptionSummary: ReceptionAvailabilitySummary;
  recentEmails: RecentEmailItem[];
  initialSelectedStaffId?: string;
  isAdmin: boolean;
}) {
  const [editing, setEditing] = useState<StaffAvailabilityView | null>(
    () =>
      (initialSelectedStaffId ? team.find((t) => t.staffId === initialSelectedStaffId) : null) ??
      initialMine ??
      team[0] ??
      null,
  );
  const [maxDays, setMaxDays] = useState<number | null>(() => editing?.maxDays ?? null);
  const [days, setDays] = useState(() => editing?.days ?? []);
  const [note, setNote] = useState(() => editing?.note ?? "");
  // Submitted availability starts in crisp summary view; unsubmitted starts open in the 7-day grid editor.
  const [isEditingForm, setIsEditingForm] = useState<boolean>(() => !(editing?.submitted ?? false));
  const [result, setResult] = useState<AvailabilityActionState | null>(null);
  const [onlyPendingEmail, setOnlyPendingEmail] = useState(false);
  const [emailResult, setEmailResult] = useState<AvailabilityActionState | null>(null);
  const [pending, start] = useTransition();

  const selectPerson = (person: StaffAvailabilityView) => {
    setEditing(person);
    setMaxDays(person.maxDays ?? null);
    setDays(person.days);
    setNote(person.note);
    setIsEditingForm(!person.submitted);
    setResult(null);
  };

  const toggleDay = (day: DayNumber, checked: boolean) => {
    const usual = editing?.usualDays.find((u) => u.day === day);
    setDays((prev) =>
      prev.map((d) => {
        if (d.day !== day) return d;
        if (!checked) return { ...d, available: false };
        if (!editing?.clinicalDefault && !d.start && !d.end) {
          return { ...d, available: true, start: usual?.start ?? "08:30", end: usual?.end ?? "17:30" };
        }
        return { ...d, available: true };
      }),
    );
  };

  const setTime = (day: DayNumber, field: "start" | "end", value: string) => {
    setDays((prev) => prev.map((d) => (d.day === day ? { ...d, [field]: value || null } : d)));
  };

  const applyWeekdaysPreset = () => {
    if (!editing) return;
    setDays((prev) =>
      prev.map((d) => {
        const dateIso = addDays(weekStart, d.day - 1);
        if (editing.leaveDates.includes(dateIso)) return d;
        const usual = editing.usualDays.find((u) => u.day === d.day);
        if (d.day <= 5) {
          return {
            ...d,
            available: true,
            start: usual?.start ?? d.start ?? "08:30",
            end: usual?.end ?? d.end ?? "17:30",
          };
        }
        return { ...d, available: false };
      }),
    );
  };

  const clearAllDays = () => {
    setDays((prev) => prev.map((d) => ({ ...d, available: false })));
  };

  const requiresMaxDays =
    editing != null &&
    editing.employmentType !== "full_time" &&
    (!isAdmin || !editing.clinicalDefault);

  const isLockedForViewer = Boolean(editing?.locked && !isAdmin);

  const save = () => {
    if (!editing || isLockedForViewer) return;
    if (requiresMaxDays && maxDays === null) {
      setResult({
        error: "Please select the maximum number of days you can work this week (0–7, e.g. for visa restrictions).",
      });
      return;
    }
    start(async () => {
      const res = await saveAvailabilityAction({
        staffId: editing.staffId,
        weekStart,
        maxDays,
        days,
        note,
      });
      if (res.view) {
        setEditing(res.view);
        setMaxDays(res.view.maxDays ?? null);
        setDays(res.view.days);
        setNote(res.view.note);
        setIsEditingForm(false);
      }
      setResult(res);
    });
  };

  const resetToDefault = () => {
    if (!editing || isLockedForViewer) return;
    start(async () => {
      const res = await clearAvailabilityAction(editing.staffId, weekStart);
      if (res.view) {
        setEditing(res.view);
        setMaxDays(res.view.maxDays ?? null);
        setDays(res.view.days);
        setNote(res.view.note);
        setIsEditingForm(true);
      }
      setResult(res);
    });
  };

  const toggleApproval = (approved: boolean) => {
    if (!editing || !isAdmin) return;
    start(async () => {
      const res = await setAvailabilityApprovalAction(editing.staffId, weekStart, approved);
      if (res.view) {
        setEditing(res.view);
        setMaxDays(res.view.maxDays ?? null);
        setDays(res.view.days);
        setNote(res.view.note);
        if (approved) setIsEditingForm(false);
      }
      setResult(res);
    });
  };

  const sendReceptionEmails = () => {
    start(async () => {
      const res = await sendReceptionAvailabilityEmailsAction(weekStart, onlyPendingEmail);
      setEmailResult(res);
    });
  };

  const prevWeek = addDays(weekStart, -7);
  const nextWeek = addDays(weekStart, 7);
  const selectedDayCount = days.filter((d) => d.available && !editing?.leaveDates.includes(addDays(weekStart, d.day - 1))).length;

  return (
    <div className="space-y-4">
      {/* Compact Week Bar */}
      <Card className="flex flex-wrap items-center justify-between gap-3 py-3.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <div>
            <p className="text-xs font-medium text-slate-500">Selected week</p>
            <p className="text-base font-semibold text-brand-900">
              {formatDate(weekStart)} – {formatDate(addDays(weekStart, 6))}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>Due <strong>{deadline.label}</strong></span>
            {deadline.passed ? <Badge tone="warn">Deadline passed</Badge> : <Badge tone="ok">Open</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/availability?week=${prevWeek}`}
            className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            ← Prev week
          </Link>
          <Link
            href={`/availability?week=${nextWeek}`}
            className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Next week →
          </Link>
          {isAdmin && (
            <Link
              href={`/roster?week=${weekStart}`}
              className="inline-flex min-h-9 items-center rounded-lg bg-brand-700 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-brand-800"
            >
              Open roster
            </Link>
          )}
        </div>
      </Card>

      {isAdmin && (
        <Card className="space-y-3 border-brand-200 bg-brand-50/30 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-brand-900">Request reception availability by email</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={receptionSummary.requestedCount > 0 ? "info" : "muted"}>
                  {receptionSummary.requestedCount}/{receptionSummary.totalReceptionists} emailed
                </Badge>
                <Badge
                  tone={
                    receptionSummary.totalReceptionists > 0 &&
                    receptionSummary.respondedCount === receptionSummary.totalReceptionists
                      ? "ok"
                      : "warn"
                  }
                >
                  {receptionSummary.respondedCount}/{receptionSummary.totalReceptionists} responded
                </Badge>
                {receptionSummary.pendingNames.length > 0 && (
                  <span className="text-slate-600">Waiting on: {receptionSummary.pendingNames.join(", ")}</span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={onlyPendingEmail}
                  onChange={(e) => setOnlyPendingEmail(e.target.checked)}
                  className="h-4 w-4"
                />
                Only pending
              </label>
              <Button disabled={pending} onClick={sendReceptionEmails}>
                {pending ? "Sending…" : "Email all receptionists"}
              </Button>
            </div>
          </div>

          {emailResult && (
            <Alert tone={emailResult.error ? "bad" : "ok"}>{emailResult.error ?? emailResult.ok}</Alert>
          )}

          {recentEmails.length > 0 && (
            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer font-medium text-brand-800">
                Recent availability emails ({recentEmails.length})
              </summary>
              <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                {recentEmails.map((log) => (
                  <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span>
                      <strong>{log.intendedFor || log.to}</strong>
                      {log.testMode && log.intendedFor && log.to !== log.intendedFor ? ` → ${log.to}` : ""}
                      {" · "}
                      {log.subject}
                    </span>
                    <span className="flex items-center gap-2">
                      {log.testMode && <Badge tone="info">Test mode</Badge>}
                      <Badge tone={log.status === "sent" ? "ok" : log.status === "not_sent" ? "muted" : "bad"}>
                        {log.status === "not_sent" ? "logged only" : log.status}
                      </Badge>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Card>
      )}

      {editing ? (
        <Card className="space-y-4">
          {/* Card Header: Who, Status Badge, and Action Toggle */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-brand-900">
                  {isAdmin && editing.staffId !== initialMine?.staffId
                    ? `Availability · ${editing.name}`
                    : editing.submitted
                      ? "Your submitted availability"
                      : editing.clinicalDefault
                        ? "Your weekly schedule"
                        : "Submit your availability"}
                </h2>
                {statusBadge(editing)}
                {editing.roles.map((r) => (
                  <RoleTag key={r} role={r} full />
                ))}
              </div>
              <p className="text-xs text-slate-600">
                {isLockedForViewer
                  ? editing.rosterLocked
                    ? "This week's roster is already approved/published. Availability is locked — contact your manager if an urgent change is needed."
                    : "Your submitted availability has been approved and locked by your manager. You can no longer change it here."
                  : editing.submitted
                    ? "Already submitted. You can review your days below or update them before your manager approves."
                    : editing.usualDays.length > 0
                      ? "Your default pattern is pre-filled. Save changes only if this week differs."
                      : editing.clinicalDefault
                        ? "Clinical default is active every day unless you save a week change."
                        : "Choose your max days and toggle which days & hours you can work this week."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && editing.submitted && (
                <Button
                  kind={editing.approved ? "secondary" : "primary"}
                  className="min-h-9 px-3 py-1.5 text-xs"
                  disabled={pending || editing.rosterLocked}
                  onClick={() => toggleApproval(!editing.approved)}
                  title={editing.rosterLocked ? "Locked automatically because roster is approved/published" : undefined}
                >
                  {editing.approved ? "Unlock for staff" : "Approve & lock"}
                </Button>
              )}
              {editing.submitted && !isLockedForViewer && !isEditingForm && (
                <Button kind="secondary" className="min-h-9 px-3 py-1.5 text-sm" onClick={() => setIsEditingForm(true)}>
                  Change availability
                </Button>
              )}
              {editing.submitted && isEditingForm && (
                <Button
                  kind="secondary"
                  className="min-h-9 px-3 py-1.5 text-sm"
                  onClick={() => {
                    setMaxDays(editing.maxDays ?? null);
                    setDays(editing.days);
                    setNote(editing.note);
                    setIsEditingForm(false);
                    setResult(null);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </div>

          {result && <Alert tone={result.error ? "bad" : "ok"}>{result.error ?? result.ok}</Alert>}

          {/* READ-ONLY / SUBMITTED SUMMARY VIEW (compact 7-day horizontal grid, no scrolling!) */}
          {editing.submitted && (!isEditingForm || isLockedForViewer) ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                <span>
                  <span className="text-slate-600">Max days:</span>{" "}
                  <strong className="text-brand-900">
                    {editing.maxDays === null
                      ? "Any selected day"
                      : editing.maxDays === 0
                        ? "0 days (unavailable)"
                        : `Up to ${editing.maxDays} day${editing.maxDays === 1 ? "" : "s"}`}
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span>
                  <span className="text-slate-600">Available days selected:</span>{" "}
                  <strong className="text-slate-900">{selectedDayCount}</strong>
                </span>
                {editing.note && (
                  <>
                    <span className="text-slate-300">|</span>
                    <span className="text-slate-700">
                      <span className="text-slate-500">Note:</span> “{editing.note}”
                    </span>
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {editing.days.map((d) => {
                  const dateIso = addDays(weekStart, d.day - 1);
                  const onLeave = editing.leaveDates.includes(dateIso);
                  return (
                    <div
                      key={d.day}
                      className={`flex flex-col justify-between rounded-lg border p-2.5 ${
                        onLeave
                          ? "border-blue-200 bg-blue-50/70"
                          : d.available
                            ? "border-emerald-200 bg-emerald-50/60"
                            : "border-slate-200 bg-slate-50/60"
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-sm font-semibold text-slate-900">{DAY_SHORT[d.day]}</span>
                        <span className="text-[11px] text-slate-500">{formatDate(dateIso).slice(0, 5)}</span>
                      </div>
                      <div className="mt-2">
                        {onLeave ? (
                          <span className="inline-block rounded bg-blue-100 px-1.5 py-0.5 text-xs font-semibold text-blue-800">
                            Leave
                          </span>
                        ) : d.available ? (
                          <span className="inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-900">
                            {d.start && d.end ? `${compactTime(d.start)}–${compactTime(d.end)}` : "All day"}
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-slate-400">Off</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* COMPACT 7-DAY EDITOR GRID (fits cleanly without long vertical scrolling) */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50/40 px-3.5 py-2.5">
                <label className="flex flex-wrap items-center gap-3">
                  <div>
                    <span className="text-sm font-medium text-slate-900">
                      Max days this week{requiresMaxDays ? " *" : ""}
                    </span>
                    <span className="block text-[11px] text-slate-600">
                      {requiresMaxDays ? "Required (e.g. visa limit)" : "Optional weekly cap"}
                    </span>
                  </div>
                  <select
                    aria-label="Number of days available to work"
                    required={requiresMaxDays}
                    value={maxDays === null ? "" : String(maxDays)}
                    onChange={(e) => setMaxDays(e.target.value === "" ? null : Number(e.target.value))}
                    className={`${inputCls} w-56 bg-white py-1.5 text-sm`}
                  >
                    <option value="">
                      {requiresMaxDays ? "-- Select max days --" : "No limit"}
                    </option>
                    {[1, 2, 3, 4, 5, 6, 7, 0].map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? "0 days (unavailable)" : `Up to ${n} day${n === 1 ? "" : "s"}`}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={applyWeekdaysPreset}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Mon–Fri 8:30–5:30
                  </button>
                  <button
                    type="button"
                    onClick={clearAllDays}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Clear all
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
                {days.map((d) => {
                  const dateIso = addDays(weekStart, d.day - 1);
                  const onLeave = editing.leaveDates.includes(dateIso);
                  return (
                    <div
                      key={d.day}
                      className={`flex flex-col justify-between rounded-lg border p-2.5 transition ${
                        onLeave
                          ? "border-blue-200 bg-blue-50/50"
                          : d.available
                            ? "border-emerald-300 bg-emerald-50/40"
                            : "border-slate-200 bg-slate-50/60"
                      }`}
                    >
                      <label className="flex cursor-pointer items-center justify-between gap-1">
                        <span className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={d.available}
                            disabled={onLeave}
                            onChange={(e) => toggleDay(d.day, e.target.checked)}
                            className="h-4 w-4 accent-brand-700"
                          />
                          <span className="text-sm font-semibold text-slate-900">{DAY_SHORT[d.day]}</span>
                        </span>
                        <span className="text-[11px] text-slate-500">{formatDate(dateIso).slice(0, 5)}</span>
                      </label>

                      {onLeave ? (
                        <div className="mt-2">
                          <Badge tone="info">Leave</Badge>
                        </div>
                      ) : d.available ? (
                        <div className="mt-2 space-y-1.5">
                          <input
                            type="time"
                            value={d.start ?? ""}
                            onChange={(e) => setTime(d.day, "start", e.target.value)}
                            aria-label={`${DAY_SHORT[d.day]} available from`}
                            className="block w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900"
                          />
                          <input
                            type="time"
                            value={d.end ?? ""}
                            onChange={(e) => setTime(d.day, "end", e.target.value)}
                            aria-label={`${DAY_SHORT[d.day]} available until`}
                            className="block w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900"
                          />
                        </div>
                      ) : (
                        <p className="mt-3 text-xs text-slate-400">Off</p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-end gap-3 pt-1">
                <label className="min-w-60 flex-1">
                  <span className="block text-xs font-medium text-slate-700">Notes (optional)</span>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. Available after 10am Wednesday"
                    className={`${inputCls} mt-1 py-1.5 text-sm`}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={pending} onClick={save}>
                    {pending ? "Saving…" : editing.clinicalDefault ? "Save week change" : "Save availability"}
                  </Button>
                  {editing.submitted && (
                    <Button kind="secondary" disabled={pending} onClick={resetToDefault}>
                      Reset to default
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </Card>
      ) : (
        <Alert tone="info">Your account is not linked to a staff profile.</Alert>
      )}

      {isAdmin && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">Team schedule &amp; availability</h2>
              <p className="text-sm text-slate-600">
                Approve submitted responses to lock them for staff, or click Edit to adjust on someone&apos;s behalf.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">
                {receptionSummary.requestedCount}/{receptionSummary.totalReceptionists} emailed
              </Badge>
              <Badge
                tone={
                  receptionSummary.totalReceptionists > 0 &&
                  receptionSummary.respondedCount === receptionSummary.totalReceptionists
                    ? "ok"
                    : "warn"
                }
              >
                {receptionSummary.respondedCount}/{receptionSummary.totalReceptionists} responded
              </Badge>
            </div>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 font-semibold">Staff</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                    <th key={d} className="px-2 py-2 font-semibold">
                      {DAY_SHORT[d as DayNumber]}
                    </th>
                  ))}
                  <th className="px-3 py-2 font-semibold">Note</th>
                  <th className="px-3 py-2">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {team.map((person) => (
                  <tr key={person.staffId} className={editing?.staffId === person.staffId ? "bg-brand-50/50" : ""}>
                    <td className="px-3 py-2">
                      <div className="font-medium">{person.name}</div>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {person.roles.map((r) => (
                          <RoleTag key={r} role={r} />
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col items-start gap-1">
                        {statusBadge(person)}
                        {person.maxDays != null && (
                          <span className="text-xs text-slate-600">Max {person.maxDays}d</span>
                        )}
                        {person.emailRequested && (
                          <span className="text-[11px] text-brand-700">
                            Requested ({person.emailStatus === "sent" ? "emailed" : person.emailStatus === "not_sent" ? "logged" : "failed"})
                          </span>
                        )}
                      </div>
                    </td>
                    {person.days.map((d) => {
                      const dateIso = addDays(weekStart, d.day - 1);
                      const onLeave = person.leaveDates.includes(dateIso);
                      return (
                        <td key={d.day} className="px-2 py-2 text-xs">
                          {onLeave ? (
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-800">Leave</span>
                          ) : !person.submitted && !person.clinicalDefault && person.usualDays.length === 0 ? (
                            <span className="text-slate-400">?</span>
                          ) : d.available ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">
                              {d.start && d.end ? `${compactTime(d.start)}–${compactTime(d.end)}` : "Yes"}
                            </span>
                          ) : (
                            <span className="text-slate-400">No</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="max-w-44 truncate px-3 py-2 text-slate-600" title={person.note}>
                      {person.note || "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button kind="secondary" className="min-h-8 px-2.5 py-1 text-xs" onClick={() => selectPerson(person)}>
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
