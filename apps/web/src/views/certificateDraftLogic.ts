import type { CertificateDraft } from '../api';

export const draftTitle = 'Section 63 draft';
export const partBTitle = 'Part B to be completed by an authorized expert';

export function draftFields(part: CertificateDraft['part_a']) {
  return [
    ['Description of record', part.description_of_record],
    ['Hash algorithm', part.hash_algorithm],
    ['Hash value', part.hash_value],
    ['Collected at', part.collected_at],
    ['Collected by', part.collected_by],
    ['Source notes', part.source_notes],
  ];
}

export function custodyLines(events: CertificateDraft['part_a']['custody_events']) {
  return events.map(({ sequence, kind, actor_id, recorded_at }) =>
    `${sequence}. ${kind} · ${actor_id} · ${recorded_at}`);
}

export function buildDraftText(draft: CertificateDraft): string {
  return [
    `DRAFT — ${draftTitle}`,
    '',
    ...draft.notices,
    '',
    'Part A',
    ...draftFields(draft.part_a).map(([label, value]) => `${label}: ${value}`),
    'Custody events',
    ...custodyLines(draft.part_a.custody_events),
    '',
    partBTitle,
  ].join('\n');
}
