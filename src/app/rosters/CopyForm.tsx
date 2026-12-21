"use client";

import { useActionState } from "react";
import { Alert, Button, inputCls } from "@/components/ui";
import { copyVersionAction, type CopyState } from "./actions";

export function CopyForm({ versionId, defaultStart, weeks }: { versionId: string; defaultStart: string; weeks: number }) {
  const [state, action, pending] = useActionState<CopyState, FormData>(copyVersionAction, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="versionId" value={versionId} />
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className="text-sm font-medium">New roster starts (any day in that week)</span>
          <input type="date" name="startDate" defaultValue={defaultStart} required className={inputCls} />
        </label>
        <label>
          <span className="text-sm font-medium">Length</span>
          <select name="weeks" defaultValue={String(weeks)} className={inputCls}>
            <option value="1">1 week</option>
            <option value="2">2 weeks (fortnight)</option>
          </select>
        </label>
        <Button disabled={pending}>{pending ? "Copying…" : "Copy into new draft"}</Button>
      </div>
      <p className="text-sm text-slate-600">
        Approved leave, site closed days and inactive staff are applied automatically. Those positions become unfilled or closed with a note.
      </p>
      {state.error && <Alert tone="bad">{state.error}</Alert>}
    </form>
  );
}
