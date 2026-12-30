import { Suspense } from "react";
import { AdminOnboardingSection } from "@/components/AdminOnboardingSection";
import { ButtonLink, Loading, PageHeader } from "@/components/ui";
import { getOnboardingSummaryForAdmin } from "@/lib/services/onboarding";
import { getStaffFull } from "@/lib/services/staff";
import { listSites } from "@/lib/services/sites";
import { guard } from "@/lib/page-guard";
import { requireActor } from "@/lib/session";
import { StaffForm } from "../StaffForm";
import { staffValues } from "../form-values";

export const metadata = { title: "Edit person" };

export default function EditStaffPage(props: PageProps<"/staff/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content params={props.params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<PageProps<"/staff/[id]">, "params">) {
  const actor = await requireActor();
  const { id } = await params;
  const [person, sites, onboarding] = await guard(() =>
    Promise.all([
      getStaffFull(actor, id),
      listSites(actor, { includeInactive: true }),
      getOnboardingSummaryForAdmin(actor, id),
    ]),
  );
  const inviteHref = `/staff/onboarding?email=${encodeURIComponent(person.email)}&name=${encodeURIComponent(person.name)}`;
  return (
    <>
      <PageHeader
        title={`Edit ${person.name}`}
        actions={<ButtonLink kind="secondary" href={inviteHref}>Send onboarding link</ButtonLink>}
      />
      <div className="space-y-6">
        <StaffForm id={id} initial={staffValues(person)} sites={sites.map((s) => ({ id: s.id, name: s.name }))} />
        <AdminOnboardingSection
          staffId={id}
          staffName={person.name}
          staffEmail={person.email}
          staffPhone={person.phone}
          onboarding={onboarding}
          inviteHref={inviteHref}
        />
      </div>
    </>
  );
}
