import { matchTiers } from '../api';
import { useLocale } from '../i18n/context';
import type { Message, Translate } from '../i18n/messages';
import { formatMinorUnits } from '../ui';
import type { Group, Mark } from './Chart';
import { moneyFields, moneyKeys, moneyValue, sharedIdentifiers, totalsByCurrency } from './dashboardLogic';
import type { Dimension, MoneyField, ReportRow, Selection } from './dashboardLogic';

const statusMessages: Record<string, Message> = {
  exact: 'exact', normalized: 'normalized', near: 'near',
  open: 'open', done: 'done', cancelled: 'cancelled', draft: 'draft', stale: 'stale', approved: 'approved',
  unreviewed: 'unreviewed', verified: 'reportVerified', mismatch: 'reportMismatch', missing: 'reportMissing',
  unresolved: 'reportUnresolved', email: 'reportEmail', phone: 'reportPhone', ipv4: 'reportIpv4',
  url: 'reportUrl', timestamp: 'reportTimestamp', rejected: 'requestRejected', pending_approval: 'requestPending',
  sent_mock: 'requestSimulated', acknowledged: 'requestAcknowledged', responded: 'requestResponded', closed: 'requestClosed',
};

export function statusLabel(value: string, t: Translate) {
  return Object.hasOwn(statusMessages, value) ? t(statusMessages[value]) : value || t('reportUnknown');
}

export function selectionLabel({ dimension, value }: Selection, t: Translate) {
  switch (dimension) {
    case 'money': {
      const [currency, field] = JSON.parse(value) as [string, MoneyField];
      return t(moneyFields[field]) + ' · ' + currency;
    }
    case 'finding':
    case 'evidenceSlice':
    case 'task': {
      const [first, second] = JSON.parse(value) as [string, string];
      const firstLabel = dimension === 'task' ? statusLabel(first, t) : first || t('reportUnknown');
      const secondLabel = dimension === 'task' && !second ? t('reportUnknownPriority') : statusLabel(second, t);
      return firstLabel + ' · ' + secondLabel;
    }
    case 'month': return value || t('reportUnknownOffset');
    case 'from': return t('reportFrom') + ' · ' + value;
    case 'to': return t('reportTo') + ' · ' + value;
    case 'rule': return value;
    case 'evidenceType': return value || t('reportUnknown');
    default: return statusLabel(value, t);
  }
}

function counts(rows: ReportRow[], dimension: Dimension, getId: (row: ReportRow) => string = (row) => row.id) {
  const groups = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const value of row.facets?.[dimension] ?? []) {
      const group = groups.get(value) ?? new Set<string>();
      group.add(getId(row));
      groups.set(value, group);
    }
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

export function moneyRatio(amount: bigint, loss: bigint) {
  return loss > 0n ? Number(amount * 10_000n / loss) / 10_000 : 0;
}

export function useChartGroups(rows: ReportRow[]) {
  const { t, number, locale } = useLocale();
  const countMarks = (dimension: Dimension, groups = counts(rows, dimension)): Mark[] =>
    groups.map(([value, items], tone) => {
      const selection = { dimension, value };
      return { selection, label: selectionLabel(selection, t), display: number(items.size), size: items.size, tone };
    });
  const single = (marks: Mark[]): Group[] => marks.map((mark) => ({ marks: [mark] }));
  const stack = (dimension: 'finding' | 'task'): Group[] => {
    const result = new Map<string, Group>();
    for (const mark of countMarks(dimension)) {
      const [first, second] = JSON.parse(mark.selection.value) as [string, string];
      const group = result.get(first) ?? { label: dimension === 'task' ? statusLabel(first, t) : first, marks: [] };
      if (dimension === 'finding') group.selection = { dimension: 'rule', value: first };
      group.marks.push({ ...mark, label: dimension === 'task' && !second ? t('reportUnknownPriority') : statusLabel(second, t) });
      result.set(first, group);
    }
    return [...result.values()];
  };

  const shared = sharedIdentifiers(rows);
  const identifierCounts = counts(rows.filter((row) => row.identifier && shared.has(row.identifier)),
    'identifier', (row) => row.identifier!);
  const evidence = countMarks('evidenceSlice');
  const matches = new Map(counts(rows, 'matchTier'));

  return {
    money: totalsByCurrency(rows).flatMap(([currency, totals]) => moneyKeys.map((field, tone): Group => ({
      label: currency,
      marks: [{ label: t(moneyFields[field]), selection: { dimension: 'money', value: moneyValue(currency, field) },
        display: formatMinorUnits(totals[field], currency, locale),
        size: moneyRatio(totals[field], totals.loss_minor), tone }],
    }))),
    evidence: evidence.length ? [{ marks: evidence }] : [],
    findings: stack('finding'),
    matches: single(countMarks('matchTier', matchTiers.flatMap((tier) => {
      const items = matches.get(tier);
      return items ? [[tier, items]] : [];
    }))),
    claims: single(countMarks('claim')),
    timeline: single(countMarks('month')),
    tasks: stack('task'),
    identifiers: single(countMarks('identifier', identifierCounts).sort((a, b) => b.size - a.size)),
  };
}
