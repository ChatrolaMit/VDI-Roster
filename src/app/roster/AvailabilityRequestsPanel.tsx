"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Badge, Button, Card, RoleTag } from "@/components/ui";
import {
  approveAllAvailabilityAction,
  sendReceptionAvailabilityEmailsAction,
  setAvailabilityApprovalAction,
  type AvailabilityActionState,
} from "@/app/availability/actions";
import type { ReceptionAvailabilitySummary, StaffAvailabilityView } from "@/lib/services/availability";
import { addDays, DAY_SHORT, formatDate, formatTime, type DayNumber } from "@/lib/time";

export type EmailConfigView = {
  testMode: boolean;
  testRecipient: string;
  provider: "gmail" | "resend" | null;
};

type ResponseFilter = "all" | "submitted" | "waiting" | "full_time";

function compactTime(hhmm: string) {
  return formatTime(hhmm).replace(" ", "");
}

export function AvailabilityRequestsPanel({
  weekStart,
  staff,
  summary,
  emailConfig,
  onBack,
  onNext,
}: {
  weekStart: string;
  staff: StaffAvailabilityView[];
  summary?: ReceptionAvailabilitySummary;
  emailConfig: EmailConfigView;
  onBack: () => void;
  onNext: () => void;
}) {
  const router = useRouter();
  const [includeClinical, setIncludeClinical] = useState(false);
  const [filter, setFilter] = useState<ResponseFilter>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);
  const [actionResult, setActionResult] = useState<AvailabilityActionState | null>(null);
  const [pending, start] = useTransition();

  const nonAdminStaff = staff.filter((s) => !s.isAdmin && (includeClinical || s.roles.includes("Receptionist")));
  const requestableStaff = nonAdminStaff.filter((s) => s.employmentType !== "full_time");
  const fullTimeStaff = nonAdminStaff.filter((s) => s.employmentType === "full_time");
  const waitingPeople = requestableStaff.filter((s) => !s.submitted);
  const submittedPeople = requestableStaff.filter((s) => s.submitted);
  const fullTimeUnsubmitted = fullTimeStaff.filter((s) => !s.submitted);
  const fullTimeSubmitted = fullTimeStaff.filter((s) => s.submitted);

  const allSubmitted = [...submittedPeople, ...fullTimeSubmitted];
  const visibleStaff =
    filter === "submitted"
      ? allSubmitted
      : filter === "waiting"
        ? waitingPeople
        : filter === "full_time"
          ? fullTimeStaff
          : nonAdminStaff;

  const weekDates = [1, 2, 3, 4, 5, 6, 7].map((d) => ({
    day: d as DayNumber,
    iso: addDays(weekStart, d - 1),
  }));

  const relativeUrl = `/availability?week=${weekStart}`;
  const requestedCount = includeClinical
    ? requestableStaff.filter((s) => s.emailRequested).length
    : (summary?.requestedCount ?? requestableStaff.filter((s) => s.emailRequested).length);

  const copyShareLink = async () => {
    const full = typeof window !== "undefined" ? `${window.location.origin}${relativeUrl}` : relativeUrl;
    await navigator.clipboard?.writeText(full).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const visibleIds = visibleStaff.map((p) => p.staffId);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const selectedCount = selectedIds.size;

  const toggleOne = (staffId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(staffId)) next.delete(staffId);
      else next.add(staffId);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  };

  const sendSelected = () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    start(async () => {
      const res = await sendReceptionAvailabilityEmailsAction(weekStart, false, { staffIds: ids });
      setActionResult(res);
      if (!res.error) setSelectedIds(new Set());
      router.refresh();
    });
  };

  const sendAll = (onlyPending: boolean) => {
    start(async () => {
      const res = await sendReceptionAvailabilityEmailsAction(weekStart, onlyPending, { includeClinical });
      setActionResult(res);
      router.refresh();
    });
  };

  const remindOne = (staffId: string) => {
    start(async () => {
      const res = await sendReceptionAvailabilityEmailsAction(weekStart, false, { staffIds: [staffId] });
      setActionResult(res);
      router.refresh();
    });
  };

  const toggleApproval = (staffId: string, approved: boolean) => {
    start(async () => {
      const res = await setAvailabilityApprovalAction(staffId, weekStart, approved);
      setActionResult(res);
      router.refresh();
    });
  };

  const approveAll = () => {
    start(async () => {
      const res = await approveAllAvailabilityAction(weekStart);
      setActionResult(res);
      router.refresh();
    });
  };

  const unapprovedSubmittedCount = submittedPeople.filter((p) => !p.approved).length;

  return (
    <Card className="space-y-4">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-brand-900">
            Step 2: Availability &amp; email
          </h2>
          <p className="mt-0.5 text-sm text-slate-600 tabular-nums">
            Week of <strong>{formatDate(weekStart)} – {formatDate(addDays(weekStart, 6))}</strong>
            {" · "}
            {emailConfig.provider ? (
              emailConfig.testMode ? (
                <span className="text-amber-800">
                  Test mode ({emailConfig.testRecipient || "log only"})
                </span>
              ) : (
                <span className="text-emerald-700">Live via {emailConfig.provider === "gmail" ? "Gmail" : "Resend"}</span>
              )
            ) : (
              <span className="text-amber-800">Email not configured (log only)</span>
            )}
          </p>
        </div>

        {/* Clean compact summary stats */}
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            <span className="block text-[11px] text-slate-500">Emailed</span>
            <span className="text-sm font-bold text-slate-900 tabular-nums">
              {requestedCount}/{requestableStaff.length}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-slate-500">Submitted</span>
            <span className="text-sm font-bold text-emerald-700 tabular-nums">{allSubmitted.length}</span>
          </div>
          <div>
            <span className="block text-[11px] text-slate-500">Waiting</span>
            <span className={`text-sm font-bold tabular-nums ${waitingPeople.length > 0 ? "text-amber-700" : "text-slate-400"}`}>
              {waitingPeople.length}
            </span>
          </div>
        </div>
      </div>

      {/* Single compact toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Role scope toggle */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium" role="group" aria-label="Who to include">
            <button
              type="button"
              onClick={() => {
                setIncludeClinical(false);
                setFilter("all");
              }}
              className={`cursor-pointer rounded-md px-2.5 py-1.5 transition-colors ${
                !includeClinical ? "bg-brand-700 text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Receptionists
            </button>
            <button
              type="button"
              onClick={() => {
                setIncludeClinical(true);
                setFilter("all");
              }}
              className={`cursor-pointer rounded-md px-2.5 py-1.5 transition-colors ${
                includeClinical ? "bg-brand-700 text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Everyone
            </button>
          </div>

          {selectedCount > 0 ? (
            <>
              <Button disabled={pending} onClick={sendSelected} className="min-h-9 px-3.5 text-xs">
                {pending ? "Sending…" : `Send email to selected (${selectedCount})`}
              </Button>
              <Button
                kind="secondary"
                disabled={pending}
                onClick={() => setSelectedIds(new Set())}
                className="min-h-9 px-3 text-xs"
              >
                Clear ({selectedCount})
              </Button>
            </>
          ) : (
            <>
              <Button disabled={pending || requestableStaff.length === 0} onClick={() => sendAll(false)} className="min-h-9 px-3.5 text-xs">
                {pending ? "Sending…" : `Send email (${requestableStaff.length})`}
              </Button>

              {waitingPeople.length > 0 && requestedCount > 0 && (
                <Button kind="secondary" disabled={pending} onClick={() => sendAll(true)} className="min-h-9 px-3 text-xs">
                  Remind waiting ({waitingPeople.length})
                </Button>
              )}
            </>
          )}

          {unapprovedSubmittedCount > 0 && (
            <Button kind="secondary" disabled={pending} onClick={approveAll} className="min-h-9 px-3 text-xs">
              Approve all ({unapprovedSubmittedCount})
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button kind="secondary" onClick={copyShareLink} className="min-h-9 px-3 text-xs">
            {copied ? "Copied link!" : "Copy form link"}
          </Button>
          <Link
            href={relativeUrl}
            className="inline-flex min-h-9 items-center rounded-lg border border-slate-300/90 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
          >
            Open form
          </Link>
          <Button kind="secondary" disabled={pending} onClick={() => router.refresh()} className="min-h-9 px-3 text-xs">
            Refresh
          </Button>
        </div>
      </div>

      {/* Helpful hint when only full-time receptionists exist */}
      {!includeClinical && requestableStaff.length === 0 && fullTimeStaff.length > 0 && (
        <p className="text-xs text-slate-600">
          Full-time staff ({fullTimeStaff.length}) are skipped from availability emails. Switch to{" "}
          <button
            type="button"
            onClick={() => setIncludeClinical(true)}
            className="cursor-pointer font-semibold text-brand-700 underline underline-offset-2"
          >
            Everyone
          </button>{" "}
          if you also want to email Radiographers or Sonographers.
        </p>
      )}

      {actionResult && (
        <Alert tone={actionResult.error ? "bad" : "ok"}>{actionResult.error ?? actionResult.ok}</Alert>
      )}

      {nonAdminStaff.length === 0 ? (
        <Alert tone="info">
          No active {includeClinical ? "staff" : "receptionists"} found yet. Add staff on the{" "}
          <Link href="/staff/new" className="font-semibold underline">
            Staff page
          </Link>{" "}
          and return here.
        </Alert>
      ) : (
        <div className="space-y-2.5">
          {/* Filter pills (counts always add up to All) + compact legend */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by response status">
              {(
                [
                  { id: "all" as const, label: `All (${nonAdminStaff.length})`, show: true },
                  { id: "submitted" as const, label: `Submitted (${allSubmitted.length})`, show: true },
                  { id: "waiting" as const, label: `Waiting (${waitingPeople.length})`, show: true },
                  { id: "full_time" as const, label: `Full-time (${fullTimeUnsubmitted.length})`, show: fullTimeUnsubmitted.length > 0 },
                ] as const
              )
                .filter((pill) => pill.show)
                .map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setFilter(pill.id)}
                    className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors ${
                      filter === pill.id
                        ? "bg-brand-700 text-white ring-brand-700"
                        : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Submitted
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm border border-emerald-400 bg-emerald-50" /> Default
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-blue-300" /> Leave
              </span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[1000px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/90 text-slate-600">
                <tr>
                  <th className="w-9 px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      aria-label="Select all visible staff"
                      className="h-4 w-4 cursor-pointer accent-brand-700"
                    />
                  </th>
                  <th className="px-3 py-2.5 font-semibold">Staff</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  {weekDates.map((d) => (
                    <th key={d.iso} className="px-2 py-2.5 text-center font-semibold">
                      <div>{DAY_SHORT[d.day]}</div>
                      <div className="text-[11px] font-normal text-slate-400 tabular-nums">{formatDate(d.iso).slice(0, 5)}</div>
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleStaff.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-sm text-slate-500">
                      {filter === "submitted"
                        ? "Nobody has submitted availability yet."
                        : filter === "waiting"
                          ? "No one is waiting to submit."
                          : "No staff match this filter."}
                    </td>
                  </tr>
                ) : (
                  visibleStaff.map((person) => {
                    const hasDefault = person.usualDays.length > 0 || person.clinicalDefault;
                    const isFullTime = person.employmentType === "full_time";
                    const isSelected = selectedIds.has(person.staffId);
                    return (
                      <tr
                        key={person.staffId}
                        className={`transition-colors hover:bg-slate-50/70 ${
                          isSelected ? "bg-brand-50/45" : !person.submitted && !isFullTime ? "bg-amber-50/15" : ""
                        }`}
                      >
                        <td className="px-3 py-2.5 text-center align-top">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleOne(person.staffId)}
                            aria-label={`Select ${person.name}`}
                            className="mt-1 h-4 w-4 cursor-pointer accent-brand-700"
                          />
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-slate-900">{person.name}</span>
                            {person.roles.map((r) => (
                              <RoleTag key={r} role={r} />
                            ))}
                            {person.maxDays != null && <Badge tone="info">Max {person.maxDays}d</Badge>}
                          </div>
                          <div className="text-[11px] text-slate-500">{person.email || "No email set"}</div>
                          {person.note && (
                            <div className="mt-0.5 max-w-52 text-[11px] text-slate-600" title={person.note}>
                              Note: “{person.note}”
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top">
                          <div className="flex flex-col items-start gap-1">
                            {isFullTime && !person.submitted ? (
                              <Badge tone="muted">Full-time</Badge>
                            ) : person.submitted && person.approved ? (
                              <Badge tone="ok">Approved</Badge>
                            ) : person.submitted ? (
                              <Badge tone="info">Submitted</Badge>
                            ) : (
                              <Badge tone="warn">Waiting</Badge>
                            )}
                            {!isFullTime && (
                              <span
                                className={`text-[11px] ${
                                  person.emailStatus === "sent"
                                    ? "text-emerald-700"
                                    : person.emailStatus === "failed"
                                      ? "text-red-700"
                                      : "text-slate-400"
                                }`}
                              >
                                {person.emailRequested
                                  ? person.emailStatus === "sent"
                                    ? "Email sent"
                                    : person.emailStatus === "failed"
                                      ? "Email failed"
                                      : "Email logged"
                                  : "Not emailed"}
                              </span>
                            )}
                          </div>
                        </td>

                        {person.days.map((d) => {
                          const dateIso = addDays(weekStart, d.day - 1);
                          const onLeave = person.leaveDates.includes(dateIso);
                          const timeText =
                            d.start && d.end ? `${compactTime(d.start)}–${compactTime(d.end)}` : "All day";
                          return (
                            <td key={d.day} className="px-1.5 py-2.5 text-center align-middle tabular-nums">
                              {onLeave ? (
                                <span className="inline-block rounded bg-blue-100 px-1.5 py-0.5 font-medium text-blue-800">
                                  Leave
                                </span>
                              ) : !person.submitted && !hasDefault ? (
                                <span className="text-slate-300">—</span>
                              ) : d.available ? (
                                <span
                                  className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 font-medium ${
                                    person.submitted
                                      ? "bg-emerald-100 text-emerald-900"
                                      : "border border-emerald-300 bg-emerald-50 text-emerald-800"
                                  }`}
                                >
                                  {timeText}
                                </span>
                              ) : (
                                <span className="text-slate-400">Off</span>
                              )}
                            </td>
                          );
                        })}

                        <td className="px-3 py-2.5 text-right align-middle">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {person.submitted && !person.rosterLocked && (
                              <Button
                                kind={person.approved ? "secondary" : "primary"}
                                className="min-h-7 px-2.5 py-1 text-xs"
                                disabled={pending}
                                onClick={() => toggleApproval(person.staffId, !person.approved)}
                              >
                                {person.approved ? "Unlock" : "Approve"}
                              </Button>
                            )}
                            {!isFullTime && (
                              <Button
                                kind="secondary"
                                className="min-h-7 px-2.5 py-1 text-xs"
                                disabled={pending}
                                onClick={() => remindOne(person.staffId)}
                              >
                                {person.emailRequested ? "Remind" : "Email"}
                              </Button>
                            )}
                            <Link
                              href={`${relativeUrl}&staffId=${person.staffId}`}
                              className="inline-flex min-h-7 items-center rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Edit
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
        <Button kind="secondary" onClick={onBack}>
          ← Back: Clinic needs
        </Button>
        <Button onClick={onNext}>Next: Create &amp; edit roster →</Button>
      </div>
    </Card>
  );
}
