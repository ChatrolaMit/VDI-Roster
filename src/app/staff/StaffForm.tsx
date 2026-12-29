"use client";

import { useActionState, useState } from "react";
import { StaffImageField } from "@/components/StaffImageField";
import { Alert, Button, ButtonLink, Card, Field, inputCls } from "@/components/ui";
import { ACCESS_LABELS, ACCESS_LEVELS, EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, JOB_ROLES } from "@/lib/constants";
import { saveStaffAction, type StaffFormState } from "./actions";
import type { StaffFormValues } from "./form-values";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function StaffForm({
  id,
  initial,
  sites,
}: {
  id?: string;
  initial: StaffFormValues;
  sites: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<StaffFormState, FormData>(saveStaffAction, {});
  const v = state.values ?? initial;
  const [access, setAccess] = useState(v.access);
  const [image, setImage] = useState(v.image);
  const [displayName, setDisplayName] = useState(v.name);

  return (
    <form action={action} className="space-y-6" key={JSON.stringify(v)}>
      {id && <input type="hidden" name="id" value={id} />}
      {state.error && <Alert tone="bad">{state.error}</Alert>}

      <Card className="grid gap-4 sm:grid-cols-2">
        <h2 className="text-lg font-semibold sm:col-span-2">Details</h2>
        <div className="sm:col-span-2">
          <span className="mb-1.5 block text-sm font-medium text-slate-800">Profile photo</span>
          <StaffImageField staffName={displayName || "Staff member"} value={image} onChange={setImage} />
        </div>
        <Field label="Name">
          <input
            name="name"
            required
            defaultValue={v.name}
            onChange={(e) => setDisplayName(e.target.value)}
            className={inputCls}
            autoComplete="off"
          />
        </Field>
        <Field label="Email" hint="Must match the Google account they sign in with.">
          <input name="email" type="email" required defaultValue={v.email} className={inputCls} autoComplete="off" />
        </Field>
        <Field label="Phone" hint="Only admins can see phone numbers.">
          <input name="phone" type="tel" defaultValue={v.phone} className={inputCls} autoComplete="off" />
        </Field>
        <Field label="Employment type">
          <select name="employmentType" defaultValue={v.employmentType} className={inputCls}>
            <option value="">Not set</option>
            {EMPLOYMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {EMPLOYMENT_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-start gap-2 sm:col-span-2">
          <input type="checkbox" name="placeholderContact" defaultChecked={v.placeholderContact} className="mt-1 h-5 w-5" />
          <span>
            <span className="font-medium">Email and phone are made-up placeholders</span>
            <span className="block text-sm text-slate-600">Untick once you have entered their real details.</span>
          </span>
        </label>
      </Card>

      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">Job</h2>
        <fieldset>
          <legend className="text-sm font-medium">Role(s)</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {JOB_ROLES.map((r) => (
              <label key={r} className="flex items-center gap-2">
                <input type="checkbox" name="roles" value={r} defaultChecked={v.roles.includes(r)} className="h-5 w-5" />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Registration number" hint="AHPRA or similar. Leave blank if not needed.">
            <input name="registrationNumber" defaultValue={v.registrationNumber} className={inputCls} />
          </Field>
          <Field label="Registration expiry" hint="DD/MM/YYYY">
            <input
              name="registrationExpiry"
              defaultValue={v.registrationExpiry}
              placeholder="DD/MM/YYYY"
              inputMode="numeric"
              pattern="\d{1,2}/\d{1,2}/\d{4}"
              className={inputCls}
            />
          </Field>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Usual days and hours</h2>
        <p className="text-sm text-slate-600">Used to warn when someone is rostered outside their usual pattern.</p>
        <div className="mt-3 divide-y divide-slate-100">
          {v.usualDays.map((d) => (
            <div key={d.day} className="flex flex-wrap items-center gap-3 py-2">
              <label className="flex w-36 items-center gap-2">
                <input type="checkbox" name={`day${d.day}`} defaultChecked={d.on} className="h-5 w-5" />
                {DAYS[d.day - 1]}
              </label>
              <input type="time" name={`day${d.day}_start`} defaultValue={d.start} aria-label={`${DAYS[d.day - 1]} start`} className={`${inputCls} w-32`} />
              <span aria-hidden>to</span>
              <input type="time" name={`day${d.day}_end`} defaultValue={d.end} aria-label={`${DAYS[d.day - 1]} end`} className={`${inputCls} w-32`} />
            </div>
          ))}
        </div>
      </Card>

      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">Website access</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Access level">
            <select name="access" value={access} onChange={(e) => setAccess(e.target.value)} className={inputCls}>
              {ACCESS_LEVELS.map((a) => (
                <option key={a} value={a}>
                  {ACCESS_LABELS[a]}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2">
            <input type="checkbox" name="active" defaultChecked={v.active} className="h-5 w-5" />
            <span>
              <span className="font-medium">Active</span>
              <span className="block text-sm text-slate-600">Inactive people cannot sign in or be rostered.</span>
            </span>
          </label>
        </div>
        {access === "site_manager" && (
          <fieldset>
            <legend className="text-sm font-medium">Sites they manage</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {sites.map((s) => (
                <label key={s.id} className="flex items-center gap-2">
                  <input type="checkbox" name="managedSiteIds" value={s.id} defaultChecked={v.managedSiteIds.includes(s.id)} className="h-5 w-5" />
                  {s.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </Card>

      <div className="flex gap-3">
        <Button disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
        <ButtonLink kind="secondary" href="/staff">
          Cancel
        </ButtonLink>
      </div>
    </form>
  );
}
