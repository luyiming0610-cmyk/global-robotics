
import type { Metadata } from "next";

import { siteConfig } from "@/config/site";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default:
      "Global Robotics | Industrial Automation Solutions",
    template: "%s | Global Robotics",
  },

  description: siteConfig.description,

  applicationName: siteConfig.projectName,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang={siteConfig.defaultLocale}>
      <body className="min-h-screen antialiased">
        {children}
      </body>
    </html>
  );
}
