"use client";

import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { siteConfig } from "@/config/site";
import { PRODUCT_CATEGORIES } from "@/types/product";
import { t, useLanguage, type TranslationKey } from "@/components/i18n/LanguageProvider";

export default function MobileNavigation() {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  const { locale } = useLanguage();

  useEffect(() => {
    if (detailsRef.current?.open) detailsRef.current.open = false;
  }, [pathname]);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (detailsRef.current?.open && !detailsRef.current.contains(event.target as Node)) detailsRef.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  return (
    <details
      ref={detailsRef}
      onClick={(event) => {
        if ((event.target as Element).closest("a")) event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
      className="group relative xl:hidden"
    >
      <FinalUiElement as="summary" i18nFields={["aria-label"]}
        aria-label="Open navigation menu"
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg border border-slate-200 text-[#102A43] transition hover:border-blue-400 [&::-webkit-details-marker]:hidden"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-6 group-open:hidden" aria-hidden="true">
          <path d="M4 7H20M4 12H20M4 17H20" strokeLinecap="round" />
        </svg>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="hidden size-6 group-open:block" aria-hidden="true">
          <path d="M6 6L18 18M18 6L6 18" strokeLinecap="round" />
        </svg>
      </FinalUiElement>

      <div className="absolute right-0 top-[calc(100%+12px)] z-50 w-[min(320px,calc(100vw-24px))] rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl">
        <FinalUiElement as="nav" i18nFields={["aria-label"]} aria-label="Mobile navigation" className="flex flex-col">
          {siteConfig.navigation.map((item) =>
            item.label === "Products" ? (
              <div key={item.href}>
                <Link
                  href="/products"
                  aria-current={pathname === "/products" ? "page" : undefined}
                  className="block rounded-lg px-3 py-3 text-sm font-medium text-[#102A43] hover:bg-blue-50"
                >
                  {t("Products", locale)}
                </Link>
                <details className="group/categories">
                  <summary className="cursor-pointer list-none px-3 py-2 text-sm font-medium text-slate-600 [&::-webkit-details-marker]:hidden">
                    Categories <span aria-hidden="true" className="float-right transition-transform group-open/categories:rotate-180">⌄</span>
                  </summary>
                  <div className="border-l-2 border-blue-100 pl-3">
                    {PRODUCT_CATEGORIES.map((category) => (
                      <Link
                        key={category.slug}
                        href={`/products?category=${category.slug}`}
                        className="block px-3 py-2 text-sm text-slate-700 hover:text-blue-700"
                      >
                        {t(category.label as TranslationKey, locale)}
                      </Link>
                    ))}
                  </div>
                </details>
              </div>
            ) : (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname === item.href ? "page" : undefined}
                className={`rounded-lg px-3 py-3 text-sm font-medium transition hover:bg-blue-50 hover:text-blue-700 ${
                  pathname === item.href ? "bg-blue-50 text-blue-700" : "text-[#102A43]"
                }`}
              >
                {t(item.label as TranslationKey, locale)}
              </Link>
            )
          )}
        </FinalUiElement>

        <div className="mt-3 border-t border-slate-200 pt-4">
          <Link
            href={siteConfig.primaryCta.href}
            className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 text-sm font-bold hover:bg-blue-700"
            style={{ color: "#ffffff" }}
          >
            {t("Request a Quote", locale)}
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    </details>
  );
}
