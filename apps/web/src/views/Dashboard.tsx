import { useState } from 'react';
import type { ReactNode } from 'react';
import { getClaims, getFindings, getIdentifiers, getRecovery, getTransactions, listEvidence } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { href } from '../shell/routes';
import type { CasePage } from '../shell/routes';
import { formatMinorUnits, isForbidden, useLoad } from '../ui';

type Scope = { token: string; caseId: string };

function Tile<T>({ scope, page, title, load, children }: {
  scope: Scope; page: CasePage; title: Message; load: (scope: Scope, signal: AbortSignal) => Promise<T>;
  children: (value: T) => ReactNode;
}) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => load(scope, signal), [scope.token, scope.caseId, reload]);
  return <section className="panel summary-tile">
    <h2><a href={href(page, scope.caseId)}>{t(title)}</a></h2>
    {result.status === 'loading' ? <p role="status">{t('loading')}</p>
      : result.status === 'error' ? <>
        <p role="alert">{t(isForbidden(result) ? 'forbidden' : 'failed')}</p>
        <button className="secondary" onClick={() => setReload(reload + 1)}>{t('retry')}</button>
      </> : children(result.value)}
  </section>;
}

const metrics = [
  ['loss_minor', 'loss'], ['refunded_minor', 'refunded'], ['held_minor', 'held'],
  ['outstanding_minor', 'outstanding'], ['unaccounted_minor', 'unaccounted'],
] as const;

export function Dashboard(scope: Scope) {
  const { t, number, locale } = useLocale();
  const count = (value: number, limit?: number) =>
    <p className="summary-count">{number(value)}{value === limit && '+'}</p>;

  return <div className="summary-grid">
    <Tile scope={scope} page="evidence" title="evidence" load={({ token, caseId }, signal) => listEvidence(token, caseId, signal)}>
      {(items) => count(items.length, 200)}
    </Tile>
    <Tile scope={scope} page="lookup" title="identifiers" load={({ token, caseId }, signal) => getIdentifiers(token, caseId, {}, signal)}>
      {({ items }) => count(items.length, 500)}
    </Tile>
    <Tile scope={scope} page="findings" title="findings" load={({ token, caseId }, signal) => getFindings(token, caseId, signal)}>
      {({ findings }) => count(findings.length)}
    </Tile>
    <Tile scope={scope} page="claims" title="claims" load={({ token, caseId }, signal) => getClaims(token, caseId, signal)}>
      {(claims) => <dl className="summary-breakdown">{(['draft', 'stale', 'approved'] as const).map((status) =>
        <div key={status}><dt>{t(status)}</dt><dd>{number(claims.filter((claim) => claim.status === status).length)}</dd></div>)}</dl>}
    </Tile>
    <Tile scope={scope} page="ledger" title="exceptions" load={({ token, caseId }, signal) => getTransactions(token, caseId, signal)}>
      {({ open_exceptions }) => count(open_exceptions.length)}
    </Tile>
    <Tile scope={scope} page="recovery" title="recovery" load={({ token, caseId }, signal) => getRecovery(token, caseId, signal)}>
      {({ totals_by_currency }) => Object.keys(totals_by_currency).length ? Object.entries(totals_by_currency).map(([currency, totals]) =>
        <div key={currency}><h3>{currency}</h3><dl className="summary-breakdown">
          {metrics.map(([key, label]) => <div key={key}><dt>{t(label)}</dt>
            <dd>{formatMinorUnits(totals[key], currency, locale)}</dd></div>)}
        </dl></div>) : <p>{t('noTotals')}</p>}
    </Tile>
  </div>;
}
