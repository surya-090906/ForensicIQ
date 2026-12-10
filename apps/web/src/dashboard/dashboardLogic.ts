import type { RecoveryTotals } from '../api';
import type { DashboardData } from './dashboardData';

export const moneyFields = {
  loss_minor: 'loss', refunded_minor: 'refunded', held_minor: 'held',
  outstanding_minor: 'outstanding', unaccounted_minor: 'unaccounted',
} as const;
export type MoneyField = keyof typeof moneyFields;
export const moneyKeys = Object.keys(moneyFields) as MoneyField[];

const dimensions = ['money', 'evidenceType', 'evidenceSlice', 'rule', 'review', 'finding',
  'claim', 'month', 'task', 'identifier', 'matchTier', 'from', 'to'] as const;
export type Dimension = typeof dimensions[number];
export type Filters = Partial<Record<Dimension, string>>;
export type Selection = { dimension: Dimension; value: string };
export type Domain = 'evidence' | 'findings' | 'claims' | 'recovery' | 'timeline' | 'tasks' |
  'lookup' | 'requests' | 'gaps' | 'authenticity' | 'ledger' | 'matches';

export type ReportRow = {
  id: string;
  domain: Domain;
  label: string;
  status?: string;
  facets?: Partial<Record<Dimension, string[]>>;
  evidence?: string[];
  observations?: string[];
  subjects?: string[];
  day?: string;
  currency?: string;
  totals?: RecoveryTotals;
  overdue?: boolean;
  identifier?: string;
  priority?: string;
  links?: { evidenceId: string; observationId?: string }[];
};

export const moneyValue = (currency: string, field: MoneyField) => JSON.stringify([currency, field]);
export const pairValue = (first: string, second: string) => JSON.stringify([first, second]);

function utcDay(value: string | null) {
  return value && /Z$/i.test(value) && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString().slice(0, 10) : undefined;
}

export function sharedIdentifiers(rows: ReportRow[]) {
  const groups = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.identifier) continue;
    const evidence = groups.get(row.identifier) ?? new Set<string>();
    row.evidence?.forEach((id) => evidence.add(id));
    groups.set(row.identifier, evidence);
  }
  return new Set([...groups].filter(([, evidence]) => evidence.size > 1).map(([id]) => id));
}

