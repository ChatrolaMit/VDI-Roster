"use client";

import { useState, useTransition } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui";
import type { CheckIssue, CheckResult } from "@/lib/services/checks";
import type { RosterSummaryView } from "@/lib/services/roster";
import { approveRosterAction, checkRosterAction, publishRosterAction, returnToDraftAction, syncRosterAction, type RosterActionResult } from "./actions";

const STEPS = ["draft", "checked", "approved", "published"] as const;
const STEP_LABEL: Record<(typeof STEPS)[number], string> = {
  draft: "Draft",
  checked: "Checked",
  approved: "Approved",
  published: "Published",
};

const key = (w: CheckIssue) => `${w.code}|${w.message}`;

/**
 * Draft → checked → approved → published. Every step runs on the server; this
 * panel only shows the state and the problems found.
 */
export function WorkflowPanel({
  roster,
  onOpenShift,
}: {
  roster: RosterSummaryView;
  onOpenShift: (shiftId: string) => void;
}) {
  const [checks, setChecks] = useState<CheckResult | null>(null);
  const [acked, setAcked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<RosterActionResult | null>(null);
  const [pending, start] = useTransition();
  const status = roster.status as (typeof STEPS)[number];
  const republish = status === "published" && roster.hasUnpublishedChanges;
  const stepIndex = STEPS.indexOf(status);

  const run = (fn: () => Promise<RosterActionResult & { checks?: CheckResult }>) =>
    start(async () => {
      const res = await fn();
      setResult(res);
      if (res.checks) {
        setChecks(res.checks);
        setAcked(new Set());
      }
    });

  const allAcked = checks ? checks.warnings.every((w) => acked.has(key(w))) : false;
  const canPublish = (status === "approved" || republish) && checks !== null && checks.blockers.length === 0 && allAcked;

  return (
    <Card className="space-y-4" aria-labelledby="workflow-heading">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="workflow-heading" className="text-base font-semibold">
          Roster workflow
        </h2>
        <ol className="flex flex-wrap items-center gap-1 text-sm" aria-label="Workflow steps">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-1">
              <span
                aria-current={s === status ? "step" : undefined}
                className={`rounded-full border px-2.5 py-0.5 ${
                  s === status
                    ? "border-brand-700 bg-brand-700 text-white font-semibold"
                    : i < stepIndex
                      ? "border-slate-300 bg-slate-50 text-slate-700"
                      : "border-dashed border-slate-300 text-slate-500"
                }`}
              >
                {i < stepIndex ? "✓ " : ""}
                {STEP_LABEL[s]}
              </span>
              {i < STEPS.length - 1 && <span aria-hidden className="text-slate-400">→</span>}
            </li>
          ))}
        </ol>
        {status === "published" && (
          <span className="text-sm text-slate-600">
            Version {roster.publishedVersion}
            {roster.hasUnpublishedChanges ? " · has changes not yet published" : ""}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button kind="secondary" disabled={pending} onClick={() => run(() => checkRosterAction(roster.id))}>
          {pending ? "Working…" : "Run checks"}
        </Button>
        {status === "checked" && (
          <Button disabled={pending} onClick={() => run(() => approveRosterAction(roster.id))}>
            Approve
          </Button>
        )}
        {(status === "approved" || republish) && (
          <Button
            disabled={pending || !canPublish}
            onClick={() => {
              if (!confirm(republish ? "Publish these changes as a new version?" : `Publish ${roster.name}? Staff will be able to see it.`)) return;
              run(() => publishRosterAction(roster.id, [...acked]));
            }}
          >
            {republish ? "Publish changes" : "Publish"}
          </Button>
        )}
        {status === "published" && (
          <>
            <Button kind="secondary" disabled={pending} onClick={() => run(() => syncRosterAction(roster.id))}>
              Sync Google Calendar again
            </Button>
            <a href="/sync" className="self-center text-sm text-brand-700 underline">
              Calendar &amp; email status
            </a>
          </>
        )}
        {(status === "checked" || status === "approved") && (
          <Button kind="secondary" disabled={pending} onClick={() => run(() => returnToDraftAction(roster.id))}>
            Back to draft
          </Button>
        )}
      </div>
      {(status === "approved" || republish) && !checks && (
        <p className="text-sm text-slate-600">Run the checks first. Publishing re-checks everything again on the server.</p>
      )}

      {result && (
        <Alert tone={result.error ? "bad" : checks?.blockers.length ? "warn" : "ok"}>{result.error ?? result.ok}</Alert>
      )}

      {checks && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-labelledby="blockers-heading">
            <h3 id="blockers-heading" className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Badge tone={checks.blockers.length ? "bad" : "ok"}>
                {checks.blockers.length ? `${checks.blockers.length} must fix` : "Nothing blocking"}
              </Badge>
              Blocks publishing
            </h3>
            <IssueList issues={checks.blockers} onOpenShift={onOpenShift} />
          </section>
          <section aria-labelledby="warnings-heading">
            <h3 id="warnings-heading" className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Badge tone={checks.warnings.length ? "warn" : "ok"}>
                {checks.warnings.length ? `${checks.warnings.length} warning(s)` : "No warnings"}
              </Badge>
              Tick each to confirm you have seen it
            </h3>
            {checks.warnings.length > 1 && (
              <label className="mb-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={allAcked}
                  onChange={(e) => setAcked(e.target.checked ? new Set(checks.warnings.map(key)) : new Set())}
                />
                I have reviewed all warnings
              </label>
            )}
            <IssueList
              issues={checks.warnings}
              onOpenShift={onOpenShift}
              acked={acked}
              onToggle={(w, on) => {
                const next = new Set(acked);
                if (on) next.add(key(w));
                else next.delete(key(w));
                setAcked(next);
              }}
            />
          </section>
        </div>
      )}
    </Card>
  );
}

function IssueList({
  issues,
  onOpenShift,
  acked,
  onToggle,
}: {
  issues: CheckIssue[];
  onOpenShift: (id: string) => void;
  acked?: Set<string>;
  onToggle?: (w: CheckIssue, on: boolean) => void;
}) {
  if (issues.length === 0) return <p className="text-sm text-slate-600">None.</p>;
  return (
    <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1 text-sm">
      {issues.map((w, i) => (
        <li key={`${key(w)}_${i}`} className="flex items-start gap-2 rounded border border-slate-200 bg-white px-2 py-1.5">
          {onToggle ? (
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-label={`Confirm: ${w.message}`}
              checked={acked?.has(key(w)) ?? false}
              onChange={(e) => onToggle(w, e.target.checked)}
            />
          ) : (
            <span aria-hidden className="font-bold text-red-700">
              ✕
            </span>
          )}
          <span className="flex-1">{w.message}</span>
          {w.shiftId && (
            <button type="button" className="shrink-0 text-brand-700 underline" onClick={() => onOpenShift(w.shiftId!)}>
              Open
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
