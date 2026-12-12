
import type { Metadata } from "next";

import { siteConfig } from "@/config/site";

import "./globals.css";
import { LanguageProvider } from "@/components/i18n/LanguageProvider";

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
    <html lang={siteConfig.defaultLocale} data-scroll-behavior="smooth">
      <body className="min-h-screen antialiased">
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