export function makeRows(data: DashboardData): ReportRow[] {
  const manifest = new Map(data.manifest.items.map((item) => [item.id, item]));
  const transactions = new Map(data.ledger.transactions.map((item) => [item.id, item]));
  const observationEvidence = new Map<string, string>();
  const overdue = new Set(data.handover.open_tasks.filter((task) => task.overdue).map((task) => task.id));
  const tasks = new Map(data.tasks.items.map((task) => [task.id, task]));
  for (const task of data.handover.open_tasks) {
    if (!tasks.has(task.id)) tasks.set(task.id, task);
  }
  for (const item of [...data.timeline.events, ...data.identifiers.items, ...data.ledger.transactions.flatMap((tx) => tx.sources)]) {
    observationEvidence.set(item.observation_id, item.evidence_id);
  }

  const evidenceRecords = new Map(data.evidence.map((item) => [item.id, item.filename]));
  for (const item of data.manifest.items) evidenceRecords.set(item.id, item.filename);
  const evidence: ReportRow[] = [...evidenceRecords].map(([id, label]) => {
    const original = manifest.get(id);
    const status = original?.integrity ?? '';
    return { id, label, domain: 'evidence', evidence: [id], status,
      facets: { evidenceType: [original?.media_type || ''],
        evidenceSlice: [pairValue(original?.media_type || '', status)] } };
  });
  const findings: ReportRow[] = data.findings.findings.map((item, index) => ({
    id: String(index), label: item.summary, status: item.review_status, domain: 'findings',
    evidence: item.evidence_ids, facets: { rule: [item.rule_id], review: [item.review_status],
      finding: [pairValue(item.rule_id, item.review_status)] },
  }));
  const claims: ReportRow[] = data.claims.map((item) => {
    const links = item.sources.flatMap((source) => {
      const evidenceId = observationEvidence.get(source.observation_id);
      return evidenceId ? [{ evidenceId, observationId: source.observation_id }] : [];
    });
    return {
      id: item.id, label: item.proposition, status: item.status, domain: 'claims', links,
      observations: item.sources.map((source) => source.observation_id),
      evidence: links.map((link) => link.evidenceId),
      subjects: [pairValue('claim', item.id)], facets: { claim: [item.status] },
    };
  });
  const recovery: ReportRow[] = data.recovery.transactions.map((item) => {
    const tx = transactions.get(item.transaction_id);
    return { id: item.transaction_id, label: tx?.provider_reference ?? item.transaction_id,
      domain: 'recovery', currency: item.currency, totals: item,
      evidence: tx?.sources.map((source) => source.evidence_id),
      observations: tx?.sources.map((source) => source.observation_id),
      subjects: [pairValue('transaction', item.transaction_id)],
      facets: { money: moneyKeys.filter((field) => item[field] !== 0n).map((field) => moneyValue(item.currency, field)) } };
  });
  const timeline: ReportRow[] = data.timeline.events.map((item, index) => {
    const day = utcDay(item.utc);
    return { id: String(index), label: item.raw, status: day ? undefined : '', domain: 'timeline',
      day, evidence: [item.evidence_id], observations: [item.observation_id],
      links: [{ evidenceId: item.evidence_id, observationId: item.observation_id }],
      facets: { month: [day?.slice(0, 7) ?? ''] } };
  });
  const identifiers: ReportRow[] = data.identifiers.items.map((item) => ({
    id: item.id, label: item.raw, status: item.kind, domain: 'lookup', evidence: [item.evidence_id],
    observations: [item.observation_id], identifier: pairValue(item.kind, item.normalized),
    links: [{ evidenceId: item.evidence_id, observationId: item.observation_id }],
  }));
  const shared = sharedIdentifiers(identifiers);
  for (const row of identifiers) row.facets = { identifier: row.identifier && shared.has(row.identifier) ? [row.status!] : [] };
  const subjects = new Map([...claims, ...recovery].flatMap((row) =>
    (row.subjects ?? []).map((subject) => [subject, row] as const),
  ));

  return [...evidence, ...recovery, ...findings, ...claims, ...timeline, ...identifiers,
    ...data.matches.items.map((item, index): ReportRow => ({
      id: String(index), domain: 'matches', label: item.values.join(' · '), status: item.tier,
      facets: { matchTier: [item.tier] },
      evidence: item.observations.map(({ evidence_id }) => evidence_id),
      observations: item.observations.map(({ observation_id }) => observation_id),
    })),
    ...[...tasks.values()].map((item): ReportRow => {
      // Older servers omit priority. The task status supplies no priority information.
      const priority = 'priority' in item && typeof item.priority === 'string' ? item.priority : '';
      return { id: item.id, label: item.title, status: item.status, domain: 'tasks', priority,
        overdue: overdue.has(item.id), facets: { task: [pairValue(item.status, priority)] } };
    }),
    ...data.requests.items.map((item): ReportRow => ({
      id: item.id, label: item.scope, domain: 'requests', status: item.status,
    })),
    ...data.gaps.gaps.map((item, index): ReportRow => {
      const subject = pairValue(item.subject_kind, item.subject_id);
      const record = subjects.get(subject);
      return { id: String(index), label: item.summary, domain: 'gaps', status: item.review_status,
        evidence: item.subject_kind === 'evidence' ? [item.subject_id] : record?.evidence,
        observations: record?.observations, subjects: [subject] };
    }),
    ...data.authenticity.items.map((item): ReportRow => ({
      id: item.evidence_id, label: item.filename, domain: 'authenticity',
      status: item.status, evidence: [item.evidence_id],
    })),
    ...data.ledger.open_exceptions.map((item): ReportRow => ({
      id: item.id, label: item.provider_reference, domain: 'ledger', status: item.status,
    })),
  ];
}

