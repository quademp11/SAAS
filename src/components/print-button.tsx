"use client";

import { Printer } from "lucide-react";

/** Print the current page with the browser's own print dialog. */
export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-1.5 rounded-[9px] border border-line bg-[var(--surface)] px-3 py-2 text-[12.5px] font-medium text-ink hover:border-[var(--line-strong)]"
    >
      <Printer className="h-3.5 w-3.5" aria-hidden />
      {label}
    </button>
  );
}
