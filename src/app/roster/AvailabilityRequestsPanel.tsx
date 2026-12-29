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

type ResponseFilter = "all" | "submitted" | "pending";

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
  const [copied, setCopied] = useState(false);
  const [actionResult, setActionResult] = useState<AvailabilityActionState | null>(null);
  const [pending, start] = useTransition();

  const nonAdminStaff = staff.filter((s) => !s.isAdmin && (includeClinical || s.roles.includes("Receptionist")));
  const requestableStaff = nonAdminStaff.filter((s) => s.employmentType !== "full_time");
  const fullTimeStaff = nonAdminStaff.filter((s) => s.employmentType === "full_time");
  const pendingPeople = requestableStaff.filter((s) => !s.submitted);
  const respondedPeople = requestableStaff.filter((s) => s.submitted);
  const requestedPeople = requestableStaff.filter((s) => s.emailRequested);
  const visibleStaff =
    filter === "submitted" ? respondedPeople : filter === "pending" ? pendingPeople : nonAdminStaff;

  const weekDates = [1, 2, 3, 4, 5, 6, 7].map((d) => ({
    day: d as DayNumber,
    iso: addDays(weekStart, d - 1),
  }));

  const relativeUrl = `/availability?week=${weekStart}`;

  const copyShareLink = async () => {
    const full = typeof window !== "undefined" ? `${window.location.origin}${relativeUrl}` : relativeUrl;
    await navigator.clipboard?.writeText(full).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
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

  const unapprovedSubmittedCount = respondedPeople.filter((p) => !p.approved).length;

  return (
    <Card className="space-y-4 border-brand-200 bg-brand-50/20">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-brand-900">
            Step 2: Send availability mail &amp; view weekly responses
          </h2>
          <p className="text-sm text-slate-700">
            Week of <strong>{formatDate(weekStart)} – {formatDate(addDays(weekStart, 6))}</strong>. See who submitted,
            their exact timings for the whole week, and resend reminders to anyone still pending.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={requestedPeople.length > 0 ? "info" : "muted"}>
            {summary?.requestedCount ?? requestedPeople.length} requested
          </Badge>
          <Badge tone={respondedPeople.length > 0 ? "ok" : "muted"}>
            {respondedPeople.length} submitted
          </Badge>
          <Badge tone={pendingPeople.length === 0 && requestableStaff.length > 0 ? "ok" : "warn"}>
            {pendingPeople.length} not submitted
          </Badge>
          {fullTimeStaff.length > 0 && (
            <Badge tone="muted">{fullTimeStaff.length} full-time (fixed)</Badge>
          )}
        </div>
      </div>

      {!emailConfig.provider ? (
        <Alert tone="warn">
          Email delivery is not connected yet (emails will only be recorded in the email log). To send real emails, run{" "}
          <code>npm run google:connect</code> or add <code>RESEND_API_KEY</code> in <code>.env.local</code>. You can still
          copy and share the availability link below to test submissions right now.
        </Alert>
      ) : emailConfig.testMode ? (
        <Alert tone="info">
          <strong>Test Mode active:</strong> availability emails redirect to{" "}
          <strong>{emailConfig.testRecipient || "(no TEST_MODE_EMAIL set — log only)"}</strong> via{" "}
          {emailConfig.provider === "gmail" ? "Gmail" : "Resend"}.
        </Alert>
      ) : (
        <Alert tone="ok">
          Live email active via {emailConfig.provider === "gmail" ? "Gmail" : "Resend"}.
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="space-y-1">
          <div className="text-xs font-medium text-slate-500">Staff availability form link (included in every email)</div>
          <code className="block text-xs text-brand-800">{relativeUrl}</code>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button kind="secondary" onClick={copyShareLink}>
            {copied ? "Copied!" : "Copy link"}
          </Button>
          <Link
            href={relativeUrl}
            className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Open availability form
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={pending || requestableStaff.length === 0} onClick={() => sendAll(false)}>
          {pending ? "Sending…" : `Send availability mail to all (${requestableStaff.length})`}
        </Button>
        {pendingPeople.length > 0 && (
          <Button kind="secondary" disabled={pending} onClick={() => sendAll(true)}>
            Send reminder to pending ({pendingPeople.length})
          </Button>
        )}
        {unapprovedSubmittedCount > 0 && (
          <Button kind="secondary" disabled={pending} onClick={approveAll}>
            Approve all submitted ({unapprovedSubmittedCount})
          </Button>
        )}
        <Button kind="secondary" disabled={pending} onClick={() => router.refresh()}>
          Refresh list
        </Button>
        <span className="text-xs text-slate-600">Full-time staff are excluded from emails</span>
        <label className="ml-auto flex items-center gap-1.5 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={includeClinical}
            onChange={(e) => setIncludeClinical(e.target.checked)}
            className="h-4 w-4"
          />
          Also include Radiographers &amp; Sonographers
        </label>
      </div>

      {actionResult && (
        <Alert tone={actionResult.error ? "bad" : "ok"}>{actionResult.error ?? actionResult.ok}</Alert>
      )}

      {nonAdminStaff.length === 0 ? (
        <Alert tone="info">
          No active {includeClinical ? "staff" : "receptionists"} found yet (excluding Admin). Add staff on the{" "}
          <Link href="/staff/new" className="font-semibold underline">
            Staff page
          </Link>{" "}
          and return here to send availability emails.
        </Alert>
      ) : (
        <div className="space-y-3">
          {/* Quick Split Summary & Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by response status">
              {(
                [
                  { id: "all", label: `All (${nonAdminStaff.length})` },
                  { id: "submitted", label: `✓ Submitted (${respondedPeople.length})` },
                  { id: "pending", label: `! Not submitted (${pendingPeople.length})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilter(pill.id)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                    filter === pill.id
                      ? "bg-brand-700 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Submitted timing
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm border border-emerald-400 bg-emerald-50" /> Default schedule
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-blue-300" /> Approved leave
              </span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2.5 text-sm font-semibold">Staff member</th>
                  <th className="px-3 py-2.5 text-sm font-semibold">Response &amp; mail</th>
                  {weekDates.map((d) => (
                    <th key={d.iso} className="px-2 py-2.5 text-center font-semibold">
                      <div>{DAY_SHORT[d.day]}</div>
                      <div className="text-[11px] font-normal text-slate-500">{formatDate(d.iso).slice(0, 5)}</div>
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right text-sm font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleStaff.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-6 text-center text-sm text-slate-500">
                      {filter === "submitted"
                        ? "Nobody has submitted availability for this week yet."
                        : "Everyone in this list has submitted availability."}
                    </td>
                  </tr>
                ) : (
                  visibleStaff.map((person) => {
                    const hasDefault = person.usualDays.length > 0 || person.clinicalDefault;
                    const isFullTime = person.employmentType === "full_time";
                    return (
                      <tr key={person.staffId} className={person.submitted || isFullTime ? "bg-white" : "bg-amber-50/20"}>
                        <td className="px-3 py-2.5 align-top">
                          <div className="text-sm font-medium text-slate-900">{person.name}</div>
                          <div className="text-[11px] text-slate-500">{person.email || "No email set"}</div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {person.roles.map((r) => (
                              <RoleTag key={r} role={r} />
                            ))}
                            {person.maxDays != null && <Badge tone="info">Max {person.maxDays}d</Badge>}
                          </div>
                          {person.note && (
                            <div className="mt-1 max-w-48 text-[11px] text-slate-600" title={person.note}>
                              Note: “{person.note}”
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top">
                          <div className="flex flex-col items-start gap-1">
                            {isFullTime && !person.submitted ? (
                              <Badge tone="info">Full-time (fixed)</Badge>
                            ) : person.submitted && person.approved ? (
                              <Badge tone="ok">✓ Approved · Locked</Badge>
                            ) : person.submitted ? (
                              <Badge tone="info">✓ Submitted</Badge>
                            ) : (
                              <Badge tone="warn">! Not submitted</Badge>
                            )}
                            {!person.submitted && hasDefault && (
                              <span className="text-[11px] text-slate-500">
                                {person.usualDays.length > 0 ? "Using default hours" : "Everyday default"}
                              </span>
                            )}
                            {isFullTime ? (
                              <span className="text-[11px] text-slate-400">Admin manages schedule</span>
                            ) : person.emailRequested ? (
                              <span
                                className={`text-[11px] ${
                                  person.emailStatus === "sent"
                                    ? "text-emerald-700"
                                    : person.emailStatus === "failed"
                                      ? "text-red-700"
                                      : "text-slate-500"
                                }`}
                              >
                                Mail:{" "}
                                {person.emailStatus === "sent"
                                  ? "Sent"
                                  : person.emailStatus === "failed"
                                    ? "Failed"
                                    : "Logged only"}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400">Mail: Not sent</span>
                            )}
                          </div>
                        </td>

                        {person.days.map((d) => {
                          const dateIso = addDays(weekStart, d.day - 1);
                          const onLeave = person.leaveDates.includes(dateIso);
                          const timeText =
                            d.start && d.end ? `${compactTime(d.start)}–${compactTime(d.end)}` : "All day";
                          return (
                            <td key={d.day} className="px-1.5 py-2.5 text-center align-middle">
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
                          <div className="flex flex-col items-end gap-1.5">
                            {person.submitted && !person.rosterLocked && (
                              <Button
                                kind={person.approved ? "secondary" : "primary"}
                                className="min-h-7 whitespace-nowrap px-2.5 py-1 text-xs"
                                disabled={pending}
                                onClick={() => toggleApproval(person.staffId, !person.approved)}
                              >
                                {person.approved ? "Unlock" : "Approve"}
                              </Button>
                            )}
                            {!isFullTime && (
                              <Button
                                kind="secondary"
                                className="min-h-7 whitespace-nowrap px-2.5 py-1 text-xs"
                                disabled={pending}
                                onClick={() => remindOne(person.staffId)}
                              >
                                {person.emailRequested ? "Resend reminder" : "Send mail"}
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
          ← Back: 1. Clinic needs
        </Button>
        <Button onClick={onNext}>Next: 3. Create &amp; edit roster →</Button>
      </div>
    </Card>
  );
}
