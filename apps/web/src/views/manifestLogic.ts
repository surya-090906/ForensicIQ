import type { EvidenceManifest } from '../api';

export function shortenHash(hash: string): string {
  return hash.length > 16 ? `${hash.slice(0, 8)}…${hash.slice(-8)}` : hash;
}

export function integritySummary(manifest: Pick<EvidenceManifest, 'all_verified' | 'items'>): string {
  if (manifest.all_verified) return 'All originals verified';
  const count = manifest.items.filter((item) => item.integrity !== 'verified').length;
  return `Integrity problem: ${count} ${count === 1 ? 'item' : 'items'} mismatch or missing`;
}

export function manifestFilename(caseId: string, generatedAt: string): string {
  return `manifest-${caseId}-${generatedAt}.json`.replace(/[^a-zA-Z0-9._-]/g, '-');
}
