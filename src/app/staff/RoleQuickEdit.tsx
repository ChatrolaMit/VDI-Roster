"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { RoleTag } from "@/components/ui";
import { JOB_ROLES } from "@/lib/constants";
import { updateStaffRolesAction } from "./actions";

export function RoleQuickEdit({
  staffId,
  staffName,
  initialRoles,
}: {
  staffId: string;
  staffName: string;
  initialRoles: string[];
}) {
  const router = useRouter();
  const [roles, setRoles] = useState<string[]>(initialRoles);
  const [draft, setDraft] = useState<string[]>(initialRoles);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const toggle = (r: string) => {
    setError("");
    setDraft((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]));
  };

  const open = () => {
    setDraft(roles);
    setError("");
    setEditing(true);
  };

  const cancel = () => {
    setDraft(roles);
    setError("");
    setEditing(false);
  };

  const save = () => {
    if (draft.length === 0) {
      setError("Pick at least one role.");
      return;
    }
    setError("");
    start(async () => {
      const res = await updateStaffRolesAction(staffId, draft);
      if (res.error) {
        setError(res.error);
        return;
      }
      if (res.roles) setRoles(res.roles);
      setEditing(false);
      router.refresh();
    });
  };

  if (!editing) {
    return (
      <div className="group flex flex-wrap items-center gap-1.5">
        {roles.map((r) => (
          <RoleTag key={r} role={r} full />
        ))}
        <button
          type="button"
          onClick={open}
          aria-label={`Modify roles for ${staffName}`}
          title="Modify roles"
          className="cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-400 opacity-100 transition-colors hover:bg-brand-50 hover:text-brand-700 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-brand-200 bg-brand-50/40 p-2.5">
      <div className="flex flex-wrap gap-2">
        {JOB_ROLES.map((r) => (
          <label
            key={r}
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 hover:border-brand-300"
          >
            <input
              type="checkbox"
              checked={draft.includes(r)}
              onChange={() => toggle(r)}
              disabled={pending}
              className="h-3.5 w-3.5 accent-brand-700"
            />
            {r}
          </label>
        ))}
      </div>
      {error && <p className="text-xs font-medium text-red-700">{error}</p>}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="cursor-pointer rounded-md bg-brand-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-800 disabled:bg-slate-400"
        >
          {pending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={cancel}
          disabled={pending}
          className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
