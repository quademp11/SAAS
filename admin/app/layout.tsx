import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Platform admin",
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-[var(--bg)] text-ink antialiased">{children}</body>
    </html>
  );
}
