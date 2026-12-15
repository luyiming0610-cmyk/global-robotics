"use client";

export const CONSENT_STORAGE_KEY = "gr-traffic-consent";
export const VISITOR_STORAGE_KEY = "gr-traffic-visitor";
export const SESSION_STORAGE_KEY = "gr-traffic-session";
export const SOURCE_STORAGE_KEY = "gr-traffic-source";
export const LAST_ACTIVITY_KEY = "gr-traffic-last";

export function isCurrentTrafficToken(value: string | null): value is string {
  if (!value || !/^a1[0-9a-f]{62}$/.test(value)) return false;
  const issued = parseInt(value.slice(2, 10), 16);
  const now = Math.floor(Date.now() / 1000);
  return issued <= now + 60 && issued > now - 90 * 86400;
}

export function safeTrafficLabel(value: string | null): string {
  return value && /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,79}$/u.test(value) ? value : "";
}

export type ConsentedTrafficKind =
  | "page_view"
  | "product_view"
  | "search"
  | "compare"
  | "selection"
  | "rfq_list"
  | "rfq_start"
  | "rfq_submit";

/**
 * Emits an anonymous event only when explicit opt-in consent and a non-expired token are present.
 */
export function trackConsentedEvent(kind: ConsentedTrafficKind, path: string): void {
  try {
    if (localStorage.getItem(CONSENT_STORAGE_KEY) !== "yes") return;
    const visitor = localStorage.getItem(VISITOR_STORAGE_KEY);
    if (!isCurrentTrafficToken(visitor)) return;
    const last = Number(sessionStorage.getItem(LAST_ACTIVITY_KEY));
    if (!Number.isFinite(last) || Date.now() - last > 30 * 60000 || last > Date.now()) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      sessionStorage.removeItem(SOURCE_STORAGE_KEY);
    }
    sessionStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    let sessionId = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!sessionId) {
      sessionId = crypto.randomUUID();
      sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    }
    const rawSource = sessionStorage.getItem(SOURCE_STORAGE_KEY);
    const sourceData = rawSource
      ? (JSON.parse(rawSource) as Record<string, string>)
      : { source: "", medium: "", campaign: "" };
    const device =
      window.innerWidth < 768 ? "mobile" : window.innerWidth < 1024 ? "tablet" : "desktop";
    void fetch("/api/traffic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "record",
        consent: true,
        visitor,
        sessionId,
        id: crypto.randomUUID(),
        kind,
        path,
        device,
        source: sourceData.source ?? "",
        medium: sourceData.medium ?? "",
        campaign: sourceData.campaign ?? "",
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* Optional analytics must never block user interactions. */
  }
}
