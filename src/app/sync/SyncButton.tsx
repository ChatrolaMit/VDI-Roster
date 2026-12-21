"use client";

import { useState, useTransition } from "react";
import { Alert, Button } from "@/components/ui";
import type { SyncActionResult } from "./actions";

/** A button that runs one server action and shows what happened. */
export function ActionButton({
  label,
  busyLabel = "Working…",
  action,
  kind = "secondary",
  confirmText,
}: {
  label: string;
  busyLabel?: string;
  action: () => Promise<SyncActionResult>;
  kind?: "primary" | "secondary" | "danger";
  confirmText?: string;
}) {
  const [pending, start] = useTransition();
  const [res, setRes] = useState<SyncActionResult | null>(null);
  return (
    <span className="inline-flex flex-col gap-2">
      <Button
        kind={kind}
        disabled={pending}
        onClick={() => {
          if (confirmText && !confirm(confirmText)) return;
          start(async () => setRes(await action()));
        }}
      >
        {pending ? busyLabel : label}
      </Button>
      {res && (
        <span role="status">
          <Alert tone={res.error ? "bad" : "ok"}>{res.error ?? res.ok}</Alert>
        </span>
      )}
    </span>
  );
}
