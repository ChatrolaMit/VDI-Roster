import Link from "next/link";
import { Suspense } from "react";
import { StaffAvatar } from "@/components/StaffAvatar";
import { Alert, Badge, Button, ButtonLink, EmptyState, Loading, PageHeader, RoleTag, inputCls } from "@/components/ui";
import { EMPLOYMENT_LABELS, JOB_ROLES, type EmploymentType, type JobRole } from "@/lib/constants";
import { isAdmin, type StaffFullView } from "@/lib/permissions";
import { listStaff } from "@/lib/services/staff";
import { guard } from "@/lib/page-guard";
import { requireActor } from "@/lib/session";
import { addDays, formatDate, todayInMelbourne } from "@/lib/time";
import { RoleQuickEdit } from "./RoleQuickEdit";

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
  const rawRole = typeof sp.role === "string" ? sp.role : "";
  const selectedRole: JobRole | "" = (JOB_ROLES as readonly string[]).includes(rawRole) ? (rawRole as JobRole) : "";
  const allStaff = await guard(() => listStaff(actor, { q, includeInactive: inactive }));
  const staff = selectedRole ? allStaff.filter((s) => s.roles.includes(selectedRole)) : allStaff;
  const admin = isAdmin(actor);

  const countByRole = (role: JobRole) => allStaff.filter((s) => s.roles.includes(role)).length;
  const buildHref = (nextRole: string) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (inactive) params.set("inactive", "1");
    if (nextRole) params.set("role", nextRole);
    const qs = params.toString();
    return qs ? `/staff?${qs}` : "/staff";
  };

  return (
    <>
      <PageHeader
        title={admin ? "Staff" : "Staff at my sites"}
        intro={
          admin
            ? `${staff.length}${selectedRole ? ` ${selectedRole.toLowerCase()}` : ""} ${inactive ? "people" : "active people"}${selectedRole ? ` (of ${allStaff.length})` : ""}`
            : "Names and roles of people who work at the sites you manage."
        }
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
      <form
        className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
        role="search"
      >
        <label className="min-w-56 flex-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Search staff</span>
          <input
            name="q"
            defaultValue={q}
            placeholder={admin ? "Search by name, email, or phone…" : "Search by name…"}
            className={`${inputCls} mt-1`}
          />
        </label>
        <label className="w-44">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Role</span>
          <select name="role" defaultValue={selectedRole} className={`${inputCls} mt-1`}>
            <option value="">All roles</option>
            {JOB_ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        {admin && (
          <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-700 hover:bg-slate-100/80">
            <input type="checkbox" name="inactive" value="1" defaultChecked={inactive} className="h-4 w-4 accent-brand-700" />
            Include inactive
          </label>
        )}
        <Button kind="secondary">Filter</Button>
        {(q || selectedRole || inactive) && (
          <Link href="/staff" className="px-2 py-2.5 text-sm font-medium text-slate-500 hover:text-slate-800 hover:underline">
            Clear
          </Link>
        )}
      </form>

      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by role">
        <Link
          href={buildHref("")}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition-colors ${
            !selectedRole
              ? "bg-brand-700 text-white ring-brand-700"
              : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
          }`}
        >
          All roles
          <span className={`tabular-nums ${!selectedRole ? "text-brand-100" : "text-slate-400"}`}>{allStaff.length}</span>
        </Link>
        {JOB_ROLES.map((r) => {
          const active = selectedRole === r;
          return (
            <Link
              key={r}
              href={buildHref(r)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition-colors ${
                active
                  ? "bg-brand-700 text-white ring-brand-700"
                  : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
              }`}
            >
              {r}
              <span className={`tabular-nums ${active ? "text-brand-100" : "text-slate-400"}`}>{countByRole(r)}</span>
            </Link>
          );
        })}
      </div>

      {staff.length === 0 ? (
        <EmptyState>No one matches your search.</EmptyState>
      ) : admin ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/90 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Name</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Contact</th>
                <th className="px-4 py-3 font-semibold">Employment</th>
                <th className="px-4 py-3 font-semibold">Registration</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(staff as StaffFullView[]).map((s) => (
                <tr key={s.id} className={`transition-colors hover:bg-brand-50/35 ${s.active ? "" : "bg-slate-50/70 text-slate-500"}`}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <StaffAvatar name={s.name} image={s.image} size="sm" />
                      <div>
                        <Link href={`/staff/${s.id}`} className="font-semibold text-brand-700 underline-offset-2 hover:text-brand-900 hover:underline">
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
                  <td className="px-4 py-3">
                    <RoleQuickEdit key={s.roles.join(",")} staffId={s.id} staffName={s.name} initialRoles={s.roles} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-slate-800">{s.email}</div>
                    <div className="text-xs text-slate-500 tabular-nums">{s.phone || "—"}</div>
                    {s.placeholderContact && (
                      <div className="mt-1">
                        <Badge tone="warn">Placeholder contact</Badge>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {s.employmentType ? EMPLOYMENT_LABELS[s.employmentType as EmploymentType] : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3">
                    {s.roles.every((r) => r === "Receptionist") && !s.registrationExpiry ? (
                      <span className="text-slate-400">Not needed</span>
                    ) : (
                      <RegistrationBadge expiry={s.registrationExpiry} />
                    )}
                  </td>
                  <td className="px-4 py-3">{s.active ? <Badge tone="ok">Active</Badge> : <Badge tone="muted">Inactive</Badge>}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/staff/${s.id}`}
                      className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-800"
                    >
                      Edit
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          {staff.map((s) => (
            <li key={s.id} className="flex items-center justify-between px-4 py-3.5 transition-colors hover:bg-slate-50">
              <span className="flex items-center gap-3 font-medium text-slate-900">
                <StaffAvatar name={s.name} image={s.image} size="sm" />
                {s.name}
              </span>
              <span className="flex flex-wrap gap-1">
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
