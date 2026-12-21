"use client";

import { useState } from "react";
import { RoleTag } from "@/components/ui";
import { JOB_ROLES, PLAN_DAY_STATUS_LABELS, type JobRole } from "@/lib/constants";
import type { CalendarShiftView, RosterCalendarView } from "@/lib/services/roster";
import { DAY_SHORT, dayOfWeek, formatDate } from "@/lib/time";

type Plan = RosterCalendarView["plans"][number];

/** Status is always shown as words + a symbol + a border style, never colour alone. */
export const STATUS_LOOK: Record<string, { label: string; icon: string; cls: string }> = {
  filled: { label: "Filled", icon: "✓", cls: "border-slate-300 bg-white" },
  unfilled: { label: "Unfilled", icon: "!", cls: "border-dashed border-2 border-amber-500 bg-amber-50" },
  unconfirmed: { label: "Unconfirmed", icon: "?", cls: "border-dashed border-2 border-violet-500 bg-violet-50" },
  closed: { label: "Closed", icon: "⊘", cls: "border-slate-300 bg-slate-100 text-slate-500 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgba(0,0,0,0.04)_6px,rgba(0,0,0,0.04)_12px)]" },
};

const ROLE_BAR: Record<JobRole, string> = {
  Receptionist: "border-l-role-rec",
  Radiographer: "border-l-role-rad",
  Sonographer: "border-l-role-son",
};

export function ShiftCard({
  shift,
  isAdmin,
  onSelect,
  draggable,
  highlight,
}: {
  shift: CalendarShiftView;
  isAdmin: boolean;
  onSelect: (s: CalendarShiftView) => void;
  draggable?: boolean;
  highlight?: boolean;
}) {
  const look = STATUS_LOOK[shift.status] ?? STATUS_LOOK.filled;
  const who = shift.status === "filled" ? shift.staffName : look.label;
  const time = shift.start && shift.end ? `${shift.start}–${shift.end}` : shift.status === "filled" ? "No times" : "";
  return (
    <button
      type="button"
      disabled={!isAdmin}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-shift", JSON.stringify({ id: shift.id, role: shift.role }));
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onSelect(shift)}
      aria-label={`${shift.role}, ${who}, ${formatDate(shift.localDate)}${time ? `, ${time}` : ""}, ${look.label}${isAdmin ? ". Press to edit or move" : ""}`}
      className={`block w-full rounded-md border border-l-4 p-1.5 text-left text-xs ${ROLE_BAR[shift.role]} ${look.cls} ${
        isAdmin ? "cursor-grab hover:ring-2 hover:ring-brand-600/30" : "cursor-default"
      } ${highlight ? "ring-2 ring-brand-700" : ""}`}
    >
      <span className="flex items-center gap-1 font-medium text-slate-900">
        <span aria-hidden className="w-3 text-center font-bold">
          {look.icon}
        </span>
        <span className="truncate">{who}</span>
      </span>
      {(time || shift.note) && (
        <span className="mt-0.5 block text-[11px] text-slate-600">
          {time}
          {shift.note ? `${time ? " · " : ""}${shift.note}` : ""}
        </span>
      )}
    </button>
  );
}

/**
 * Week (or single day) grid: sites and roles down the side, days across.
 * Admins can drag a shift to another day or site (same role row). The edit
 * dialog offers the same move with the keyboard.
 */
