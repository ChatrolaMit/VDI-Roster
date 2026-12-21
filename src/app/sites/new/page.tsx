import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { assert, can } from "@/lib/permissions";
import { requireActor } from "@/lib/session";
import { SiteForm } from "../SiteForm";
import { emptySiteValues } from "../form-values";

export const metadata = { title: "Add site" };

export default function NewSitePage() {
  return (
    <>
      <PageHeader title="Add site" />
      <Suspense fallback={<Loading />}>
        <Content />
      </Suspense>
    </>
  );
}

async function Content() {
  const actor = await requireActor();
  await guard(async () => assert(can.writeSites(actor)));
  return <SiteForm initial={emptySiteValues()} />;
}
