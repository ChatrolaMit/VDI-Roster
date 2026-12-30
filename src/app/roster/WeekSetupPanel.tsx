"use client";

import { useState, useTransition } from "react";
import { Alert, Button, Card } from "@/components/ui";
import type { JobRole } from "@/lib/constants";
import type { RosterCalendarView, SitePlanView } from "@/lib/services/roster";
import { DAY_SHORT, dayOfWeek, formatDate } from "@/lib/time";
import { saveRosterPlanAction, type RosterActionResult } from "./actions";

const SHORT_ROLE: Record<JobRole, string> = {
  Receptionist: "REC",
  Sonographer: "SON",
  Radiographer: "RAD",
};

const ROLE_ORDER: JobRole[] = ["Receptionist", "Sonographer", "Radiographer"];

type DraftMap = Record<string, { working: boolean; counts: Record<JobRole, number> }>;

function buildDraftMap(plans: SitePlanView[]): DraftMap {
  const map: DraftMap = {};
  for (const p of plans) {
    map[`${p.siteId}_${p.localDate}`] = {
      working: p.working,
      counts: {
        Receptionist: p.requirements.find((r) => r.role === "Receptionist")?.count ?? 0,
        Sonographer: p.requirements.find((r) => r.role === "Sonographer")?.count ?? 0,
        Radiographer: p.requirements.find((r) => r.role === "Radiographer")?.count ?? 0,
      },
    };
  }
  return map;
}

