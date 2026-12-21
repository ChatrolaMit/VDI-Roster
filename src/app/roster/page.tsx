import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { isAdmin } from "@/lib/permissions";
import { getRosterCalendar, listRosters } from "@/lib/services/roster";
import { listWeekAvailability } from "@/lib/services/availability";
import { requireActor } from "@/lib/session";
import { addDays, mondayOf } from "@/lib/time";
import { RosterCalendar } from "./RosterCalendar";

export const metadata = { title: "Roster" };

export default function RosterPage(props: PageProps<"/roster">) {
  return (
    <>
      <PageHeader
        title="Roster calendar"
        intro="See every site's daily schedule (including reception, radiographers and sonographers), set working sites and required staff counts, and assign staff based on availability."
      />
      <Suspense fallback={<Loading />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/roster">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const admin = isAdmin(actor);

  const rosters = await guard(() => listRosters(actor));

  let selectedId = typeof sp.rosterId === "string" ? sp.rosterId : "";
  if (!selectedId && typeof sp.week === "string") {
    try {
      const targetMonday = mondayOf(sp.week);
      selectedId =
        rosters.find((r) => r.startDate <= targetMonday && targetMonday <= addDays(r.startDate, r.weeks * 7 - 1))?.id ?? "";
    } catch {
      selectedId = "";
    }
  }
  if (!selectedId && rosters.length > 0) {
    selectedId = rosters[0].id;
  }

  const calendar = selectedId ? await guard(() => getRosterCalendar(actor, selectedId)) : null;
  const receptionSummary =
    admin && calendar ? (await guard(() => listWeekAvailability(actor, calendar.roster.startDate))).receptionSummary : undefined;

  return (
    <RosterCalendar
      key={`${calendar?.roster.id ?? "none"}_${sp.setup === "1" ? "setup" : ""}`}
      rosters={rosters}
      calendar={calendar}
      receptionSummary={receptionSummary}
      isAdmin={admin}
      initialOpenSetup={sp.setup === "1"}
    />
  );
}
