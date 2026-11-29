
import Link from "next/link";

import { siteConfig } from "@/config/site";
import MobileNavigation from "./MobileNavigation";
import GlobalSearch from "@/components/layout/GlobalSearch";

export default function Header() {
  return (
    <header className="sticky top-0 z-50 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex min-h-20 w-full max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">

        {/* Brand */}
        <Link
          href="/"
          aria-label={`${siteConfig.brandName} homepage`}
          className="flex min-w-0 shrink-0 items-center gap-3"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#102A43] text-white shadow-sm">
            <svg
              viewBox="0 0 40 40"
              fill="none"
              className="size-7"
              aria-hidden="true"
            >
              <path
                d="M20 4L34 12V28L20 36L6 28V12L20 4Z"
                stroke="currentColor"
                strokeWidth="2"
              />
              <path
                d="M13 27V13H27V27M13 20H27"
                stroke="#60A5FA"
                strokeWidth="2.2"
                strokeLinecap="square"
              />
            </svg>
          </span>

          <span className="flex min-w-0 flex-col leading-tight">
            <span className="text-sm font-bold tracking-wide text-[#102A43]">
              {siteConfig.brandName}
            </span>
          </span>
        </Link>

        {/* Desktop Navigation */}
        <nav
          aria-label="Main navigation"
          className="hidden items-center gap-6 xl:flex"
        >
          {siteConfig.navigation.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="whitespace-nowrap text-sm font-medium text-[#102A43] transition-colors hover:text-blue-600"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Search / CTA / Mobile Menu */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <GlobalSearch />

          <Link
            href={siteConfig.primaryCta.href}
            className="hidden items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold transition hover:bg-blue-700 xl:inline-flex"
            style={{ color: "#ffffff" }}
          >
            {siteConfig.primaryCta.label}

            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="size-4"
              aria-hidden="true"
            >
              <path
                d="M5 12H19M12 5L19 12L12 19"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>

          {/* Mobile / Tablet Navigation */}
          <MobileNavigation />
        </div>
      </div>
    </header>
  );
}