export function WeekSetupPanel({
  calendar,
  selectedSiteId,
  onClose,
  onSavedNext,
}: {
  calendar: RosterCalendarView;
  selectedSiteId: string;
  onClose?: () => void;
  onSavedNext?: () => void;
}) {
  const [draft, setDraft] = useState<DraftMap>(() => buildDraftMap(calendar.plans));
  const [showAllBranches, setShowAllBranches] = useState(true);
  const [result, setResult] = useState<RosterActionResult | null>(null);
  const [pending, start] = useTransition();

  const activeSites = calendar.sites.filter((s) => s.active !== false);
  const visibleSites =
    showAllBranches || selectedSiteId === "all"
      ? activeSites
      : activeSites.filter((s) => s.id === selectedSiteId);

  const toggleWorking = (siteId: string, localDate: string, working: boolean) => {
    const k = `${siteId}_${localDate}`;
    setDraft((prev) => ({
      ...prev,
      [k]: {
        working,
        counts: prev[k]?.counts ?? { Receptionist: 0, Sonographer: 0, Radiographer: 0 },
      },
    }));
  };

  const setCount = (siteId: string, localDate: string, role: JobRole, count: number) => {
    const k = `${siteId}_${localDate}`;
    const safe = Number.isFinite(count) ? Math.max(0, Math.min(20, count)) : 0;
    setDraft((prev) => ({
      ...prev,
      [k]: {
        working: prev[k]?.working ?? true,
        counts: { ...(prev[k]?.counts ?? { Receptionist: 0, Sonographer: 0, Radiographer: 0 }), [role]: safe },
      },
    }));
  };

  const copyMondayToWeekdays = (siteId: string) => {
    const monDate = calendar.dates[0];
    if (!monDate) return;
    const mon = draft[`${siteId}_${monDate}`];
    if (!mon) return;
    setDraft((prev) => {
      const next = { ...prev };
      for (const d of calendar.dates) {
        const dow = dayOfWeek(d);
        if (dow >= 2 && dow <= 5) {
          next[`${siteId}_${d}`] = { working: mon.working, counts: { ...mon.counts } };
        }
      }
      return next;
    });
  };

  const submit = (syncSlots: boolean) => {
    const existingByKey = new Map(calendar.plans.map((p) => [`${p.siteId}_${p.localDate}`, p]));
    const payload = activeSites.flatMap((site) =>
      calendar.dates.map((localDate) => {
        const cell = draft[`${site.id}_${localDate}`] ?? {
          working: false,
          counts: { Receptionist: 0, Sonographer: 0, Radiographer: 0 },
        };
        const prev = existingByKey.get(`${site.id}_${localDate}`);
        const keepMeta = prev && prev.working === cell.working;
        return {
          siteId: site.id,
          localDate,
          working: cell.working,
          dayStatus: keepMeta ? prev.dayStatus : cell.working ? ("working" as const) : ("closed" as const),
          open: keepMeta ? prev.open : null,
          close: keepMeta ? prev.close : null,
          note: keepMeta ? prev.note : "",
          requirements: cell.working
            ? ROLE_ORDER.map((role) => ({ role, count: cell.counts[role] ?? 0 }))
            : [],
        };
      }),
    );
    start(async () => {
      const res = await saveRosterPlanAction(calendar.roster.id, payload, syncSlots);
      setResult(res);
      if (!res.error && syncSlots && onSavedNext) {
        onSavedNext();
      }
    });
  };

  return (
    <Card className="space-y-4 border-brand-200 bg-brand-50/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-brand-900">
            Step 1: Open week &amp; clinic staffing requirements
          </h2>
          <p className="text-sm text-slate-700">
            Pre-filled from each clinic&apos;s defaults for every day of this week. Adjust working days or Receptionist (REC),
            Sonographer (SON), and Radiographer (RAD) counts across all clinics, then save.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {selectedSiteId !== "all" && (
            <Button kind="secondary" onClick={() => setShowAllBranches((v) => !v)}>
              {showAllBranches ? "This branch only" : "Show all branches"}
            </Button>
          )}
          {onClose && (
            <Button kind="secondary" onClick={onClose}>
              Close setup
            </Button>
          )}
        </div>
      </div>

      {result && <Alert tone={result.error ? "bad" : "ok"}>{result.error ?? result.ok}</Alert>}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[960px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-700">
            <tr>
              <th className="px-3 py-2 text-sm font-semibold">Site</th>
              {calendar.dates.map((d) => (
                <th key={d} className="px-2 py-2 font-semibold">
                  {DAY_SHORT[dayOfWeek(d)]} {formatDate(d).slice(0, 5)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleSites.map((site) => (
              <tr key={site.id} className="align-top">
                <td className="px-3 py-2">
                  <div className="text-sm font-medium text-slate-900">{site.name}</div>
                  <button
                    type="button"
                    onClick={() => copyMondayToWeekdays(site.id)}
                    className="mt-1 text-xs font-medium text-brand-700 underline"
                  >
                    Copy Mon → Tue–Fri
                  </button>
                </td>
                {calendar.dates.map((d) => {
                  const cell = draft[`${site.id}_${d}`] ?? {
                    working: false,
                    counts: { Receptionist: 0, Sonographer: 0, Radiographer: 0 },
                  };
                  return (
                    <td key={d} className={`px-2 py-2 ${cell.working ? "" : "bg-slate-50/70"}`}>
                      <label className="flex items-center gap-1.5 font-medium text-slate-800">
                        <input
                          type="checkbox"
                          checked={cell.working}
                          onChange={(e) => toggleWorking(site.id, d, e.target.checked)}
                          className="h-4 w-4"
                        />
                        {cell.working ? "Working" : "Closed"}
                      </label>
                      {cell.working && (
                        <div className="mt-1.5 space-y-1">
                          {ROLE_ORDER.map((role) => (
                            <label key={role} className="flex items-center justify-between gap-1 text-slate-700">
                              <span>{SHORT_ROLE[role]}</span>
                              <input
                                type="number"
                                min={0}
                                max={20}
                                value={cell.counts[role] ?? 0}
                                onChange={(e) => setCount(site.id, d, role, Number(e.target.value))}
                                aria-label={`${site.name} ${d} ${role} count`}
                                className="w-12 rounded border border-slate-300 px-1 py-0.5 text-center text-xs"
                              />
                            </label>
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={() => submit(true)}>
            {pending ? "Saving…" : onSavedNext ? "Save & Next →" : "Save & generate shift slots"}
          </Button>
          <Button kind="secondary" disabled={pending} onClick={() => submit(false)}>
            Save draft only
          </Button>
        </div>
        {onSavedNext && (
          <Button kind="secondary" disabled={pending} onClick={onSavedNext}>
            Skip to Availability &amp; Emails →
          </Button>
        )}
      </div>
    </Card>
  );
}
