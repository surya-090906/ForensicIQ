import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocale } from '../i18n/context';
import type { Message, Translate } from '../i18n/messages';
import { href, sourceHref, subjectHref } from '../shell/routes';
import { EmptyState, ErrorState, formatMinorUnits, isForbidden, LoadingSkeleton } from '../ui';
import type { Load } from '../ui';
import { Chart } from './Chart';
import { moneyRatio, selectionLabel, statusLabel, useChartGroups } from './chartData';
import { useDashboardData } from './dashboardData';
import type { DashboardData } from './dashboardData';
import { csv, facetValues, filterHash, filterRows, makeRows, moneyFields, moneyKeys, readFilters, totalsByCurrency, validFilters } from './dashboardLogic';
import type { Dimension, Domain, Filters, MoneyField, ReportRow, Selection } from './dashboardLogic';
import './dashboard.css';

const chartSpecs = [
  { key: 'money', title: 'reportMoney', page: 'recovery', note: 'reportMoneyNote', wide: true },
  { key: 'evidence', title: 'reportEvidence', page: 'evidence', kind: 'donut' },
  { key: 'findings', title: 'reportFindings', page: 'findings' },
  { key: 'matches', title: 'matchBreakdown', page: 'matches' },
  { key: 'claims', title: 'reportClaims', page: 'claims' },
  { key: 'timeline', title: 'reportTimeline', page: 'timeline', note: 'reportTimelineNote', kind: 'timeline', wide: true },
  { key: 'tasks', title: 'reportTasks', page: 'tasks' },
  { key: 'identifiers', title: 'reportIdentifier', page: 'lookup', note: 'reportIdentifierNote' },
] as const;

const countSpecs = [
  { title: 'matches', page: 'matches', included: () => true },
  { title: 'evidence', page: 'evidence', included: () => true },
  { title: 'reportOpenFindings', page: 'findings', included: (row: ReportRow) => row.status === 'unreviewed' },
  { title: 'reportAwaitingClaims', page: 'claims', included: (row: ReportRow) => row.status === 'draft' || row.status === 'stale' },
  { title: 'overdueTasks', page: 'tasks', included: (row: ReportRow) => row.overdue === true },
] as const;

type Scope = { token: string; caseId: string };

function rowLink(caseId: string, row: ReportRow) {
  if (row.domain === 'evidence' || row.domain === 'authenticity') return sourceHref(caseId, row.id);
  if (row.domain === 'recovery') return subjectHref('ledger', caseId, row.id);
  if (row.domain === 'claims') return subjectHref('claims', caseId, row.id);
  const source = row.links?.[0];
  if (source) return sourceHref(caseId, source.evidenceId, source.observationId);
  return href(row.domain, caseId);
}

function MiniBar({ share }: { share: number }) {
  return <svg viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true" className="report-mini">
    <rect width="100" height="5" rx="2" fill="var(--accent-tint)" />
    <rect width={Math.max(0, Math.min(share, 1)) * 100} height="5" rx="2" fill="var(--accent)" />
  </svg>;
}

function Metric({ title, page, caseId, children }: {
  title: Message; page: Domain; caseId: string; children: ReactNode;
}) {
  const { t } = useLocale();
  return <section className="panel report-metric">
    <h2><a href={href(page, caseId)}>{t(title)}</a></h2>
    {children}
  </section>;
}

function Metrics({ rows, all, caseId, action }: { rows: ReportRow[]; all: ReportRow[]; caseId: string; action: ReactNode }) {
  const { t, number, locale } = useLocale();
  const money = totalsByCurrency(rows);
  return <div className="report-metrics">
    {moneyKeys.map((key) => <Metric key={key} title={moneyFields[key]} page="recovery" caseId={caseId}>
      {money.length === 0 ? <><p className="report-note">{t('noTotals')}</p>{action}</> : money.map(([currency, totals]) =>
        <div key={currency} className="report-metric-value">
          <strong>{formatMinorUnits(totals[key], currency, locale)}</strong>
          <span>{currency}</span>
          {totals.loss_minor > 0n && <MiniBar share={moneyRatio(totals[key], totals.loss_minor)} />}
        </div>)}
    </Metric>)}
    {countSpecs.map(({ title, page, included }) => {
      const count = rows.filter((row) => row.domain === page && included(row)).length;
      const total = all.filter((row) => row.domain === page).length;
      return <Metric key={title} title={title} page={page} caseId={caseId}>
        <div className="report-metric-value"><strong>{number(count)}</strong>
          {total > 0 && <MiniBar share={count / total} />}
        </div>
        {total === 0 && <p className="report-note">{t('reportNoMatches')}</p>}
      </Metric>;
    })}
  </div>;
}

function recordCells(row: ReportRow, t: Translate, locale: string, moneyField?: MoneyField) {
  const value = row.totals && row.currency ? (moneyField ? [moneyField] : moneyKeys).map((field) =>
    t(moneyFields[field]) + ' ' + formatMinorUnits(row.totals![field], row.currency, locale)).join(' · ') : '';
  return [t(row.domain), row.label, row.status === undefined ? '' : statusLabel(row.status, t), value];
}

