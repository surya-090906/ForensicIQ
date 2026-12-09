import type { WhatIfScenario } from '../api';
import type { Translate } from '../i18n/messages';

export const exclusionLimit = 50;

export function toggleExclusion(ids: string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((selected) => selected !== id);
  return ids.length < exclusionLimit ? [...ids, id] : ids;
}

export function isStaleScenario(baseline: number, latest?: number): boolean {
  return latest !== undefined && latest > baseline;
}

export function summarizeWhatIf(diff: WhatIfScenario['diff'], t: Translate, number: (value: number) => string) {
  const sentences: string[] = [];
  const { graph, findings, gaps, claims, transactions } = diff;
  if (graph.nodes_removed.length || graph.nodes_no_longer_shared.length || graph.edges_removed) {
    sentences.push(t('whatIfGraphSummary')
      .replace('{nodes}', number(graph.nodes_removed.length))
      .replace('{edges}', number(graph.edges_removed))
      .replace('{shared}', number(graph.nodes_no_longer_shared.length)));
  }
  if (findings.added.length || findings.removed.length || gaps.added.length || gaps.removed.length
    || claims.length || transactions.length) {
    sentences.push(t('whatIfReviewSummary')
      .replace('{findings}', number(findings.added.length + findings.removed.length))
      .replace('{gaps}', number(gaps.added.length + gaps.removed.length))
      .replace('{claims}', number(claims.filter((claim) => claim.would_lose_support || claim.would_have_no_support_left).length))
      .replace('{transactions}', number(transactions.length)));
  }
  return sentences.length ? sentences : [t('whatIfNoChanges')];
}
