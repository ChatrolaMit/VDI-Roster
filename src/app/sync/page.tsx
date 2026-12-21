import Link from "next/link";
import { Suspense } from "react";
import { Alert, Badge, Card, EmptyState, Loading, PageHeader } from "@/components/ui";
import { emailMode } from "@/lib/mail";
import { guard } from "@/lib/page-guard";
import { getSyncOverview } from "@/lib/services/calendar-sync";
import { listRosterEmails, pendingEmailRosters } from "@/lib/services/notify";
import { requireActor } from "@/lib/session";
import { DAY_SHORT, dayOfWeek, formatDate, utcToMelbourne } from "@/lib/time";
import { checkGoogleAction, sendPendingEmailsAction, syncAllAction, syncOneAction, useWebsiteVersionAction } from "./actions";
import { ActionButton } from "./SyncButton";

export const metadata = { title: "Calendar & email" };

export default function SyncPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Content />
    </Suspense>
  );
}

const when = (iso: string) => {
  if (!iso) return "";
  const t = utcToMelbourne(new Date(iso));
  return `${formatDate(t.date)} ${t.time}`;
};

const remoteTime = (v: unknown) => (typeof v === "string" ? when(v) : "");

async function Content() {
  const actor = await requireActor();
  const [overview, emails, pendingEmails] = await Promise.all([
    guard(() => getSyncOverview(actor)),
    guard(() => listRosterEmails(actor, 50)),
    guard(() => pendingEmailRosters(actor)),
  ]);
  const mail = emailMode();
  const conflicts = overview.problems.filter((p) => p.status === "conflict");
  const failures = overview.problems.filter((p) => p.status === "failed");

  return (
    <>
      <PageHeader
        title="Calendar & email"
        intro="Google Calendar sync and staff emails. The website is the master copy: Google only ever shows published rosters."
        actions={
          <>
            <ActionButton label="Sync again" busyLabel="Syncing…" kind="primary" action={syncAllAction} />
            <ActionButton label="Check Google for changes" busyLabel="Checking…" action={checkGoogleAction} />
          </>
        }
      />

      <div className="mb-5 grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-2 font-semibold">Mode</h2>
          {overview.testMode ? (
            <Alert tone="warn">
              <strong>TEST MODE is on.</strong> Events go to the test calendar with no guests, and every email goes to{" "}
              {mail.testRecipient ? <strong>{mail.testRecipient}</strong> : "nobody (no TEST_MODE_EMAIL set, so emails are only logged)"}. Real staff
              are never contacted. To go live, follow docs/SETUP.md part 4.
            </Alert>
          ) : (
            <Alert tone="info">
              <strong>LIVE.</strong> Staff are invited to events in each site&apos;s calendar and emailed their shifts.
            </Alert>
          )}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">Connections</h2>
          <ul className="space-y-1 text-sm">
            <li>
              Google Calendar:{" "}
              {overview.ready ? <Badge tone="ok">Connected</Badge> : <Badge tone="bad">Not ready</Badge>}{" "}
              {overview.reason && <span className="text-slate-700">{overview.reason}</span>}
            </li>
            <li>
              Email:{" "}
              {mail.provider ? (
                <Badge tone="ok">{mail.provider === "gmail" ? "Company Gmail" : "Resend"}</Badge>
              ) : (
                <Badge tone="warn">No provider (emails are only logged)</Badge>
              )}
            </li>
          </ul>
        </Card>
      </div>

      {pendingEmails.length > 0 && (
        <Card className="mb-5">
          <h2 className="mb-2 font-semibold">Staff emails not finished</h2>
          <ul className="mb-3 list-disc pl-5 text-sm">
            {pendingEmails.map((r) => (
              <li key={r.id}>
                {r.name}: version {r.publishedVersion} (emails done up to version {r.notifiedVersion})
              </li>
            ))}
          </ul>
          <ActionButton label="Send them now" action={sendPendingEmailsAction} />
        </Card>
      )}

      <h2 className="mb-2 text-lg font-semibold">Published rosters</h2>
      {overview.rosters.length === 0 ? (
        <EmptyState>Nothing published yet. Drafts never go to Google.</EmptyState>
      ) : (
        <div className="mb-6 overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[820px] text-left text-sm">
            <caption className="sr-only">Sync status by roster</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-3 py-2 font-semibold">Roster</th>
                <th className="px-3 py-2 font-semibold">Events</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.rosters.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="px-3 py-2">
                    <Link className="font-medium text-brand-700 underline" href={`/roster?rosterId=${r.id}`}>
                      {r.name}
                    </Link>{" "}
                    <span className="text-slate-500">v{r.version}</span>
                  </td>
                  <td className="px-3 py-2">
                    {r.synced} of {r.wanted} in Google
                  </td>
                  <td className="space-x-1 px-3 py-2">
                    {r.waiting === 0 && r.failed === 0 && r.conflicts === 0 ? <Badge tone="ok">Up to date</Badge> : null}
                    {r.waiting > 0 && <Badge tone="info">{r.waiting} waiting</Badge>}
                    {r.failed > 0 && <Badge tone="bad">{r.failed} failed</Badge>}
                    {r.conflicts > 0 && <Badge tone="warn">{r.conflicts} conflict(s)</Badge>}
                  </td>
                  <td className="px-3 py-2">
                    <ActionButton label="Sync again" busyLabel="Syncing…" action={syncOneAction.bind(null, r.id)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {conflicts.length > 0 && (
        <section className="mb-6" aria-labelledby="conflicts">
          <h2 id="conflicts" className="mb-1 text-lg font-semibold">
            Changed directly in Google ({conflicts.length})
          </h2>
          <p className="mb-2 text-sm text-slate-600">
            Someone edited or deleted these events in Google Calendar. They are not overwritten until you decide. If the Google change is right, make
            the same change in the roster and publish; otherwise put the website version back.
          </p>
          <div className="space-y-2">
            {conflicts.map((p) => (
              <Card key={p.shiftId} className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
                <div>
                  <div className="text-xs font-semibold uppercase text-slate-500">Website</div>
                  {p.shift ? (
                    <div className="text-sm">
                      {DAY_SHORT[dayOfWeek(p.shift.localDate)]} {formatDate(p.shift.localDate)} {p.shift.start}–{p.shift.end}
                      <br />
                      {p.shift.staffName} · {p.shift.role} · {p.shift.siteName}
                    </div>
                  ) : (
                    <div className="text-sm">This shift has since been removed from the roster.</div>
                  )}
                </div>
                <div>
                  <div className="text-xs font-semibold uppercase text-slate-500">Google Calendar now</div>
                  {p.remote?.deleted ? (
                    <Badge tone="bad">Deleted in Google</Badge>
                  ) : (
                    <div className="text-sm">
                      {remoteTime(p.remote?.start)} – {remoteTime(p.remote?.end)}
                      <br />
                      {String(p.remote?.summary ?? "")}
                      {p.remote?.location ? (
                        <>
                          <br />
                          {String(p.remote.location)}
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-2">
                  <ActionButton label="Put website version back" action={useWebsiteVersionAction.bind(null, p.shiftId)} />
                  <Link className="text-sm underline" href={`/roster?rosterId=${p.rosterId}`}>
                    Edit in roster
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      {failures.length > 0 && (
        <section className="mb-6" aria-labelledby="failures">
          <h2 id="failures" className="mb-1 text-lg font-semibold">
            Failed, will retry ({failures.length})
          </h2>
          <ul className="space-y-1 text-sm">
            {failures.map((p) => (
              <li key={p.shiftId} className="rounded border border-slate-200 bg-white px-3 py-2">
                <Badge tone="bad">Failed</Badge>{" "}
                {p.shift ? `${formatDate(p.shift.localDate)} ${p.shift.staffName} at ${p.shift.siteName}` : "Removed shift"}: {p.error}{" "}
                <span className="text-slate-500">
                  (tried {p.attempts}×{p.nextAttemptAt ? `, next try after ${when(p.nextAttemptAt)}` : ""})
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <h2 className="mb-2 text-lg font-semibold">Email log</h2>
      {emails.length === 0 ? (
        <EmptyState>No emails yet.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[900px] text-left text-sm">
            <caption className="sr-only">Recent emails</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-3 py-2 font-semibold">When</th>
                <th className="px-3 py-2 font-semibold">For</th>
                <th className="px-3 py-2 font-semibold">Delivered to</th>
                <th className="px-3 py-2 font-semibold">Subject</th>
                <th className="px-3 py-2 font-semibold">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {emails.map((e) => (
                <tr key={e.id} className="align-top">
                  <td className="whitespace-nowrap px-3 py-2">{when(e.createdAt)}</td>
                  <td className="px-3 py-2">{e.intendedFor}</td>
                  <td className="px-3 py-2">
                    {e.to}
                    {e.testMode && (
                      <>
                        {" "}
                        <Badge tone="warn">Test</Badge>
                      </>
                    )}
                  </td>
                  <td className="px-3 py-2">{e.subject}</td>
                  <td className="px-3 py-2">
                    {e.status === "sent" ? (
                      <Badge tone="ok">Sent</Badge>
                    ) : e.status === "failed" ? (
                      <Badge tone="bad">Failed</Badge>
                    ) : (
                      <Badge tone="muted">Logged only</Badge>
                    )}
                    {e.attempts > 1 && <span className="ml-1 text-xs text-slate-500">({e.attempts} tries)</span>}
                    {e.error && <div className="mt-1 text-xs text-slate-600">{e.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
