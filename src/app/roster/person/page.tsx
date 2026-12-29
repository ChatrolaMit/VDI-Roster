import Link from "next/link";
import { Suspense } from "react";
import { Badge, ButtonLink, EmptyState, Loading, PageHeader, RoleTag, inputCls } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { isAdmin } from "@/lib/permissions";
import { listShiftsInRange } from "@/lib/services/calendar";
import { staffOptions } from "@/lib/services/staff";
import { requireActor } from "@/lib/session";
import { DAY_SHORT, addDays, dayOfWeek, formatDate, isIsoDate, minutesBetween, mondayOf, shiftInstants, todayInMelbourne } from "@/lib/time";
import { RangeFilters } from "../RangeFilters";

export const metadata = { title: "Roster by person" };

export default function PersonPage(props: PageProps<"/roster/person">) {
  return (
    <>
      <PageHeader title="Roster – by person" intro="One person's shifts over four weeks." actions={<ButtonLink kind="secondary" href="/roster">Week view</ButtonLink>} />
      <Suspense fallback={<Loading />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const hours = (s: { localDate: string; start: string | null; end: string | null }) =>
  s.start && s.end ? minutesBetween(shiftInstants(s.localDate, s.start, s.end).start, shiftInstants(s.localDate, s.start, s.end).end) / 60 : 0;

async function Content({ searchParams }: Pick<PageProps<"/roster/person">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const admin = isAdmin(actor);
  const people = admin ? await guard(() => staffOptions(actor)) : [];
  const staffId = admin ? str(sp.staffId) : (actor.staffId ?? "");
  const from = mondayOf(isIsoDate(str(sp.from)) ? str(sp.from) : todayInMelbourne());
  const to = addDays(from, 27);
  const shifts = staffId ? await guard(() => listShiftsInRange(actor, from, to, { staffId })) : [];
  const name = admin ? people.find((p) => p.id === staffId)?.name : actor.name;
  const weeks = [0, 1, 2, 3].map((w) => addDays(from, w * 7));

  return (
    <>
      <RangeFilters people={people} sites={[]} staffId={staffId} showPerson={admin}>
        <label>
          <span className="text-sm font-medium">Starting week</span>
          <input type="date" name="from" defaultValue={from} className={inputCls} />
        </label>
      </RangeFilters>
      {!staffId ? (
        <EmptyState>Choose a person.</EmptyState>
      ) : (
        <>
          <h2 className="mb-3 text-lg font-semibold">
            {name} · {formatDate(from)} – {formatDate(to)}
          </h2>
          <div className="space-y-4">
            {weeks.map((w) => {
              const list = shifts.filter((s) => mondayOf(s.localDate) === w);
              const total = list.filter((s) => s.status === "filled").reduce((h, s) => h + hours(s), 0);
              const daysWorked = new Set(list.filter((s) => s.status === "filled").map((s) => s.localDate)).size;
              return (
                <section key={w} className="rounded-xl border border-slate-200 bg-white shadow-sm" aria-label={`Week of ${formatDate(w)}`}>
                  <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-2">
                    <h3 className="font-semibold">
                      <Link href={`/roster?week=${w}`} className="text-brand-700 underline-offset-2 hover:underline">
                        Week of {formatDate(w)}
                      </Link>
                    </h3>
                    <span className="text-sm text-slate-600">
                      {daysWorked} day(s) · {total.toFixed(1)} h
                    </span>
                    {daysWorked > 5 && <Badge tone="warn">More than 5 days</Badge>}
                  </header>
                  {list.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-slate-500">No shifts.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {list.map((s) => (
                        <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                          <span className="w-28 font-medium">
                            {DAY_SHORT[dayOfWeek(s.localDate)]} {formatDate(s.localDate)}
                          </span>
                          <span className="w-28">{s.start && s.end ? `${s.start}–${s.end}` : "No times"}</span>
                          <span className="min-w-40 flex-1">{s.siteName}</span>
                          <RoleTag role={s.role} full />
                          {s.rosterStatus !== "published" && <Badge tone="info">Draft</Badge>}
                          {s.note && <span className="text-slate-600">{s.note}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
