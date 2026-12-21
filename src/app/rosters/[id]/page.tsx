import Link from "next/link";
import { Suspense } from "react";
import { Badge, Button, ButtonLink, Card, Loading, PageHeader, RoleTag, inputCls } from "@/components/ui";
import { SHIFT_STATUS_LABELS } from "@/lib/constants";
import { guard } from "@/lib/page-guard";
import { getVersion, listVersions } from "@/lib/services/history";
import { requireActor } from "@/lib/session";
import { DAY_SHORT, addDays, dayOfWeek, formatDate, mondayOf, todayInMelbourne, utcToMelbourne } from "@/lib/time";
import { CopyForm } from "../CopyForm";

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

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">Shifts in this version</caption>
          <thead className="bg-slate-50 text-slate-700">
            <tr>
              <th className="px-3 py-2 font-semibold">Date</th>
              <th className="px-3 py-2 font-semibold">Site</th>
              <th className="px-3 py-2 font-semibold">Role</th>
              <th className="px-3 py-2 font-semibold">Person</th>
              <th className="px-3 py-2 font-semibold">Time</th>
              <th className="px-3 py-2 font-semibold">Status</th>
              <th className="px-3 py-2 font-semibold">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {v.shifts.map((s, i) => (
              <tr key={i} className={i > 0 && v.shifts[i - 1].localDate !== s.localDate ? "border-t-2 border-slate-300" : ""}>
                <td className="whitespace-nowrap px-3 py-2">
                  {DAY_SHORT[dayOfWeek(s.localDate)]} {formatDate(s.localDate)}
                </td>
                <td className="px-3 py-2">{s.siteName}</td>
                <td className="px-3 py-2">
                  <RoleTag role={s.role} full />
                </td>
                <td className="px-3 py-2">{s.status === "filled" ? s.staffName : "—"}</td>
                <td className="whitespace-nowrap px-3 py-2">{s.startLocal && s.endLocal ? `${s.startLocal}–${s.endLocal}` : "—"}</td>
                <td className="px-3 py-2">
                  <Badge tone={s.status === "filled" ? "ok" : s.status === "closed" ? "muted" : "warn"}>
                    {SHIFT_STATUS_LABELS[s.status as keyof typeof SHIFT_STATUS_LABELS] ?? s.status}
                  </Badge>
                </td>
                <td className="px-3 py-2 text-slate-600">{s.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-sm">
        <Link href="/rosters" className="underline">
          Back to previous rosters
        </Link>
      </p>
    </>
  );
}
