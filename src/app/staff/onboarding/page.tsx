import { Suspense } from "react";
import { ButtonLink, Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { listOnboardingsForAdmin } from "@/lib/services/onboarding";
import { requireActor } from "@/lib/session";
import { OnboardingAdminClient } from "./OnboardingAdminClient";

export const metadata = { title: "Staff Onboarding" };

export default function StaffOnboardingPage(props: PageProps<"/staff/onboarding">) {
  return (
    <>
      <PageHeader
        title="Staff onboarding"
        intro="Send new staff an onboarding email link, then track and review their tax, super, bank, and emergency details."
        actions={<ButtonLink kind="secondary" href="/staff">Back to staff</ButtonLink>}
      />
      <Suspense fallback={<Loading />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/staff/onboarding">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const rows = await guard(() => listOnboardingsForAdmin(actor));
  const initialEmail = typeof sp.email === "string" ? sp.email : "";
  const initialName = typeof sp.name === "string" ? sp.name : "";
  return <OnboardingAdminClient rows={rows} initialEmail={initialEmail} initialName={initialName} />;
}
