"use client";

import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t, useLanguage } from "@/components/i18n/LanguageProvider";

export default function CatalogFilterDrawer({
  children,
  count,
  clearHref,
}: {
  children: ReactNode;
  count: number;
  clearHref?: string;
}) {
  const { locale } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(count);
  const [announcement, setAnnouncement] = useState("");

  const [previousCount, setPreviousCount] = useState(count);

  if (previousCount !== count) {
    setPreviousCount(count);
    setSelected(count);
  }

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  function openDrawer() {
    dialog.current?.showModal();
    setOpen(true);
    setAnnouncement("");
  }

  function closeDrawer() {
    dialog.current?.close();
  }

  function handleClose() {
    setOpen(false);
    trigger.current?.focus();
  }

  function updateCount() {
    const fields =
      dialog.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select") ?? [];
    setSelected(Array.from(fields).filter((field) => {
      if (field.disabled || field instanceof HTMLInputElement && (field.type === "hidden" ||
          ((field.type === "checkbox" || field.type === "radio") && !field.checked))) return false;
      return field.value.trim() !== "";
    }).length);
  }

  function reset() {
    const fields =
      dialog.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input,select") ?? [];
    fields.forEach((field) => {
      if (field.disabled || field instanceof HTMLInputElement && field.type === "hidden") return;
      if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio")) {
        field.checked = false;
      } else {
        field.value = "";
      }
    });
    updateCount();
    setAnnouncement(t("Filters cleared. Click Apply to update results.", locale));
    const firstField = body.current?.querySelector<HTMLElement>("input,select");
    firstField?.focus();
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openDrawer}
        className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-900 hover:border-blue-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        Filters
        {selected > 0 && <span aria-label={locale === "zh-CN" ? `${selected} ${t("selected filters", locale)}` : `${selected} selected filters`}> ({selected})</span>}
      </button>
      <dialog
        ref={dialog}
        onClose={handleClose}
        onChange={updateCount}
        onClick={(event) => {
          if (event.target === dialog.current) closeDrawer();
        }}
        aria-labelledby="catalog-filter-title"
        className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-[min(100vw,25rem)] max-w-full overflow-hidden bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/50"
      >
        <div className="flex h-full flex-col">
          <header className="flex items-center justify-between border-b p-5">
            <h2 id="catalog-filter-title" className="text-lg font-semibold">
              Product filters
            </h2>
            <button
              ref={closeButton}
              type="button"
              aria-label={t("Close filters", locale)}
              onClick={closeDrawer}
              className="rounded px-2 py-1 text-xl hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              ×
            </button>
          </header>
          <div ref={body} className="min-h-0 flex-1 overflow-y-auto p-5">
            {children}
          </div>
          <p role="status" aria-live="polite" className="sr-only">
            {announcement}
          </p>
          <div className="flex flex-wrap gap-3 border-t p-5">
            <button
              type="button"
              onClick={reset}
              className="flex-1 rounded border border-slate-300 px-4 py-3 font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              Reset
            </button>
            {clearHref && count > 0 && (
              <a
                href={clearHref}
                onClick={closeDrawer}
                className="rounded border border-slate-300 px-4 py-3 text-center font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <FinalUiText k={"Clear"} />
              </a>
            )}
            <button
              type="submit"
              className="flex-1 rounded bg-blue-700 px-4 py-3 font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              Apply
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
