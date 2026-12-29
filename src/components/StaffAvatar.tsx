export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const SIZE_CLS = {
  xs: "h-7 w-7 text-[11px]",
  sm: "h-9 w-9 text-xs",
  md: "h-11 w-11 text-sm",
  lg: "h-16 w-16 text-lg",
  xl: "h-24 w-24 text-2xl",
} as const;

export function StaffAvatar({
  name,
  image,
  size = "sm",
  className = "",
}: {
  name: string;
  image?: string | null;
  size?: keyof typeof SIZE_CLS;
  className?: string;
}) {
  const dims = SIZE_CLS[size];
  const cleanImg = image?.trim() || "";
  if (cleanImg) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={cleanImg}
        alt={name ? `${name} profile photo` : "Profile photo"}
        className={`${dims} shrink-0 rounded-full border border-slate-200 bg-slate-100 object-cover ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`${dims} inline-flex shrink-0 items-center justify-center rounded-full border border-brand-200 bg-brand-50 font-semibold text-brand-800 ${className}`}
    >
      {initialsFor(name)}
    </span>
  );
}
