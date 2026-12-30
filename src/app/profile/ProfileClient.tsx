"use client";

import { useState, useTransition } from "react";
import { OnboardingSummaryCard } from "@/components/OnboardingSummaryCard";
import { StaffAvatar } from "@/components/StaffAvatar";
import { StaffImageField } from "@/components/StaffImageField";
import { Alert, Badge, ButtonLink, Card, RoleTag } from "@/components/ui";
import { ACCESS_LABELS, EMPLOYMENT_LABELS, type EmploymentType } from "@/lib/constants";
import type { OwnProfileView } from "@/lib/services/profile";
import { addDays, dayOfWeek, formatDate, todayInMelbourne } from "@/lib/time";
import { updateOwnProfileImageAction, type ProfileImageActionState } from "./actions";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function RegistrationBadge({ expiry }: { expiry: string | null }) {
  if (!expiry) return <span className="text-slate-400">Not set</span>;
  const today = todayInMelbourne();
  if (expiry < today) return <Badge tone="bad">Expired {formatDate(expiry)}</Badge>;
  if (expiry <= addDays(today, 60)) return <Badge tone="warn">Expires {formatDate(expiry)}</Badge>;
  return <span>{formatDate(expiry)}</span>;
}

export function ProfileClient({ initial }: { initial: OwnProfileView }) {
  const [image, setImage] = useState(initial.image);
  const [status, setStatus] = useState<ProfileImageActionState | null>(null);
  const [pending, start] = useTransition();

  const handleImageChange = (nextImage: string) => {
    const previous = image;
    setImage(nextImage);
    setStatus(null);
    start(async () => {
      const res = await updateOwnProfileImageAction(nextImage);
      if (res.error) {
        setImage(previous);
        setStatus({ error: res.error });
      } else {
        setImage(res.image ?? "");
        setStatus({ ok: res.ok });
      }
    });
  };

  const usualByDay = new Map(initial.usualDays.map((u) => [u.day, u]));

  return (
    <div className="space-y-6">
      {status?.error && <Alert tone="bad">{status.error}</Alert>}
      {status?.ok && <Alert tone="ok">{status.ok}</Alert>}

      <Card className="overflow-hidden p-0 sm:p-0">
        <div className="h-16 bg-gradient-to-r from-brand-900 via-brand-800 to-[#0d739b]" />
        <div className="flex flex-col gap-5 px-5 pb-6 sm:flex-row sm:items-end sm:justify-between sm:px-6">
          <div className="-mt-10 flex flex-wrap items-end gap-4">
            <div className="rounded-full bg-white p-1 shadow-md ring-1 ring-slate-200">
              <StaffAvatar name={initial.name} image={image} size="xl" />
            </div>
            <div className="space-y-1 pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold tracking-tight text-brand-900">{initial.name}</h2>
                <Badge tone={initial.active ? "ok" : "muted"}>{initial.active ? "Active" : "Inactive"}</Badge>
                <Badge tone="info">{ACCESS_LABELS[initial.access]}</Badge>
              </div>
              <p className="text-sm text-slate-600">{initial.email}</p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {initial.roles.map((r) => (
                  <RoleTag key={r} role={r} full />
                ))}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pb-1">
            {initial.access !== "admin" ? (
              <ButtonLink href="/availability" kind="secondary">
                Update availability
              </ButtonLink>
            ) : (
              <ButtonLink href={`/staff/${initial.id}`} kind="secondary">
                Edit full staff record
              </ButtonLink>
            )}
          </div>
        </div>
      </Card>

      <Card className="space-y-3">
        <h3 className="text-lg font-semibold">Profile photo</h3>
        <p className="text-sm text-slate-600">
          Your photo is shown on your profile and in the staff directory.
        </p>
        <StaffImageField
          staffName={initial.name}
          value={image}
          onChange={handleImageChange}
          disabled={pending}
        />
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="space-y-3">
          <h3 className="text-lg font-semibold">Work &amp; contact details</h3>
          <dl className="divide-y divide-slate-100 text-sm">
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-slate-600">Phone</dt>
              <dd className="font-medium text-slate-900">{initial.phone || "Not set"}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-slate-600">Employment type</dt>
              <dd className="font-medium text-slate-900">
                {initial.employmentType ? EMPLOYMENT_LABELS[initial.employmentType as EmploymentType] : "Not set"}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-slate-600">Registration number</dt>
              <dd className="font-medium text-slate-900">{initial.registrationNumber || "Not set"}</dd>
            </div>
            <div className="flex justify-between gap-4 py-2">
              <dt className="text-slate-600">Registration expiry</dt>
              <dd className="font-medium text-slate-900">
                <RegistrationBadge expiry={initial.registrationExpiry} />
              </dd>
            </div>
            {initial.onboarding && (
              <div className="flex justify-between gap-4 py-2">
                <dt className="text-slate-600">Onboarding form</dt>
                <dd>
                  {initial.onboarding.status === "submitted" ? (
                    <Badge tone="ok">
                      Submitted{initial.onboarding.submittedAt ? ` ${formatDate(initial.onboarding.submittedAt.slice(0, 10))}` : ""}
                    </Badge>
                  ) : (
                    <Badge tone="warn">Pending</Badge>
                  )}
                </dd>
              </div>
            )}
          </dl>

          {(initial.assignedSites.length > 0 || initial.managedSites.length > 0) && (
            <div className="space-y-2 border-t border-slate-100 pt-3 text-sm">
              {initial.managedSites.length > 0 && (
                <div>
                  <span className="font-medium text-slate-700">Sites managed:</span>{" "}
                  <span className="text-slate-800">{initial.managedSites.map((s) => s.name).join(", ")}</span>
                </div>
              )}
              {initial.assignedSites.length > 0 && (
                <div>
                  <span className="font-medium text-slate-700">Default sites:</span>{" "}
                  <span className="text-slate-800">{initial.assignedSites.map((s) => s.name).join(", ")}</span>
                </div>
              )}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <h3 className="text-lg font-semibold">Usual working pattern</h3>
          <p className="text-sm text-slate-600">
            Default days and hours on file for scheduling.
          </p>
          <ul className="divide-y divide-slate-100 text-sm">
            {[1, 2, 3, 4, 5, 6, 7].map((day) => {
              const slot = usualByDay.get(day);
              return (
                <li key={day} className="flex items-center justify-between py-1.5">
                  <span className={slot ? "font-medium text-slate-900" : "text-slate-400"}>{DAY_NAMES[day - 1]}</span>
                  <span className={slot ? "font-medium text-brand-800" : "text-slate-400"}>
                    {slot ? `${slot.start} – ${slot.end}` : "Off"}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      <OnboardingSummaryCard onboarding={initial.onboarding} />

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">Upcoming published shifts</h3>
          <ButtonLink href="/roster" kind="secondary">
            Open roster calendar
          </ButtonLink>
        </div>
        {initial.upcomingShifts.length === 0 ? (
          <p className="text-sm text-slate-600">No upcoming published shifts scheduled from today.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 font-semibold">Date</th>
                  <th className="px-3 py-2 font-semibold">Clinic</th>
                  <th className="px-3 py-2 font-semibold">Role</th>
                  <th className="px-3 py-2 font-semibold">Hours</th>
                  <th className="px-3 py-2 font-semibold">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {initial.upcomingShifts.map((sh) => {
                  const dayIdx = dayOfWeek(sh.localDate) - 1;
                  return (
                    <tr key={sh.id}>
                      <td className="px-3 py-2 font-medium">
                        {DAY_NAMES[dayIdx]?.slice(0, 3)} {formatDate(sh.localDate)}
                      </td>
                      <td className="px-3 py-2">{sh.siteName}</td>
                      <td className="px-3 py-2">
                        <RoleTag role={sh.role} full />
                      </td>
                      <td className="px-3 py-2">
                        {sh.start && sh.end ? `${sh.start} – ${sh.end}` : "Times TBC"}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{sh.note || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
