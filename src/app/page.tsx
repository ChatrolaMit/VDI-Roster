import Link from "next/link";
import { Suspense } from "react";
import { Badge, ButtonLink, Card, Loading, PageHeader } from "@/components/ui";
import { connectDb } from "@/lib/db";
import { Roster, Shift, Site, Staff, StaffOnboarding } from "@/lib/models";
import { isAdmin } from "@/lib/permissions";
import { requireActor } from "@/lib/session";
import { formatDate } from "@/lib/time";

export default function HomePage() {
  return (
    <Suspense fallback={<Loading />}>
      <Home />
    </Suspense>
  );
}

function StatCard({
  label,
  value,
  sub,
  tone,
  icon,
}: {
  label: string;
  value: number;
  sub: string;
  tone: "blue" | "teal" | "indigo" | "amber";
  icon: React.ReactNode;
}) {
  const iconCls = {
    blue: "bg-brand-50 text-brand-700 ring-brand-200/70",
    teal: "bg-teal-50 text-teal-700 ring-teal-200/70",
    indigo: "bg-indigo-50 text-indigo-700 ring-indigo-200/70",
    amber: "bg-amber-50 text-amber-700 ring-amber-200/70",
  }[tone];
  return (
    <Card className="flex items-start justify-between gap-3 p-5 sm:p-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <p className="mt-1.5 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">{value}</p>
        <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
      </div>
      <div aria-hidden className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 ring-inset ${iconCls}`}>
        {icon}
      </div>
    </Card>
  );
}

async function Home() {
  const actor = await requireActor();
  if (!isAdmin(actor)) {
    return (
      <>
        <PageHeader
          title={`Hello, ${actor.name}`}
          intro="Quick links to your shifts, weekly availability, and personal profile."
        />
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="flex flex-col justify-between gap-4 transition-shadow hover:shadow-md">
            <div className="space-y-2.5">
              <div aria-hidden className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-200/70">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
                  <circle cx="12" cy="8" r="4" />
                  <path strokeLinecap="round" d="M4 20a8 8 0 0 1 16 0" />
                </svg>
              </div>
              <h2 className="text-lg font-semibold text-slate-900">My profile</h2>
              <p className="text-sm leading-relaxed text-slate-600">
                View your details, onboarding status, usual hours, upcoming shifts, and update your photo.
              </p>
            </div>
            <ButtonLink href="/profile" className="w-full">Open my profile</ButtonLink>
          </Card>

          <Card className="flex flex-col justify-between gap-4 transition-shadow hover:shadow-md">
            <div className="space-y-2.5">
              <div aria-hidden className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
                  <rect x="3" y="4" width="18" height="17" rx="2" />
                  <path strokeLinecap="round" d="M8 2v4m8-4v4M3 10h18m-9 4l2 2 4-4" />
                </svg>
              </div>
              <h2 className="text-lg font-semibold text-slate-900">Weekly availability</h2>
              <p className="text-sm leading-relaxed text-slate-600">
                Let the roster coordinator know which days and hours you can work next week.
              </p>
            </div>
            <ButtonLink kind="secondary" href="/availability" className="w-full">Set my availability</ButtonLink>
          </Card>

          <Card className="flex flex-col justify-between gap-4 transition-shadow hover:shadow-md">
            <div className="space-y-2.5">
              <div aria-hidden className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/70">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
                  <rect x="3" y="4" width="18" height="17" rx="2" />
                  <path strokeLinecap="round" d="M8 2v4m8-4v4M3 10h18M8 14h2m4 0h2m-8 4h2" />
                </svg>
              </div>
              <h2 className="text-lg font-semibold text-slate-900">My schedule</h2>
              <p className="text-sm leading-relaxed text-slate-600">
                View your published shifts, clinic locations, and shift times on the calendar.
              </p>
            </div>
            <ButtonLink kind="secondary" href="/roster" className="w-full">Open my schedule</ButtonLink>
          </Card>
        </div>
      </>
    );
  }

  await connectDb();
  const [staffCount, siteCount, sitesNoHours, pendingOnboardings, rosters, shiftCount] = await Promise.all([
    Staff.countDocuments({ active: true }),
    Site.countDocuments({ active: true, kind: "clinic" }),
    Site.countDocuments({ active: true, kind: "clinic", hours: { $size: 0 } }),
    StaffOnboarding.countDocuments({ status: "pending" }),
    Roster.find({}).sort({ startDate: -1 }).lean(),
    Shift.countDocuments({}),
  ]);

  const rosterStatusTone = (status: string) =>
    status === "published" ? "ok" : status === "approved" ? "info" : status === "checked" ? "info" : "muted";

  const hasAttention = sitesNoHours > 0 || pendingOnboardings > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        intro="Plan weekly site requirements, collect staff availability, and publish clinic rosters."
        actions={
          <>
            <ButtonLink kind="secondary" href="/staff/onboarding">Onboard staff</ButtonLink>
            <ButtonLink href="/roster">Open roster calendar</ButtonLink>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active staff"
          value={staffCount}
          sub="People on roster"
          tone="blue"
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
              <circle cx="9" cy="8" r="3.5" />
              <path strokeLinecap="round" d="M2.5 19.5a6.5 6.5 0 0 1 13 0M16 7.5a3 3 0 0 1 0 5.5m3 6.5a5 5 0 0 0-2.5-4.3" />
            </svg>
          }
        />
        <StatCard
          label="Active clinics"
          value={siteCount}
          sub={sitesNoHours > 0 ? `${sitesNoHours} missing hours` : "All hours configured"}
          tone="teal"
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 21V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16m4 0V10a1 1 0 0 0-1-1h-3M2 21h20M8 8h4m-2-2v4m-2 5h4" />
            </svg>
          }
        />
        <StatCard
          label="Rosters"
          value={rosters.length}
          sub={`${rosters.filter((r) => r.status === "published").length} published`}
          tone="indigo"
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
              <rect x="3" y="4" width="18" height="17" rx="2" />
              <path strokeLinecap="round" d="M8 2v4m8-4v4M3 10h18" />
            </svg>
          }
        />
        <StatCard
          label="Positions"
          value={shiftCount}
          sub={pendingOnboardings > 0 ? `${pendingOnboardings} onboarding pending` : "Shifts across rosters"}
          tone="amber"
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5">
              <circle cx="12" cy="12" r="9" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 7v5l3 2" />
            </svg>
          }
        />
      </div>

      <div className={`grid gap-6 ${hasAttention ? "lg:grid-cols-3" : ""}`}>
        <Card className={hasAttention ? "lg:col-span-2" : ""}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Rosters</h2>
              <p className="text-xs text-slate-500">Click any roster to open its weekly calendar and workflow.</p>
            </div>
            <ButtonLink kind="secondary" href="/rosters" className="min-h-8 px-3 py-1.5 text-xs">
              Previous versions
            </ButtonLink>
          </div>
          {rosters.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-600">
              No rosters yet. Open a week on the roster calendar to get started.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {rosters.map((r) => (
                <li
                  key={String(r._id)}
                  className="-mx-2 flex flex-wrap items-center justify-between gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/roster?rosterId=${String(r._id)}`}
                      className="font-semibold text-brand-700 hover:text-brand-900 hover:underline underline-offset-2"
                    >
                      {r.name}
                    </Link>
                    <div className="mt-0.5 text-xs text-slate-500">
                      Starts {formatDate(r.startDate)} · {r.weeks === 2 ? "Fortnightly" : "Weekly"}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {r.hasUnpublishedChanges && <Badge tone="warn">Unpublished edits</Badge>}
                    <Badge tone={rosterStatusTone(r.status)}>
                      {r.status === "draft" ? "Draft" : r.status.charAt(0).toUpperCase() + r.status.slice(1)}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {hasAttention && (
          <Card className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Needs attention</h2>
              <p className="text-xs text-slate-500">Quick setup items to keep rosters accurate.</p>
            </div>
            <ul className="space-y-3 text-sm">
              {sitesNoHours > 0 && (
                <li className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3.5">
                  <div className="font-semibold text-amber-950">
                    {sitesNoHours} clinic{sitesNoHours === 1 ? "" : "s"} missing opening hours
                  </div>
                  <p className="mt-0.5 text-xs text-amber-900/80">
                    Add opening hours so new drafts and shift suggestions populate automatically.
                  </p>
                  <Link href="/sites" className="mt-2 inline-block text-xs font-semibold text-amber-950 underline underline-offset-2">
                    Open sites →
                  </Link>
                </li>
              )}
              {pendingOnboardings > 0 && (
                <li className="rounded-xl border border-brand-200/80 bg-brand-50/70 p-3.5">
                  <div className="font-semibold text-brand-900">
                    {pendingOnboardings} onboarding form{pendingOnboardings === 1 ? "" : "s"} pending
                  </div>
                  <p className="mt-0.5 text-xs text-brand-800/80">
                    Track invitations or update details manually on the onboarding page.
                  </p>
                  <Link href="/staff/onboarding" className="mt-2 inline-block text-xs font-semibold text-brand-800 underline underline-offset-2">
                    Open onboarding →
                  </Link>
                </li>
              )}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
