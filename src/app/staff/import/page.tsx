import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { assert, can } from "@/lib/permissions";
import { STAFF_CSV_COLUMNS } from "@/lib/services/staff";
import { requireActor } from "@/lib/session";
import { StaffImport } from "./StaffImport";

export const metadata = { title: "Import staff" };

export default function Page() {
  return (
    <>
      <PageHeader
        title="Import staff from CSV"
        intro="People are matched by email address only. Existing people with the same email are updated; everyone else is added. Nothing is saved until you press Import."
      />
      <Suspense fallback={<Loading />}>
        <Content />
      </Suspense>
    </>
  );
}

async function Content() {
  const actor = await requireActor();
  await guard(async () => assert(can.importData(actor)));
  return <StaffImport columns={[...STAFF_CSV_COLUMNS]} />;
}
