import Link from "next/link";
import { Suspense } from "react";
import { Badge, ButtonLink, Loading, PageHeader, inputCls } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { isAdmin } from "@/lib/permissions";
import { listShiftsInRange } from "@/lib/services/calendar";
import { listSites } from "@/lib/services/sites";
import { staffOptions } from "@/lib/services/staff";
import { requireActor } from "@/lib/session";
import { DAY_SHORT, addDays, dayOfWeek, mondayOf, todayInMelbourne, type DayNumber } from "@/lib/time";
import { RangeFilters } from "../RangeFilters";

export const metadata = { title: "Roster month" };

export default function MonthPage(props: PageProps<"/roster/month">) {
  return (
    <>
      <PageHeader title="Roster – month" intro="A month at a glance. Choose a day to open that week." actions={<ButtonLink kind="secondary" href="/roster">Week view</ButtonLink>} />
      <Suspense fallback={<Loading />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

async function Content({ searchParams }: Pick<PageProps<"/roster/month">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const admin = isAdmin(actor);
  const month = /^\d{4}-\d{2}$/.test(str(sp.month)) ? str(sp.month) : todayInMelbourne().slice(0, 7);
  const staffId = admin ? str(sp.staffId) : "";
  const siteId = str(sp.siteId);
  const first = `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  const last = addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`, -1);
  const gridStart = mondayOf(first);
  const gridEnd = addDays(mondayOf(last), 6);

  const [shifts, sites, people] = await Promise.all([
    guard(() => listShiftsInRange(actor, gridStart, gridEnd, { staffId: staffId || undefined, siteId: siteId || undefined })),
    guard(() => listSites(actor)),
    admin ? guard(() => staffOptions(actor)) : Promise.resolve([]),
  ]);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const q = (mm: string) => `?month=${mm}${staffId ? `&staffId=${staffId}` : ""}${siteId ? `&siteId=${siteId}` : ""}`;
  const days: string[] = [];
  for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d);
  const detailed = Boolean(staffId || siteId || !admin);

  return (
    <>
      <RangeFilters people={people} sites={sites} staffId={staffId} siteId={siteId} showPerson={admin}>
        <label>
          <span className="text-sm font-medium">Month</span>
          <input type="month" name="month" defaultValue={month} className={inputCls} />
        </label>
      </RangeFilters>
      <div className="mb-3 flex items-center gap-3">
        <Link className="underline" href={`/roster/month${q(prev)}`}>
          ← Previous
        </Link>
        <h2 className="text-lg font-semibold">
          {MONTHS[m - 1]} {y}
        </h2>
        <Link className="underline" href={`/roster/month${q(next)}`}>
          Next →
        </Link>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
          <caption className="sr-only">Month calendar</caption>
          <thead className="bg-slate-50">
            <tr>
              {([1, 2, 3, 4, 5, 6, 7] as DayNumber[]).map((d) => (
                <th key={d} scope="col" className="border-b border-slate-200 px-2 py-2 text-left font-semibold">
                  {DAY_SHORT[d]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: days.length / 7 }, (_, w) => (
              <tr key={w} className="align-top">
                {days.slice(w * 7, w * 7 + 7).map((d) => {
                  const list = shifts.filter((s) => s.localDate === d);
                  const filled = list.filter((s) => s.status === "filled").length;
                  const open = list.filter((s) => s.status === "unfilled" || s.status === "unconfirmed").length;
                  const drafts = list.some((s) => s.rosterStatus !== "published");
                  const inMonth = d.slice(0, 7) === month;
                  return (
                    <td key={d} className={`h-28 border border-slate-200 p-1.5 ${inMonth ? "" : "bg-slate-50 text-slate-400"} ${dayOfWeek(d) === 7 ? "bg-slate-50/60" : ""}`}>
                      <Link href={`/roster?week=${d}`} className="font-semibold underline-offset-2 hover:underline" aria-label={`Open week of ${d}`}>
                        {Number(d.slice(8))}
                      </Link>
                      {list.length > 0 && !detailed && (
                        <div className="mt-1 space-y-0.5 text-xs">
                          <div>✓ {filled} filled</div>
                          {open > 0 && <div className="font-semibold text-amber-900">! {open} open</div>}
                          {drafts && <Badge tone="info">Draft</Badge>}
                        </div>
                      )}
                      {detailed && (
                        <ul className="mt-1 space-y-0.5 text-xs">
                          {list.slice(0, 6).map((s) => (
                            <li key={s.id} className="truncate">
                              {s.status === "filled" ? "✓" : s.status === "closed" ? "⊘" : "!"} {s.start ?? ""} {staffId || !admin ? s.siteName : (s.staffName ?? s.status)}
                            </li>
                          ))}
                          {list.length > 6 && <li className="text-slate-500">+{list.length - 6} more</li>}
                        </ul>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
