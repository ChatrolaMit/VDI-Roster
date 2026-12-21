/**
 * Connect the company Google account (calendar + sending email).
 *
 *   npm run google:connect
 *
 * Opens Google's sign-in page. Sign in with the COMPANY @gmail.com account and
 * allow access. The script then writes these lines into .env.local (it never
 * prints the secret token):
 *   GOOGLE_REFRESH_TOKEN=...
 *   GOOGLE_TEST_CALENDAR_ID=...   (a new "VDI Roster – TEST" calendar, if not set yet)
 *
 * One-time setup in Google Cloud (docs/SETUP.md part 3): add
 *   http://localhost:53682/oauth2callback
 * to the OAuth client's "Authorised redirect URIs".
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { GOOGLE_SCOPES, TIME_ZONE } from "../src/lib/google";

const PORT = 53682;
const REDIRECT = `http://localhost:${PORT}/oauth2callback`;
const ENV_FILE = path.join(process.cwd(), ".env.local");

const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || process.env.AUTH_GOOGLE_ID?.trim();
const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || process.env.AUTH_GOOGLE_SECRET?.trim();
if (!clientId || !clientSecret) {
  console.error("AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET must be in .env.local first (docs/SETUP.md part 2).");
  process.exit(1);
}
if (!fs.existsSync(ENV_FILE)) {
  console.error("No .env.local found. Run this from the project folder.");
  process.exit(1);
}

const state = randomBytes(16).toString("hex");
const authUrl =
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state,
  });

/** Set KEY=value in .env.local, replacing an existing line or adding one. */
function writeEnv(key: string, value: string) {
  const text = fs.readFileSync(ENV_FILE, "utf8");
  const line = `${key}=${value}`;
  const re = new RegExp(`^#?\\s*${key}=.*$`, "m");
  const next = re.test(text) ? text.replace(re, line) : `${text.replace(/\n?$/, "\n")}${line}\n`;
  fs.writeFileSync(ENV_FILE, next, { mode: 0o600 });
}

async function finish(code: string) {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId!, client_secret: clientSecret!, redirect_uri: REDIRECT, grant_type: "authorization_code" }),
  });
  const tokens = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; error?: string; error_description?: string };
  if (!tokenRes.ok || !tokens.refresh_token || !tokens.access_token) {
    throw new Error(`Google did not give a long-lived key: ${tokens.error_description || tokens.error || tokenRes.status}`);
  }
  const auth = { Authorization: `Bearer ${tokens.access_token}` };
  const me = (await (await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: auth })).json()) as { email?: string };

  writeEnv("GOOGLE_REFRESH_TOKEN", tokens.refresh_token);
  let testCal = process.env.GOOGLE_TEST_CALENDAR_ID?.trim();
  if (!testCal) {
    const res = await fetch("https://www.googleapis.com/calendar/v3/calendars", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ summary: "VDI Roster – TEST", timeZone: TIME_ZONE, description: "Test calendar for the VDI Roster website. Safe to delete." }),
    });
    const cal = (await res.json()) as { id?: string; error?: { message?: string } };
    if (!res.ok || !cal.id) throw new Error(`Could not create the test calendar: ${cal.error?.message ?? res.status}`);
    testCal = cal.id;
    writeEnv("GOOGLE_TEST_CALENDAR_ID", testCal);
  }
  return { email: me.email ?? "(unknown)", createdTestCalendar: !process.env.GOOGLE_TEST_CALENDAR_ID };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  if (url.pathname !== "/oauth2callback") {
    res.writeHead(404).end();
    return;
  }
  const page = (title: string, body: string) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>${title}</title><body style="font-family:sans-serif;max-width:40rem;margin:3rem auto"><h1>${title}</h1><p>${body}</p></body>`);
  };
  try {
    if (url.searchParams.get("state") !== state) throw new Error("This sign-in link is out of date. Run the command again.");
    const err = url.searchParams.get("error");
    if (err) throw new Error(`Google said: ${err}`);
    const result = await finish(url.searchParams.get("code") ?? "");
    page("Connected", `The roster website can now use Google Calendar and Gmail as <strong>${result.email}</strong>. You can close this tab.`);
    console.log(`\n✓ Connected as ${result.email}`);
    console.log("✓ Saved GOOGLE_REFRESH_TOKEN in .env.local");
    if (result.createdTestCalendar) console.log('✓ Created the "VDI Roster – TEST" calendar and saved GOOGLE_TEST_CALENDAR_ID');
    console.log("\nIf that is NOT the company account, run this again and choose the right account.");
    console.log("Restart the website (stop it and run npm run dev again) so it picks up the change.");
    server.close();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    page("Not connected", msg);
    console.error(`\n✗ ${msg}`);
    server.close();
    process.exitCode = 1;
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("Opening Google sign-in. Sign in with the COMPANY Google account and allow access.\n");
  console.log("If no browser opens, copy this link into your browser:\n");
  console.log(authUrl, "\n");
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  execFile(opener, [authUrl], () => undefined);
});
