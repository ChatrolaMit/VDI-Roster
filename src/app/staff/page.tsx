import Link from "next/link";
import { Suspense } from "react";
import { StaffAvatar } from "@/components/StaffAvatar";
import { Alert, Badge, Button, ButtonLink, EmptyState, Loading, PageHeader, RoleTag, inputCls } from "@/components/ui";
import { EMPLOYMENT_LABELS, type EmploymentType } from "@/lib/constants";
import { isAdmin, type StaffFullView } from "@/lib/permissions";
import { listStaff } from "@/lib/services/staff";
import { guard } from "@/lib/page-guard";
import { requireActor } from "@/lib/session";
import { addDays, formatDate, todayInMelbourne } from "@/lib/time";

export const metadata = { title: "Staff" };

export default function StaffPage(props: PageProps<"/staff">) {
  return (
    <Suspense fallback={<Loading />}>
      <StaffList searchParams={props.searchParams} />
    </Suspense>
  );
}

function RegistrationBadge({ expiry }: { expiry: string | null }) {
  if (!expiry) return <span className="text-slate-400">Not set</span>;
  const today = todayInMelbourne();
  if (expiry < today) return <Badge tone="bad">Expired {formatDate(expiry)}</Badge>;
  if (expiry <= addDays(today, 60)) return <Badge tone="warn">Expires {formatDate(expiry)}</Badge>;
  return <span>{formatDate(expiry)}</span>;
}

async function StaffList({ searchParams }: Pick<PageProps<"/staff">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const inactive = sp.inactive === "1";
  const staff = await guard(() => listStaff(actor, { q, includeInactive: inactive }));
  const admin = isAdmin(actor);

  return (
    <>
      <PageHeader
        title={admin ? "Staff" : "Staff at my sites"}
        intro={admin ? `${staff.length} ${inactive ? "people" : "active people"}` : "Names and roles of people who work at the sites you manage."}
        actions={
          admin && (
            <>
              <ButtonLink href="/staff/onboarding">Onboard new staff</ButtonLink>
              <ButtonLink kind="secondary" href="/staff/new">Add person</ButtonLink>
              <ButtonLink kind="secondary" href="/staff/import">
                Import CSV
              </ButtonLink>
            </>
          )
        }
      />
      {sp.saved === "1" && (
        <div className="mb-4">
          <Alert tone="ok">Saved.</Alert>
        </div>
      )}
      <form className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <label className="min-w-60 flex-1">
          <span className="text-sm font-medium">Search</span>
          <input name="q" defaultValue={q} placeholder={admin ? "Name, email or phone" : "Name"} className={inputCls} />
        </label>
        {admin && (
          <label className="flex items-center gap-2 pb-2">
            <input type="checkbox" name="inactive" value="1" defaultChecked={inactive} className="h-5 w-5" />
            Include inactive
          </label>
        )}
        <Button kind="secondary">Search</Button>
      </form>

      {staff.length === 0 ? (
        <EmptyState>No one matches.</EmptyState>
      ) : admin ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-4 py-3 font-semibold">Name</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Contact</th>
                <th className="px-4 py-3 font-semibold">Employment</th>
                <th className="px-4 py-3 font-semibold">Registration</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(staff as StaffFullView[]).map((s) => (
                <tr key={s.id} className={s.active ? "" : "bg-slate-50 text-slate-500"}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <StaffAvatar name={s.name} image={s.image} size="sm" />
                      <div>
                        <Link href={`/staff/${s.id}`} className="font-medium text-brand-700 underline-offset-2 hover:underline">
                          {s.name}
                        </Link>
                        {s.access !== "staff" && (
                          <span className="ml-2">
                            <Badge tone="info">{s.access === "admin" ? "Admin" : "Site manager"}</Badge>
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="space-x-1 px-4 py-3">
                    {s.roles.map((r) => (
                      <RoleTag key={r} role={r} full />
                    ))}
                  </td>
                  <td className="px-4 py-3">
                    <div>{s.email}</div>
                    <div className="text-slate-600">{s.phone || "—"}</div>
                    {s.placeholderContact && <Badge tone="warn">Made-up details</Badge>}
                  </td>
                  <td className="px-4 py-3">{s.employmentType ? EMPLOYMENT_LABELS[s.employmentType as EmploymentType] : "—"}</td>
                  <td className="px-4 py-3">
                    {s.roles.every((r) => r === "Receptionist") && !s.registrationExpiry ? (
                      <span className="text-slate-400">Not needed</span>
                    ) : (
                      <RegistrationBadge expiry={s.registrationExpiry} />
                    )}
                  </td>
                  <td className="px-4 py-3">{s.active ? <Badge tone="ok">Active</Badge> : <Badge tone="muted">Inactive</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {staff.map((s) => (
            <li key={s.id} className="flex items-center justify-between px-4 py-3">
              <span className="flex items-center gap-3 font-medium">
                <StaffAvatar name={s.name} image={s.image} size="sm" />
                {s.name}
              </span>
              <span className="space-x-1">
                {s.roles.map((r) => (
                  <RoleTag key={r} role={r} full />
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
