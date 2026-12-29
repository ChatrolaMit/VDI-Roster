import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { auth } from "@/auth";
import { connectDb } from "./db";
import { Staff } from "./models";
import { NotSignedInError, type Actor } from "./permissions";

/**
 * Who is making this request? Reads the sign-in cookie, then loads the
 * CURRENT staff record from the database. Inactive or removed staff get null.
 */
export const getActor = cache(async (): Promise<Actor | null> => {
  // Per-request work: never part of a prerendered page.
  await connection();
  const session = await auth();
  const email = session?.user?.email?.toLowerCase();
  if (!email) return null;
  await connectDb();
  const s = await Staff.findOne(
    { email, active: true },
    { name: 1, email: 1, image: 1, access: 1, managedSiteIds: 1 },
  ).lean();
  if (!s) return null;
  return {
    staffId: String(s._id),
    name: s.name,
    email: s.email,
    image: s.image ?? "",
    access: s.access,
    managedSiteIds: (s.managedSiteIds ?? []).map(String),
  };
});

/** For pages: send signed-out visitors to the sign-in page. */
export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect("/signin");
  return actor;
}

/** For API routes and server actions: throw (401) when signed out. */
export async function requireApiActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new NotSignedInError();
  return actor;
}
