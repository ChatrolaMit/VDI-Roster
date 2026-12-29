"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Alert, Badge, Button, Card, RoleTag, inputCls } from "@/components/ui";
import type { ReceptionAvailabilitySummary, StaffAvailabilityView } from "@/lib/services/availability";
import type { AvailabilityDeadline } from "@/lib/services/email";
import { addDays, DAY_NAMES, DAY_SHORT, formatDate, formatTime, type DayNumber } from "@/lib/time";
import {
  clearAvailabilityAction,
  saveAvailabilityAction,
  sendReceptionAvailabilityEmailsAction,
  type AvailabilityActionState,
} from "./actions";

function statusBadge(person: StaffAvailabilityView) {
  if (person.submitted) {
    return person.clinicalDefault || person.usualDays.length > 0 ? (
      <Badge tone="info">Week override</Badge>
    ) : (
      <Badge tone="ok">Submitted</Badge>
    );
  }
  if (person.usualDays.length > 0) return <Badge tone="ok">Default hours</Badge>;
  if (person.clinicalDefault) return <Badge tone="ok">Every day</Badge>;
  return <Badge tone="warn">Pending</Badge>;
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
  const [result, setResult] = useState<AvailabilityActionState | null>(null);
  const [onlyPendingEmail, setOnlyPendingEmail] = useState(false);
  const [emailResult, setEmailResult] = useState<AvailabilityActionState | null>(null);
  const [pending, start] = useTransition();

  const selectPerson = (person: StaffAvailabilityView) => {
    setEditing(person);
    setMaxDays(person.maxDays ?? null);
    setDays(person.days);
    setNote(person.note);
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

  const requiresMaxDays =
    editing != null &&
    editing.employmentType !== "full_time" &&
    (!isAdmin || !editing.clinicalDefault);

  const save = () => {
    if (!editing) return;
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
      }
      setResult(res);
    });
  };

  const resetToDefault = () => {
    if (!editing) return;
    start(async () => {
      const res = await clearAvailabilityAction(editing.staffId, weekStart);
      if (res.view) {
        setEditing(res.view);
        setMaxDays(res.view.maxDays ?? null);
        setDays(res.view.days);
        setNote(res.view.note);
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

  return (
    <div className="space-y-6">
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-slate-600">Selected week (Monday start)</p>
          <p className="text-lg font-semibold text-brand-900">
            Week of {formatDate(weekStart)} – {formatDate(addDays(weekStart, 6))}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>Submission deadline: <strong>{deadline.label}</strong></span>
            {deadline.passed ? <Badge tone="warn">Deadline passed</Badge> : <Badge tone="ok">Open</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/availability?week=${prevWeek}`}
            className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            ← Previous week
          </Link>
          <Link
            href={`/availability?week=${nextWeek}`}
            className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Next week →
          </Link>
          {isAdmin && (
            <Link
              href={`/roster?week=${weekStart}`}
              className="inline-flex min-h-10 items-center rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
            >
              Open roster for this week
            </Link>
          )}
        </div>
      </Card>

      {isAdmin && (
        <Card className="space-y-3 border-brand-200 bg-brand-50/30">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-brand-900">Request reception availability by email</h2>
              <p className="text-sm text-slate-700">
                Send one-click availability reminders to active receptionists with a link to this week (due{" "}
                <strong>{deadline.label}</strong>).
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={receptionSummary.requestedCount > 0 ? "info" : "muted"}>
                  {receptionSummary.requestedCount}/{receptionSummary.totalReceptionists} receptionists requested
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
                  <span className="text-slate-600">
                    Waiting on: {receptionSummary.pendingNames.join(", ")}
                  </span>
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
                Only pending receptionists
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">
                {isAdmin && editing.staffId !== initialMine?.staffId
                  ? `Editing schedule / availability: ${editing.name}`
                  : editing.clinicalDefault
                    ? "Your default schedule for this week"
                    : "Your availability"}
              </h2>
              <p className="text-sm text-slate-600">
                {editing.usualDays.length > 0
                  ? "Default working days and hours from the staff list are active automatically. Change a day here only if this week differs."
                  : editing.clinicalDefault
                    ? "Radiographers and sonographers without fixed default days are treated as working every day. Change a day here only if this week differs."
                    : "Tick each day you can work. Default hours (8:30 am – 5:30 pm) are pre-filled—adjust or clear for full-day availability."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {editing.roles.map((r) => (
                <RoleTag key={r} role={r} full />
              ))}
              {statusBadge(editing)}
            </div>
          </div>

          {result && <Alert tone={result.error ? "bad" : "ok"}>{result.error ?? result.ok}</Alert>}

          <div className="rounded-lg border border-brand-200 bg-brand-50/40 p-3">
            <label className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-sm font-medium text-slate-900">
                  Maximum number of days you can work this week{requiresMaxDays ? " *" : ""}
                </span>
                <p className="text-xs text-slate-600">
                  {requiresMaxDays
                    ? "Required (especially if you have visa work-day restrictions). Choose how many days max you can work, then tick your available days below."
                    : "Optional limit on how many days auto-scheduling can assign this week."}
                </p>
              </div>
              <select
                aria-label="Number of days available to work"
                required={requiresMaxDays}
                value={maxDays === null ? "" : String(maxDays)}
                onChange={(e) => setMaxDays(e.target.value === "" ? null : Number(e.target.value))}
                className={`${inputCls} w-60 bg-white`}
              >
                <option value="">
                  {requiresMaxDays ? "-- Select max days (required) --" : "Any checked day (no limit)"}
                </option>
                {[1, 2, 3, 4, 5, 6, 7, 0].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "0 days (unavailable all week)" : `Up to ${n} day${n === 1 ? "" : "s"}`}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="divide-y divide-slate-100">
            {days.map((d) => {
              const dateIso = addDays(weekStart, d.day - 1);
              const onLeave = editing.leaveDates.includes(dateIso);
              return (
                <div key={d.day} className="flex flex-wrap items-center gap-3 py-2.5">
                  <label className="flex w-44 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={d.available}
                      disabled={onLeave}
                      onChange={(e) => toggleDay(d.day, e.target.checked)}
                      className="h-5 w-5"
                    />
                    <span className="font-medium">
                      {DAY_NAMES[d.day]} <span className="text-xs font-normal text-slate-500">{formatDate(dateIso).slice(0, 5)}</span>
                    </span>
                  </label>
                  {onLeave ? (
                    <Badge tone="info">Approved leave</Badge>
                  ) : d.available ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="time"
                        value={d.start ?? ""}
                        onChange={(e) => setTime(d.day, "start", e.target.value)}
                        aria-label={`${DAY_NAMES[d.day]} available from`}
                        className={`${inputCls} w-32`}
                      />
                      <span className="text-sm text-slate-500">to</span>
                      <input
                        type="time"
                        value={d.end ?? ""}
                        onChange={(e) => setTime(d.day, "end", e.target.value)}
                        aria-label={`${DAY_NAMES[d.day]} available until`}
                        className={`${inputCls} w-32`}
                      />
                      <span className="text-xs text-slate-500">(blank = full day)</span>
                    </div>
                  ) : (
                    <span className="text-sm text-slate-400">Unavailable</span>
                  )}
                </div>
              );
            })}
          </div>

          <label className="block">
            <span className="text-sm font-medium text-slate-800">Notes (optional)</span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Off Wednesday afternoon, or available after 10am"
              className={`${inputCls} mt-1`}
            />
          </label>

          <div className="flex flex-wrap gap-3">
            <Button disabled={pending} onClick={save}>
              {pending ? "Saving…" : editing.clinicalDefault ? "Save week change" : "Save availability"}
            </Button>
            {editing.submitted && (
              <Button kind="secondary" disabled={pending} onClick={resetToDefault}>
                Reset to default
              </Button>
            )}
          </div>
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
                Staff with default days &amp; hours on their profile stay active automatically unless you save a week override.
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
                  <th className="px-3 py-2 font-semibold">Source</th>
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
                              {d.start && d.end ? `${formatTime(d.start).replace(" ", "")}–${formatTime(d.end).replace(" ", "")}` : "Yes"}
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
