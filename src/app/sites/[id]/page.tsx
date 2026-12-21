import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { assert, can } from "@/lib/permissions";
import { getSite } from "@/lib/services/sites";
import { requireActor } from "@/lib/session";
import { SiteForm } from "../SiteForm";
import { siteValues } from "../form-values";

export const metadata = { title: "Edit site" };

export default function EditSitePage(props: PageProps<"/sites/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Content params={props.params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<PageProps<"/sites/[id]">, "params">) {
  const actor = await requireActor();
  const { id } = await params;
  const site = await guard(async () => {
    assert(can.writeSites(actor));
    return getSite(actor, id);
  });
  return (
    <>
      <PageHeader title={`Edit ${site.name}`} />
      <SiteForm id={id} initial={siteValues(site)} />
    </>
  );
}
