
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import AssistantLauncher from "@/components/layout/AssistantLauncher";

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
    <div className="flex min-h-screen min-w-0 flex-col">
      <Header />

      <div className="min-w-0 flex-1">
        {children}
      </div>

      <Footer />

      <AssistantLauncher />
    </div>
  );
}
