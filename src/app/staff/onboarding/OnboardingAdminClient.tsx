"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { OnboardingAdminEditor } from "@/components/OnboardingAdminEditor";
import { Alert, Badge, Button, Card, Field, RoleTag, inputCls } from "@/components/ui";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, JOB_ROLES, type EmploymentType, type JobRole } from "@/lib/constants";
import type { OnboardingAdminRow, OnboardingSensitiveAdminView } from "@/lib/services/onboarding";
import { DAY_SHORT, type DayNumber } from "@/lib/time";
import { revealOnboardingAction, sendOnboardingInviteAction, type OnboardingInviteActionState } from "./actions";

export function OnboardingAdminClient({
  rows,
  initialEmail = "",
  initialName = "",
}: {
  rows: OnboardingAdminRow[];
  initialEmail?: string;
  initialName?: string;
}) {
  const router = useRouter();
  const [email, setEmail] = useState(initialEmail);
  const [name, setName] = useState(initialName);
  const [roles, setRoles] = useState<JobRole[]>(["Receptionist"]);
  const [employmentType, setEmploymentType] = useState<EmploymentType | "">("casual");
  const [result, setResult] = useState<OnboardingInviteActionState | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<OnboardingSensitiveAdminView | null>(null);
  const [editingDetail, setEditingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggleRole = (r: JobRole) => {
    setRoles((prev) => (prev.includes(r) ? (prev.length > 1 ? prev.filter((x) => x !== r) : prev) : [...prev, r]));
  };

  const sendInvite = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const res = await sendOnboardingInviteAction({
        email,
        name,
        roles,
        employmentType: employmentType || null,
      });
      setResult(res);
      if (!res.error) {
        setEmail("");
        setName("");
      }
      router.refresh();
    });
  };

  const resend = (row: OnboardingAdminRow) => {
    if (
      row.status === "submitted" &&
      !window.confirm(
        `${row.fullName || row.email} has already submitted their onboarding form.\n\nResending will create a fresh link, re-open their non-sensitive answers for editing, and set their status back to pending. Continue?`,
      )
    ) {
      return;
    }
    start(async () => {
      const res = await sendOnboardingInviteAction({
        email: row.email,
        name: row.fullName,
        roles: (row.roles.length ? row.roles : ["Receptionist"]) as JobRole[],
        employmentType: (row.employmentType as EmploymentType | null) ?? null,
      });
      setResult(res);
      router.refresh();
    });
  };

  const openDetail = (id: string, editMode = false) => {
    setDetailError(null);
    setEditingDetail(editMode);
    start(async () => {
      const res = await revealOnboardingAction(id);
      if (res.error) setDetailError(res.error);
      else if (res.detail) setSelectedDetail(res.detail);
    });
  };

  const copyLink = async (url: string) => {
    await navigator.clipboard?.writeText(url).catch(() => undefined);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2500);
  };

  const submittedCount = rows.filter((r) => r.status === "submitted").length;
  const pendingCount = rows.filter((r) => r.status !== "submitted").length;

  return (
    <div className="space-y-6">
      <Card className="space-y-4 border-brand-200 bg-brand-50/20">
        <div>
          <h2 className="text-lg font-semibold text-brand-900">1. Send onboarding email link</h2>
          <p className="text-sm text-slate-700">
            Enter the new staff member&apos;s email address first. They will receive a secure link to fill out their full
            name, DOB, contact details, emergency contact, TFN, superannuation, bank details, and any other necessary
            information.
          </p>
        </div>

        <form onSubmit={sendInvite} className="grid gap-4 sm:grid-cols-2">
          <Field label="Email address *">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="newstaff@example.com"
              className={inputCls}
            />
          </Field>
          <Field label="Name (optional)" hint="Leave blank if you want them to enter it themselves.">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Optional display name"
              className={inputCls}
            />
          </Field>
          <div>
            <span className="text-sm font-medium text-slate-800">Role(s)</span>
            <div className="mt-1.5 flex flex-wrap gap-3">
              {JOB_ROLES.map((r) => (
                <label key={r} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={roles.includes(r)}
                    onChange={() => toggleRole(r)}
                    className="h-4 w-4"
                  />
                  {r}
                </label>
              ))}
            </div>
          </div>
          <Field label="Employment type">
            <select
              value={employmentType}
              onChange={(e) => setEmploymentType(e.target.value as EmploymentType | "")}
              className={inputCls}
            >
              <option value="">Not set</option>
              {EMPLOYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EMPLOYMENT_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Sending…" : "Send onboarding email"}
            </Button>
          </div>
        </form>

        {result && (
          <Alert tone={result.error ? "bad" : "ok"}>{result.error ?? result.ok}</Alert>
        )}

        {result?.onboardingUrl && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-slate-500">Generated onboarding link (valid 14 days)</div>
              <code className="block truncate text-xs text-brand-800">{result.onboardingUrl}</code>
            </div>
            <div className="flex gap-2">
              <Button kind="secondary" onClick={() => copyLink(result.onboardingUrl!)}>
                {copiedUrl ? "Copied!" : "Copy link"}
              </Button>
              <a
                href={result.onboardingUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
              >
                Open form
              </a>
            </div>
          </div>
        )}
      </Card>

      {detailError && <Alert tone="bad">{detailError}</Alert>}

      {selectedDetail && (
        <Card className="space-y-4 border-emerald-200 bg-emerald-50/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Onboarding details: {selectedDetail.fullName || selectedDetail.email}
              </h2>
              <p className="text-xs text-slate-600">
                Sensitive payroll fields (TFN, BSB, Account Number) are encrypted at rest and decrypted for Admin review.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button kind="secondary" onClick={() => setEditingDetail((v) => !v)}>
                {editingDetail ? "View details" : "Edit details"}
              </Button>
              <Button
                kind="secondary"
                onClick={() => {
                  setEditingDetail(false);
                  setSelectedDetail(null);
                }}
              >
                Close details
              </Button>
            </div>
          </div>
          {editingDetail ? (
            <OnboardingAdminEditor
              staffId={selectedDetail.staffId}
              initial={{
                fullName: selectedDetail.fullName,
                email: selectedDetail.email,
                phone: selectedDetail.phone,
                dateOfBirth: selectedDetail.dateOfBirth,
                currentAddress: selectedDetail.currentAddress,
                emergencyContactName: selectedDetail.emergencyContactName,
                emergencyContactRelation: selectedDetail.emergencyContactRelation,
                emergencyContactPhone: selectedDetail.emergencyContactPhone,
                hasTfn: selectedDetail.hasTfn,
                tfnMasked: selectedDetail.tfnMasked,
                superFundName: selectedDetail.superFundName,
                superMemberNumber: selectedDetail.superMemberNumber,
                bankName: selectedDetail.bankName,
                bankAccountName: selectedDetail.bankAccountName,
                hasBankDetails: selectedDetail.hasBankDetails,
                bsbMasked: selectedDetail.bsbMasked,
                bankAccountMasked: selectedDetail.bankAccountMasked,
                visaOrWorkRights: selectedDetail.visaOrWorkRights,
                additionalInfo: selectedDetail.additionalInfo,
                status: selectedDetail.status,
              }}
              onSaved={() => {
                setEditingDetail(false);
                openDetail(selectedDetail.id, false);
              }}
              onCancel={() => setEditingDetail(false)}
            />
          ) : (
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-xs text-slate-500">Full Name</dt>
              <dd className="font-medium">{selectedDetail.fullName || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Date of Birth</dt>
              <dd className="font-medium">{selectedDetail.dateOfBirth || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Phone</dt>
              <dd className="font-medium">{selectedDetail.phone || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Email</dt>
              <dd className="font-medium">{selectedDetail.email}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">Current Address</dt>
              <dd className="font-medium">{selectedDetail.currentAddress || "—"}</dd>
            </div>
            <div className="sm:col-span-3 border-t border-slate-200 pt-2">
              <dt className="text-xs text-slate-500">Emergency Contact</dt>
              <dd className="font-medium">
                {selectedDetail.emergencyContactName || "—"}
                {selectedDetail.emergencyContactRelation ? ` (${selectedDetail.emergencyContactRelation})` : ""}
                {selectedDetail.emergencyContactPhone ? ` · ${selectedDetail.emergencyContactPhone}` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Tax File Number (TFN)</dt>
              <dd className="font-mono font-semibold text-slate-900">{selectedDetail.tfn || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Superannuation Fund</dt>
              <dd className="font-medium">{selectedDetail.superFundName || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Super Member Number</dt>
              <dd className="font-medium">{selectedDetail.superMemberNumber || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Bank Name</dt>
              <dd className="font-medium">{selectedDetail.bankName || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Account Name</dt>
              <dd className="font-medium">{selectedDetail.bankAccountName || "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">BSB / Account Number</dt>
              <dd className="font-mono font-semibold text-slate-900">
                {selectedDetail.bsb || "—"} / {selectedDetail.bankAccountNumber || "—"}
              </dd>
            </div>
            {selectedDetail.visaOrWorkRights && (
              <div className="sm:col-span-3 border-t border-slate-200 pt-2">
                <dt className="text-xs text-slate-500">Visa / Work Rights</dt>
                <dd className="font-medium">{selectedDetail.visaOrWorkRights}</dd>
              </div>
            )}
            {selectedDetail.usualDays.length > 0 && (
              <div className="sm:col-span-3 border-t border-slate-200 pt-2">
                <dt className="text-xs text-slate-500">Days Available for Work</dt>
                <dd className="mt-1 flex flex-wrap gap-2">
                  {selectedDetail.usualDays.map((d) => (
                    <Badge key={d.day} tone="ok">
                      {DAY_SHORT[d.day as DayNumber]} {d.start}–{d.end}
                    </Badge>
                  ))}
                </dd>
              </div>
            )}
            {(selectedDetail.registrationNumber || selectedDetail.registrationExpiry) && (
              <div className="sm:col-span-3">
                <dt className="text-xs text-slate-500">Registration</dt>
                <dd className="font-medium">
                  {selectedDetail.registrationNumber || "—"}
                  {selectedDetail.registrationExpiry ? ` (exp ${selectedDetail.registrationExpiry})` : ""}
                </dd>
              </div>
            )}
            {selectedDetail.additionalInfo && (
              <div className="sm:col-span-3">
                <dt className="text-xs text-slate-500">Additional Information</dt>
                <dd className="whitespace-pre-wrap text-slate-800">{selectedDetail.additionalInfo}</dd>
              </div>
            )}
          </dl>
          )}
        </Card>
      )}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">2. Onboarding Invites &amp; Submissions</h2>
          <div className="flex gap-2">
            <Badge tone="ok">{submittedCount} submitted</Badge>
            <Badge tone={pendingCount > 0 ? "warn" : "muted"}>{pendingCount} pending</Badge>
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="text-sm text-slate-600">
            No onboarding emails sent yet. Enter a staff member&apos;s email above to send their onboarding link.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-3 py-2 font-semibold">Person</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Payroll / Tax</th>
                  <th className="px-3 py-2 font-semibold">Superannuation</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2.5">
                      <Link href={`/staff/${r.staffId}`} className="font-medium text-brand-700 hover:underline">
                        {r.fullName || r.email}
                      </Link>
                      <div className="text-xs text-slate-500">{r.email}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {r.roles.map((role) => (
                          <RoleTag key={role} role={role} />
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {r.status === "submitted" ? (
                        <Badge tone="ok">Submitted</Badge>
                      ) : (
                        <Badge tone="warn">Waiting for form</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">
                      {r.hasTfn ? `TFN ${r.tfnMasked}` : "TFN pending"}
                      <br />
                      {r.hasBankDetails ? `BSB ${r.bsbMasked} · Acc ${r.bankAccountMasked}` : "Bank pending"}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">
                      {r.superFundName || "—"}
                      {r.superMemberNumber ? ` (#${r.superMemberNumber})` : ""}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          kind="secondary"
                          className="min-h-8 px-2.5 py-1 text-xs"
                          disabled={pending}
                          onClick={() => openDetail(r.id, false)}
                        >
                          View / edit
                        </Button>
                        <Button
                          kind="secondary"
                          className="min-h-8 px-2.5 py-1 text-xs"
                          disabled={pending}
                          onClick={() => resend(r)}
                        >
                          Resend email
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
