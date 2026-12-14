
import Link from "next/link";
import { siteConfig } from "@/config/site";
import { T, type TranslationKey } from "@/components/i18n/LanguageProvider";

export default function Footer() {
  return (
    <footer data-gr-footer="public" className="border-t border-slate-200 bg-white text-slate-700">
      <div className="mx-auto max-w-[var(--container-width)] px-5 pb-8 pt-16 sm:px-8 lg:px-10">

        {/* Main Footer */}
        <div className="grid gap-12 border-b border-slate-200 pb-12 md:grid-cols-2 lg:grid-cols-4">

          {/* Brand */}
          <div className="lg:col-span-2">
            <Link
              href="/"
              className="inline-flex items-center gap-3"
            >
              <span className="flex size-11 items-center justify-center rounded-lg border border-slate-200 bg-blue-50">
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
                  />
                </svg>
              </span>

              <span className="text-lg font-bold tracking-wider">
                {siteConfig.brandName}
              </span>
            </Link>

            <p className="mt-6 max-w-md text-sm leading-7 text-slate-600">
              <T k="Product availability and specifications are subject to supplier confirmation." />
            </p>

            <Link
              href={siteConfig.primaryCta.href}
              className="mt-6 inline-flex items-center gap-2 rounded-md bg-brand-blue px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
            >
              <T k="Request a Quote" />
              <span aria-hidden="true">→</span>
            </Link>
          </div>

          {/* Products */}
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider">
              Products
            </h3>

            <ul className="mt-6 space-y-4">
              {siteConfig.footer.productLinks.map((item) => (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    className="text-sm text-slate-600 transition-colors hover:text-blue-700"
                  >
                    <T k={item.label as TranslationKey} />
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Company */}
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider">
              Company
            </h3>

            <ul className="mt-6 space-y-4">
              {siteConfig.footer.companyLinks.map((item) => (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    className="text-sm text-slate-600 transition-colors hover:text-blue-700"
                  >
                    <T k={item.label as TranslationKey} />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Bottom Footer */}
        <div className="flex flex-col gap-3 pt-8 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © 2026 {siteConfig.footer.copyright}.
            <T k="All rights reserved." />
          </p>
        </div>
      </div>
    </footer>
  );
}
