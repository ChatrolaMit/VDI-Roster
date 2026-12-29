import { TEST_MODE_SLOT } from "./email-template";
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
  if (/[\r\n]/.test(to) || /[\r\n]/.test(msg.intendedFor)) {
    return { status: "failed", deliveredTo: "", error: "Invalid characters in email address.", testMode };
  }
  if (testMode && !testRecipient) {
    return { status: "not_sent", deliveredTo: "", error: "Test mode is on but TEST_MODE_EMAIL is not set, so nothing was delivered.", testMode };
  }
  if (!via) {
    return testMode
      ? { status: "not_sent", deliveredTo: to, error: "Test mode: no email provider configured, so this was only logged.", testMode }
      : { status: "failed", deliveredTo: to, error: "No email provider is configured in .env.local.", testMode };
  }
  if (!to) return { status: "failed", deliveredTo: "", error: "No email address.", testMode };

  const cleanSubject = msg.subject.replace(/[\r\n]+/g, " ").trim();
  const cleanIntendedName = msg.intendedName?.replace(/[\r\n]+/g, " ").trim();
  const subject = testMode ? `[TEST for ${cleanIntendedName ?? msg.intendedFor}] ${cleanSubject}` : cleanSubject;
  const banner = testMode
    ? `TEST MODE: this email would have gone to ${cleanIntendedName ? `${cleanIntendedName} ` : ""}<${msg.intendedFor}>.\n\n`
    : "";
  const recipientDisplay = escapeHtml(`${cleanIntendedName ? `${cleanIntendedName} ` : ""}<${msg.intendedFor}>`);
  const htmlWithBanner = (() => {
    if (!testMode) return msg.html.replace(TEST_MODE_SLOT, "");
    if (msg.html.includes(TEST_MODE_SLOT)) {
      const rowBanner = `
        <tr>
          <td style="background-color:#fffbeb;border-bottom:1px solid #fde68a;padding:10px 28px;font-size:13px;line-height:1.45;color:#92400e;">
            <strong>TEST MODE:</strong> this email would have been delivered to <strong>${recipientDisplay}</strong>.
          </td>
        </tr>
      `.trim();
      return msg.html.replace(TEST_MODE_SLOT, rowBanner);
    }
    const inlineBanner = `<div style="background:#fffbeb;border:1px solid #f59e0b;border-radius:6px;padding:10px 14px;margin-bottom:14px;font-family:sans-serif;font-size:13px;color:#92400e;"><strong>TEST MODE:</strong> this email would have gone to ${recipientDisplay}.</div>`;
    return inlineBanner + msg.html;
  })();
  try {
    if (via === "gmail") await sendViaGmail({ to, subject, text: banner + msg.text, html: htmlWithBanner });
    else await viaResend(to, subject, banner + msg.text, htmlWithBanner);
    return { status: "sent", deliveredTo: to, error: "", testMode };
  } catch (e) {
    return { status: "failed", deliveredTo: to, error: e instanceof Error ? e.message : String(e), testMode };
  }
}
