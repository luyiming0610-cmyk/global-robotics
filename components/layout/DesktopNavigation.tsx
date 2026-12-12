"use client";

import { LocalizedElement as FinalUiElement } from "@/components/i18n/LanguageProvider";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { PRODUCT_CATEGORIES } from "@/types/product";
import { siteConfig } from "@/config/site";
import { t, useLanguage, type TranslationKey } from "@/components/i18n/LanguageProvider";

export default function DesktopNavigation() {
  const [open, setOpen] = useState<"products" | "solutions" | null>(null);
  const root = useRef<HTMLElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathname = usePathname();
  const { locale } = useLanguage();

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  return (
    <FinalUiElement as="nav" i18nFields={["aria-label"]}
      ref={root}
      aria-label="Main navigation"
      className="hidden items-center gap-6 xl:flex"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(null);
          (event.currentTarget.querySelector(`[data-menu='${open}']`) as HTMLButtonElement | null)?.focus();
        }
      }}
    >
      {siteConfig.navigation.map((item) =>
        item.label === "Products" || item.label === "Solutions" ? (() => {
          const menu = item.label === "Products" ? "products" : "solutions";
          const isOpen = open === menu;
          return (
            <div
              key={item.href}
              className="relative"
              onMouseEnter={() => {
                if (closeTimer.current) clearTimeout(closeTimer.current);
                setOpen(menu);
              }}
              onMouseLeave={() => {
                closeTimer.current = setTimeout(() => setOpen(null), 180);
              }}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setOpen((prev) => (prev === menu ? null : prev));
                }
              }}
            >
              <button
                type="button"
                data-menu={menu}
                aria-expanded={isOpen}
                aria-controls={`nav-${menu}`}
                onClick={() => setOpen(isOpen ? null : menu)}
                className={`flex items-center gap-1 py-4 text-sm font-medium transition-colors hover:text-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  pathname.startsWith(item.href) ? "text-blue-700" : "text-[#102A43]"
                }`}
              >
                {t(item.label as TranslationKey, locale)}
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  className={`transition-transform duration-150 motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
                />
              </button>
              <div
                id={`nav-${menu}`}
                hidden={!isOpen}
                className={`absolute left-1/2 top-full z-50 w-[520px] -translate-x-1/2 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl transition duration-150 motion-reduce:transition-none ${
                  isOpen ? "opacity-100 translate-y-0" : "pointer-events-none opacity-0 -translate-y-1"
                }`}
              >
                <div className="grid grid-cols-[1fr_1fr] gap-4">
                  <div>
                    {(menu === "products"
                      ? PRODUCT_CATEGORIES.map((c) => ({ label: c.label, href: `/products?category=${c.slug}` }))
                      : [
                          { label: "Automation Solutions", href: "/solutions" },
                          { label: "Industries", href: "/industries" },
                          { label: "Product Selection", href: "/product-selection" },
                        ]
                    ).map((link) => (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={() => setOpen(null)}
                        className="block border-b border-slate-100 px-3 py-3 text-sm font-medium text-slate-800 transition-colors hover:bg-blue-50 hover:text-blue-700"
                      >
                        {t(link.label as TranslationKey, locale)} <span aria-hidden="true">↗</span>
                      </Link>
                    ))}
                  </div>
                  <div className="relative min-h-40 overflow-hidden bg-blue-50">
                    <Image
                      src={menu === "products" ? "/robotics-concept-hero.webp" : "/automation-concept.webp"}
                      alt=""
                      fill
                      sizes="260px"
                      className="object-cover object-right"
                    />
                    <span className="absolute bottom-2 right-2 bg-slate-950/70 px-1.5 py-1 text-[10px] text-white">
                      Concept visualization
                    </span>
                  </div>
                </div>
                <Link
                  href={item.href}
                  onClick={() => setOpen(null)}
                  className="mt-5 inline-block text-sm font-semibold text-blue-700 hover:text-blue-900"
                >
                  View all {item.label.toLowerCase()} →
                </Link>
              </div>
            </div>
          );
        })() : (
          <Link
            key={item.href}
            href={item.href}
            aria-current={pathname === item.href ? "page" : undefined}
            className={`whitespace-nowrap text-sm font-medium transition-colors hover:text-blue-600 ${
              pathname === item.href ? "text-blue-700" : "text-[#102A43]"
            }`}
          >
            {t(item.label as TranslationKey, locale)}
          </Link>
        )
      )}
    </FinalUiElement>
  );
}
