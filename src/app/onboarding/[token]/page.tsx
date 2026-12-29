import { Suspense } from "react";
import { connection } from "next/server";
import { Alert, Loading, PageHeader } from "@/components/ui";
import { getOnboardingPortalByToken } from "@/lib/services/onboarding";
import { OnboardingForm } from "./OnboardingForm";

export const metadata = { title: "Staff Onboarding" };

export default function OnboardingPage(props: PageProps<"/onboarding/[token]">) {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Staff onboarding"
        intro="Complete your onboarding information securely."
      />
      <Suspense fallback={<Loading />}>
        <Content params={props.params} />
      </Suspense>
    </div>
  );
}

async function Content({ params }: Pick<PageProps<"/onboarding/[token]">, "params">) {
  await connection();
  const { token } = await params;
  let view = null;
  let errorMsg = "";
  try {
    view = await getOnboardingPortalByToken(token);
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : "This onboarding link is invalid or expired.";
  }
  if (!view) return <Alert tone="bad">{errorMsg}</Alert>;
  return <OnboardingForm token={token} initial={view} />;
}
