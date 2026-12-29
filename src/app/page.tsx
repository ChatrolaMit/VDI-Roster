import Link from "next/link";
import { Suspense } from "react";
import { Badge, ButtonLink, Card, Loading, PageHeader } from "@/components/ui";
import { connectDb } from "@/lib/db";
import { Roster, Shift, Site, Staff } from "@/lib/models";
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

async function Home() {
  const actor = await requireActor();
  if (!isAdmin(actor)) {
    return (
      <>
        <PageHeader title={`Hello, ${actor.name}`} />
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="space-y-3">
            <h2 className="text-lg font-semibold">My profile</h2>
            <p className="text-sm text-slate-600">
              View your details, usual hours, upcoming shifts, and update your profile photo.
            </p>
            <ButtonLink href="/profile">Open my profile</ButtonLink>
          </Card>
          <Card className="space-y-3">
            <h2 className="text-lg font-semibold">Weekly availability</h2>
            <p className="text-sm text-slate-600">
              Let the roster coordinator know which days and hours you can work next week.
            </p>
            <ButtonLink kind="secondary" href="/availability">Set my availability</ButtonLink>
          </Card>
          <Card className="space-y-3">
            <h2 className="text-lg font-semibold">My schedule</h2>
            <p className="text-sm text-slate-600">
              View your published shifts and clinic times on the roster calendar.
            </p>
            <ButtonLink kind="secondary" href="/roster">
              Open my schedule
            </ButtonLink>
          </Card>
        </div>
      </>
    );
  }

  await connectDb();
  const [staffCount, siteCount, rosters, shiftCount] = await Promise.all([
    Staff.countDocuments({ active: true }),
    Site.countDocuments({ active: true, kind: "clinic" }),
    Roster.find({}).sort({ startDate: 1 }).lean(),
    Shift.countDocuments({}),
  ]);

  return (
    <>
      <PageHeader
        title="Overview"
        intro="Plan weekly site requirements, collect staff availability, and build or adjust the roster calendar."
        actions={<ButtonLink href="/roster">Open roster calendar</ButtonLink>}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="text-lg font-semibold">Staff</h2>
          <p className="mt-2 text-3xl font-semibold text-brand-800">{staffCount}</p>
          <p className="text-sm text-slate-600">active people</p>
          <ButtonLink kind="secondary" href="/staff" className="mt-4 w-full">
            Manage staff
          </ButtonLink>
        </Card>
        <Card>
          <h2 className="text-lg font-semibold">Sites</h2>
          <p className="mt-2 text-3xl font-semibold text-brand-800">{siteCount}</p>
          <p className="text-sm text-slate-600">active clinics</p>
          <ButtonLink kind="secondary" href="/sites" className="mt-4 w-full">
            Manage sites
          </ButtonLink>
        </Card>
        <Card className="md:col-span-2">
          <h2 className="text-lg font-semibold">Rosters</h2>
          {rosters.length === 0 ? (
            <p className="mt-2 text-slate-600">No rosters yet. Open a week on Roster to get started.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100">
              {rosters.map((r) => (
                <li key={String(r._id)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <Link href={`/roster?rosterId=${String(r._id)}`} className="font-semibold text-brand-700 underline-offset-2 hover:underline">
                      {r.name}
                    </Link>{" "}
                    <span className="text-sm text-slate-600">
                      starts {formatDate(r.startDate)} · {r.weeks === 2 ? "fortnightly" : "weekly"}
                    </span>
                  </span>
                  <Badge tone={r.status === "published" ? "ok" : "muted"}>{r.status === "draft" ? "Draft" : r.status}</Badge>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-sm text-slate-600">{shiftCount} positions in total.</p>
        </Card>
      </div>
    </>
  );
}
