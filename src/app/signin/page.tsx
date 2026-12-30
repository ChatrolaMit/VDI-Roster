import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { devLoginEnabled, signIn } from "@/auth";
import { Alert, Button, Card, Loading, inputCls } from "@/components/ui";
import { getActor } from "@/lib/session";

export const metadata = { title: "Sign in" };

const MESSAGES: Record<string, string> = {
  AccessDenied:
    "That Google account is not on the active staff list. Use the email address your manager has on file, or ask an admin to add you.",
  CredentialsSignin: "That email is not on the active staff list.",
  CallbackRouteError:
    "Could not reach the database to sign you in. Check that MongoDB is running (or your IP is whitelisted in Atlas).",
  Configuration: "Sign-in is not set up correctly yet. Please tell an admin.",
};

async function googleSignIn() {
  "use server";
  await signIn("google", { redirectTo: "/" });
}

async function devSignIn(formData: FormData) {
  "use server";
  try {
    await signIn("dev", { email: String(formData.get("email") ?? ""), redirectTo: "/" });
  } catch (err) {
    if (err instanceof AuthError) redirect(`/signin?error=${err.type}`);
    throw err;
  }
}

export default function SignInPage(props: PageProps<"/signin">) {
  return (
    <div className="mx-auto mt-8 max-w-md sm:mt-14">
      <Suspense fallback={<Loading label="Preparing sign-in…" />}>
        <SignInContent searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function SignInContent({ searchParams }: Pick<PageProps<"/signin">, "searchParams">) {
  if (await getActor()) redirect("/");
  const { error } = await searchParams;
  const code = typeof error === "string" ? error : null;
  const googleReady = Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden p-0 sm:p-0">
        <div className="bg-gradient-to-br from-brand-900 via-brand-800 to-[#0d6c96] px-6 py-7 text-white sm:px-7">
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="grid h-11 w-11 place-items-center rounded-xl bg-white text-sm font-extrabold tracking-tight text-brand-900 shadow-sm"
            >
              VDI
            </span>
            <div>
              <h1 className="text-xl font-bold tracking-tight">VDI Roster</h1>
              <p className="text-xs font-medium text-brand-100/90">Victoria Diagnostic Imaging</p>
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-brand-50/95">
            Sign in to view your shifts, update weekly availability, and manage clinic rosters.
          </p>
        </div>

        <div className="space-y-5 p-6 sm:p-7">
          {code && <Alert tone="bad">{MESSAGES[code] ?? "Sign-in failed. Please try again."}</Alert>}

          <form action={googleSignIn}>
            <button
              disabled={!googleReady}
              className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-sm transition-all duration-150 hover:border-slate-400 hover:bg-slate-50 hover:shadow active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5 shrink-0">
                <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
                <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
                <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1z" />
                <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
              </svg>
              Continue with Google
            </button>
          </form>

          {!googleReady && (
            <Alert tone="info">Google sign-in is not connected yet. Follow docs/SETUP.md, part 2.</Alert>
          )}

          <p className="text-center text-xs text-slate-500">
            Access is restricted to active staff accounts on file.
          </p>

          {devLoginEnabled && (
            <form action={devSignIn} className="space-y-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
              <div className="text-xs leading-relaxed text-slate-700">
                <strong className="font-semibold text-slate-900">Local preview sign-in</strong> (this computer only) —
                enter any active staff email. Disabled automatically in production.
              </div>
              <input name="email" type="email" required className={inputCls} placeholder="staff@vicimaging.com.au" />
              <Button kind="secondary" className="w-full">
                Preview sign-in
              </Button>
            </form>
          )}
        </div>
      </Card>
    </div>
  );
}
