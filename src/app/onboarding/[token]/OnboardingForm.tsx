"use client";

import { useState, useTransition } from "react";
import { StaffImageField } from "@/components/StaffImageField";
import { Alert, Badge, Button, Card, Field, RoleTag, inputCls } from "@/components/ui";
import type { OnboardingPortalView } from "@/lib/services/onboarding";
import { DAY_NAMES, type DayNumber } from "@/lib/time";
import { submitOnboardingAction, type OnboardingSubmitState } from "./actions";

type DayEntry = { day: DayNumber; available: boolean; start: string; end: string };

function buildDayRows(existing: { day: number; start: string; end: string }[]): DayEntry[] {
  const byDay = new Map(existing.map((u) => [u.day, u]));
  return ([1, 2, 3, 4, 5, 6, 7] as DayNumber[]).map((day) => {
    const match = byDay.get(day);
    return match
      ? { day, available: true, start: match.start, end: match.end }
      : { day, available: false, start: "08:30", end: "17:30" };
  });
}

export function OnboardingForm({
  token,
  initial,
}: {
  token: string;
  initial: OnboardingPortalView;
}) {
  const [view, setView] = useState(initial);
  const [fullName, setFullName] = useState(initial.fullName);
  const [dateOfBirth, setDateOfBirth] = useState(initial.dateOfBirth);
  const [phone, setPhone] = useState(initial.phone);
  const [image, setImage] = useState(initial.image);
  const [email] = useState(initial.email);
  const [currentAddress, setCurrentAddress] = useState(initial.currentAddress);
  const [emergencyContactName, setEmergencyContactName] = useState(initial.emergencyContactName);
  const [emergencyContactRelation, setEmergencyContactRelation] = useState(initial.emergencyContactRelation);
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(initial.emergencyContactPhone);
  const [tfn, setTfn] = useState("");
  const [superFundName, setSuperFundName] = useState(initial.superFundName);
  const [superMemberNumber, setSuperMemberNumber] = useState(initial.superMemberNumber);
  const [bankName, setBankName] = useState(initial.bankName);
  const [bankAccountName, setBankAccountName] = useState(initial.bankAccountName);
  const [bsb, setBsb] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [visaOrWorkRights, setVisaOrWorkRights] = useState(initial.visaOrWorkRights);
  const [dayRows, setDayRows] = useState<DayEntry[]>(() => buildDayRows(initial.usualDays));
  const [registrationNumber, setRegistrationNumber] = useState(initial.registrationNumber);
  const [registrationExpiry, setRegistrationExpiry] = useState(initial.registrationExpiry);
  const [additionalInfo, setAdditionalInfo] = useState(initial.additionalInfo);
  const [result, setResult] = useState<OnboardingSubmitState | null>(null);
  const [pending, start] = useTransition();

  const toggleDay = (day: DayNumber, available: boolean) => {
    setDayRows((prev) => prev.map((d) => (d.day === day ? { ...d, available } : d)));
  };

  const setDayTime = (day: DayNumber, field: "start" | "end", value: string) => {
    setDayRows((prev) => prev.map((d) => (d.day === day ? { ...d, [field]: value } : d)));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const usualDays = dayRows.filter((d) => d.available).map(({ day, start: s, end: en }) => ({ day, start: s, end: en }));
      const res = await submitOnboardingAction(token, {
        fullName,
        dateOfBirth,
        phone,
        image,
        email,
        currentAddress,
        emergencyContactName,
        emergencyContactRelation,
        emergencyContactPhone,
        tfn,
        superFundName,
        superMemberNumber,
        bankName,
        bankAccountName,
        bsb,
        bankAccountNumber,
        visaOrWorkRights,
        usualDays,
        registrationNumber,
        registrationExpiry,
        additionalInfo,
      });
      setResult(res);
      if (res.view) {
        setView(res.view);
        setTfn("");
        setBsb("");
        setBankAccountNumber("");
      }
    });
  };

  if (view.status === "submitted") {
    return (
      <div className="space-y-4">
        {result?.ok && <Alert tone="ok">{result.ok}</Alert>}
        <Card className="space-y-3 border-emerald-200 bg-emerald-50/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-emerald-950">Onboarding complete</h2>
            <Badge tone="ok">Submitted</Badge>
          </div>
          <p className="text-sm text-slate-700">
            Thank you! Your personal, emergency contact, superannuation, bank, and availability details have been saved
            securely for Victoria Diagnostic Imaging.
          </p>
          <p className="text-xs text-slate-600">
            For your privacy, submitted payroll and personal information cannot be viewed or overwritten from this link
            after submission. If you need to update anything later, ask your manager to send you a fresh invite link.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <Card className="flex flex-wrap items-center justify-between gap-3 border-brand-200 bg-brand-50/30">
        <div>
          <h2 className="text-lg font-semibold text-brand-900">Welcome to Victoria Diagnostic Imaging</h2>
          <p className="text-sm text-slate-700">
            Please fill in your personal, tax, superannuation, and bank details below so we can set up your payroll and
            roster profile.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {view.roles.map((r) => (
              <RoleTag key={r} role={r} full />
            ))}
          </div>
        </div>
        <Badge tone="warn">Pending completion</Badge>
      </Card>

      {result && <Alert tone={result.error ? "bad" : "ok"}>{result.error ?? result.ok}</Alert>}

      <Card className="grid gap-4 sm:grid-cols-2">
        <h3 className="text-lg font-semibold sm:col-span-2">1. Personal &amp; Contact Details</h3>
        <div className="sm:col-span-2">
          <span className="mb-1.5 block text-sm font-medium text-slate-800">Profile photo (optional)</span>
          <StaffImageField staffName={fullName || "New starter"} value={image} onChange={setImage} />
        </div>
        <Field label="Full Name *">
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="First Middle Last"
            className={inputCls}
          />
        </Field>
        <Field label="Date of Birth *" hint="DD/MM/YYYY">
          <input
            required
            value={dateOfBirth}
            onChange={(e) => setDateOfBirth(e.target.value)}
            placeholder="DD/MM/YYYY"
            inputMode="numeric"
            className={inputCls}
          />
        </Field>
        <Field label="Phone Number *">
          <input
            required
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="04XX XXX XXX"
            className={inputCls}
          />
        </Field>
        <Field label="Email Address" hint="Managed by admin — ask your manager if this email needs changing.">
          <input
            readOnly
            type="email"
            value={email}
            className={`${inputCls} bg-slate-50 text-slate-600`}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Current Address *">
            <input
              required
              value={currentAddress}
              onChange={(e) => setCurrentAddress(e.target.value)}
              placeholder="Street address, Suburb, VIC Postcode"
              className={inputCls}
            />
          </Field>
        </div>
      </Card>

      <Card className="grid gap-4 sm:grid-cols-3">
        <h3 className="text-lg font-semibold sm:col-span-3">2. Emergency Contact</h3>
        <Field label="Emergency Contact Name *">
          <input
            required
            value={emergencyContactName}
            onChange={(e) => setEmergencyContactName(e.target.value)}
            placeholder="Full name"
            className={inputCls}
          />
        </Field>
        <Field label="Relationship" hint="e.g. Partner, Parent, Sibling">
          <input
            value={emergencyContactRelation}
            onChange={(e) => setEmergencyContactRelation(e.target.value)}
            placeholder="Relationship"
            className={inputCls}
          />
        </Field>
        <Field label="Emergency Phone Number *">
          <input
            required
            type="tel"
            value={emergencyContactPhone}
            onChange={(e) => setEmergencyContactPhone(e.target.value)}
            placeholder="04XX XXX XXX"
            className={inputCls}
          />
        </Field>
      </Card>

      <Card className="grid gap-4 sm:grid-cols-2">
        <h3 className="text-lg font-semibold sm:col-span-2">3. Tax &amp; Superannuation Fund Details</h3>
        <Field
          label={view.hasTfn ? "Tax File Number (TFN) (saved — enter to replace)" : "Tax File Number (TFN) *"}
          hint={view.hasTfn ? `Saved securely (${view.tfnMasked})` : "8 or 9 digits, encrypted when saved"}
        >
          <input
            required={!view.hasTfn}
            value={tfn}
            onChange={(e) => setTfn(e.target.value)}
            placeholder={view.hasTfn ? `Saved (${view.tfnMasked})` : "123 456 789"}
            inputMode="numeric"
            autoComplete="off"
            className={inputCls}
          />
        </Field>
        <div className="hidden sm:block" />
        <Field label="Superannuation Fund Name *">
          <input
            required
            value={superFundName}
            onChange={(e) => setSuperFundName(e.target.value)}
            placeholder="e.g. AustralianSuper, REST, HESTA"
            className={inputCls}
          />
        </Field>
        <Field label="Member Number (if applicable)">
          <input
            value={superMemberNumber}
            onChange={(e) => setSuperMemberNumber(e.target.value)}
            placeholder="Optional if creating default fund"
            className={inputCls}
          />
        </Field>
      </Card>

      <Card className="grid gap-4 sm:grid-cols-2">
        <h3 className="text-lg font-semibold sm:col-span-2">4. Bank Account Details for Salary Deposits</h3>
        <Field label="Bank Name *">
          <input
            required
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="e.g. Commonwealth Bank, ANZ, NAB, Westpac"
            className={inputCls}
          />
        </Field>
        <Field label="Account Name *">
          <input
            required
            value={bankAccountName}
            onChange={(e) => setBankAccountName(e.target.value)}
            placeholder="Name on the bank account"
            className={inputCls}
          />
        </Field>
        <Field
          label={view.hasBankDetails ? "BSB Number (saved — enter to replace)" : "BSB Number *"}
          hint={view.hasBankDetails ? `Saved (${view.bsbMasked})` : "6 digits (e.g. 063-000)"}
        >
          <input
            required={!view.hasBankDetails}
            value={bsb}
            onChange={(e) => setBsb(e.target.value)}
            placeholder={view.hasBankDetails ? `Saved (${view.bsbMasked})` : "063-000"}
            inputMode="numeric"
            autoComplete="off"
            className={inputCls}
          />
        </Field>
        <Field
          label={view.hasBankDetails ? "Account Number (saved — enter to replace)" : "Account Number *"}
          hint={view.hasBankDetails ? `Saved (${view.bankAccountMasked})` : "6 to 10 digits"}
        >
          <input
            required={!view.hasBankDetails}
            value={bankAccountNumber}
            onChange={(e) => setBankAccountNumber(e.target.value)}
            placeholder={view.hasBankDetails ? `Saved (${view.bankAccountMasked})` : "12345678"}
            inputMode="numeric"
            autoComplete="off"
            className={inputCls}
          />
        </Field>
      </Card>

      <Card className="space-y-3">
        <div>
          <h3 className="text-lg font-semibold">5. Which Days Are You Available for Work?</h3>
          <p className="text-sm text-slate-600">
            Tick the days and hours you are normally available to work. This pre-fills your roster schedule.
          </p>
        </div>
        <div className="divide-y divide-slate-100">
          {dayRows.map((d) => (
            <div key={d.day} className="flex flex-wrap items-center gap-3 py-2">
              <label className="flex w-36 items-center gap-2">
                <input
                  type="checkbox"
                  checked={d.available}
                  onChange={(e) => toggleDay(d.day, e.target.checked)}
                  className="h-5 w-5"
                />
                <span className="font-medium text-slate-900">{DAY_NAMES[d.day]}</span>
              </label>
              {d.available ? (
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    value={d.start}
                    onChange={(e) => setDayTime(d.day, "start", e.target.value)}
                    aria-label={`${DAY_NAMES[d.day]} start time`}
                    className={`${inputCls} w-32`}
                  />
                  <span className="text-sm text-slate-500">to</span>
                  <input
                    type="time"
                    value={d.end}
                    onChange={(e) => setDayTime(d.day, "end", e.target.value)}
                    aria-label={`${DAY_NAMES[d.day]} end time`}
                    className={`${inputCls} w-32`}
                  />
                </div>
              ) : (
                <span className="text-sm text-slate-400">Not available</span>
              )}
            </div>
          ))}
        </div>
      </Card>

      <Card className="grid gap-4 sm:grid-cols-2">
        <h3 className="text-lg font-semibold sm:col-span-2">6. Any Necessary Additional Information</h3>
        <div className="sm:col-span-2">
          <Field
            label="Visa / Work Rights & Hour Restrictions (if applicable)"
            hint="Let us know if you have a visa day/hour limit or working rights note."
          >
            <input
              value={visaOrWorkRights}
              onChange={(e) => setVisaOrWorkRights(e.target.value)}
              placeholder="e.g. Australian Citizen / PR, or Student Visa (max 48h fortnightly)"
              className={inputCls}
            />
          </Field>
        </div>
        <Field
          label={view.isClinical ? "AHPRA / Registration Number" : "Professional Registration Number (if applicable)"}
          hint="For Radiographers / Sonographers."
        >
          <input
            value={registrationNumber}
            onChange={(e) => setRegistrationNumber(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Registration Expiry (if applicable)" hint="DD/MM/YYYY">
          <input
            value={registrationExpiry}
            onChange={(e) => setRegistrationExpiry(e.target.value)}
            placeholder="DD/MM/YYYY"
            inputMode="numeric"
            className={inputCls}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Any other necessary information"
            hint="Include anything else payroll or your manager should know (e.g. Police check / Working with Children / medical / uniform size)."
          >
            <textarea
              rows={3}
              value={additionalInfo}
              onChange={(e) => setAdditionalInfo(e.target.value)}
              placeholder="Optional notes or additional information..."
              className={inputCls}
            />
          </Field>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Submit onboarding details"}
        </Button>
      </div>
    </form>
  );
}
