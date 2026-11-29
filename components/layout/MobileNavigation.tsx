"use client";

import Link from "next/link";
import { siteConfig } from "@/config/site";

export default function MobileNavigation() {
  return (
          <details onClick={event => {
      if ((event.target as Element).closest("a")) event.currentTarget.open = false;
    }} onKeyDown={event => {
      if (event.key === "Escape") {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }} className="group relative xl:hidden">
            <summary
              aria-label="Open navigation menu"
              className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg border border-slate-200 text-[#102A43] [&::-webkit-details-marker]:hidden"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="size-6 group-open:hidden"
                aria-hidden="true"
              >
                <path
                  d="M4 7H20M4 12H20M4 17H20"
                  strokeLinecap="round"
                />
              </svg>

              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="hidden size-6 group-open:block"
                aria-hidden="true"
              >
                <path
                  d="M6 6L18 18M18 6L6 18"
                  strokeLinecap="round"
                />
              </svg>
            </summary>

            <div className="absolute right-0 top-[calc(100%+12px)] z-50 w-[min(320px,calc(100vw-24px))] rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl">

              <nav
                aria-label="Mobile navigation"
                className="flex flex-col"
              >
                {siteConfig.navigation.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="rounded-lg px-3 py-3 text-sm font-medium text-[#102A43] transition hover:bg-blue-50 hover:text-blue-700"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>

              <div className="mt-3 border-t border-slate-200 pt-4">
                <Link
                  href={siteConfig.primaryCta.href}
                  className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 text-sm font-bold hover:bg-blue-700"
                  style={{ color: "#ffffff" }}
                >
                  Request a Quote
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </div>
          </details>
  );
}
