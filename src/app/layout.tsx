import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "VDI Roster", template: "%s · VDI Roster" },
  description: "Staff roster for Victoria Diagnostic Imaging",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#08476a",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-AU" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded focus:bg-white focus:p-2">
          Skip to content
        </a>
        <Suspense fallback={<div className="h-16 bg-brand-800" />}>
          <SiteHeader />
        </Suspense>
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-7 sm:px-6">
          {children}
        </main>
        <footer className="border-t border-slate-200/70 bg-white/60 py-4 text-center text-xs text-slate-500">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
            <span>Victoria Diagnostic Imaging · Staff Roster</span>
            <span>No patient information is stored on this system</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
