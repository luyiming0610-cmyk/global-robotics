
"use client";

export default function PrintQuotationButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center justify-center rounded-lg bg-blue-600 px-6 py-3 text-sm font-bold shadow-sm transition hover:bg-blue-700"
      style={{ color: "#FFFFFF" }}
    >
      Print / Save as PDF
    </button>
  );
}
