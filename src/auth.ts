import NextAuth from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { connectDb } from "@/lib/db";
import { Staff } from "@/lib/models";

/**
 * Sign-in rules: the Google account's verified email must belong to an
 * ACTIVE person on the staff list. Every page and API call also re-checks
 * the staff record on each request (see lib/session.ts), so deactivating
 * someone takes effect immediately, not when their sign-in expires.
 */

async function findActiveStaff(email: string | null | undefined) {
  if (!email) return null;
  await connectDb();
  return Staff.findOne({ email: email.trim().toLowerCase(), active: true }, { name: 1, email: 1 }).lean();
}

const appUrl = process.env.APP_URL?.trim() || "";
const isHttpsPublicApp = /^https:\/\//i.test(appUrl) && !/^https:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(appUrl);

/** Local-only sign-in for previewing before Google is set up. Never in production or public HTTPS hosts. */
export const devLoginEnabled =
  process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "true" && !isHttpsPublicApp;

const providers: Provider[] = [Google];
if (devLoginEnabled) {
  providers.push(
    Credentials({
      id: "dev",
      name: "Development sign-in",
      credentials: { email: { label: "Staff email", type: "email" } },
      async authorize(credentials) {
        const staff = await findActiveStaff(String(credentials?.email ?? ""));
        return staff ? { id: String(staff._id), email: staff.email, name: staff.name } : null;
      },
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  pages: { signIn: "/signin", error: "/signin" },
  trustHost: true,
  callbacks: {
    async signIn({ account, profile, user }) {
      if (account?.provider === "google") {
        if (!profile?.email_verified) return false;
        return Boolean(await findActiveStaff(profile.email));
      }
      if (account?.provider === "dev") return devLoginEnabled && Boolean(await findActiveStaff(user.email));
      return false;
    },
  },
});
