"use client";
const key = "gr-traffic-pending";
type Item = { submissionKey: string; sessionId: string; createdAt: number };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function read(): Item[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value)
      ? value
          .filter(
            (x): x is Item =>
              !!x &&
              typeof x === "object" &&
              uuid.test(x.submissionKey) &&
              uuid.test(x.sessionId) &&
              Number.isFinite(x.createdAt) &&
              x.createdAt <= Date.now() &&
              x.createdAt > Date.now() - 86400000,
          )
          .slice(-20)
      : [];
  } catch {
    return [];
  }
}
export function queueAttribution(submissionKey: string, sessionId: string, visitor: string) {
  try {
    if (
      localStorage.getItem("gr-traffic-consent") !== "yes" ||
      localStorage.getItem("gr-traffic-visitor") !== visitor
    )
      return;
    const items = read();
    if (!items.some((item) => item.submissionKey === submissionKey))
      items.push({ submissionKey, sessionId, createdAt: Date.now() });
    localStorage.setItem(key, JSON.stringify(items.slice(-20)));
    window.dispatchEvent(new Event("gr-attribution-pending"));
  } catch {
    /* Inquiry submission must not depend on optional storage. */
  }
}
export function clearAttributionQueue() {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Browser storage may be unavailable. */
  }
}
export async function retryAttributions() {
  try {
    if (localStorage.getItem("gr-traffic-consent") !== "yes") return;
    const visitor = localStorage.getItem("gr-traffic-visitor");
    if (!visitor || !/^[0-9a-f]{64}$/.test(visitor)) return;
    for (const item of read()) {
      if (localStorage.getItem("gr-traffic-consent") !== "yes") return;
      const result = await fetch("/api/traffic/associate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitor,
          sessionId: item.sessionId,
          submissionKey: item.submissionKey,
        }),
      });
      if (result.status === 200 || result.status === 410)
        localStorage.setItem(
          key,
          JSON.stringify(read().filter((row) => row.submissionKey !== item.submissionKey)),
        );
    }
  } catch {
    /* Retain the queue for a later visit. */
  }
}
