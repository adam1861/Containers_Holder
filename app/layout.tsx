import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Robotic Workspace Viewer",
  description: "Import an initial map and inspect the container layout in 3D.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