export function WeekMatrix({
  calendar,
  dates,
  sites,
  roleFilter,
  personFilter,
  isAdmin,
  onSelectShift,
  onAddShift,
  onEditDay,
  onMoveShift,
  onFocusSite,
}: {
  calendar: RosterCalendarView;
  dates: string[];
  sites: RosterCalendarView["sites"];
  roleFilter: "all" | JobRole;
  personFilter: string;
  isAdmin: boolean;
  onSelectShift: (s: CalendarShiftView) => void;
  onAddShift: (siteId: string, date: string, role: JobRole) => void;
  onEditDay: (siteId: string, date: string) => void;
  onMoveShift: (shiftId: string, siteId: string, date: string) => void;
  onFocusSite: (siteId: string) => void;
}) {
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const planBy = new Map<string, Plan>(calendar.plans.map((p) => [`${p.siteId}_${p.localDate}`, p]));
  const roles = JOB_ROLES.filter((r) => roleFilter === "all" || r === roleFilter);
  const shiftsAt = (siteId: string, date: string, role: JobRole) =>
    calendar.shifts
      .filter((s) => s.siteId === siteId && s.localDate === date && s.role === role)
      .filter((s) => !personFilter || s.staffId === personFilter)
      .sort((a, b) => (a.start ?? "99").localeCompare(b.start ?? "99") || (a.staffName ?? "~").localeCompare(b.staffName ?? "~"));

  // Admins see every role row (so they can add). Others only see roles in use.
  const rowsFor = (siteId: string) =>
    roles.filter(
      (r) =>
        isAdmin ||
        roleFilter !== "all" ||
        calendar.shifts.some((s) => s.siteId === siteId && s.role === r) ||
        calendar.plans.some((p) => p.siteId === siteId && p.requirements.some((q) => q.role === r && q.count > 0)),
    );
  const visible = personFilter ? sites.filter((s) => calendar.shifts.some((x) => x.siteId === s.id && x.staffId === personFilter)) : sites;

  if (visible.length === 0) {
    return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No shifts match these filters.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full border-collapse text-left text-sm" style={{ minWidth: 180 + dates.length * 150 }}>
        <caption className="sr-only">
          Roster grid. Rows are sites and roles; columns are days.{isAdmin ? " Drag a shift to move it, or press it to edit." : ""}
        </caption>
        <thead className="bg-slate-50 text-slate-700">
          <tr>
            <th scope="col" className="sticky left-0 z-10 w-48 border-b border-r border-slate-200 bg-slate-50 px-3 py-2.5 font-semibold">
              Site · role
            </th>
            {dates.map((d) => (
              <th key={d} scope="col" className="min-w-36 border-b border-r border-slate-200 px-2.5 py-2.5 font-semibold last:border-r-0">
                <div>{DAY_SHORT[dayOfWeek(d)]}</div>
                <div className="text-xs font-normal text-slate-500">{formatDate(d)}</div>
              </th>
            ))}
          </tr>
        </thead>
        {visible.map((site) => {
          const rows = rowsFor(site.id);
          return (
            <tbody key={site.id} className="border-t-2 border-slate-300">
              <tr className="bg-brand-50/60">
                <th scope="rowgroup" className="sticky left-0 z-10 border-r border-slate-200 bg-brand-50 px-3 py-1.5 text-left font-semibold text-brand-900">
                  {site.name}
                  <button type="button" onClick={() => onFocusSite(site.id)} className="ml-2 text-xs font-normal text-brand-700 underline">
                    Timeline
                  </button>
                </th>
                {dates.map((d) => {
                  const plan = planBy.get(`${site.id}_${d}`);
                  const label = PLAN_DAY_STATUS_LABELS[plan?.dayStatus ?? (plan?.working ? "working" : "closed")];
                  const hours = plan?.working && plan.open && plan.close ? ` ${plan.open}–${plan.close}` : "";
                  return (
                    <td key={d} className="border-r border-slate-200 px-2 py-1 text-[11px] last:border-r-0">
                      {isAdmin ? (
                        <button type="button" onClick={() => onEditDay(site.id, d)} className="text-slate-700 underline-offset-2 hover:underline">
                          {plan?.working ? "●" : "○"} {label}
                          {hours} <span aria-hidden>✎</span>
                        </button>
                      ) : (
                        <span className="text-slate-600">
                          {plan?.working ? "●" : "○"} {label}
                          {hours}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={dates.length + 1} className="px-3 py-2 text-xs text-slate-500">
                    No positions this week.
                  </td>
                </tr>
              )}
              {rows.map((role) => (
                <tr key={role} className="align-top">
                  <th scope="row" className="sticky left-0 z-10 border-r border-t border-slate-200 bg-white px-3 py-2 text-left font-normal">
                    <RoleTag role={role} full />
                  </th>
                  {dates.map((d) => {
                    const cellKey = `${site.id}_${d}_${role}`;
                    const list = shiftsAt(site.id, d, role);
                    const need = planBy.get(`${site.id}_${d}`)?.requirements.find((r) => r.role === role)?.count ?? 0;
                    const filled = list.filter((s) => s.status === "filled").length;
                    return (
                      <td
                        key={d}
                        onDragOver={(e) => {
                          if (!isAdmin || !e.dataTransfer.types.includes("text/x-shift")) return;
                          e.preventDefault();
                          setDropTarget(cellKey);
                        }}
                        onDragLeave={() => setDropTarget((t) => (t === cellKey ? null : t))}
                        onDrop={(e) => {
                          setDropTarget(null);
                          const raw = e.dataTransfer.getData("text/x-shift");
                          if (!raw) return;
                          e.preventDefault();
                          const { id, role: from } = JSON.parse(raw) as { id: string; role: JobRole };
                          if (from !== role) {
                            alert(`That is a ${from} shift. Drop it in a ${from} row, or change the role in the edit form.`);
                            return;
                          }
                          onMoveShift(id, site.id, d);
                        }}
                        className={`border-r border-t border-slate-200 p-1.5 last:border-r-0 ${
                          dropTarget === cellKey ? "bg-brand-50 outline-2 outline-dashed outline-brand-600" : ""
                        }`}
                      >
                        {need > 0 && (
                          <div className={`mb-1 text-[10px] font-semibold ${filled >= need ? "text-emerald-800" : "text-amber-900"}`}>
                            {filled >= need ? "✓" : "!"} {filled}/{need} filled
                          </div>
                        )}
                        <div className="space-y-1">
                          {list.map((s) => (
                            <ShiftCard key={s.id} shift={s} isAdmin={isAdmin} onSelect={onSelectShift} draggable={isAdmin} />
                          ))}
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => onAddShift(site.id, d, role)}
                            className="mt-1 w-full rounded border border-transparent px-1 text-left text-[11px] text-slate-500 hover:border-slate-200 hover:text-brand-700"
                            aria-label={`Add ${role} shift at ${site.name} on ${formatDate(d)}`}
                          >
                            + add
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
