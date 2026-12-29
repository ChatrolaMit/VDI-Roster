/**
 * Resolve the canonical website origin for email links.
 * Always prefers APP_URL when configured to prevent Host / X-Forwarded-Host spoofing.
 */
export function resolveAppBaseUrl(h: { get(name: string): string | null }): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      // Fall through to validated host header if APP_URL is malformed.
    }
  }
  const rawHost = (h.get("x-forwarded-host") || h.get("host") || "").split(",")[0].trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : "";
  if (!safeHost) return "http://localhost:3000";
  const rawProto = (h.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  const proto = rawProto === "https" || rawProto === "http" ? rawProto : "http";
  return `${proto}://${safeHost}`;
}
