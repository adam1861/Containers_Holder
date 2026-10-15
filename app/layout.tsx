import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PORTIQUE — Yard Operations",
  description: "Inspect a container yard in 3D and simulate workspace moves.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