function Records({ rows, caseId, action, moneyField }: {
  rows: ReportRow[]; caseId: string; action: ReactNode; moneyField?: MoneyField;
}) {
  const { t, locale } = useLocale();
  if (!rows.length) return <><EmptyState title={t('reportNoMatches')} />{action}</>;
  return <table className="report-table" aria-label={t('reportDetails')}>
    <thead><tr>{(['reportCategory', 'reportRecord', 'reportStatus', 'reportValue'] as const).map((label) =>
      <th key={label} scope="col">{t(label)}</th>)}</tr></thead>
    <tbody>{rows.map((row) => {
      const [category, label, status, value] = recordCells(row, t, locale, moneyField);
      return <tr key={row.domain + ':' + row.id}>
        <td>{category}</td><th scope="row"><a href={rowLink(caseId, row)}>{label}</a></th>
        <td>{status}</td><td>{value}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function Drawer({ selection, rows, caseId, onClose }: {
  selection: Selection; rows: ReportRow[]; caseId: string; onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const id = useId();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { close.current?.focus(); }, [selection]);
  const field = selection.dimension === 'money' ? (JSON.parse(selection.value) as [string, MoneyField])[1] : undefined;
  return <aside className="panel report-drawer" aria-labelledby={id} onKeyDown={(event) => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); }
  }}>
    <header className="report-chart-header"><h2 id={id}>{t('reportDrill')}</h2>
      <button className="secondary" ref={close} type="button" onClick={onClose}>{t('close')}</button>
    </header>
    <p className="report-note">{selectionLabel(selection, t)}</p>
    {rows.length ? <ul className="report-drill-list">{rows.map((row) =>
      <li key={row.id}>
        {row.domain === 'recovery' ? <a href={rowLink(caseId, row)}>{row.label}</a> : <strong>{row.label}</strong>}
        {field && row.totals && <span>{formatMinorUnits(row.totals[field], row.currency, locale)}</span>}
        {row.domain === 'findings' && (row.evidence ?? []).map((evidenceId) =>
          <a key={evidenceId} href={sourceHref(caseId, evidenceId)}>{t('evidence')} {evidenceId}</a>)}
      </li>)}</ul> : <EmptyState title={t('reportNoMatches')} />}
  </aside>;
}

function exportRecords(rows: ReportRow[], t: Translate, locale: string, field?: MoneyField) {
  const text = csv([
    [t('reportCategory'), t('reportRecord'), t('reportStatus'), t('reportValue')],
    ...rows.map((row) => recordCells(row, t, locale, field)),
  ]);
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'case-report.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Report({ data, caseId }: { data: DashboardData; caseId: string }) {
  const { t, locale, number } = useLocale();
  const [hash, setHash] = useState(() => window.location.hash);
  const [drill, setDrill] = useState<Selection>();
  const [viewRevision, setViewRevision] = useState(0);
  const opener = useRef<HTMLElement | SVGElement | null>(null);
  const all = useMemo(() => makeRows(data), [data]);
  const filters = useMemo(() => validFilters(readFilters(hash), all), [hash, all]);
  const rows = useMemo(() => filterRows(all, filters), [all, filters]);
  const groups = useChartGroups(rows);
  const selections = Object.entries(filters).map(([dimension, value]) => ({ dimension: dimension as Dimension, value }));
  const knownDays = all.flatMap((row) => row.day ? [row.day] : []).sort();
  const [firstDay, lastDay] = [knownDays[0], knownDays.at(-1)];
  const moneyField = filters.money ? (JSON.parse(filters.money) as [string, MoneyField])[1] : undefined;

  useEffect(() => {
    const sync = () => { setHash(window.location.hash); setDrill(undefined); };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  function update(next: Filters) {
    const url = filterHash(next, caseId);
    if (url !== window.location.hash) window.history.pushState(window.history.state, '', url);
    setHash(url);
  }

  function clear() {
    setDrill(undefined);
    update({});
  }

  function remove(dimension: Dimension) {
    const next = { ...filters };
    delete next[dimension];
    setDrill(undefined);
    update(next);
  }

  function select(selection: Selection) {
    const { dimension, value } = selection;
    if (filters[dimension] === value) {
      remove(dimension);
      return;
    }
    const next = { ...filters, [dimension]: value };
    if (dimension === 'rule') delete next.finding;
    if (dimension === 'finding') delete next.rule;
    if (dimension === 'from' && next.to && value > next.to) delete next.to;
    if (dimension === 'to' && next.from && value < next.from) delete next.from;
    update(next);
    if (dimension === 'money' || dimension === 'rule' || dimension === 'finding') {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement || active instanceof SVGElement ? active : null;
      setDrill(selection);
    } else {
      setDrill(undefined);
    }
  }

  function slicer(dimension: 'evidenceType' | 'review', label: Message) {
    return <label>{t(label)}
      <select value={filters[dimension] === undefined ? 'all' : JSON.stringify(filters[dimension])}
        onChange={(event) => event.target.value === 'all' ? remove(dimension)
          : select({ dimension, value: JSON.parse(event.target.value) as string })}>
        <option value="all">{t('reportAll')}</option>
        {facetValues(all, dimension).map((value) => <option value={JSON.stringify(value)} key={value}>
          {selectionLabel({ dimension, value }, t)}
        </option>)}
      </select>
    </label>;
  }

  const clearButton = <button className="secondary" type="button" onClick={clear}>{t('reportClear')}</button>;
  const action = (page: Domain) => selections.length ? clearButton : <a className="report-next" href={href(page, caseId)}>{t(page)}</a>;
  const drillRows = drill ? rows.filter((row) => row.facets?.[drill.dimension]?.includes(drill.value)) : [];

  return <>
    <section className="panel report-controls" aria-label={t('reportTitle')}>
      <div className="report-chart-header">
        <div><h2>{t('reportTitle')}</h2><p className="report-note">{t('reportGuide')}</p></div>
        <div className="report-actions">
          <button type="button" className="secondary" onClick={() => { clear(); setViewRevision((value) => value + 1); }}>{t('reportReset')}</button>
          <button type="button" className="secondary" onClick={() => window.print()}>{t('reportPrint')}</button>
          <button type="button" onClick={() => exportRecords(rows, t, locale, moneyField)}>{t('reportExport')}</button>
        </div>
      </div>
      <div className="report-slicers">
        {(['from', 'to'] as const).map((dimension) =>
          <label key={dimension}>{t(dimension === 'from' ? 'reportFrom' : 'reportTo')}
            <input type="date" value={filters[dimension] ?? ''} min={firstDay} max={lastDay} disabled={!firstDay}
              onChange={(event) => event.target.value ? select({ dimension, value: event.target.value }) : remove(dimension)} />
          </label>)}
        {slicer('evidenceType', 'reportType')}
        {slicer('review', 'reportReview')}
      </div>
      {selections.length > 0 && <div className="report-filters">
        <strong>{t('reportFilters')}</strong>
        <ul>{selections.map((selection) => <li key={selection.dimension}>
          <button className="secondary report-chip" type="button" onClick={() => remove(selection.dimension)}
            aria-label={t('reportRemove').replace('{filter}', selectionLabel(selection, t))}>
            {selectionLabel(selection, t)} <span aria-hidden="true">×</span>
          </button>
        </li>)}</ul>
        {clearButton}
      </div>}
    </section>
    {(data.matches.items.length >= 500 || data.authenticity.truncated || data.identifiers.items.length >= 500 || data.tasks.items.length >= 200) &&
      <p className="report-note">{t('reportLimit')}</p>}
    <Metrics rows={rows} all={all} caseId={caseId} action={action('recovery')} />
    <div className="report-charts" key={viewRevision}>
      {chartSpecs.map((spec) => <div className={'report-chart-slot' + ('wide' in spec ? ' report-wide' : '')} key={spec.key}>
        <Chart title={t(spec.title)} note={'note' in spec ? t(spec.note) : undefined}
          kind={'kind' in spec ? spec.kind : undefined} groups={groups[spec.key]} filters={filters} onSelect={select} action={action(spec.page)} showAction={spec.key === 'matches'} />
      </div>)}
    </div>
    <section className="panel report-records">
      <div className="report-chart-header"><h2>{t('reportDetails')}</h2>
        <p role="status" className="report-note">{t('reportRecordCount').replace('{count}', number(rows.length))}</p></div>
      <Records rows={rows} caseId={caseId} action={action('evidence')} moneyField={moneyField} />
    </section>
    {drill && <Drawer selection={drill} rows={drillRows} caseId={caseId} onClose={() => {
      setDrill(undefined);
      if (opener.current?.isConnected) opener.current.focus();
    }} />}
  </>;
}

function Pending({ result, retry, caseId }: { result: Load<DashboardData>; retry: () => void; caseId: string }) {
  const { t } = useLocale();
  const state = (rows: number) => result.status === 'error'
    ? <ErrorState message={t(isForbidden(result) ? 'forbidden' : 'failed')} onRetry={retry} retryLabel={t('retry')} />
    : <LoadingSkeleton label={t('loading')} rows={rows} />;
  return <>
    <div className="report-metrics">
      {[...moneyKeys.map((key) => ({ title: moneyFields[key], page: 'recovery' as const })), ...countSpecs]
        .map(({ title, page }) => <Metric key={title} title={title} page={page} caseId={caseId}>{state(1)}</Metric>)}
    </div>
    <div className="report-charts">
      {chartSpecs.map((spec) => <section key={spec.key} className={'panel report-chart' + ('wide' in spec ? ' report-wide' : '')}>
        <h2>{t(spec.title)}</h2>{state(2)}
      </section>)}
    </div>
    <section className="panel report-records"><h2>{t('reportDetails')}</h2>{state(2)}</section>
  </>;
}

export function DashboardReport({ token, caseId }: Scope) {
  const [revision, setRevision] = useState(0);
  const result = useDashboardData(token, caseId, revision);
  return <div className="case-report">
    {result.status === 'ready' ? <Report data={result.value} caseId={caseId} />
      : <Pending result={result} caseId={caseId} retry={() => setRevision((value) => value + 1)} />}
  </div>;
}
