import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { signOut } from "@/auth";
import { ACCESS_LABELS } from "@/lib/constants";
import { getActor } from "@/lib/session";
import { isTestMode } from "@/lib/google";
import { NavLinks, type NavItem } from "./NavLinks";
import { StaffAvatar } from "./StaffAvatar";

const hasLogo = fs.existsSync(path.join(process.cwd(), "public", "logo.png"));

export async function SiteHeader() {
  const actor = await getActor();
  const items: NavItem[] = [
    { href: "/", label: "Home" },
    ...(actor ? [{ href: "/roster", label: "Roster" }] : []),
    ...(actor && actor.access !== "admin" ? [{ href: "/availability", label: "Availability" }] : []),
  ];
  if (actor?.access === "admin") {
    items.push(
      { href: "/rosters", label: "Previous rosters" },
      { href: "/sync", label: "Calendar & email" },
      { href: "/staff", label: "Staff" },
      { href: "/sites", label: "Sites" },
    );
  } else if (actor?.access === "site_manager") {
    items.push({ href: "/staff", label: "My site's staff" }, { href: "/sites", label: "Sites" });
  } else if (actor) {
    items.push({ href: "/sites", label: "Sites" });
  }

  return (
    <header className="bg-brand-800 text-white shadow">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-3 font-semibold">
          {hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/logo.png" alt="Victoria Diagnostic Imaging" className="h-9 w-auto rounded bg-white p-1" />
          ) : (
            <span aria-hidden className="grid h-9 w-9 place-items-center rounded-lg bg-white text-sm font-bold text-brand-800">
              VDI
            </span>
          )}
          <span className="text-lg">Roster</span>
        </Link>
        {actor && <NavLinks items={items} />}
        {actor && (
          <div className="ml-auto flex items-center gap-3 text-sm">
            <Link
              href="/profile"
              aria-label="Open my profile"
              className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-white/10"
              title="Open my profile"
            >
              <StaffAvatar name={actor.name} image={actor.image} size="xs" />
              <span className="hidden sm:inline">
                {actor.name} <span className="text-brand-100">· {ACCESS_LABELS[actor.access]}</span>
              </span>
            </Link>
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/signin" });
              }}
            >
              <button className="rounded-md border border-white/40 px-3 py-1.5 hover:bg-white/10">Sign out</button>
            </form>
          </div>
        )}
      </div>
      {actor?.access === "admin" && isTestMode() && (
        <div className="bg-amber-300 px-4 py-1.5 text-center text-sm font-semibold text-amber-950" role="status">
          TEST MODE: calendar events go to the test calendar and all emails go to you. Real staff are not contacted.
        </div>
      )}
    </header>
  );
}
