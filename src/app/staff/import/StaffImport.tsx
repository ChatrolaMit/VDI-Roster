"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui";
import { staffImportAction } from "../actions";

type Result = Awaited<ReturnType<typeof staffImportAction>>;

export function StaffImport({ columns }: { columns: string[] }) {
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [pending, start] = useTransition();
  const template =
    columns.join(",") +
    "\nJane Citizen,jane@example.com,03 5550 0100,Sonographer,,Part time,30/06/2027,yes,staff\n";

  const run = (commit: boolean) => start(async () => setResult(await staffImportAction(csv, commit)));
  const errors = result?.ok ? result.rows.filter((r) => r.action === "error").length : 0;

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <p className="text-sm text-slate-700">
          Columns: <code className="rounded bg-slate-100 px-1">{columns.join(", ")}</code>. Separate several roles or sites
          with a semicolon. Dates as DD/MM/YYYY.{" "}
          <a className="text-brand-700 underline" download="staff-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`}>
            Download a template
          </a>
          .
        </p>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="Choose a CSV file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              setCsv(await f.text());
              setResult(null);
            }
          }}
          className="block text-sm"
        />
        <textarea
          value={csv}
          onChange={(e) => {
            setCsv(e.target.value);
            setResult(null);
          }}
          rows={8}
          aria-label="CSV text"
          placeholder="…or paste the CSV here"
          className="block w-full rounded-lg border border-slate-300 p-3 font-mono text-sm"
        />
        <div className="flex gap-3">
          <Button kind="secondary" disabled={!csv.trim() || pending} onClick={() => run(false)}>
            {pending ? "Checking…" : "Check file"}
          </Button>
          <Button disabled={!result?.ok || result.committed || errors > 0 || pending} onClick={() => run(true)}>
            Import
          </Button>
        </div>
      </Card>

      {result && !result.ok && <Alert tone="bad">{result.error}</Alert>}
      {result?.ok && result.committed && (
        <Alert tone="ok">
          Imported {result.rows.length} people. <Link href="/staff" className="underline">Back to staff</Link>
        </Alert>
      )}
      {result?.ok && !result.committed && errors > 0 && (
        <Alert tone="bad">Fix the {errors} row(s) marked below, then check again. Nothing has been saved.</Alert>
      )}
      {result?.ok && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-3 py-2">Line</th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.rows.map((r) => (
                <tr key={r.line}>
                  <td className="px-3 py-2">{r.line}</td>
                  <td className="px-3 py-2">{r.name}</td>
                  <td className="px-3 py-2">{r.email}</td>
                  <td className="px-3 py-2">
                    {r.action === "error" ? (
                      <Badge tone="bad">{r.error}</Badge>
                    ) : r.action === "create" ? (
                      <Badge tone="ok">New person</Badge>
                    ) : (
                      <Badge tone="info">Update existing</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
