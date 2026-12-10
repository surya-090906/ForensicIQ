import type { ImportFile, ImportStatus } from '../api';

export const importStatuses = ['ingested', 'failed', 'skipped', 'pending'] as const;

export function groupImportStatuses<T extends { status: ImportStatus }>(files: readonly T[]) {
  const groups: Record<ImportStatus, T[]> = { ingested: [], failed: [], skipped: [], pending: [] };
  for (const file of files) groups[file.status]?.push(file);
  return groups;
}

const advice = {
  ocr_unavailable: ['importOcrUnavailable', 'importTryOcrUnavailable'],
  ocr_failed: ['importOcrFailed', 'importTryOcrFailed'],
  ocr_no_text: ['importOcrNoText', 'importTryOcrNoText'],
  unsupported_type: ['importUnsupported', 'importTryUnsupported'],
  too_large: ['importTooLarge', 'importTryTooLarge'],
  parse_error: ['importParseError', 'importTryParseError'],
} as const;

export const importAdviceItems = Object.values(advice);

export function importAdvice(reason: string | null) {
  const code = reason?.trim().toLowerCase().split(':')[0]?.replace(/[\s-]+/g, '_') ?? '';
  const key = code.startsWith('unsupported_') || code === 'unsupported' || code === 'ingest_returned_415'
    ? 'unsupported_type'
    : code === 'file_too_large' || code.startsWith('file_exceeds_') || code === 'ingest_returned_413'
      ? 'too_large'
      : code === 'parse_failed' || code === 'evidence_parsing_failed' || code === 'image_magic_mismatch'
        || /^(input_is_not_valid_utf_8|invalid_json|invalid_pdf|pdf_|could_not_extract_pdf|csv_|header_column|row_\d|unexpected_.*quote)/.test(code)
        ? 'parse_error' : code;
  return Object.hasOwn(advice, key) ? advice[key as keyof typeof advice] : undefined;
}

export function canRetryImport(status: ImportStatus) {
  return status === 'failed' || status === 'skipped';
}

export function ocrAvailability(files: readonly Pick<ImportFile, 'status' | 'reason'>[]) {
  const failures = groupImportStatuses(files).failed.map((file) => importAdvice(file.reason)?.[0]);
  if (failures.includes('importOcrUnavailable')) return 'missing';
  if (failures.includes('importOcrNoText')) return 'available';
  if (failures.includes('importOcrFailed')) return 'detected';
  return 'unknown';
}
