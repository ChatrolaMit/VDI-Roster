import { gmailReady, isTestMode, sendViaGmail } from "./google";

/**
 * The ONLY way the app sends email.
 *
 * TEST MODE (the default): every email goes to TEST_MODE_EMAIL, never to the
 * person it is about. With no test address, nothing is delivered at all.
 *
 * Provider: the company Gmail account when connected (EMAIL_PROVIDER=gmail or
 * unset), otherwise Resend when RESEND_API_KEY is set, otherwise log only.
 */

export type DeliveryStatus = "sent" | "failed" | "not_sent";
export type Delivery = { status: DeliveryStatus; deliveredTo: string; error: string; testMode: boolean };

function provider(): "gmail" | "resend" | null {
  const wanted = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  const resend = Boolean(process.env.RESEND_API_KEY?.trim());
  if (wanted === "resend") return resend ? "resend" : null;
  if (wanted === "gmail") return gmailReady() ? "gmail" : null;
  return gmailReady() ? "gmail" : resend ? "resend" : null;
}

export function emailMode(): { testMode: boolean; testRecipient: string; provider: "gmail" | "resend" | null } {
  return { testMode: isTestMode(), testRecipient: process.env.TEST_MODE_EMAIL?.trim() || "", provider: provider() };
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function viaResend(to: string, subject: string, text: string, html: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM?.trim() || "VDI Roster <noreply@vicimaging.com.au>",
      to: [to],
      subject,
      text,
      html,
    }),
  });
  if (!res.ok) throw new Error(`Email provider error (${res.status}): ${(await res.text()).slice(0, 160)}`);
}

export async function deliverEmail(msg: {
  /** The real person's address. Only used when test mode is OFF. */
  intendedFor: string;
  intendedName?: string;
  subject: string;
  text: string;
  html: string;
}): Promise<Delivery> {
  const { testMode, testRecipient, provider: via } = emailMode();
  const to = testMode ? testRecipient : msg.intendedFor;
  if (testMode && !testRecipient) {
    return { status: "not_sent", deliveredTo: "", error: "Test mode is on but TEST_MODE_EMAIL is not set, so nothing was delivered.", testMode };
  }
  if (!via) {
    return testMode
      ? { status: "not_sent", deliveredTo: to, error: "Test mode: no email provider configured, so this was only logged.", testMode }
      : { status: "failed", deliveredTo: to, error: "No email provider is configured in .env.local.", testMode };
  }
  if (!to) return { status: "failed", deliveredTo: "", error: "No email address.", testMode };

  const subject = testMode ? `[TEST for ${msg.intendedName ?? msg.intendedFor}] ${msg.subject}` : msg.subject;
  const banner = testMode
    ? `TEST MODE: this email would have gone to ${msg.intendedName ? `${msg.intendedName} ` : ""}<${msg.intendedFor}>.\n\n`
    : "";
  const htmlBanner = testMode
    ? `<p style="background:#fff3cd;border:1px solid #e0b000;padding:8px"><strong>TEST MODE:</strong> this email would have gone to ${escapeHtml(
        `${msg.intendedName ? `${msg.intendedName} ` : ""}<${msg.intendedFor}>`,
      )}.</p>`
    : "";
  try {
    if (via === "gmail") await sendViaGmail({ to, subject, text: banner + msg.text, html: htmlBanner + msg.html });
    else await viaResend(to, subject, banner + msg.text, htmlBanner + msg.html);
    return { status: "sent", deliveredTo: to, error: "", testMode };
  } catch (e) {
    return { status: "failed", deliveredTo: to, error: e instanceof Error ? e.message : String(e), testMode };
  }
}
