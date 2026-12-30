"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Button, Field, inputCls } from "@/components/ui";
import { updateOnboardingAdminAction } from "@/app/staff/onboarding/actions";
import type { OnboardingSummaryView } from "@/lib/services/onboarding";

export type OnboardingEditorInitial = {
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  currentAddress: string;
  emergencyContactName: string;
  emergencyContactRelation: string;
  emergencyContactPhone: string;
  hasTfn: boolean;
  tfnMasked: string;
  superFundName: string;
  superMemberNumber: string;
  bankName: string;
  bankAccountName: string;
  hasBankDetails: boolean;
  bsbMasked: string;
  bankAccountMasked: string;
  visaOrWorkRights: string;
  additionalInfo: string;
  status: "pending" | "submitted";
};

export function OnboardingAdminEditor({
  staffId,
  initial,
  onSaved,
  onCancel,
}: {
  staffId: string;
  initial: OnboardingEditorInitial;
  onSaved?: (summary: OnboardingSummaryView) => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    fullName: initial.fullName,
    email: initial.email,
    phone: initial.phone,
    dateOfBirth: initial.dateOfBirth,
    currentAddress: initial.currentAddress,
    emergencyContactName: initial.emergencyContactName,
    emergencyContactRelation: initial.emergencyContactRelation,
    emergencyContactPhone: initial.emergencyContactPhone,
    tfn: "",
    superFundName: initial.superFundName,
    superMemberNumber: initial.superMemberNumber,
    bankName: initial.bankName,
    bankAccountName: initial.bankAccountName,
    bsb: "",
    bankAccountNumber: "",
    visaOrWorkRights: initial.visaOrWorkRights,
    additionalInfo: initial.additionalInfo,
    status: initial.status,
  });
  const [feedback, setFeedback] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, start] = useTransition();

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    start(async () => {
      const res = await updateOnboardingAdminAction(staffId, {
        fullName: form.fullName,
        email: form.email,
        phone: form.phone,
        dateOfBirth: form.dateOfBirth,
        currentAddress: form.currentAddress,
        emergencyContactName: form.emergencyContactName,
        emergencyContactRelation: form.emergencyContactRelation,
        emergencyContactPhone: form.emergencyContactPhone,
        tfn: form.tfn,
        superFundName: form.superFundName,
        superMemberNumber: form.superMemberNumber,
        bankName: form.bankName,
        bankAccountName: form.bankAccountName,
        bsb: form.bsb,
        bankAccountNumber: form.bankAccountNumber,
        visaOrWorkRights: form.visaOrWorkRights,
        additionalInfo: form.additionalInfo,
        status: form.status,
      });
      if (res.error) {
        setFeedback({ error: res.error });
        return;
      }
      setForm((prev) => ({ ...prev, tfn: "", bsb: "", bankAccountNumber: "" }));
      setFeedback({ ok: res.ok ?? "Onboarding details saved." });
      router.refresh();
      if (res.summary) onSaved?.(res.summary);
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {feedback?.error && <Alert tone="bad">{feedback.error}</Alert>}
      {feedback?.ok && <Alert tone="ok">{feedback.ok}</Alert>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Full name">
          <input value={form.fullName} onChange={(e) => set("fullName", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Email">
          <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Phone">
          <input value={form.phone} onChange={(e) => set("phone", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Date of birth" hint="DD/MM/YYYY">
          <input
            value={form.dateOfBirth}
            onChange={(e) => set("dateOfBirth", e.target.value)}
            placeholder="DD/MM/YYYY"
            className={inputCls}
          />
        </Field>
        <Field label="Status">
          <select
            value={form.status}
            onChange={(e) => set("status", e.target.value as "pending" | "submitted")}
            className={inputCls}
          >
            <option value="submitted">Submitted</option>
            <option value="pending">Pending</option>
          </select>
        </Field>
        <div className="sm:col-span-2 lg:col-span-3">
          <Field label="Current address">
            <input
              value={form.currentAddress}
              onChange={(e) => set("currentAddress", e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
      </div>

      <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-3">
        <Field label="Emergency contact name">
          <input
            value={form.emergencyContactName}
            onChange={(e) => set("emergencyContactName", e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Relationship">
          <input
            value={form.emergencyContactRelation}
            onChange={(e) => set("emergencyContactRelation", e.target.value)}
            placeholder="Partner, parent, friend…"
            className={inputCls}
          />
        </Field>
        <Field label="Emergency contact phone">
          <input
            value={form.emergencyContactPhone}
            onChange={(e) => set("emergencyContactPhone", e.target.value)}
            className={inputCls}
          />
        </Field>
      </div>

      <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field
          label="New TFN (optional)"
          hint={initial.hasTfn ? `Currently ${initial.tfnMasked || "on file"}. Leave blank to keep.` : "8 or 9 digits."}
        >
          <input
            value={form.tfn}
            onChange={(e) => set("tfn", e.target.value)}
            placeholder={initial.hasTfn ? "Leave blank to keep existing" : "123 456 789"}
            autoComplete="off"
            className={inputCls}
          />
        </Field>
        <Field label="Superannuation fund">
          <input
            value={form.superFundName}
            onChange={(e) => set("superFundName", e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Super member number">
          <input
            value={form.superMemberNumber}
            onChange={(e) => set("superMemberNumber", e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Bank name">
          <input value={form.bankName} onChange={(e) => set("bankName", e.target.value)} className={inputCls} />
        </Field>
        <Field label="Bank account name">
          <input
            value={form.bankAccountName}
            onChange={(e) => set("bankAccountName", e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field
          label="New BSB (optional)"
          hint={initial.hasBankDetails ? `Currently ${initial.bsbMasked || "on file"}. Leave blank to keep.` : "6 digits (e.g. 063-000)."}
        >
          <input
            value={form.bsb}
            onChange={(e) => set("bsb", e.target.value)}
            placeholder={initial.hasBankDetails ? "Leave blank to keep existing" : "063-000"}
            autoComplete="off"
            className={inputCls}
          />
        </Field>
        <Field
          label="New account number (optional)"
          hint={initial.hasBankDetails ? `Currently ${initial.bankAccountMasked || "on file"}. Leave blank to keep.` : "6 to 10 digits."}
        >
          <input
            value={form.bankAccountNumber}
            onChange={(e) => set("bankAccountNumber", e.target.value)}
            placeholder={initial.hasBankDetails ? "Leave blank to keep existing" : "12345678"}
            autoComplete="off"
            className={inputCls}
          />
        </Field>
      </div>

      <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2">
        <Field label="Visa / work rights">
          <input
            value={form.visaOrWorkRights}
            onChange={(e) => set("visaOrWorkRights", e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Additional information">
          <textarea
            rows={2}
            value={form.additionalInfo}
            onChange={(e) => set("additionalInfo", e.target.value)}
            className={inputCls}
          />
        </Field>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save onboarding details"}
        </Button>
        {onCancel && (
          <Button type="button" kind="secondary" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
