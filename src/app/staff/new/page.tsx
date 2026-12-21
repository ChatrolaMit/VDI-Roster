import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { assert, can } from "@/lib/permissions";
import { listSites } from "@/lib/services/sites";
import { guard } from "@/lib/page-guard";
import { requireActor } from "@/lib/session";
import { StaffForm } from "../StaffForm";
import { emptyStaffValues } from "../form-values";

export const metadata = { title: "Add person" };

export default function NewStaffPage() {
  return (
    <>
      <PageHeader title="Add person" />
      <Suspense fallback={<Loading />}>
        <Content />
      </Suspense>
    </>
  );
}

async function Content() {
  const actor = await requireActor();
  const sites = await guard(async () => {
    assert(can.writeStaff(actor));
    return listSites(actor);
  });
  return <StaffForm initial={emptyStaffValues()} sites={sites.map((s) => ({ id: s.id, name: s.name }))} />;
}
