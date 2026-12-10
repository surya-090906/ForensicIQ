import { useState } from 'react';
import type { ReactNode } from 'react';
import { getAuthenticity, getClaims, getFindings, getGaps, getHandover, getIdentifiers, getRecovery, getTransactions, listEvidence, listRequests } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { Icon } from '../shell/Icon';
import { href } from '../shell/routes';
import type { CasePage } from '../shell/routes';
import { formatMinorUnits, isForbidden, LoadingSkeleton, useLoad } from '../ui';
import type { Load } from '../ui';
import { needsAuthenticityReview } from './authenticityLogic';
import { isOpenRequest } from './requestLogic';

type Scope = { token: string; caseId: string };

function Tile<T>({ scope, page, title, load, children }: {
  scope: Scope; page: CasePage; title: Message; load: (scope: Scope, signal: AbortSignal) => Promise<T>;
  children: (value: T) => ReactNode;
}) {
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => load(scope, signal), [scope.token, scope.caseId, reload]);
  return <SummaryTile {...{ scope, page, title, result }} retry={() => setReload(reload + 1)}>{children}</SummaryTile>;
}

function SummaryTile<T>({ scope, page, title, result, retry, children }: {
  scope: Scope; page: CasePage; title: Message; result: Load<T>; retry: () => void;
  children: (value: T) => ReactNode;
}) {
  const { t } = useLocale();
  return <section className="panel summary-tile">
    <h2><a href={href(page, scope.caseId)}>{t(title)}<Icon name={page} /></a></h2>
    {result.status === 'loading' ? <LoadingSkeleton label={t('loading')} rows={1} />
      : result.status === 'error' ? <>
        <p role="alert">{t(isForbidden(result) ? 'forbidden' : 'failed')}</p>
        <button className="secondary" onClick={retry}>{t('retry')}</button>
      </> : children(result.value)}
  </section>;
}

const metrics = [
  ['loss_minor', 'loss'], ['refunded_minor', 'refunded'], ['held_minor', 'held'],
  ['outstanding_minor', 'outstanding'], ['unaccounted_minor', 'unaccounted'],
] as const;

export function Dashboard(scope: Scope) {
  const { t, number, locale } = useLocale();
  const [taskRevision, setTaskRevision] = useState(0);
  const handover = useLoad((signal) => getHandover(scope.token, scope.caseId, signal),
    [scope.token, scope.caseId, taskRevision]);
  const count = (value: number, limit?: number) =>
    <p className="summary-count">{number(value)}{value === limit && '+'}</p>;

  return <>
    <div className="dashboard-actions">
      <a className="action-link" href={href('search', scope.caseId)}><Icon name="search" />{t('searchEvidence')}</a>
      <a className="action-link secondary" href={href('handover', scope.caseId)}><Icon name="handover" />{t('handover')}</a>
    </div>
    <div className="summary-grid">
      {(['openTasks', 'overdueTasks'] as const).map((title) =>
        <SummaryTile key={title} scope={scope} page="tasks" title={title} result={handover}
          retry={() => setTaskRevision((current) => current + 1)}>
          {({ open_tasks }) => count(title === 'openTasks' ? open_tasks.length : open_tasks.filter((task) => task.overdue).length)}
        </SummaryTile>)}
      <Tile scope={scope} page="requests" title="requests" load={({ token, caseId }, signal) => listRequests(token, caseId, signal)}>
        {({ items }) => <dl className="summary-breakdown">
          <div><dt>{t('open')}</dt><dd>{number(items.filter((item) => isOpenRequest(item.status)).length)}</dd></div>
          <div><dt>{t('overdue')}</dt><dd>{number(items.filter((item) => item.overdue).length)}</dd></div>
        </dl>}
      </Tile>
      <Tile scope={scope} page="evidence" title="evidence" load={({ token, caseId }, signal) => listEvidence(token, caseId, signal)}>
        {(items) => count(items.length, 200)}
      </Tile>
      <Tile scope={scope} page="lookup" title="identifiers" load={({ token, caseId }, signal) => getIdentifiers(token, caseId, {}, signal)}>
        {({ items }) => count(items.length, 500)}
      </Tile>
      <Tile scope={scope} page="findings" title="findings" load={({ token, caseId }, signal) => getFindings(token, caseId, signal)}>
        {({ findings }) => count(findings.length)}
      </Tile>
      <Tile scope={scope} page="gaps" title="openGaps" load={({ token, caseId }, signal) => getGaps(token, caseId, signal)}>
        {({ gaps }) => count(gaps.length)}
      </Tile>
      <Tile scope={scope} page="authenticity" title="authenticityReviewItems" load={({ token, caseId }, signal) => getAuthenticity(token, caseId, signal)}>
        {({ items, truncated }) => <>
          {count(items.filter(needsAuthenticityReview).length)}
          {truncated && <p className="view-note">{t('authenticityTruncated')}</p>}
        </>}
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
    </div>
  </>;
}
