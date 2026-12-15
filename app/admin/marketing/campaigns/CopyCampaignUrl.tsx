"use client";

import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useState } from "react";

export default function CopyCampaignUrl({ url }: { url: string }) {
  const [status, setStatus] = useState("");
  return (
    <div className="mt-4">
      <label className="grid gap-1 text-sm">
        <AdminUiText k={"Campaign URL"} />
        <input
          readOnly
          value={url}
          className="w-full rounded border border-slate-300 bg-slate-50 px-3 py-2"
        />
      </label>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setStatus("Copied");
          } catch {
            setStatus("Copy unavailable; select the URL.");
          }
        }}
        className="mt-2 rounded border px-3 py-2 text-sm font-semibold"
      >
        <AdminUiText k={"Copy link"} />
      </button>
      {status && (
        <span role="status" className="ml-3 text-sm">
          {status}
        </span>
      )}
    </div>
  );
}
