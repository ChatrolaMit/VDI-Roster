import Link from "next/link";
import { Suspense } from "react";
import { Alert, Badge, ButtonLink, Card, EmptyState, Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { isAdmin } from "@/lib/permissions";
import { listSites, type SiteView } from "@/lib/services/sites";
import { requireActor } from "@/lib/session";
import { DAY_SHORT, formatTime, type DayNumber } from "@/lib/time";
import { PlaceholderActions } from "./PlaceholderActions";

export const metadata = { title: "Sites" };

export default function SitesPage(props: PageProps<"/sites">) {
  return (
    <Suspense fallback={<Loading />}>
      <Sites searchParams={props.searchParams} />
    </Suspense>
  );
}

/** "Mon–Fri 8:30 am – 5:30 pm" style summary, grouping identical days. */
function hoursSummary(site: SiteView) {
  const rows: { days: DayNumber[]; text: string }[] = [];
  for (let d = 1 as DayNumber; d <= 7; d = (d + 1) as DayNumber) {
    const h = site.hours.find((x) => x.day === d);
    const text = h ? `${formatTime(h.open)} – ${formatTime(h.close)}` : "Closed";
    const last = rows.at(-1);
    if (last && last.text === text && last.days.at(-1) === d - 1) last.days.push(d);
    else rows.push({ days: [d], text });
    if (d === 7) break;
  }
  return rows.map((r) => ({
    label: r.days.length > 1 ? `${DAY_SHORT[r.days[0]]}–${DAY_SHORT[r.days.at(-1)!]}` : DAY_SHORT[r.days[0]],
    text: r.text,
  }));
}

async function Sites({ searchParams }: Pick<PageProps<"/sites">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const admin = isAdmin(actor);
  const sites = await guard(() => listSites(actor, { includeInactive: admin }));
  const clinics = sites.filter((s) => s.kind === "clinic");
  const placeholders = sites.filter((s) => s.kind === "placeholder");

  return (
    <>
      <PageHeader
        title="Sites"
        intro={admin ? "Opening hours and staffing needs for each clinic. Add new clinics at any time." : "Clinic addresses and opening hours."}
        actions={admin && <ButtonLink href="/sites/new">Add site</ButtonLink>}
      />
      {sp.saved === "1" && (
        <div className="mb-4">
          <Alert tone="ok">Saved.</Alert>
        </div>
      )}
      {clinics.length === 0 && <EmptyState>No sites yet.</EmptyState>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {clinics.map((s) => (
          <Card
            key={s.id}
            className={`flex flex-col justify-between transition-shadow hover:shadow-md ${s.active ? "" : "opacity-70"}`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-lg font-bold tracking-tight text-brand-900">{s.name}</h2>
                <div className="flex flex-wrap gap-1">
                  {!s.active && <Badge tone="muted">Inactive</Badge>}
                  {s.hours.length === 0 && <Badge tone="warn">No hours set</Badge>}
                </div>
              </div>
              <p className="mt-1 flex items-start gap-1.5 text-sm text-slate-600">
                <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 21s-7-5.5-7-11a7 7 0 1 1 14 0c0 5.5-7 11-7 11z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
                <span>{s.address || <em className="text-slate-400">No address yet</em>}</span>
              </p>
              <dl className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-1 text-sm tabular-nums">
                {hoursSummary(s).map((r) => (
                  <div key={r.label} className="flex items-center justify-between gap-4 py-1.5">
                    <dt className="font-medium text-slate-700">{r.label}</dt>
                    <dd className={r.text === "Closed" ? "text-slate-400" : "font-medium text-slate-900"}>{r.text}</dd>
                  </div>
                ))}
              </dl>
              {admin && s.requirements.length > 0 && (
                <p className="mt-3 text-xs font-medium text-slate-500">
                  Staffing requirements set for {new Set(s.requirements.map((r) => r.day)).size} day(s).
                </p>
              )}
            </div>
            {admin && (
              <div className="mt-4 border-t border-slate-100 pt-3">
                <Link
                  href={`/sites/${s.id}`}
                  className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:text-brand-900 hover:underline underline-offset-2"
                >
                  Edit {s.name}
                  <span aria-hidden>→</span>
                </Link>
              </div>
            )}
          </Card>
        ))}
      </div>

      {admin && placeholders.length > 0 && (
        <section className="mt-10">
          <h2 className="text-xl font-semibold text-brand-900">Placeholder reception locations</h2>
          <p className="mb-4 text-slate-600">
            These came from the roster file. Rename each one to a real site, merge it into an existing site, or delete it.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {placeholders.map((p) => (
              <Card key={p.id}>
                <h3 className="mb-3 font-semibold">{p.name}</h3>
                <PlaceholderActions id={p.id} name={p.name} clinics={clinics.map((c) => ({ id: c.id, name: c.name }))} />
              </Card>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
