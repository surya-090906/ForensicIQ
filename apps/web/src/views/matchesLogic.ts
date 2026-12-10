import type { PossibleMatch } from '../api';

export type MatchFilters = Partial<Pick<PossibleMatch, 'tier' | 'kind' | 'reason'>>;

export function summarizeMatches(items: readonly PossibleMatch[]) {
  const tier = new Map<PossibleMatch['tier'], number>();
  const kind = new Map<PossibleMatch['kind'], number>();
  const reason = new Map<PossibleMatch['reason'], number>();
  for (const item of items) {
    tier.set(item.tier, (tier.get(item.tier) ?? 0) + 1);
    kind.set(item.kind, (kind.get(item.kind) ?? 0) + 1);
    reason.set(item.reason, (reason.get(item.reason) ?? 0) + 1);
  }
  return { tier, kind, reason };
}

export function filterMatches(items: readonly PossibleMatch[], filters: MatchFilters) {
  return items.filter((item) => (!filters.tier || filters.tier === item.tier)
    && (!filters.kind || filters.kind === item.kind)
    && (!filters.reason || filters.reason === item.reason));
}
