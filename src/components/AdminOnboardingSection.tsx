"use client";

import { useState } from "react";
import { OnboardingAdminEditor } from "@/components/OnboardingAdminEditor";
import { OnboardingSummaryCard } from "@/components/OnboardingSummaryCard";
import { Button, ButtonLink, Card } from "@/components/ui";
import type { OnboardingSummaryView } from "@/lib/services/onboarding";

export function AdminOnboardingSection({
  staffId,
  staffName,
  staffEmail,
  staffPhone,
  onboarding,
  inviteHref,
}: {
  staffId: string;
  staffName: string;
  staffEmail: string;
  staffPhone: string;
  onboarding: OnboardingSummaryView | null;
  inviteHref: string;
}) {
  const [editing, setEditing] = useState(false);

  if (!editing) {
    return (
      <div className="space-y-3">
        <OnboardingSummaryCard onboarding={onboarding} adminView inviteHref={inviteHref} />
        <div className="flex flex-wrap gap-2">
          <Button kind="secondary" onClick={() => setEditing(true)}>
            {onboarding ? "Edit onboarding details" : "Add onboarding details manually"}
          </Button>
          {onboarding && (
            <ButtonLink href={inviteHref} kind="secondary">
              Send new onboarding link
            </ButtonLink>
          )}
        </div>
      </div>
    );
  }

  return (
    <Card className="space-y-4 border-brand-200 bg-brand-50/15">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold text-brand-900">
            {onboarding ? `Edit onboarding details: ${staffName}` : `Add onboarding details: ${staffName}`}
          </h3>
          <p className="text-xs text-slate-600">
            Changes sync basic contact details to the staff record. Leave TFN, BSB, or account number blank to keep existing encrypted values.
          </p>
        </div>
        <Button kind="secondary" onClick={() => setEditing(false)}>
          Close
        </Button>
      </div>
      <OnboardingAdminEditor
        staffId={staffId}
        initial={{
          fullName: onboarding?.fullName || staffName,
          email: staffEmail,
          phone: staffPhone,
          dateOfBirth: onboarding?.dateOfBirth || "",
          currentAddress: onboarding?.currentAddress || "",
          emergencyContactName: onboarding?.emergencyContactName || "",
          emergencyContactRelation: onboarding?.emergencyContactRelation || "",
          emergencyContactPhone: onboarding?.emergencyContactPhone || "",
          hasTfn: onboarding?.hasTfn ?? false,
          tfnMasked: onboarding?.tfnMasked || "",
          superFundName: onboarding?.superFundName || "",
          superMemberNumber: onboarding?.superMemberNumber || "",
          bankName: onboarding?.bankName || "",
          bankAccountName: onboarding?.bankAccountName || "",
          hasBankDetails: onboarding?.hasBankDetails ?? false,
          bsbMasked: onboarding?.bsbMasked || "",
          bankAccountMasked: onboarding?.bankAccountMasked || "",
          visaOrWorkRights: onboarding?.visaOrWorkRights || "",
          additionalInfo: onboarding?.additionalInfo || "",
          status: onboarding?.status ?? "submitted",
        }}
        onSaved={() => setEditing(false)}
        onCancel={() => setEditing(false)}
      />
    </Card>
  );
}
