import { Suspense } from "react";
import { Loading, PageHeader } from "@/components/ui";
import { guard } from "@/lib/page-guard";
import { getOwnProfile } from "@/lib/services/profile";
import { requireActor } from "@/lib/session";
import { ProfileClient } from "./ProfileClient";

export const metadata = { title: "My profile" };

export default function ProfilePage() {
  return (
    <>
      <PageHeader
        title="My profile"
        intro="View your staff details, usual working hours, upcoming published shifts, and update your profile photo."
      />
      <Suspense fallback={<Loading />}>
        <Content />
      </Suspense>
    </>
  );
}

async function Content() {
  const actor = await requireActor();
  const profile = await guard(() => getOwnProfile(actor));
  return <ProfileClient initial={profile} />;
}
