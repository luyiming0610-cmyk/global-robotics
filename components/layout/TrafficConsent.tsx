"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { T, t, useLanguage } from "@/components/i18n/LanguageProvider";
import { clearAttributionQueue, retryAttributions } from "@/lib/traffic-pending";
import {
  CONSENT_STORAGE_KEY,
  isCurrentTrafficToken,
  LAST_ACTIVITY_KEY,
  safeTrafficLabel,
  SESSION_STORAGE_KEY,
  SOURCE_STORAGE_KEY,
  VISITOR_STORAGE_KEY,
} from "@/lib/traffic-client";

export default function TrafficConsent() {
  const { locale } = useLanguage();
  const pathname = usePathname();
  const queryString = useSearchParams().toString();
  const [choice, setChoice] = useState<"yes" | "no" | "unset" | "loading">("loading");
  const [error, setError] = useState(false);
  const [grantError, setGrantError] = useState(false);
  const retrying = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      const stored = localStorage.getItem(CONSENT_STORAGE_KEY), visitor = localStorage.getItem(VISITOR_STORAGE_KEY);
      setChoice(stored === "yes" && isCurrentTrafficToken(visitor) ? "yes" : stored === "no" ? "no" : "unset");
      if (stored === "no" && visitor) setError(true);
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === CONSENT_STORAGE_KEY && event.newValue !== "yes") setChoice("no"); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    if (choice !== "yes") return;
    const retry = () => { if (retrying.current) return; retrying.current = true; void retryAttributions().finally(() => { retrying.current = false; }); };
    retry();
    const interval = setInterval(retry, 30000);
    window.addEventListener("gr-attribution-pending", retry);
    return () => { clearInterval(interval); window.removeEventListener("gr-attribution-pending", retry); };
  }, [choice]);
  useEffect(() => {
    if (choice !== "yes" || !pathname || localStorage.getItem(CONSENT_STORAGE_KEY) !== "yes") return;
    const visitor = localStorage.getItem(VISITOR_STORAGE_KEY); if (!isCurrentTrafficToken(visitor)) return;
    const last = Number(sessionStorage.getItem(LAST_ACTIVITY_KEY));
    if (!Number.isFinite(last) || Date.now() - last > 30 * 60000 || last > Date.now()) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      sessionStorage.removeItem(SOURCE_STORAGE_KEY);
    }
    sessionStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    let sessionId = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!sessionId) { sessionId = crypto.randomUUID(); sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId); }
    let source = sessionStorage.getItem(SOURCE_STORAGE_KEY);
    const q = new URLSearchParams(queryString);
    const incoming = {
      source: safeTrafficLabel(q.get("utm_source")),
      medium: safeTrafficLabel(q.get("utm_medium")),
      campaign: safeTrafficLabel(q.get("utm_campaign")),
    };
    if (incoming.source && incoming.medium && incoming.campaign) {
      source = JSON.stringify(incoming);
      sessionStorage.setItem(SOURCE_STORAGE_KEY, source);
    } else if (!source) {
      source = JSON.stringify({ source: "", medium: "", campaign: "" });
      sessionStorage.setItem(SOURCE_STORAGE_KEY, source);
    }
    const data = JSON.parse(source) as Record<string, string>;
    const device = innerWidth < 768 ? "mobile" : innerWidth < 1024 ? "tablet" : "desktop";
    const base = { action: "record", consent: true, visitor, sessionId, path: pathname, device, ...data };
    const send = (kind: string) => {
      void fetch("/api/traffic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...base, id: crypto.randomUUID(), kind }),
        keepalive: true,
      }).catch(() => {});
    };
    send("page_view");
    if (/^\/products\//.test(pathname)) send("product_view");
    else if (pathname === "/products" && (q.get("q")?.trim() || q.get("category")?.trim() || q.get("application")?.trim())) send("search");
    else if (pathname === "/compare-products") send("compare");
    else if (pathname === "/product-selection") send("selection");
    else if (pathname === "/rfq") send(location.search.includes("list=1") ? "rfq_list" : "rfq_start");
  }, [choice, pathname, queryString]);
  async function decide(allow: boolean) {
    setError(false);
    setGrantError(false);
    if (!allow) {
      // Stop collection immediately, even if the deletion request fails.
      localStorage.setItem(CONSENT_STORAGE_KEY, "no"); setChoice("no");
      clearAttributionQueue();
      const visitor = localStorage.getItem(VISITOR_STORAGE_KEY);
      if (visitor) {
        try {
          const response = await fetch("/api/traffic", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "withdraw", visitor }) });
          if (!response.ok) throw new Error();
        } catch { setError(true); return; }
      }
      localStorage.removeItem(VISITOR_STORAGE_KEY);
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      sessionStorage.removeItem(SOURCE_STORAGE_KEY);
      sessionStorage.removeItem(LAST_ACTIVITY_KEY);
    } else {
      const previous = localStorage.getItem(VISITOR_STORAGE_KEY);
      if (previous && !isCurrentTrafficToken(previous)) {
        try {
          const removed = await fetch("/api/traffic", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "withdraw", visitor: previous }) });
          if (!removed.ok) throw new Error();
          localStorage.removeItem(VISITOR_STORAGE_KEY);
          sessionStorage.removeItem(SESSION_STORAGE_KEY);
          sessionStorage.removeItem(SOURCE_STORAGE_KEY);
          sessionStorage.removeItem(LAST_ACTIVITY_KEY);
          clearAttributionQueue();
        } catch { setError(true); return; }
      }
      if (!isCurrentTrafficToken(localStorage.getItem(VISITOR_STORAGE_KEY))) {
        try {
          const granted = await fetch("/api/traffic", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "grant", consent: true }) });
          const result = await granted.json();
          if (!granted.ok || !isCurrentTrafficToken(result.visitor)) throw new Error();
          localStorage.setItem(VISITOR_STORAGE_KEY, result.visitor);
        } catch { setGrantError(true); return; }
      }
    }
    localStorage.setItem(CONSENT_STORAGE_KEY, allow ? "yes" : "no"); setChoice(allow ? "yes" : "no");
  }
  if (choice === "loading") return null;
  if (choice !== "unset" && !error && pathname !== "/privacy") return null;
  if (choice !== "unset" && !error) return <div className="mx-auto w-full max-w-3xl px-4 py-3 text-center text-sm"><button type="button" className="text-blue-700 underline" onClick={() => void decide(choice !== "yes")}>{choice === "yes" ? t("Withdraw analytics consent", locale) : t("Allow analytics", locale)}</button></div>;
  return <div className="mx-auto w-full max-w-sm px-4 py-3 sm:fixed sm:bottom-4 sm:left-1/2 sm:z-40 sm:-translate-x-1/2 sm:px-0" role="region" aria-label={t("Analytics privacy", locale)}><div className="rounded-xl border border-slate-200 bg-white p-4 text-center text-sm text-slate-900 shadow-lg">{!error ? <><p><T k="Allow anonymous analytics?" /></p><div className="mt-3 grid grid-cols-2 gap-3"><button type="button" className="rounded bg-blue-700 px-4 py-2 font-semibold text-white" onClick={() => void decide(true)}><T k="Accept" /></button><button type="button" className="rounded border border-slate-300 px-4 py-2 font-semibold text-slate-900" onClick={() => void decide(false)}><T k="Decline" /></button></div></> : <><p role="alert"><T k="Unable to remove analytics data." /></p><button type="button" className="mt-2 text-blue-700 underline" onClick={() => void decide(false)}><T k="Retry removal" /></button></>}{grantError && <p role="alert" className="mt-2"><T k="Unable to enable analytics. Please try again." /></p>}</div></div>;
}
