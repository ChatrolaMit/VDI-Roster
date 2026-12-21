"use client";

import { useActionState } from "react";
import { Alert, Button, inputCls } from "@/components/ui";
import { deletePlaceholderAction, mergeSiteAction, renamePlaceholderAction, type SimpleState } from "./actions";

export function PlaceholderActions({ id, name, clinics }: { id: string; name: string; clinics: { id: string; name: string }[] }) {
  const [renameState, rename, renaming] = useActionState<SimpleState, FormData>(renamePlaceholderAction, {});
  const [mergeState, merge, merging] = useActionState<SimpleState, FormData>(mergeSiteAction, {});
  const [deleteState, remove, deleting] = useActionState<SimpleState, FormData>(deletePlaceholderAction, {});
  const err = renameState.error ?? mergeState.error ?? deleteState.error;
  const busy = renaming || merging || deleting;
  return (
    <div className="space-y-3">
      {err && <Alert tone="bad">{err}</Alert>}
      <form action={rename} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={id} />
        <label className="min-w-48 flex-1">
          <span className="text-sm font-medium">Rename to a real site</span>
          <input name="name" required placeholder="New site name" className={inputCls} />
        </label>
        <label className="min-w-48 flex-1">
          <span className="text-sm font-medium">Address (optional)</span>
          <input name="address" className={inputCls} />
        </label>
        <Button kind="secondary" disabled={busy}>
          Rename
        </Button>
      </form>
      <form
        action={merge}
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          if (!confirm(`Move every shift from ${name} into the chosen site and remove ${name}?`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <label className="min-w-48 flex-1">
          <span className="text-sm font-medium">…or merge into an existing site</span>
          <select name="into" required defaultValue="" className={inputCls}>
            <option value="" disabled>
              Choose a site
            </option>
            {clinics.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <Button kind="secondary" disabled={busy}>
          Merge
        </Button>
      </form>
      <form
        action={remove}
        className="flex justify-end pt-1"
        onSubmit={(e) => {
          if (!confirm(`Delete ${name} and remove all shifts assigned to it?`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <Button kind="danger" disabled={busy}>
          {deleting ? "Deleting…" : "Delete location"}
        </Button>
      </form>
    </div>
  );
}
