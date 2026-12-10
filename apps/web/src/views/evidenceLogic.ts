import type { EvidenceRecord } from '../api';
import type { Message } from '../i18n/messages';

const mediaTypes = new Map([
  ['.csv', 'text/csv'], ['.txt', 'text/plain'], ['.tsv', 'text/tab-separated-values'],
  ['.log', 'text/plain'], ['.md', 'text/markdown'], ['.json', 'application/json'],
  ['.pdf', 'application/pdf'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
]);

const signatures = new Map([
  ['application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
]);

export const evidenceExtensions = [...mediaTypes.keys()].join(', ');
export const maxEvidenceBytes = 2 * 1024 * 1024;

export async function validateEvidenceFile(file: File): Promise<{ mediaType: string } | { reason: Message }> {
  const mediaType = mediaTypes.get(/\.[^.]+$/.exec(file.name.trim().toLowerCase())?.[0] ?? '');
  if (!mediaType) return { reason: 'uploadExtensions' };
  if (file.size > maxEvidenceBytes) return { reason: 'uploadSize' };
  const signature = signatures.get(mediaType);
  if (signature) {
    const bytes = new Uint8Array(await file.slice(0, signature.length).arrayBuffer());
    if (!signature.every((byte, index) => byte === bytes[index])) return { reason: 'uploadSignature' };
  }
  return { mediaType };
}

export function evidenceFailure(detail?: string | null): Message {
  switch (detail) {
    case 'ocr_unavailable': return 'ocrUnavailable';
    case 'ocr_no_text': return 'ocrNoText';
    case 'ocr_failed': return 'ocrFailed';
    case 'image_magic_mismatch': return 'uploadSignature';
    case 'PDF has no extractable text layer': return 'pdfNoText';
    case 'input is not valid UTF-8': return 'uploadInvalidText';
    default: return 'evidenceParseFailed';
  }
}

export function isOcrEvidence(evidence?: Pick<EvidenceRecord, 'ocr' | 'parse_detail'>): boolean {
  return evidence?.ocr ?? (evidence?.parse_detail === 'machine_read_ocr' ||
    evidence?.parse_detail?.startsWith('machine_read_ocr: ') === true);
}

export type UploadResult =
  | { status: 'pending' | 'uploading' | 'parsed' | 'truncated' }
  | { status: 'failed'; reason: Message };

export type UploadEntry = UploadResult & { id: string; file: File };

export function updateUpload(queue: UploadEntry[], id: string, result: UploadResult): UploadEntry[] {
  return queue.map((entry) => entry.id === id ? { id, file: entry.file, ...result } : entry);
}

export function uploadResult(evidence: EvidenceRecord): UploadResult {
  if (evidence.parse_status === 'failed') return { status: 'failed', reason: evidenceFailure(evidence.parse_detail) };
  return { status: evidence.parse_status === 'truncated' ? 'truncated' : 'parsed' };
}
