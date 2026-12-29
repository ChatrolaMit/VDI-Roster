import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { isAdmin } from "@/lib/permissions";
import { getStaffAvailability, listWeekAvailability, type ReceptionAvailabilitySummary, type StaffAvailabilityView } from "@/lib/services/availability";
import { getAvailabilityDeadline, listRecentAvailabilityEmails } from "@/lib/services/email";
import { requireActor } from "@/lib/session";
import { addDays, isIsoDate, mondayOf, todayInMelbourne } from "@/lib/time";
import { AvailabilityClient } from "./AvailabilityClient";

export const metadata = { title: "Availability" };

export default function AvailabilityPage(props: PageProps<"/availability">) {
  return (
    <>
      <PageHeader
        title="Weekly availability"
        intro="Default working days and hours stay active automatically for clinical staff and receptionists; save overrides here only when a week differs."
      />
      <Suspense fallback={<Loading />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/availability">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const nextMonday = addDays(mondayOf(todayInMelbourne()), 7);
  const rawWeek = typeof sp.week === "string" && isIsoDate(sp.week) ? mondayOf(sp.week) : nextMonday;
  const admin = isAdmin(actor);
  const deadline = getAvailabilityDeadline(rawWeek);

  const [mine, teamResult, recentEmails] = await guard(async () => {
    const myAvail: StaffAvailabilityView | null = actor.staffId ? await getStaffAvailability(actor, rawWeek) : null;
    const teamWeek = admin ? await listWeekAvailability(actor, rawWeek) : null;
    const logs = admin ? await listRecentAvailabilityEmails(actor, 10) : [];
    return [myAvail, teamWeek, logs] as const;
  });

  const emptySummary: ReceptionAvailabilitySummary = {
    totalReceptionists: 0,
    requestedCount: 0,
    respondedCount: 0,
    pendingNames: [],
  };

  const requestedStaffId = typeof sp.staffId === "string" ? sp.staffId : undefined;

  return (
    <AvailabilityClient
      key={`${rawWeek}_${requestedStaffId ?? ""}`}
      weekStart={rawWeek}
      deadline={deadline}
      initialMine={mine}
      team={teamResult?.staff ?? []}
      receptionSummary={teamResult?.receptionSummary ?? emptySummary}
      recentEmails={recentEmails}
      initialSelectedStaffId={requestedStaffId}
      isAdmin={admin}
    />
  );
}
