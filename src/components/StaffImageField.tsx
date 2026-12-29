"use client";

import { useRef, useState } from "react";
import { StaffAvatar } from "./StaffAvatar";

const MAX_OUTPUT_BYTES = 350 * 1024;
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_DIM = 320;
const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

async function resizeImageToDataUrl(file: File): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error("Please select a PNG, JPEG, or WebP photo.");
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error("Image file must be under 10 MB.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read this image file."));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_DIM / Math.max(img.naturalWidth || MAX_DIM, img.naturalHeight || MAX_DIM));
    const width = Math.max(1, Math.round((img.naturalWidth || MAX_DIM) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || MAX_DIM) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas image processing is unavailable in this browser.");
    ctx.drawImage(img, 0, 0, width, height);

    for (const mime of ["image/webp", "image/jpeg", "image/png"] as const) {
      for (const quality of [0.85, 0.72, 0.55]) {
        const dataUrl = canvas.toDataURL(mime, quality);
        if (!dataUrl.startsWith(`data:${mime};base64,`)) continue;
        const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
        const approxBytes = Math.ceil((b64.length * 3) / 4);
        if (approxBytes <= MAX_OUTPUT_BYTES) return dataUrl;
      }
    }
    throw new Error("Compressed image is still too large (max 350 KB). Try a smaller photo.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function StaffImageField({
  name = "image",
  staffName,
  value,
  onChange,
  disabled = false,
}: {
  name?: string;
  staffName: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      onChange(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not process image.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      <input type="hidden" name={name} value={value} />
      <StaffAvatar name={staffName} image={value} size="lg" />
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50">
            <span>{busy ? "Processing…" : value ? "Change photo" : "Upload photo"}</span>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFile}
              disabled={disabled || busy}
              className="sr-only"
            />
          </label>
          {value && (
            <button
              type="button"
              disabled={disabled || busy}
              onClick={() => {
                setError(null);
                onChange("");
              }}
              className="inline-flex min-h-9 items-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:text-slate-400"
            >
              Remove
            </button>
          )}
        </div>
        <p className="text-xs text-slate-500">PNG, JPEG, or WebP. Automatically resized for quick loading.</p>
        {error && <p className="text-xs font-medium text-red-700">{error}</p>}
      </div>
    </div>
  );
}
