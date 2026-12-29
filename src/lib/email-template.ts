/**
 * Branded, responsive, email-client-safe HTML templates for Victoria Diagnostic Imaging.
 * Uses table layout + inline styles so Gmail, Outlook, Apple Mail, and mobile clients render crisply.
 */

export const TEST_MODE_SLOT = "<!--VDI_TEST_MODE_BANNER-->";

export function escapeEmailHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(url: string): string {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return escapeEmailHtml(trimmed);
  return "#";
}

export function roleBadgeHtml(role: string): string {
  const colors: Record<string, { bg: string; fg: string }> = {
    Radiographer: { bg: "#e8effd", fg: "#1d5fd1" },
    Sonographer: { bg: "#f3eefe", fg: "#6d28d9" },
    Receptionist: { bg: "#fef3e2", fg: "#b45309" },
  };
  const c = colors[role] ?? { bg: "#f1f5f9", fg: "#334155" };
  return `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background-color:${c.bg};color:${c.fg};font-size:12px;font-weight:700;line-height:1.2;letter-spacing:0.01em;white-space:nowrap;">${escapeEmailHtml(role)}</span>`;
}

export function infoCalloutHtml(opts: {
  title?: string;
  bodyHtml: string;
  tone?: "brand" | "warn" | "bad" | "ok";
}): string {
  const styles = {
    brand: { bg: "#eef6fb", border: "#0b6aa2", title: "#0a3550", text: "#1b2430" },
    warn: { bg: "#fffbeb", border: "#d97706", title: "#92400e", text: "#78350f" },
    bad: { bg: "#fef2f2", border: "#dc2626", title: "#991b1b", text: "#7f1d1d" },
    ok: { bg: "#ecfdf5", border: "#059669", title: "#065f46", text: "#064e3b" },
  }[opts.tone ?? "brand"];

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:${styles.bg};border-left:4px solid ${styles.border};border-radius:6px;">
      <tr>
        <td style="padding:14px 16px;font-size:14px;line-height:1.55;color:${styles.text};">
          ${opts.title ? `<div style="margin:0 0 4px 0;font-weight:700;color:${styles.title};">${escapeEmailHtml(opts.title)}</div>` : ""}
          <div>${opts.bodyHtml}</div>
        </td>
      </tr>
    </table>
  `.trim();
}

export function ctaButtonHtml(label: string, url: string): string {
  const href = safeHref(url);
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 12px 0;">
      <tr>
        <td align="center" bgcolor="#08476a" style="border-radius:8px;background-color:#08476a;">
          <a href="${href}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:8px;background-color:#08476a;">
            ${escapeEmailHtml(label)} &rarr;
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 18px 0;font-size:12px;line-height:1.5;color:#64748b;word-break:break-all;">
      If the button doesn&rsquo;t open automatically, copy and paste this link into your browser:<br />
      <a href="${href}" style="color:#095783;text-decoration:underline;">${href}</a>
    </p>
  `.trim();
}

export function renderBrandedEmail(opts: {
  preheader?: string;
  category: string;
  title: string;
  subtitle?: string;
  greeting?: string;
  bodyHtml: string;
  footerNote?: string;
}): string {
  const preheader = opts.preheader ? escapeEmailHtml(opts.preheader) : escapeEmailHtml(opts.title);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <meta name="x-apple-disable-message-reformatting" />
  <title>${escapeEmailHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#1b2430;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;">
    <tr>
      <td align="center" style="padding:28px 14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;background-color:#ffffff;border:1px solid #dbe4ee;border-radius:12px;overflow:hidden;box-shadow:0 2px 10px rgba(8,71,106,0.06);">
          <!-- Header Band -->
          <tr>
            <td style="background-color:#08476a;background-image:linear-gradient(135deg,#08476a 0%,#0b6aa2 100%);padding:22px 28px;border-bottom:4px solid #10a39b;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="width:48px;">
                    <div style="width:40px;height:40px;border-radius:9px;background-color:#ffffff;color:#08476a;font-size:14px;font-weight:800;line-height:40px;text-align:center;letter-spacing:0.03em;">VDI</div>
                  </td>
                  <td valign="middle" style="padding-left:12px;">
                    <div style="font-size:17px;font-weight:700;line-height:1.2;color:#ffffff;">Victoria Diagnostic Imaging</div>
                    <div style="font-size:12px;font-weight:500;line-height:1.3;color:#d5e9f5;margin-top:2px;">Staff Roster &amp; Operations</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Test mode slot (filled automatically when TEST_MODE=true) -->
          ${TEST_MODE_SLOT}

          <!-- Title & Intro -->
          <tr>
            <td style="padding:28px 28px 8px 28px;">
              <span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:#eef6fb;color:#08476a;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">${escapeEmailHtml(opts.category)}</span>
              <h1 style="margin:12px 0 6px 0;font-size:22px;font-weight:700;line-height:1.3;color:#0a3550;">${escapeEmailHtml(opts.title)}</h1>
              ${opts.subtitle ? `<p style="margin:0;font-size:14px;line-height:1.5;color:#475569;">${escapeEmailHtml(opts.subtitle)}</p>` : ""}
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:12px 28px 26px 28px;font-size:15px;line-height:1.6;color:#1e293b;">
              ${opts.greeting ? `<p style="margin:0 0 14px 0;">${escapeEmailHtml(opts.greeting)}</p>` : ""}
              ${opts.bodyHtml}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 28px;font-size:12px;line-height:1.55;color:#64748b;">
              ${opts.footerNote ? `<p style="margin:0 0 6px 0;color:#475569;">${escapeEmailHtml(opts.footerNote)}</p>` : ""}
              <p style="margin:0;">Victoria Diagnostic Imaging &middot; Roster Scheduling System</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
