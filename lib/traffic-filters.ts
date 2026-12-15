export type TrafficQuery = {
  days?: string;
  start?: string;
  end?: string;
  source?: string;
  campaign?: string;
  interval?: string;
  product?: string;
  model?: string;
};
function day(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value ? d : null;
}
export function trafficFilters(query: TrafficQuery, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const endDefault = new Date(today.getTime() + 86400000);
  if (
    (query.days && !["7", "30", "90", "custom"].includes(query.days)) ||
    (query.interval && !["day", "week", "month"].includes(query.interval))
  )
    return null;
  const days = ["7", "30", "90", "custom"].includes(query.days ?? "") ? query.days! : "30";
  let start: Date, end: Date;
  if (days === "custom") {
    const a = day(query.start),
      b = day(query.end);
    if (!a || !b || a > b || b > today || a.getTime() < today.getTime() - 89 * 86400000)
      return null;
    start = a;
    end = new Date(b.getTime() + 86400000);
  } else {
    start = new Date(endDefault.getTime() - Number(days) * 86400000);
    end = endDefault;
  }
  const label = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,79}$/u;
  if (
    (query.source && !label.test(query.source)) ||
    (query.campaign && !label.test(query.campaign))
  )
    return null;
  if (
    (query.product && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(query.product)) ||
    (query.product?.length ?? 0) > 120 ||
    (query.model && !["first", "last"].includes(query.model))
  )
    return null;
  const interval = ["day", "week", "month"].includes(query.interval ?? "")
    ? query.interval!
    : "day";
  return {
    start,
    end,
    days,
    source: query.source ?? "",
    campaign: query.campaign ?? "",
    interval,
    product: query.product ?? "",
    model: query.model ?? "first",
  };
}
