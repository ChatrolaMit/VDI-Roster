import { Badge, ButtonLink, Card } from "@/components/ui";
import type { OnboardingSummaryView } from "@/lib/services/onboarding";
import { formatDate } from "@/lib/time";

export function OnboardingSummaryCard({
  onboarding,
  adminView = false,
  inviteHref,
}: {
  onboarding: OnboardingSummaryView | null;
  adminView?: boolean;
  inviteHref?: string;
}) {
  if (!onboarding) {
    if (!adminView) return null;
    return (
      <Card className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-semibold">Onboarding details</h3>
            <p className="text-sm text-slate-600">No onboarding form has been sent to this person yet.</p>
          </div>
          {inviteHref && (
            <ButtonLink href={inviteHref} kind="secondary">
              Send onboarding link
            </ButtonLink>
          )}
        </div>
      </Card>
    );
  }

  const submittedDate = onboarding.submittedAt ? formatDate(onboarding.submittedAt.slice(0, 10)) : "";
  const hasDetails =
    onboarding.status === "submitted" ||
    Boolean(
      onboarding.dateOfBirth ||
        onboarding.currentAddress ||
        onboarding.emergencyContactName ||
        onboarding.hasTfn ||
        onboarding.superFundName ||
        onboarding.bankName ||
        onboarding.visaOrWorkRights ||
        onboarding.additionalInfo,
    );

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold">Onboarding details</h3>
          {onboarding.status === "submitted" ? (
            <Badge tone="ok">Submitted{submittedDate ? ` ${submittedDate}` : ""}</Badge>
          ) : (
            <Badge tone="warn">Pending submission</Badge>
          )}
        </div>
        {adminView && (
          <ButtonLink href="/staff/onboarding" kind="secondary">
            {onboarding.status === "submitted" ? "View full payroll details" : "Manage onboarding"}
          </ButtonLink>
        )}
      </div>

      {!hasDetails ? (
        <p className="text-sm text-slate-600">
          Waiting for the onboarding form to be completed.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
            <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Personal &amp; contact
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-xs text-slate-500">Full name</dt>
                <dd className="font-medium text-slate-900">{onboarding.fullName || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Date of birth</dt>
                <dd className="font-medium text-slate-900 tabular-nums">{onboarding.dateOfBirth || "—"}</dd>
              </div>
              <div className="sm:col-span-2 lg:col-span-1">
                <dt className="text-xs text-slate-500">Current address</dt>
                <dd className="font-medium text-slate-900">{onboarding.currentAddress || "—"}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Emergency contact
            </div>
            <p className="text-sm font-medium text-slate-900">
              {onboarding.emergencyContactName || "—"}
              {onboarding.emergencyContactRelation ? (
                <span className="font-normal text-slate-600"> ({onboarding.emergencyContactRelation})</span>
              ) : null}
              {onboarding.emergencyContactPhone ? (
                <span className="tabular-nums text-slate-700"> · {onboarding.emergencyContactPhone}</span>
              ) : null}
            </p>
          </div>

          <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
            <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Payroll &amp; super (masked)
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-slate-500">TFN</dt>
                <dd className="font-mono font-semibold text-slate-900">
                  {onboarding.hasTfn ? (onboarding.tfnMasked || "On file") : "Not provided"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Superannuation</dt>
                <dd className="font-medium text-slate-900">
                  {onboarding.superFundName || "—"}
                  {onboarding.superMemberNumber ? (
                    <span className="block text-xs text-slate-500 tabular-nums">Member #{onboarding.superMemberNumber}</span>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Bank account</dt>
                <dd className="font-medium text-slate-900">
                  {onboarding.bankName || "—"}
                  {onboarding.hasBankDetails && (
                    <span className="block font-mono text-xs text-slate-600">
                      BSB {onboarding.bsbMasked || "•••"} · Acc {onboarding.bankAccountMasked || "••••"}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          {(onboarding.visaOrWorkRights || onboarding.additionalInfo) && (
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
              <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Additional notes
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                {onboarding.visaOrWorkRights && (
                  <div>
                    <dt className="text-xs text-slate-500">Visa / work rights</dt>
                    <dd className="font-medium text-slate-900">{onboarding.visaOrWorkRights}</dd>
                  </div>
                )}
                {onboarding.additionalInfo && (
                  <div className={onboarding.visaOrWorkRights ? "" : "sm:col-span-2"}>
                    <dt className="text-xs text-slate-500">Additional information</dt>
                    <dd className="whitespace-pre-wrap text-slate-800">{onboarding.additionalInfo}</dd>
                  </div>
                )}
              </dl>
            </div>
          )}
        </div>
      )}

      <p className="text-xs text-slate-500">
        {adminView
          ? "Sensitive payroll numbers are masked here. Open Staff onboarding → View details to reveal full TFN, BSB, and account numbers (logged in the audit log)."
          : "Sensitive tax and bank numbers are encrypted and masked here. Ask an admin to send a new onboarding link if anything needs updating."}
      </p>
    </Card>
  );
}
