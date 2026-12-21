import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function PageHeader({ title, intro, actions }: { title: string; intro?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand-900">{title}</h1>
        {intro && <p className="mt-1 max-w-3xl text-slate-600">{intro}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className = "", ...rest }: ComponentProps<"section">) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white p-5 shadow-sm ${className}`} {...rest}>
      {children}
    </section>
  );
}

const buttonStyles = {
  primary: "bg-brand-700 text-white hover:bg-brand-800 disabled:bg-slate-400",
  secondary: "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:text-slate-400",
  danger: "bg-red-700 text-white hover:bg-red-800 disabled:bg-slate-400",
};
type ButtonKind = keyof typeof buttonStyles;
const base = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium min-h-10";

export function Button({ kind = "primary", className = "", ...rest }: ComponentProps<"button"> & { kind?: ButtonKind }) {
  return <button className={`${base} ${buttonStyles[kind]} ${className}`} {...rest} />;
}

export function ButtonLink({ kind = "primary", className = "", ...rest }: ComponentProps<typeof Link> & { kind?: ButtonKind }) {
  return <Link className={`${base} ${buttonStyles[kind]} ${className}`} {...rest} />;
}

/** Status badges always pair colour with an icon and words. */
export function Badge({ tone, children }: { tone: "ok" | "warn" | "bad" | "info" | "muted"; children: ReactNode }) {
  const styles = {
    ok: "bg-emerald-50 text-emerald-800 ring-emerald-600/30",
    warn: "bg-amber-50 text-amber-900 ring-amber-600/30",
    bad: "bg-red-50 text-red-800 ring-red-600/30",
    info: "bg-brand-50 text-brand-800 ring-brand-600/30",
    muted: "bg-slate-100 text-slate-700 ring-slate-500/30",
  }[tone];
  const icon = { ok: "✓", warn: "!", bad: "✕", info: "i", muted: "–" }[tone];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${styles}`}>
      <span aria-hidden>{icon}</span>
      {children}
    </span>
  );
}

const ROLE_STYLE: Record<string, { abbr: string; cls: string }> = {
  Radiographer: { abbr: "RAD", cls: "bg-role-rad" },
  Sonographer: { abbr: "SON", cls: "bg-role-son" },
  Receptionist: { abbr: "REC", cls: "bg-role-rec" },
};

/** Role tag: colour + abbreviation + full name for screen readers. */
export function RoleTag({ role, full = false }: { role: string; full?: boolean }) {
  const s = ROLE_STYLE[role] ?? { abbr: role.slice(0, 3).toUpperCase(), cls: "bg-slate-600" };
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-semibold text-white ${s.cls}`} title={role}>
      {full ? role : <><span aria-hidden>{s.abbr}</span><span className="sr-only">{role}</span></>}
    </span>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-slate-800">{label}</span>
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      <span className="mt-1 block">{children}</span>
      {error && <span className="mt-1 block text-sm text-red-700">{error}</span>}
    </label>
  );
}

export const inputCls =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 shadow-sm focus:border-brand-600";

export function Alert({ tone, children }: { tone: "ok" | "bad" | "warn" | "info"; children: ReactNode }) {
  const styles = {
    ok: "border-emerald-300 bg-emerald-50 text-emerald-900",
    bad: "border-red-300 bg-red-50 text-red-900",
    warn: "border-amber-300 bg-amber-50 text-amber-950",
    info: "border-brand-100 bg-brand-50 text-brand-900",
  }[tone];
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={`rounded-lg border px-4 py-3 text-sm ${styles}`}>
      {children}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <p className="animate-pulse py-10 text-center text-slate-500">{label}</p>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">{children}</p>;
}