export function facetValues(rows: ReportRow[], dimension: Dimension) {
  if (dimension === 'money') return [...new Set(rows.flatMap(({ currency }) =>
    currency ? moneyKeys.map((field) => moneyValue(currency, field)) : [],
  ))].sort();
  return [...new Set(rows.flatMap((row) => row.facets?.[dimension] ?? []))].sort();
}

function isDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && utcDay(value + 'T00:00:00Z') === value;
}

export function readFilters(hash: string): Filters {
  try {
    const encoded = new URLSearchParams(hash.split('?')[1]).get('f');
    if (!encoded || encoded.length > 16_384) return {};
    const input: unknown = JSON.parse(encoded);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    return Object.fromEntries(dimensions.flatMap((key) => {
      const value: unknown = (input as Record<string, unknown>)[key];
      return typeof value === 'string' && value.length <= 512 ? [[key, value]] : [];
    }));
  } catch {
    return {};
  }
}

export function validFilters(filters: Filters, rows: ReportRow[]): Filters {
  const result: Filters = {};
  for (const key of dimensions) {
    const value = filters[key];
    if (value === undefined) continue;
    if (key === 'from' || key === 'to' ? isDay(value) : facetValues(rows, key).includes(value)) result[key] = value;
  }
  if (result.from && result.to && result.from > result.to) {
    delete result.from;
    delete result.to;
  }
  return result;
}

export function filterHash(filters: Filters, caseId?: string) {
  const params = new URLSearchParams();
  if (Object.keys(filters).length) params.set('f', JSON.stringify(filters));
  if (caseId && params.has('f')) params.set('case', caseId);
  return params.size ? '#/?' + params : '#/';
}

function relatedKeys(row: ReportRow) {
  return [
    ...(row.evidence ?? []).map((id) => pairValue('evidence', id)),
    ...(row.observations ?? []).map((id) => pairValue('observation', id)),
    ...(row.subjects ?? []),
  ];
}

// Filters select source records first. Related records qualify only through a recorded source or subject link.
export function filterRows(rows: ReportRow[], filters: Filters) {
  const keys = new Map(rows.map((row) => [row, relatedKeys(row)]));
  const predicates = dimensions.flatMap((dimension) => {
    const value = filters[dimension];
    if (value === undefined || dimension === 'from' || dimension === 'to') return [];
    return [{
      direct: (row: ReportRow) => row.facets?.[dimension] !== undefined,
      match: (row: ReportRow) => row.facets?.[dimension]?.includes(value) === true,
    }];
  });
  if (filters.from || filters.to) predicates.push({
    direct: (row) => row.domain === 'timeline',
    match: (row) => !!row.day && (!filters.from || row.day >= filters.from) && (!filters.to || row.day <= filters.to),
  });
  const checks = predicates.map(({ direct, match }) => {
    const linked = new Set(rows.filter(match).flatMap((row) => keys.get(row) ?? []));
    return (row: ReportRow) => direct(row) ? match(row) : keys.get(row)?.some((key) => linked.has(key));
  });
  return rows.filter((row) => checks.every((check) => check(row)));
}

export function totalsByCurrency(rows: ReportRow[]) {
  const totals = new Map<string, RecoveryTotals>();
  for (const row of rows) {
    if (!row.currency || !row.totals) continue;
    const entry = totals.get(row.currency) ?? {
      loss_minor: 0n, refunded_minor: 0n, held_minor: 0n, outstanding_minor: 0n, unaccounted_minor: 0n,
    };
    for (const field of moneyKeys) entry[field] += row.totals[field];
    totals.set(row.currency, entry);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b));
}

export function csv(rows: string[][]) {
  return rows.map((row) => row.map((cell) => {
    const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(cell) ? "'" + cell : cell;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
}
