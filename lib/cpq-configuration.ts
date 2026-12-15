import { MAX_LINE_QUANTITY } from "./business-limits";

export const CPQ_CURRENCIES = ["USD", "EUR", "GBP", "CNY"] as const;
export type CpqCurrency = (typeof CPQ_CURRENCIES)[number];
export const CPQ_LIMITS = {
  groups: 30,
  options: 120,
  rules: 300,
  selections: 60,
  tiers: 100,
} as const;
export type CpqGroup = { key: string; label: string; minSelections: number; maxSelections: number };
export type CpqOption = {
  key: string;
  groupKey: string;
  label: string;
  minUnits: number;
  maxUnits: number;
};
export type CpqRule = { kind: string; sourceKey: string; targetKey: string };
export type CpqDefinition = {
  id: string;
  version: number;
  minQuantity: number;
  maxQuantity: number;
  groups: CpqGroup[];
  options: CpqOption[];
  rules: CpqRule[];
};
export type CpqSelection = { key: string; units: number };
export type CpqRequest = { currency: CpqCurrency; selections: CpqSelection[] };
export type CpqIssue = { code: string; message: string; key?: string; relatedKey?: string };
export class CpqError extends Error {
  constructor(
    public readonly code: string,
    public readonly issues: readonly CpqIssue[] = [],
  ) {
    super(code);
    this.name = "CpqError";
  }
}
export const cpqKey = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(v);
export const cpqUuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const cpqInteger = (v: unknown, low: number, high: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= low && v <= high;
export const cpqCurrency = (v: unknown): v is CpqCurrency =>
  typeof v === "string" && (CPQ_CURRENCIES as readonly string[]).includes(v);
function label(v: unknown): boolean {
  return typeof v === "string" && v.length <= 100 && !!v.trim() && !/[\u0000-\u001f\u007f]/.test(v);
}
function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const own = Reflect.ownKeys(value);
  return (
    own.length === keys.length &&
    keys.every(
      (k) =>
        Object.hasOwn(value, k) && "value" in (Object.getOwnPropertyDescriptor(value, k) ?? {}),
    )
  );
}
// No amount, company ID, version ID, quantity, or extra input is accepted from a client.
// Quantity is resolved from the scoped persisted inquiry item in the service.
export function parseCpqRequest(raw: unknown): CpqRequest {
  if (
    !record(raw, ["currency", "selections"]) ||
    !cpqCurrency(raw.currency) ||
    !Array.isArray(raw.selections) ||
    raw.selections.length > CPQ_LIMITS.selections
  )
    throw new CpqError("INVALID_REQUEST");
  const selections: CpqSelection[] = [];
  const seen = new Set<string>();
  for (const entry of raw.selections) {
    if (
      !record(entry, ["key", "units"]) ||
      !cpqKey(entry.key) ||
      !cpqInteger(entry.units, 1, 1000) ||
      seen.has(entry.key)
    )
      throw new CpqError("INVALID_SELECTION");
    seen.add(entry.key);
    selections.push({ key: entry.key, units: entry.units });
  }
  selections.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { currency: raw.currency, selections };
}

