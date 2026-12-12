"use client";

import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useEffect, useState } from "react";

type OptionItem = { id: string; label: string };

export default function RelationPicker({
  name,
  label,
  type,
  initialId,
  initialLabel,
}: {
  name: string;
  label: string;
  type: "products" | "keywords";
  initialId: string | null;
  initialLabel: string;
}) {
  const [selectedId, setSelectedId] = useState(initialId ?? "");
  const [selectedLabel, setSelectedLabel] = useState(initialLabel);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<OptionItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/admin/marketing/resources/options?type=${type}&q=${encodeURIComponent(q)}&page=${page}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { items: OptionItem[]; total: number; page: number; pages: number };
        if (!controller.signal.aborted) {
          setItems(data.items);
          setTotal(data.total);
          setPages(data.pages);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, q, page, type]);

  return (
    <div className="grid gap-1 text-sm">
      <span>{label}</span>
      <input type="hidden" name={name} value={selectedId} />
      <div className="flex flex-wrap items-center gap-2 rounded border border-slate-300 bg-white p-2">
        <span className="min-w-0 flex-1 truncate text-slate-800">{selectedLabel || <FinalUiText k={"None"} />}</span>
        <button
          type="button"
          onClick={() => { setOpen(!open); setPage(1); }}
          className="rounded border px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50"
        >
          {open ? <FinalUiText k={"Close"} /> : <FinalUiText k={"Select"} />}
        </button>
        {selectedId && (
          <button
            type="button"
            onClick={() => { setSelectedId(""); setSelectedLabel(""); }}
            className="rounded border px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
          ><AdminUiText k={"Clear"} /></button>
        )}
      </div>
      {open && (
        <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2">
          <input
            type="search"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            placeholder={`Search ${type}...`}
            aria-label={`Search ${label.toLowerCase()}`}
            className="w-full rounded border bg-white p-2 text-sm"
          />
          {loading ? (
            <p className="text-xs text-slate-500"><AdminUiText k={"Loading…"} /></p>
          ) : items.length === 0 ? (
            <p className="text-xs text-slate-500"><AdminUiText k={"No matches found."} /></p>
          ) : (
            <ul className="max-h-44 overflow-y-auto divide-y rounded border bg-white">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => { setSelectedId(item.id); setSelectedLabel(item.label); setOpen(false); }}
                    className={`w-full px-3 py-2 text-left text-xs hover:bg-blue-50 ${selectedId === item.id ? "bg-blue-50 font-semibold text-blue-700" : ""}`}
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>{total}{" "}<AdminUiText k={"total · Page"} />{" "}{page} / {pages}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="rounded border bg-white px-2 py-1 disabled:opacity-40"
              ><AdminUiText k={"Prev"} /></button>
              <button
                type="button"
                disabled={page >= pages}
                onClick={() => setPage(p => Math.min(pages, p + 1))}
                className="rounded border bg-white px-2 py-1 disabled:opacity-40"
              ><AdminUiText k={"Next"} /></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
