import Link from "next/link";
import { Suspense } from "react";
import { Badge, Button, ButtonLink, Card, Loading, PageHeader, inputCls } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { getVersion, listVersions } from "@/lib/services/history";
import { requireActor } from "@/lib/session";
import { addDays, formatDate, mondayOf, todayInMelbourne, utcToMelbourne } from "@/lib/time";
import { CopyForm } from "../CopyForm";
import { VersionCalendarView } from "./VersionCalendarView";

export const metadata = { title: "Published roster" };

export default function VersionPage(props: PageProps<"/rosters/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content params={props.params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<PageProps<"/rosters/[id]">, "params">) {
  const actor = await requireActor();
  const { id } = await params;
  const v = await guard(() => getVersion(actor, id));
  const others = (await guard(() => listVersions(actor))).filter((o) => o.id !== v.id);
  const at = utcToMelbourne(new Date(v.publishedAt));

  return (
    <>
      <PageHeader
        title={`${v.name} · version ${v.version}`}
        intro={
          <>
            {formatDate(v.startDate)} – {formatDate(v.endDate)} · published {formatDate(at.date)} {at.time} by {v.publishedByName}{" "}
            {v.isLatest ? <Badge tone="ok">Current</Badge> : <Badge tone="muted">Superseded</Badge>} <Badge tone="info">Read-only</Badge>
          </>
        }
        actions={
          <>
            <ButtonLink href={`/roster?rosterId=${v.rosterId}`}>
              Open in roster calendar
            </ButtonLink>
            <ButtonLink kind="secondary" href={`/api/rosters/versions/${v.id}/export?format=xlsx`} prefetch={false}>
              Export Excel
            </ButtonLink>
            <ButtonLink kind="secondary" href={`/api/rosters/versions/${v.id}/export?format=pdf`} prefetch={false}>
              Export PDF
            </ButtonLink>
            <ButtonLink kind="secondary" href="/rosters">
              All versions
            </ButtonLink>
          </>
        }
      />

      <div className="mb-5 grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">Copy into a new draft</h2>
          <CopyForm versionId={v.id} weeks={v.weeks} defaultStart={addDays(mondayOf(todayInMelbourne()), 14)} />
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">Compare with another version</h2>
          {others.length === 0 ? (
            <p className="text-sm text-slate-600">No other versions yet.</p>
          ) : (
            <form action="/rosters/compare" className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="b" value={v.id} />
              <label className="min-w-64 flex-1">
                <span className="text-sm font-medium">Compare against</span>
                <select name="a" className={inputCls} defaultValue={others.find((o) => o.rosterId === v.rosterId)?.id}>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} v{o.version} ({formatDate(o.startDate)})
                    </option>
                  ))}
                </select>
              </label>
              <Button kind="secondary">Compare</Button>
            </form>
          )}
        </Card>
      </div>

      {v.acknowledgedWarnings.length > 0 && (
        <Card className="mb-5">
          <h2 className="mb-2 font-semibold">Warnings acknowledged when published</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {v.acknowledgedWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Card>
      )}

      <VersionCalendarView version={v} />
      <p className="mt-3 text-sm">
        <Link href="/rosters" className="underline">
          Back to previous rosters
        </Link>
      </p>
    </>
  );
}