// Structural checks also cover contradictory transitive dependencies. This does
// not attempt an unbounded SAT search: the actual selection is always validated.
export function inspectCpqDefinition(def: CpqDefinition): CpqIssue[] {
  const issues: CpqIssue[] = [];
  const issue = (code: string, message: string, key?: string, relatedKey?: string) =>
    issues.push({ code, message, ...(key ? { key } : {}), ...(relatedKey ? { relatedKey } : {}) });
  if (
    !def ||
    !cpqUuid(def.id) ||
    !cpqInteger(def.version, 1, 2147483647) ||
    !cpqInteger(def.minQuantity, 1, MAX_LINE_QUANTITY) ||
    !cpqInteger(def.maxQuantity, def.minQuantity, MAX_LINE_QUANTITY) ||
    !Array.isArray(def.groups) ||
    !Array.isArray(def.options) ||
    !Array.isArray(def.rules) ||
    def.groups.length > CPQ_LIMITS.groups ||
    def.options.length > CPQ_LIMITS.options ||
    def.rules.length > CPQ_LIMITS.rules
  )
    return [
      { code: "INVALID_DEFINITION", message: "Configuration definition or limits are invalid." },
    ];
  const groups = new Map<string, CpqGroup>(),
    options = new Map<string, CpqOption>();
  for (const g of def.groups) {
    if (
      !g ||
      !cpqKey(g.key) ||
      !label(g.label) ||
      groups.has(g.key) ||
      !cpqInteger(g.minSelections, 0, 30) ||
      !cpqInteger(g.maxSelections, g.minSelections, 30)
    ) {
      issue("INVALID_GROUP", "Group definition is invalid.");
      continue;
    }
    groups.set(g.key, g);
  }
  for (const o of def.options) {
    if (
      !o ||
      !cpqKey(o.key) ||
      !label(o.label) ||
      options.has(o.key) ||
      !groups.has(o.groupKey) ||
      !cpqInteger(o.minUnits, 1, 1000) ||
      !cpqInteger(o.maxUnits, o.minUnits, 1000)
    ) {
      issue("INVALID_OPTION", "Option definition is invalid.");
      continue;
    }
    options.set(o.key, o);
  }
  for (const g of groups.values()) {
    const count = [...options.values()].filter((o) => o.groupKey === g.key).length;
    if (g.minSelections > count)
      issue("IMPOSSIBLE_GROUP", `${g.label}: not enough available options.`, g.key);
  }
  const seen = new Set<string>(),
    requires = new Map<string, Set<string>>(),
    excludes: CpqRule[] = [];
  for (const r of def.rules) {
    if (
      !r ||
      !["REQUIRES", "EXCLUDES"].includes(r.kind) ||
      !options.has(r.sourceKey) ||
      !options.has(r.targetKey) ||
      r.sourceKey === r.targetKey ||
      (r.kind === "EXCLUDES" && r.sourceKey >= r.targetKey)
    ) {
      issue("INVALID_RULE", "Rule has invalid endpoints or direction.");
      continue;
    }
    const key = `${r.kind}:${r.sourceKey}:${r.targetKey}`;
    if (seen.has(key)) {
      issue("DUPLICATE_RULE", "Duplicate configuration rule.");
      continue;
    }
    seen.add(key);
    if (r.kind === "EXCLUDES") excludes.push(r);
    else {
      const deps = requires.get(r.sourceKey) ?? new Set<string>();
      deps.add(r.targetKey);
      requires.set(r.sourceKey, deps);
    }
  }
  if (issues.length) return issues;
  for (const key of options.keys()) {
    const closure = new Set<string>(),
      stack = [key];
    while (stack.length) {
      const next = stack.pop()!;
      if (closure.has(next)) continue;
      closure.add(next);
      for (const required of requires.get(next) ?? [])
        if (!closure.has(required)) stack.push(required);
    }
    const conflict = excludes.find((r) => closure.has(r.sourceKey) && closure.has(r.targetKey));
    if (conflict)
      issue(
        "CONTRADICTORY_RULES",
        `${options.get(key)!.label}: its required options exclude one another.`,
        key,
        conflict.targetKey,
      );
    for (const g of groups.values())
      if ([...closure].filter((k) => options.get(k)!.groupKey === g.key).length > g.maxSelections)
        issue(
          "CONTRADICTORY_GROUP",
          `${options.get(key)!.label}: dependencies exceed ${g.label} selection limit.`,
          key,
          g.key,
        );
  }
  return issues;
}
export function validateCpqConfiguration(
  def: CpqDefinition,
  selections: CpqSelection[],
  quantity: number,
): CpqIssue[] {
  const definitionIssues = inspectCpqDefinition(def);
  if (definitionIssues.length) return definitionIssues;
  const issues: CpqIssue[] = [];
  if (!cpqInteger(quantity, def.minQuantity, def.maxQuantity))
    issues.push({
      code: "QUANTITY_RANGE",
      message: `Quantity must be between ${def.minQuantity} and ${def.maxQuantity}.`,
    });
  if (!Array.isArray(selections) || selections.length > CPQ_LIMITS.selections)
    return [...issues, { code: "SELECTION_LIMIT", message: "Too many options." }];
  const options = new Map(def.options.map((o) => [o.key, o])),
    chosen = new Set<string>();
  for (const s of selections) {
    if (!s || !cpqKey(s.key) || !options.has(s.key)) {
      issues.push({
        code: "UNKNOWN_OPTION",
        message: "An option does not belong to this configuration.",
      });
      continue;
    }
    if (chosen.has(s.key)) {
      issues.push({
        code: "DUPLICATE_OPTION",
        message: "An option was selected twice.",
        key: s.key,
      });
      continue;
    }
    chosen.add(s.key);
    const o = options.get(s.key)!;
    if (!cpqInteger(s.units, o.minUnits, o.maxUnits))
      issues.push({
        code: "OPTION_RANGE",
        key: s.key,
        message: `${o.label}: choose ${o.minUnits}–${o.maxUnits} units per product.`,
      });
  }
  for (const g of def.groups) {
    const count = [...chosen].filter((k) => options.get(k)!.groupKey === g.key).length;
    if (count < g.minSelections || count > g.maxSelections)
      issues.push({
        code: "GROUP_SELECTION_RANGE",
        key: g.key,
        message: `${g.label}: select ${g.minSelections}–${g.maxSelections} different options.`,
      });
  }
  for (const r of def.rules) {
    if (!chosen.has(r.sourceKey)) continue;
    const a = options.get(r.sourceKey)!,
      b = options.get(r.targetKey)!;
    if (r.kind === "REQUIRES" && !chosen.has(r.targetKey))
      issues.push({
        code: "REQUIRES",
        key: a.key,
        relatedKey: b.key,
        message: `${a.label} requires ${b.label}.`,
      });
    if (r.kind === "EXCLUDES" && chosen.has(r.targetKey))
      issues.push({
        code: "EXCLUDES",
        key: a.key,
        relatedKey: b.key,
        message: `${a.label} cannot be combined with ${b.label}.`,
      });
  }
  return issues;
}
