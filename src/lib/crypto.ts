import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { UserError } from "./errors";

/**
 * Encryption helpers for sensitive onboarding payroll fields (TFN, BSB, bank account)
 * and SHA-256 hashing for single-use/invite tokens.
 */

function encryptionKey(): Buffer {
  const secret = process.env.ONBOARDING_SECRET?.trim() || process.env.AUTH_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET or ONBOARDING_SECRET must be configured in production.");
    }
    return createHash("sha256").update("vdi-roster-dev-onboarding-key").digest();
  }
  return createHash("sha256").update(secret).digest();
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecret(payload: string): string {
  if (!payload) return "";
  const [ivStr, tagStr, dataStr] = payload.split(".");
  if (!ivStr || !tagStr || !dataStr) return "";
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivStr, "base64url"));
    decipher.setAuthTag(Buffer.from(tagStr, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(dataStr, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new UserError("Could not decrypt saved payroll details. Check that ONBOARDING_SECRET / AUTH_SECRET matches the key used when they were saved.");
  }
}

export function maskTail(value: string, visible = 3): string {
  const clean = value.trim();
  if (!clean) return "";
  if (clean.length <= visible) return "•".repeat(clean.length);
  return `${"•".repeat(Math.max(4, clean.length - visible))}${clean.slice(-visible)}`;
}
