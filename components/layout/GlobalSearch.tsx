
"use client";

import { useEffect, useState } from "react";

export default function GlobalSearch() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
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
    };
  }, [isOpen]);

  return (
    <>
      <button
        type="button"
        aria-label="Search products"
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
            aria-label="Close product search"
            onClick={() => setIsOpen(false)}
            className="absolute inset-0 cursor-default bg-slate-950/60"
          />

          <div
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
                aria-label="Close search"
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
              className="p-6"
            >
              <label
                htmlFor="global-product-query"
                className="mb-3 block text-sm font-semibold text-[#102A43]"
              >
                What are you looking for?
              </label>

              <input
                id="global-product-query"
                type="search"
                name="q"
                required
                maxLength={80}
                placeholder="Product name, model or application..."
                className="w-full rounded-xl border border-slate-300 px-4 py-4 text-sm text-[#102A43] outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />

              <button
                type="submit"
                className="mt-4 w-full rounded-xl bg-blue-600 px-6 py-4 text-sm font-bold text-white transition hover:bg-blue-700"
              >
                Search Products →
              </button>

              <p className="mt-4 text-center text-xs leading-6 text-slate-500">
                Search the published product catalog.
                Draft and demonstration products
                are not displayed in public results.
              </p>
            </form>

            <div className="border-t border-slate-200 bg-slate-50 px-6 py-4">
              <p className="text-xs text-slate-500">
                Press Esc or use the close button
                to return to the website.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
