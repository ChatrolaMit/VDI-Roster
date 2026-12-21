"use client";

import { useActionState } from "react";
import { Alert, Button, ButtonLink, Card, Field, inputCls } from "@/components/ui";
import { JOB_ROLES } from "@/lib/constants";
import { saveSiteAction, type SiteFormState } from "./actions";
import type { SiteFormValues } from "./form-values";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function SiteForm({ id, initial }: { id?: string; initial: SiteFormValues }) {
  const [state, action, pending] = useActionState<SiteFormState, FormData>(saveSiteAction, {});
  const v = state.values ?? initial;

  return (
    <form action={action} className="space-y-6" key={JSON.stringify(v)}>
      {id && <input type="hidden" name="id" value={id} />}
      <input type="hidden" name="kind" value={v.kind} />
      {state.error && <Alert tone="bad">{state.error}</Alert>}

      <Card className="grid gap-4 sm:grid-cols-2">
        <Field label="Site name">
          <input name="name" required defaultValue={v.name} className={inputCls} />
        </Field>
        <Field label="Address" hint="Shown to staff and added to their calendar events.">
          <input name="address" defaultValue={v.address} className={inputCls} />
        </Field>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="active" defaultChecked={v.active} className="h-5 w-5" />
          <span className="font-medium">Active</span>
        </label>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Opening days and hours</h2>
        <p className="text-sm text-slate-600">Untick a day if the site is closed that day.</p>
        <div className="mt-3 divide-y divide-slate-100">
          {v.hours.map((h) => (
            <div key={h.day} className="flex flex-wrap items-center gap-3 py-2">
              <label className="flex w-36 items-center gap-2">
                <input type="checkbox" name={`open${h.day}`} defaultChecked={h.open} className="h-5 w-5" />
                {DAY_NAMES[h.day - 1]}
              </label>
              <input type="time" name={`from${h.day}`} defaultValue={h.from} aria-label={`${DAY_NAMES[h.day - 1]} opens`} className={`${inputCls} w-32`} />
              <span aria-hidden>to</span>
              <input type="time" name={`to${h.day}`} defaultValue={h.to} aria-label={`${DAY_NAMES[h.day - 1]} closes`} className={`${inputCls} w-32`} />
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Staff needed each day</h2>
        <p className="text-sm text-slate-600">How many of each role the site needs. Leave blank for none.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th className="py-2 pr-4 text-left">Role</th>
                {DAYS.map((d) => (
                  <th key={d} className="px-1 py-2 font-medium">
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {JOB_ROLES.map((role) => (
                <tr key={role}>
                  <th className="py-1 pr-4 text-left font-normal">{role}</th>
                  {DAYS.map((d, i) => (
                    <td key={d} className="px-1 py-1">
                      <input
                        type="number"
                        min={0}
                        max={20}
                        name={`need_${role}_${i + 1}`}
                        defaultValue={v.requirements[`${role}_${i + 1}`] ?? ""}
                        aria-label={`${role} needed on ${DAY_NAMES[i]}`}
                        className="w-14 rounded-md border border-slate-300 px-2 py-1.5 text-center"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex gap-3">
        <Button disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
        <ButtonLink kind="secondary" href="/sites">
          Cancel
        </ButtonLink>
      </div>
    </form>
  );
}
