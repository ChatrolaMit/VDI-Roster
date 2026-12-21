import Link from "next/link";
import { Suspense } from "react";
import { Badge, EmptyState, Loading, PageHeader } from "@/components/ui";
import { UserError } from "@/lib/errors";
import { guard } from "@/lib/page-guard";
import { compareVersions, type VersionShift } from "@/lib/services/history";
import { requireActor } from "@/lib/session";
import { DAY_SHORT, dayOfWeek, formatDate } from "@/lib/time";

export const metadata = { title: "Compare rosters" };

export default function ComparePage(props: PageProps<"/rosters/compare">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
  );
}

const describe = (s: VersionShift | null) =>
  s
    ? `${s.status === "filled" ? s.staffName : s.status} · ${s.startLocal && s.endLocal ? `${s.startLocal}–${s.endLocal}` : "no times"}${s.note ? ` · “${s.note}”` : ""}`
    : "—";

async function Content({ searchParams }: Pick<PageProps<"/rosters/compare">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const a = typeof sp.a === "string" ? sp.a : "";
  const b = typeof sp.b === "string" ? sp.b : "";
  const res = await guard(async () => {
    if (!a || !b) throw new UserError("Choose two versions.");
    // Always show older → newer.
    return compareVersions(actor, a, b).then(async (r) =>
      r.a.publishedAt > r.b.publishedAt ? compareVersions(actor, b, a) : r,
    );
  });
  const KIND = {
    added: { tone: "ok", label: "Added" },
    removed: { tone: "bad", label: "Removed" },
    changed: { tone: "warn", label: "Changed" },
  } as const;

  return (
    <>
      <PageHeader
        title="Compare roster versions"
        intro={
          <>
            From <Link className="underline" href={`/rosters/${res.a.id}`}>{res.a.name} v{res.a.version}</Link> to{" "}
            <Link className="underline" href={`/rosters/${res.b.id}`}>{res.b.name} v{res.b.version}</Link>
            {res.a.rosterId !== res.b.rosterId && " (different weeks: matched by weekday, site and role)"}
          </>
        }
      />
      {res.changes.length === 0 ? (
        <EmptyState>No differences.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[820px] text-left text-sm">
            <caption className="sr-only">{res.changes.length} differences</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-3 py-2 font-semibold">Change</th>
                <th className="px-3 py-2 font-semibold">Day</th>
                <th className="px-3 py-2 font-semibold">Site · role</th>
                <th className="px-3 py-2 font-semibold">Before</th>
                <th className="px-3 py-2 font-semibold">After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {res.changes.map((c, i) => {
                const s = (c.after ?? c.before)!;
                return (
                  <tr key={i}>
                    <td className="px-3 py-2">
                      <Badge tone={KIND[c.kind].tone}>{KIND[c.kind].label}</Badge>
                      {c.fields.length > 0 && <div className="mt-1 text-xs text-slate-600">{c.fields.join(", ")}</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {DAY_SHORT[dayOfWeek(s.localDate)]} {formatDate(s.localDate)}
                    </td>
                    <td className="px-3 py-2">
                      {s.siteName} · {s.role}
                    </td>
                    <td className="px-3 py-2">{c.before ? <span className={c.kind === "removed" ? "line-through" : ""}>{describe(c.before)}</span> : "—"}</td>
                    <td className="px-3 py-2 font-medium">{describe(c.after)}</td>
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
