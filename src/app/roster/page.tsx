import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { emailMode } from "@/lib/mail";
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
    <Suspense fallback={<Loading />}>
      <Content searchParams={props.searchParams} />
    </Suspense>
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
  const weekAvailability =
    admin && calendar ? await guard(() => listWeekAvailability(actor, calendar.roster.startDate)) : null;
  const tabParam =
    sp.tab === "setup" || sp.tab === "availability" || sp.tab === "build" || sp.tab === "publish" ? sp.tab : undefined;

  return (
    <>
      <PageHeader
        title={admin ? "Roster calendar" : "My schedule"}
        intro={
          admin
            ? "See every site's daily schedule (including reception, radiographers and sonographers), set working sites and required staff counts, and assign staff based on availability."
            : "View your own published shifts and times."
        }
      />
      <RosterCalendar
        key={`${calendar?.roster.id ?? "none"}_${sp.setup === "1" ? "setup" : ""}_${tabParam ?? ""}`}
        rosters={rosters}
        calendar={calendar}
        weekStaffAvailability={weekAvailability?.staff ?? []}
        receptionSummary={weekAvailability?.receptionSummary}
        emailConfig={admin ? emailMode() : undefined}
        isAdmin={admin}
        initialTab={tabParam ?? (sp.setup === "1" ? "setup" : undefined)}
      />
    </>
  );
}
