import Link from "next/link";
import { Suspense } from "react";
import { Alert, Badge, Button, EmptyState, Loading, PageHeader, inputCls } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { listVersions } from "@/lib/services/history";
import { listSites } from "@/lib/services/sites";
import { staffOptions } from "@/lib/services/staff";
import { requireActor } from "@/lib/session";
import { formatDate, parseAnyDate, utcToMelbourne } from "@/lib/time";

export const metadata = { title: "Previous rosters" };

export default function PreviousRostersPage(props: PageProps<"/rosters">) {
  return (
    <>
      <PageHeader
        title="Previous rosters"
        intro="Every published roster is kept here as a read-only version. Search, compare, export, or copy one into a new draft."
      />
      <Suspense fallback={<Loading />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

async function Content({ searchParams }: Pick<PageProps<"/rosters">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const dateText = str(sp.date).trim();
  const staffId = str(sp.staffId);
  const siteId = str(sp.siteId);
  let date: string | undefined;
  let dateError = "";
  if (dateText) {
    try {
      date = parseAnyDate(dateText);
    } catch {
      dateError = "Enter the date as DD/MM/YYYY.";
    }
  }
  const [versions, people, sites] = await Promise.all([
    guard(() => listVersions(actor, { date, staffId: staffId || undefined, siteId: siteId || undefined })),
    guard(() => staffOptions(actor)),
    guard(() => listSites(actor, { includeInactive: true })),
  ]);
  const searching = Boolean(date || staffId || siteId);

  return (
    <>
      <form className="mb-4 flex flex-wrap items-end gap-3" role="search" aria-label="Search previous rosters">
        <label className="w-44">
          <span className="text-sm font-medium">Date worked</span>
          <input name="date" defaultValue={dateText} placeholder="DD/MM/YYYY" className={inputCls} aria-invalid={Boolean(dateError)} />
        </label>
        <label className="min-w-52">
          <span className="text-sm font-medium">Person</span>
          <select name="staffId" defaultValue={staffId} className={inputCls}>
            <option value="">Anyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.active ? "" : " (inactive)"}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-52">
          <span className="text-sm font-medium">Site</span>
          <select name="siteId" defaultValue={siteId} className={inputCls}>
            <option value="">Any site</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.active ? "" : " (inactive)"}
              </option>
            ))}
          </select>
        </label>
        <Button kind="secondary">Search</Button>
        {searching && (
          <Link href="/rosters" className="pb-2 text-sm underline">
            Clear
          </Link>
        )}
      </form>
      {dateError && (
        <div className="mb-4">
          <Alert tone="bad">{dateError}</Alert>
        </div>
      )}

      {versions.length === 0 ? (
        <EmptyState>{searching ? "No published roster matches." : "Nothing has been published yet."}</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[760px] text-left text-sm">
            <caption className="sr-only">Published roster versions</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-4 py-3 font-semibold">Roster</th>
                <th className="px-4 py-3 font-semibold">Dates</th>
                <th className="px-4 py-3 font-semibold">Version</th>
                <th className="px-4 py-3 font-semibold">Published</th>
                <th className="px-4 py-3 font-semibold">Shifts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {versions.map((v) => {
                const at = utcToMelbourne(new Date(v.publishedAt));
                return (
                  <tr key={v.id}>
                    <td className="px-4 py-3">
                      <Link href={`/rosters/${v.id}`} className="font-medium text-brand-700 underline">
                        {v.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      {formatDate(v.startDate)} – {formatDate(v.endDate)}
                      {v.weeks === 2 && <span className="ml-1 text-slate-500">(fortnight)</span>}
                    </td>
                    <td className="px-4 py-3">
                      v{v.version} {v.isLatest ? <Badge tone="ok">Current</Badge> : <Badge tone="muted">Superseded</Badge>}
                    </td>
                    <td className="px-4 py-3">
                      {formatDate(at.date)} {at.time} · {v.publishedByName}
                    </td>
                    <td className="px-4 py-3">
                      {v.matchCount !== null ? `${v.matchCount} matching of ${v.shiftCount}` : v.shiftCount}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
