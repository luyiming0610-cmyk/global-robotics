
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import AssistantLauncher from "@/components/layout/AssistantLauncher";
import TrafficConsent from "@/components/layout/TrafficConsent";
import { Suspense } from "react";

/**
 * Public website layout.
 *
 * Only customer-facing pages use:
 * - Main navigation
 * - Public footer
 * - Floating product advisor
 *
 * Admin pages do not inherit this layout.
 */

export default function SiteLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="site-shell flex min-h-screen min-w-0 flex-col">
      <Header />
      <Suspense fallback={null}><TrafficConsent /></Suspense>

      <div className="min-w-0 flex-1">
        {children}
      </div>

      <AssistantLauncher />
      <Footer />
    </div>
  );
}
