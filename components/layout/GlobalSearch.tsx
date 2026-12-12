
"use client";
import { T, t, useLanguage } from "@/components/i18n/LanguageProvider";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { trackConsentedEvent } from "@/lib/traffic-client";

type Suggestion = { id: string; name: string; modelCode: string; slug: string };

export default function GlobalSearch() {
  const { locale } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [searchFailed, setSearchFailed] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const value = query.trim();
    if (!isOpen || value.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/products?q=${encodeURIComponent(value)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Search unavailable");
        const data = await response.json();
        if (!controller.signal.aborted) { setSuggestions(data.products); setSearchFailed(false); }
      } catch {
        if (!controller.signal.aborted) { setSuggestions([]); setSearchFailed(true); }
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const trigger = triggerRef.current;
    inputRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
      if (event.key === "Tab") {
        const elements = dialogRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])');
        if (!elements?.length) return;
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }

    window.addEventListener(
      "keydown",
      handleKeyDown
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleKeyDown
      );
      trigger?.focus();
    };
  }, [isOpen]);

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        aria-label={t("Search products", locale)}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
        className="inline-flex size-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#102A43] transition hover:border-blue-400 hover:text-blue-600"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-5"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-4-4" />
        </svg>
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center px-4 pt-[12vh]">
          <button
            type="button"
            aria-label={t("Close product search", locale)}
            onClick={() => setIsOpen(false)}
            className="absolute inset-0 cursor-default bg-slate-950/60"
          />

          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="global-search-title"
            className="relative z-10 w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-blue-600">
                  GLOBAL ROBOTICS
                </p>

                <h2
                  id="global-search-title"
                  className="mt-2 text-xl font-bold text-[#102A43]"
                >
                  Search Product Catalog
                </h2>
              </div>

              <button
                type="button"
                aria-label={t("Close search", locale)}
                onClick={() => setIsOpen(false)}
                className="inline-flex size-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  className="size-5"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form
              action="/products"
              method="GET"
              onSubmit={() => { trackConsentedEvent("search", "/products"); }}
              className="p-6"
            >
              <label
                htmlFor="global-product-query"
                className="mb-3 block text-sm font-semibold text-[#102A43]"
              >
                What are you looking for?
              </label>

              <input
                ref={inputRef}
                id="global-product-query"
                type="search"
                name="q"
                value={query}
                onChange={(event) => { setQuery(event.target.value); setSuggestions([]); setSearchFailed(false); }}
                required
                maxLength={80}
                placeholder={t("Product name, model or application...", locale)}
                className="w-full rounded-xl border border-slate-300 px-4 py-4 text-sm text-[#102A43] outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />

              {query.trim().length >= 2 && (suggestions.length > 0 || searchFailed) && <div aria-live="polite" className="mt-3 border-t border-slate-100">
                {searchFailed ? <p className="py-3 text-sm text-slate-600"><T k="Suggestions are temporarily unavailable." /></p> : suggestions.map(product => <Link key={product.id} href={`/products/${encodeURIComponent(product.slug)}`} onClick={() => { trackConsentedEvent("search", "/products"); setIsOpen(false); }} className="flex items-center justify-between gap-4 border-b border-slate-100 py-3 text-sm text-slate-800 hover:text-blue-700"><span>{product.name}</span><span className="text-slate-500">{product.modelCode}</span></Link>)}
              </div>}

              <button
                type="submit"
                className="mt-4 w-full rounded-xl bg-blue-600 px-6 py-4 text-sm font-bold text-white transition hover:bg-blue-700"
              >
                <T k="Search Products" /> →
              </button>

            </form>

          </div>
        </div>
      )}
    </>
  );
}
