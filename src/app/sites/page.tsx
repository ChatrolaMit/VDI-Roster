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
          <Card key={s.id} className={s.active ? "" : "opacity-70"}>
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-lg font-semibold">{s.name}</h2>
              {!s.active && <Badge tone="muted">Inactive</Badge>}
              {s.hours.length === 0 && <Badge tone="warn">No hours set</Badge>}
            </div>
            <p className="text-sm text-slate-600">{s.address || <em>No address yet</em>}</p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {hoursSummary(s).map((r) => (
                <div key={r.label} className="contents">
                  <dt className="font-medium">{r.label}</dt>
                  <dd className={r.text === "Closed" ? "text-slate-500" : ""}>{r.text}</dd>
                </div>
              ))}
            </dl>
            {admin && s.requirements.length > 0 && (
              <p className="mt-3 text-sm text-slate-600">
                Needs set for {new Set(s.requirements.map((r) => r.day)).size} day(s).
              </p>
            )}
            {admin && (
              <Link href={`/sites/${s.id}`} className="mt-3 inline-block font-medium text-brand-700 underline">
                Edit {s.name}
              </Link>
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
