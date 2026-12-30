/**
 * Google Calendar + Gmail access for the ONE company Google account.
 *
 * Keys come only from .env.local:
 *   GOOGLE_REFRESH_TOKEN     written by `npm run google:connect`
 *   GOOGLE_TEST_CALENDAR_ID  written by `npm run google:connect` (the test calendar)
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET  (default: the sign-in client AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET)
 *
 * Plain REST calls with fetch: no large SDK. Every write uses sendUpdates=none
 * so Google never sends its own invitation emails.
 */

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/gmail.send",
];

export const TIME_ZONE = "Australia/Melbourne";

/** True unless TEST_MODE is exactly "false". Test mode is the safe default. */
export const isTestMode = () => process.env.TEST_MODE !== "false";

export function googleConfig() {
  return {
    clientId: process.env.GOOGLE_CLIENT_ID?.trim() || process.env.AUTH_GOOGLE_ID?.trim() || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || process.env.AUTH_GOOGLE_SECRET?.trim() || "",
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN?.trim() || "",
    testCalendarId: process.env.GOOGLE_TEST_CALENDAR_ID?.trim() || "",
  };
}

/** Why calendar sync cannot run right now, or null when it can. */
export function calendarNotReadyReason(): string | null {
  const c = googleConfig();
  if (!c.clientId || !c.clientSecret) return "Google client id/secret are missing from .env.local.";
  if (!c.refreshToken) return "The company Google account is not connected yet. Run: npm run google:connect";
  // Never fall back to the real site calendars while in test mode.
  if (isTestMode() && !c.testCalendarId) return "Test mode is on but GOOGLE_TEST_CALENDAR_ID is not set. Run: npm run google:connect";
  return null;
}

export class GoogleApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public reason?: string,
  ) {
    super(message);
  }
  /** Worth retrying later (network, rate limit, Google outage). */
  get temporary() {
    if (this.status === 0 || this.status === 429 || this.status >= 500) return true;
    if (this.status === 403) {
      return this.reason === "rateLimitExceeded" || this.reason === "userRateLimitExceeded" || /rate limit|quota/i.test(this.message);
    }
    return false;
  }
}

// ---------------------------------------------------------------- access token

let cached: { token: string; expires: number } | null = null;

async function accessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const c = googleConfig();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: c.clientId,
      client_secret: c.clientSecret,
      refresh_token: c.refreshToken,
      grant_type: "refresh_token",
    }),
  }).catch((e: unknown) => {
    throw new GoogleApiError(0, `Could not reach Google: ${e instanceof Error ? e.message : String(e)}`);
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    // invalid_grant = token revoked or expired (e.g. app left in "Testing" for 7 days).
    throw new GoogleApiError(
      res.status === 400 ? 401 : res.status,
      body.error === "invalid_grant"
        ? "Google refused the saved connection (it was revoked or expired). Run: npm run google:connect"
        : `Google sign-in failed: ${body.error_description || body.error || res.status}`,
    );
  }
  cached = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return cached.token;
}

async function call<T>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const token = await accessToken();
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new GoogleApiError(0, `Could not reach Google: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: { reason?: string }[] } };
  if (!res.ok) {
    const reason = data.error?.errors?.[0]?.reason;
    throw new GoogleApiError(res.status, data.error?.message || `Google returned ${res.status}`, reason);
  }
  return data as T;
}

// ---------------------------------------------------------------- calendar API

export type GEvent = {
  id: string;
  etag?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
  attendees?: { email: string; displayName?: string; responseStatus?: string }[];
  extendedProperties?: { private?: Record<string, string> };
  guestsCanModify?: boolean;
  guestsCanInviteOthers?: boolean;
  guestsCanSeeOtherGuests?: boolean;
  updated?: string;
};

/** The calls the sync engine needs. Swapped for an in-memory fake in tests. */
export interface CalendarApi {
  insertEvent(calendarId: string, event: GEvent): Promise<GEvent>;
  /** With ifMatch, Google refuses (412) if the event changed since that etag. */
  updateEvent(calendarId: string, eventId: string, event: GEvent, ifMatch?: string | null): Promise<GEvent>;
  getEvent(calendarId: string, eventId: string): Promise<GEvent>;
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
  createCalendar(summary: string): Promise<string>;
}

const BASE = "https://www.googleapis.com/calendar/v3";
const cal = (id: string) => `${BASE}/calendars/${encodeURIComponent(id)}`;

export const googleCalendarApi: CalendarApi = {
  insertEvent: (calendarId, event) => call<GEvent>("POST", `${cal(calendarId)}/events?sendUpdates=none`, event),
  updateEvent: (calendarId, eventId, event, ifMatch) =>
    call<GEvent>("PUT", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`, event, ifMatch ? { "If-Match": ifMatch } : {}),
  getEvent: (calendarId, eventId) => call<GEvent>("GET", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`),
  deleteEvent: async (calendarId, eventId) => {
    try {
      await call<void>("DELETE", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`);
    } catch (e) {
      // Already gone is fine.
      if (e instanceof GoogleApiError && (e.status === 404 || e.status === 410)) return;
      throw e;
    }
  },
  createCalendar: async (summary) => (await call<{ id: string }>("POST", `${BASE}/calendars`, { summary, timeZone: TIME_ZONE })).id,
};

let override: CalendarApi | null = null;
/** Tests only: replace Google with a fake. */
export function setCalendarApiForTests(api: CalendarApi | null) {
  override = api;
}
export function calendarApi(): CalendarApi {
  return override ?? googleCalendarApi;
}
export function calendarReady(): boolean {
  return override !== null || calendarNotReadyReason() === null;
}

// ---------------------------------------------------------------- Gmail

export function gmailReady() {
  const c = googleConfig();
  return Boolean(c.clientId && c.clientSecret && c.refreshToken);
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

/** Send one email from the company account. */
export async function sendViaGmail(msg: { to: string; subject: string; text: string; html: string }) {
  if (/[\r\n]/.test(msg.to)) throw new Error("Invalid recipient address.");
  const safeSubject = msg.subject.replace(/[\r\n]+/g, " ").trim();
  const boundary = `vdi_${Math.random().toString(36).slice(2)}`;
  const mime = [
    `To: ${msg.to.trim()}`,
    `Subject: =?UTF-8?B?${b64(safeSubject)}?=`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(msg.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(msg.html),
    `--${boundary}--`,
  ].join("\r\n");
  await call("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    raw: Buffer.from(mime, "utf8").toString("base64url"),
  });
}
