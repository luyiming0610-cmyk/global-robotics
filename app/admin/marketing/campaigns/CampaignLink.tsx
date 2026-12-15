"use client";

import { T as FinalUiText } from "@/components/i18n/LanguageProvider";
import { T as AdminUiText } from "@/components/i18n/LanguageProvider";
import { useMemo, useState } from "react";
import { campaignLink } from "@/lib/campaign-links";

export default function CampaignLink({ origin }: { origin: string | null }) {
  const [path, setPath] = useState("/products");
  const [source, setSource] = useState("");
  const [medium, setMedium] = useState("");
  const [campaign, setCampaign] = useState("");
  const [content, setContent] = useState("");
  const [term, setTerm] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const url = useMemo(() => {
    return campaignLink(origin, path, {
      utm_source: source,
      utm_medium: medium,
      utm_campaign: campaign,
      utm_content: content,
      utm_term: term,
    });
  }, [origin, path, source, medium, campaign, content, term]);
  const field = "w-full rounded border border-slate-300 bg-white px-3 py-2";
  return (
    <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
      {!origin && (
        <p role="status" className="mb-4 text-sm text-amber-800">
          <AdminUiText k={"Configure PUBLIC_SITE_ORIGIN to generate campaign links."} />
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <AdminUiText k={"Target path"} />
          <input
            className={field}
            value={path}
            maxLength={500}
            onChange={(e) => {
              setPath(e.target.value);
              setCopied(false);
            }}
          />
        </label>
        {(
          [
            ["Source", source, setSource],
            ["Medium", medium, setMedium],
            ["Campaign", campaign, setCampaign],
            ["Content", content, setContent],
            ["Term", term, setTerm],
          ] as const
        ).map(([label, value, set]) => (
          <label key={label} className="grid gap-1 text-sm">
            {label}
            <input
              className={field}
              value={value}
              maxLength={100}
              onChange={(e) => {
                set(e.target.value);
                setCopied(false);
              }}
            />
          </label>
        ))}
      </div>
      <label className="mt-5 grid gap-1 text-sm">
        <AdminUiText k={"Campaign URL"} />
        <textarea readOnly value={url} rows={3} className={field} />
      </label>
      <button
        type="button"
        disabled={!url}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setCopyFailed(false);
          } catch {
            setCopyFailed(true);
          }
        }}
        className="mt-4 rounded bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {copied ? <FinalUiText k={"Copied"} /> : <FinalUiText k={"Copy link"} />}
      </button>
      {copyFailed && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          <AdminUiText k={"Could not copy. Select the URL to copy it."} />
        </p>
      )}
    </section>
  );
}
