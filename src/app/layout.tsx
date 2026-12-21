import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = { title: "Pharmacy Desk", description: "Billing and inventory for medical stores" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2f7d6d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
