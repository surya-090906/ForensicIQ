import type { Gap } from '../api';

export function groupGaps(gaps: readonly Gap[]) {
  const groups = new Map<string, Gap[]>();
  const sorted = [...gaps].sort((a, b) => a.rule_id.localeCompare(b.rule_id)
    || a.subject_id.localeCompare(b.subject_id));
  for (const gap of sorted) {
    const group = groups.get(gap.rule_id);
    if (group) group.push(gap);
    else groups.set(gap.rule_id, [gap]);
  }
  return [...groups].map(([ruleId, items]) => ({ ruleId, items }));
}
