import { UserError } from "./errors";

export const MAX_STAFF_IMAGE_BYTES = 350 * 1024; // 350 KB decoded binary

const DATA_URL_RX = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;

function matchesMagicBytes(mime: "png" | "jpeg" | "webp", buf: Buffer): boolean {
  if (mime === "png") {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === "jpeg") {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  // WebP: "RIFF" .... "WEBP"
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

/**
 * Validate and normalize a staff profile image.
 * Allows "" (to clear the image) or a base64 PNG/JPEG/WebP data URL whose
 * decoded binary matches genuine image magic bytes and fits within MAX_STAFF_IMAGE_BYTES.
 */
export function validateStaffImageDataUrl(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";

  const m = DATA_URL_RX.exec(trimmed);
  if (!m) {
    throw new UserError("Profile image must be a PNG, JPEG, or WebP photo.");
  }

  const mime = m[1] as "png" | "jpeg" | "webp";
  const buf = Buffer.from(m[2], "base64");
  if (buf.length === 0 || buf.length > MAX_STAFF_IMAGE_BYTES) {
    throw new UserError("Profile image is too large (maximum 350 KB after compression).");
  }
  if (!matchesMagicBytes(mime, buf)) {
    throw new UserError("Uploaded file is not a valid PNG, JPEG, or WebP image.");
  }

  return `data:image/${mime};base64,${buf.toString("base64")}`;
}
