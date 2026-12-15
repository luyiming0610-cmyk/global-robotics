import {
  validateCpqConfiguration,
  type CpqDefinition,
  type CpqSelection,
  type CpqIssue,
} from "./cpq-configuration";

export function optionAvailability(
  def: CpqDefinition,
  selections: CpqSelection[],
  key: string,
  quantity: number,
): { reasons: CpqIssue[]; bundle: CpqSelection[] | null } {
  const option = def.options.find((o) => o.key === key);
  if (!option || selections.some((s) => s.key === key)) return { reasons: [], bundle: null };
  const next = [...selections, { key, units: option.minUnits }];
  const blockers = (candidate: CpqSelection[]) =>
    validateCpqConfiguration(def, candidate, quantity).filter((i) => {
      if (i.code === "QUANTITY_RANGE") return false;
      if (i.code === "GROUP_SELECTION_RANGE") {
        const g = def.groups.find((group) => group.key === i.key);
        if (
          g &&
          candidate.filter((s) => def.options.find((o) => o.key === s.key)?.groupKey === g.key)
            .length < g.minSelections
        )
          return false;
      }
      return true;
    });
  const reasons = blockers(next);
  if (
    !reasons.length ||
    !reasons.some((i) => i.code === "REQUIRES") ||
    reasons.some((i) => i.code !== "REQUIRES")
  )
    return { reasons, bundle: null };
  const keys = new Set(next.map((s) => s.key));
  const stack = [...keys];
  while (stack.length) {
    const current = stack.pop()!;
    for (const r of def.rules)
      if (r.kind === "REQUIRES" && r.sourceKey === current && !keys.has(r.targetKey)) {
        keys.add(r.targetKey);
        stack.push(r.targetKey);
      }
  }
  const bundle = [...next];
  for (const required of keys) {
    if (bundle.some((s) => s.key === required)) continue;
    const item = def.options.find((o) => o.key === required);
    if (!item) return { reasons, bundle: null };
    bundle.push({ key: required, units: item.minUnits });
  }
  return { reasons, bundle: blockers(bundle).length === 0 ? bundle : null };
}
