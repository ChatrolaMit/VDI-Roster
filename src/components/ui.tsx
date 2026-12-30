import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function PageHeader({ title, intro, actions }: { title: string; intro?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200/80 pb-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-brand-900 sm:text-[1.65rem]">{title}</h1>
        {intro && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-600 sm:text-[0.95rem]">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className = "", ...rest }: ComponentProps<"section">) {
  return (
    <section
      className={`rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_1px_3px_rgba(15,23,42,0.03)] sm:p-6 ${className}`}
      {...rest}
    >
      {children}
    </section>
  );
}

const buttonStyles = {
  primary:
    "bg-brand-700 text-white shadow-sm hover:bg-brand-800 hover:shadow disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none",
  secondary:
    "border border-slate-300/90 bg-white text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-400 hover:bg-slate-50 disabled:text-slate-400 disabled:border-slate-200",
  danger:
    "bg-red-700 text-white shadow-sm hover:bg-red-800 hover:shadow disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none",
};
type ButtonKind = keyof typeof buttonStyles;
const base =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium min-h-10 transition-all duration-150 active:scale-[0.99] disabled:cursor-not-allowed disabled:active:scale-100 whitespace-nowrap";

export function Button({ kind = "primary", className = "", ...rest }: ComponentProps<"button"> & { kind?: ButtonKind }) {
  return <button className={`${base} ${buttonStyles[kind]} ${className}`} {...rest} />;
}

export function ButtonLink({ kind = "primary", className = "", ...rest }: ComponentProps<typeof Link> & { kind?: ButtonKind }) {
  return <Link className={`${base} ${buttonStyles[kind]} ${className}`} {...rest} />;
}

/** Status badges always pair colour with an icon and words. */
export function Badge({ tone, children }: { tone: "ok" | "warn" | "bad" | "info" | "muted"; children: ReactNode }) {
  const styles = {
    ok: "bg-emerald-50 text-emerald-800 ring-emerald-600/25",
    warn: "bg-amber-50 text-amber-900 ring-amber-600/30",
    bad: "bg-red-50 text-red-800 ring-red-600/25",
    info: "bg-brand-50 text-brand-800 ring-brand-600/25",
    muted: "bg-slate-100 text-slate-700 ring-slate-500/20",
  }[tone];
  const icon = { ok: "✓", warn: "!", bad: "✕", info: "i", muted: "–" }[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium leading-tight ring-1 ring-inset whitespace-nowrap ${styles}`}>
      <span aria-hidden className="font-bold">
        {icon}
      </span>
      {children}
    </span>
  );
}

const ROLE_STYLE: Record<string, { abbr: string; cls: string; dot: string }> = {
  Radiographer: { abbr: "RAD", cls: "bg-blue-50 text-blue-800 ring-blue-600/25", dot: "bg-role-rad" },
  Sonographer: { abbr: "SON", cls: "bg-violet-50 text-violet-800 ring-violet-600/25", dot: "bg-role-son" },
  Receptionist: { abbr: "REC", cls: "bg-amber-50 text-amber-900 ring-amber-600/30", dot: "bg-role-rec" },
};

/** Role tag: tinted pill + dot + abbreviation/full name for calm scannability. */
export function RoleTag({ role, full = false }: { role: string; full?: boolean }) {
  const s = ROLE_STYLE[role] ?? {
    abbr: role.slice(0, 3).toUpperCase(),
    cls: "bg-slate-100 text-slate-800 ring-slate-500/25",
    dot: "bg-slate-600",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap ${s.cls}`}
      title={role}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {full ? (
        role
      ) : (
        <>
          <span aria-hidden>{s.abbr}</span>
          <span className="sr-only">{role}</span>
        </>
      )}
    </span>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-slate-800">{label}</span>
      {hint && <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
      {error && <span className="mt-1 block text-xs font-medium text-red-700">{error}</span>}
    </label>
  );
}

export const inputCls =
  "block w-full rounded-lg border border-slate-300/90 bg-white px-3 py-2 text-sm sm:text-[0.95rem] text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors placeholder:text-slate-400 hover:border-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 disabled:bg-slate-50 disabled:text-slate-500";

export function Alert({ tone, children }: { tone: "ok" | "bad" | "warn" | "info"; children: ReactNode }) {
  const styles = {
    ok: "border-emerald-200 border-l-emerald-500 bg-emerald-50/80 text-emerald-950",
    bad: "border-red-200 border-l-red-500 bg-red-50/80 text-red-950",
    warn: "border-amber-200 border-l-amber-500 bg-amber-50/80 text-amber-950",
    info: "border-brand-200 border-l-brand-600 bg-brand-50/80 text-brand-900",
  }[tone];
  const iconCls = {
    ok: "bg-emerald-600 text-white",
    bad: "bg-red-600 text-white",
    warn: "bg-amber-500 text-amber-950",
    info: "bg-brand-700 text-white",
  }[tone];
  const glyph = { ok: "✓", bad: "!", warn: "!", info: "i" }[tone];
  return (
    <div
      role={tone === "bad" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-xl border border-l-4 px-4 py-3 text-sm leading-relaxed ${styles}`}
    >
      <span
        aria-hidden
        className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${iconCls}`}
      >
        {glyph}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="space-y-4 py-4" role="status" aria-live="polite" aria-label={label}>
      <div className="h-8 w-56 animate-pulse rounded-lg bg-slate-200/80" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="h-28 animate-pulse rounded-2xl border border-slate-200/60 bg-white/80" />
        <div className="h-28 animate-pulse rounded-2xl border border-slate-200/60 bg-white/80" />
        <div className="h-28 animate-pulse rounded-2xl border border-slate-200/60 bg-white/80" />
        <div className="h-28 animate-pulse rounded-2xl border border-slate-200/60 bg-white/80" />
      </div>
      <div className="h-52 animate-pulse rounded-2xl border border-slate-200/60 bg-white/80" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-10 text-center">
      <div aria-hidden className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-slate-400">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M20 13V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v6m16 0v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4m16 0h-3.5l-1.5 2h-6L7.5 13H4" />
        </svg>
      </div>
      <p className="text-sm text-slate-600">{children}</p>
    </div>
  );
}
