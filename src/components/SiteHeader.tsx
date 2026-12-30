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
    <header className="sticky top-0 z-30 border-b border-white/10 bg-gradient-to-r from-brand-900 via-brand-800 to-[#0a5479] text-white shadow-md shadow-brand-900/10">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 sm:px-6">
        <Link href="/" className="group flex items-center gap-2.5 rounded-lg py-0.5 pr-2 transition-opacity hover:opacity-95">
          {hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/logo.png" alt="Victoria Diagnostic Imaging" className="h-9 w-auto rounded-lg bg-white p-1 shadow-sm" />
          ) : (
            <span
              aria-hidden
              className="grid h-9 w-9 place-items-center rounded-lg bg-white text-xs font-extrabold tracking-tight text-brand-900 shadow-sm ring-1 ring-white/30"
            >
              VDI
            </span>
          )}
          <span className="leading-tight">
            <span className="block text-base font-bold tracking-tight">Roster</span>
            <span className="hidden text-[11px] font-medium text-brand-100/90 lg:block">
              Victoria Diagnostic Imaging
            </span>
          </span>
        </Link>

        {actor && <NavLinks items={items} />}

        {actor && (
          <div className="ml-auto flex items-center gap-2 text-sm">
            <Link
              href="/profile"
              aria-label="Open my profile"
              className="flex items-center gap-2 rounded-full bg-white/10 py-1 pl-1.5 pr-3 ring-1 ring-white/15 transition-colors hover:bg-white/20"
              title="Open my profile"
            >
              <StaffAvatar name={actor.name} image={actor.image} size="xs" />
              <span className="hidden sm:inline font-medium">
                {actor.name} <span className="font-normal text-brand-100/90">· {ACCESS_LABELS[actor.access]}</span>
              </span>
            </Link>
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/signin" });
              }}
            >
              <button className="cursor-pointer rounded-full border border-white/25 px-3 py-1.5 text-xs font-medium text-white/95 transition-colors hover:border-white/50 hover:bg-white/15">
                Sign out
              </button>
            </form>
          </div>
        )}
      </div>

      {actor?.access === "admin" && isTestMode() && (
        <div
          className="border-t border-amber-400/40 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-950"
          role="status"
        >
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="h-2 w-2 rounded-full bg-amber-500" />
            <span>
              <strong>Test Mode active:</strong> calendar events go to the test calendar and emails are routed to you only.
            </span>
          </span>
        </div>
      )}
    </header>
  );
}
