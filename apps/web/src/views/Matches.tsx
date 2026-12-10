import { useState } from 'react';
import { getMatches, listEvidence, matchTiers } from '../api';
import type { PossibleMatch } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { sourceHref } from '../shell/routes';
import { EmptyState, LoadGate, useLoad } from '../ui';
import { kindLabels } from './identifierLabels';
import { isOcrEvidence } from './evidenceLogic';
import { filterMatches, summarizeMatches } from './matchesLogic';
import type { MatchFilters } from './matchesLogic';
import './matches.css';

const reasons: Record<PossibleMatch['reason'], Message> = {
  identical_raw: 'matchIdentical',
  same_normalized_value: 'matchSameNormalized',
  phone_same_last10: 'matchPhone',
  email_edit_distance_1: 'matchEmail',
  upi_same_handle_other_psp: 'matchUpi',
  ip_same_slash24: 'matchIp',
  url_same_host: 'matchUrl',
  transaction_id_same_ignoring_leading_zeros: 'matchUtr',
  amount_equal_across_evidence: 'matchAmount',
};

export function MatchesView({ token, caseId }: { token: string; caseId: string }) {
  const { t, number } = useLocale();
  const reasonLabel = (reason: PossibleMatch['reason']) => t(reasons[reason] ?? 'reportUnknown');
  const [reload, setReload] = useState(0);
  const [filters, setFilters] = useState<MatchFilters>({});
  const result = useLoad(async (signal) => {
    const [{ items }, evidence] = await Promise.all([
      getMatches(token, caseId, signal),
      listEvidence(token, caseId, signal),
    ]);
    return { items, sources: new Map(evidence.map((item) => [item.id, item])) };
  }, [token, caseId, reload]);

  function chips<K extends keyof MatchFilters>(
    key: K, label: string, values: readonly PossibleMatch[K][],
    counts: ReadonlyMap<PossibleMatch[K], number>, text: (value: PossibleMatch[K]) => string,
  ) {
    return <fieldset className="match-filters">
      <legend>{label}</legend>
      {values.map((value) => <button key={value} type="button" className="secondary report-chip"
        aria-pressed={filters[key] === value} onClick={() => setFilters((current) => ({
          ...current, [key]: current[key] === value ? undefined : value,
        }))}>
        {text(value)} · {number(counts.get(value) ?? 0)}
      </button>)}
    </fieldset>;
  }

  return <>
    <p className="view-note">{t('matchesNotice')}</p>
    <details className="match-help">
      <summary>{t('matchesHow')}</summary>
      <p>{t('matchMethod')}</p>
      <dl>
        <dt>{t('exact')}</dt><dd>{t(reasons.identical_raw)}</dd>
        <dt>{t('normalized')}</dt><dd>{t(reasons.same_normalized_value)}</dd>
        <dt>{t('near')}</dt><dd>{t('matchNearHelp')}
          <ul>{Object.entries(reasons).slice(2).map(([code, description]) => <li key={code}>{t(description)}</li>)}</ul>
        </dd>
      </dl>
    </details>
    <LoadGate result={result} label={t('loading')} rows={3} retryLabel={t('retry')}
      onRetry={() => setReload((version) => version + 1)}>
      {({ items, sources }) => {
        const summary = summarizeMatches(items);
        const visible = filterMatches(items, filters);
        return <>
          {items.length >= 500 && <p className="view-note">{t('reportLimit')}</p>}
          {chips('tier', t('matchTier'), matchTiers, summary.tier, t)}
          {!!items.length && <>
            {chips('kind', t('matchKind'), [...summary.kind.keys()], summary.kind, (kind) => kindLabels[kind] ?? t('reportUnknown'))}
            {chips('reason', t('matchReason'), [...summary.reason.keys()], summary.reason, reasonLabel)}
          </>}
          {!visible.length ? <>
            <EmptyState title={t(items.length ? 'reportNoMatches' : 'matchesEmpty')} />
            {!!items.length && <button type="button" className="secondary" onClick={() => setFilters({})}>{t('reportClear')}</button>}
          </>
            : <ul className="finding-list" aria-label={t('matches')}>
              {visible.map((item, index) => <li key={JSON.stringify([item.kind, item.reason, item.observations, index])} className="finding-card">
                <div className="finding-head">
                  <h3 className="finding-summary">{kindLabels[item.kind] ?? t('reportUnknown')}</h3>
                  <div className="match-badges">
                    <span className="badge">{t(item.tier)}</span>
                    {item.observations.some(({ evidence_id }) => isOcrEvidence(sources.get(evidence_id))) &&
                      <span className="badge badge-warning">{t('fromOcr')}</span>}
                  </div>
                </div>
                <p className="finding-rule">{reasonLabel(item.reason)}</p>
                <ul className="observed-list">{item.values.map((value) => <li key={value}><code>{value}</code></li>)}</ul>
                <ul className="evidence-list">{item.observations.map(({ evidence_id, observation_id, locator }) =>
                  <li key={observation_id}><a href={sourceHref(caseId, evidence_id, observation_id)}>
                    {sources.get(evidence_id)?.filename ?? evidence_id} · {locator}
                  </a></li>)}</ul>
                <p className="finding-limitations">{item.limitations}</p>
              </li>)}
            </ul>}
        </>;
      }}
    </LoadGate>
  </>;
}
