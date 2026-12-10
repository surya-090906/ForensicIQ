import { useState } from 'react';
import { getManifest } from '../api';
import type { EvidenceManifest } from '../api';
import { useLocale } from '../i18n/context';
import { sourceHref } from '../shell/routes';
import { EmptyState, ErrorState, Feedback, isForbidden, LoadingSkeleton, useLoad } from '../ui';
import { integritySummary, manifestFilename, shortenHash } from './manifestLogic';

const integrityLabels = { verified: 'Verified', mismatch: 'Mismatch', missing: 'Missing' };

function Hash({ value, label, short = false }: { value: string; label: string; short?: boolean }) {
  const [feedback, setFeedback] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('Copied.');
    } catch {
      setFeedback('Could not copy the hash.');
    }
  }

  return <div>
    <code>{short ? shortenHash(value) : value}</code>{' '}
    <button type="button" className="secondary" aria-label={label} onClick={() => void copy()}>Copy full hash</button>
    <span role="status">{feedback && ` ${feedback}`}</span>
  </div>;
}

function downloadManifest(caseId: string, manifest: EvidenceManifest) {
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = manifestFilename(caseId, manifest.generated_at);
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ManifestView({ token, caseId }: { token: string; caseId: string }) {
  const { t, number } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getManifest(token, caseId, signal), [token, caseId, reload]);

  if (isForbidden(result)) return <Feedback>{t('forbidden')}</Feedback>;
  if (result.status === 'error') return <ErrorState message={t('failed')} retryLabel={t('retry')}
    onRetry={() => setReload((attempt) => attempt + 1)} />;
  if (result.status === 'loading') return <LoadingSkeleton label={t('loading')} rows={4} />;
  const manifest = result.value;

  return <section className="panel" aria-label={t('manifest')}>
    <div className={manifest.all_verified ? 'assistant-notice' : 'assistant-notice audit-invalid'} role="status">
      <strong>{integritySummary(manifest)}</strong>
    </div>
    <dl className="summary-breakdown">
      <div><dt>Manifest SHA-256</dt><dd><Hash key={manifest.manifest_sha256} value={manifest.manifest_sha256}
        label="Copy full manifest hash" /></dd></div>
      <div><dt>Audit chain</dt>
        <dd>{manifest.audit.chain_valid ? 'Valid' : 'Invalid'} · Last sequence {number(manifest.audit.last_sequence)}</dd>
      </div>
    </dl>
    <div className="actions">
      <button type="button" onClick={() => downloadManifest(caseId, manifest)}>Download manifest JSON</button>
    </div>
    {manifest.items.length ? <div className="audit-table" role="region" aria-label={t('manifest')} tabIndex={0}>
      <table>
        <thead><tr>{['Filename', 'Size (bytes)', 'SHA-256', 'Integrity', 'Custody events', 'Parser versions']
          .map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
        <tbody>{manifest.items.map((item) => <tr key={item.id}>
          <th scope="row"><a href={sourceHref(caseId, item.id)}>{item.filename}</a></th>
          <td>{number(item.size_bytes)}</td>
          <td><Hash value={item.sha256} short label={`Copy full hash for ${item.filename}`} /></td>
          <td><span className={item.integrity === 'verified' ? 'badge badge-success' : 'badge badge-shared'}>
            {integrityLabels[item.integrity]}
          </span></td>
          <td>{number(item.custody_event_count)}</td>
          <td>{item.parser_versions.join(', ') || 'None'}</td>
        </tr>)}</tbody>
      </table>
    </div> : <EmptyState title={t('noEvidence')} />}
  </section>;
}
