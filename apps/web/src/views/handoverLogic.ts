import type { Handover } from '../api';

type HandoverFormat = {
  date: (value: string) => string;
  money: (value: bigint, currency: string) => string;
  number: (value: number) => string;
  overdue: string;
};

export function handoverSections(snapshot: Handover, format: HandoverFormat) {
  const { date, money, number } = format;
  return [
    { title: 'Case', lines: [snapshot.case.id, snapshot.case.purpose,
      `Generated ${date(snapshot.generated_at)}`] },
    { title: 'Counts', lines: [
      `Evidence: ${number(snapshot.evidence_count)}`,
      `Observations: ${number(snapshot.observation_count)}`,
      `Claims: ${number(snapshot.claims.draft)} draft, ${number(snapshot.claims.stale)} stale, ${number(snapshot.claims.approved)} approved`,
    ] },
    { title: 'Stale claims', lines: snapshot.stale_claims.map((claim) =>
      `${claim.proposition} — ${claim.stale_reason ?? 'No reason recorded'}`) },
    { title: 'Open tasks', lines: snapshot.open_tasks.map((task) => [
      task.title, task.overdue ? format.overdue : '', task.due_at ? `Due ${date(task.due_at)}` : '',
      task.assignee_id ?? 'Unassigned',
    ].filter(Boolean).join(' · ')) },
    { title: 'Open reconciliation exceptions', lines: snapshot.open_reconciliation_exceptions.map((entry) =>
      `${entry.provider} / ${entry.provider_reference} — ${entry.reason}${entry.detail ? ` · ${entry.detail}` : ''}`) },
    { title: 'Recovery by currency', lines: Object.entries(snapshot.recovery).map(([currency, totals]) =>
      `${currency} — Loss: ${money(totals.loss_minor, currency)} · Refunded: ${money(totals.refunded_minor, currency)} · Held (not recovered): ${money(totals.held_minor, currency)} · Outstanding: ${money(totals.outstanding_minor, currency)} · Unaccounted: ${money(totals.unaccounted_minor, currency)}`) },
    { title: 'Audit chain', lines: [
      `${snapshot.audit.chain_valid ? 'Valid' : 'Invalid'} · Last sequence: ${number(snapshot.audit.last_sequence)}`,
    ] },
  ];
}

export function buildHandoverText(snapshot: Handover, format: HandoverFormat) {
  return [snapshot.case.title, ...handoverSections(snapshot, format).map(({ title, lines }) =>
    [title, ...(lines.length ? lines : ['None'])].join('\n'))].join('\n\n');
}
