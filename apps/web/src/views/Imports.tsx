import { useEffect, useRef, useState } from 'react';
import { listImports, retryImport, startImportScan } from '../api';
import type { ImportFile, ImportStatus } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { sourceHref } from '../shell/routes';
import { CaseDate, EmptyState, ErrorState, Feedback, LoadingSkeleton } from '../ui';
import { useVisiblePoll } from '../useVisiblePoll';
import { canRetryImport, importAdvice, importAdviceItems, importStatuses, ocrAvailability } from './importLogic';
import './imports.css';

const statusText = {
  ingested: 'importIngested',
  failed: 'importFailed',
  skipped: 'importSkipped',
  pending: 'importPending',
} satisfies Record<ImportStatus, Message>;

const statusStyle = {
  ingested: 'badge-success',
  failed: 'badge-warning',
  skipped: 'badge-unknown',
  pending: '',
} satisfies Record<ImportStatus, string>;

export default function Imports({ token, demo, caseCount }: {
  token: string; demo?: boolean; caseCount?: number;
}) {
  const { t, locale } = useLocale();
  const format = new Intl.NumberFormat(locale);
  const { result, error, refresh } = useVisiblePoll((signal) => listImports(token, signal), [token], 4_000);
  const snapshot = result.status === 'ready' ? result.value : undefined;
  const [busy, setBusy] = useState<string | true>();
  const [feedback, setFeedback] = useState<{ accepted: true } | { accepted: false; message: string }>();
  const action = useRef<AbortController | null>(null);
  useEffect(() => () => action.current?.abort(), []);

  async function submit(file?: ImportFile) {
    if (action.current || !snapshot?.enabled) return;
    const controller = new AbortController();
    action.current = controller;
    setBusy(file?.id ?? true);
    setFeedback(undefined);
    try {
      if (file) await retryImport(token, file.id, controller.signal);
      else await startImportScan(token, controller.signal);
      if (!controller.signal.aborted) setFeedback({ accepted: true });
    } catch (failure) {
      if (!controller.signal.aborted) setFeedback({
        accepted: false, message: failure instanceof Error ? failure.message : t('failed'),
      });
    } finally {
      if (!controller.signal.aborted) {
        action.current = null;
        setBusy(undefined);
        refresh();
      }
    }
  }

  const ocr = ocrAvailability(snapshot?.files ?? []);
  const apiReachable = error
    ? error.statusCode === undefined || [502, 503, 504].includes(error.statusCode) ? 'importNo' : 'importYes'
    : snapshot ? 'importYes' : 'importUnknown';

  return <div className="imports-view">
    {error && <ErrorState message={error.message} retryLabel={t('retry')} onRetry={refresh} />}
    {result.status === 'loading' && <LoadingSkeleton label={t('loading')} rows={3} />}
    {snapshot && <>
      <section className="panel" aria-label={t('importStatus')}>
        <div className="imports-toolbar">
          <p className={`badge ${snapshot.enabled ? 'badge-success' : 'badge-unknown'}`}>
            {t(snapshot.enabled ? 'importEnabled' : 'importDisabled')}
          </p>
          {snapshot.enabled && <button type="button" disabled={Boolean(busy) || snapshot.scanning}
            onClick={() => void submit()}>{t('importScan')}</button>}
        </div>
        {!snapshot.enabled && <ul className="imports-config">
          <li><code>FORENSICIQ_IMPORT_DIRS</code> {t('importDirsHelp')} {t('importMountedFolder')}</li>
          <li><code>FORENSICIQ_IMPORT_INTERVAL_SECS</code> {t('importIntervalHelp')}</li>
        </ul>}
        <dl className="imports-details">
          <dt>{t('importFolders')}</dt>
          <dd>{snapshot.dirs.length ? <ul>{snapshot.dirs.map((dir, index) => <li key={index}>{dir}</li>)}</ul> : '—'}</dd>
          <dt>{t('importLastScan')}</dt>
          <dd>{snapshot.last_scan_at ? <CaseDate value={snapshot.last_scan_at} includeTime /> : t('importNever')}</dd>
        </dl>
        <div role="status" aria-live="polite" aria-atomic="true">
          <dl className="imports-counts">{importStatuses.map((status) => <div key={status}>
            <dt>{t(statusText[status])}</dt><dd>{format.format(snapshot.counts[status])}</dd>
          </div>)}</dl>
          {snapshot.scanning && <p>{t('importScanning')}</p>}
          {feedback?.accepted && <p>{t('importQueued')}</p>}
        </div>
        {feedback && !feedback.accepted && <Feedback>{feedback.message}</Feedback>}
      </section>
      <section className="panel" aria-labelledby="imports-files">
        <h2 id="imports-files">{t('importFiles')}</h2>
        {snapshot.files.length ? <div className="imports-table" role="region" aria-labelledby="imports-files" tabIndex={0}>
          <table>
            <thead><tr>{(['importFiles', 'importStatus', 'importReason', 'importAttempts', 'importActions'] as const)
              .map((key) => <th key={key} scope="col">{t(key)}</th>)}</tr></thead>
            <tbody>{snapshot.files.map((file) => {
              const advice = importAdvice(file.reason);
              return <tr key={file.id}>
                <th scope="row">{file.status === 'ingested' && file.case_id && file.evidence_id
                  ? <a href={sourceHref(file.case_id, file.evidence_id)}>{file.path}</a> : file.path}</th>
                <td><span className={`badge ${statusStyle[file.status]}`}>{t(statusText[file.status])}</span></td>
                <td>{advice ? t(advice[0]) : file.reason || '—'}</td>
                <td>{format.format(file.attempts)}</td>
                <td>{snapshot.enabled && canRetryImport(file.status) && <button type="button" className="secondary"
                  aria-label={`${t('retry')} · ${file.path}`} disabled={Boolean(busy)}
                  onClick={() => void submit(file)}>{t('retry')}</button>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div> : <EmptyState title={t('importEmpty')} />}
      </section>
    </>}
    <details className="panel imports-diagnostics">
      <summary>{t('importDiagnostics')}</summary>
      <dl className="imports-details">
        <dt>{t('importReachable')}</dt><dd>{t(apiReachable)}</dd>
        <dt>{t('importDemo')}</dt><dd>{t(demo === undefined ? 'importUnknown' : demo ? 'importYes' : 'importNo')}</dd>
        <dt>{t('cases')}</dt><dd>{caseCount === undefined ? t('importUnknown') : format.format(caseCount)}</dd>
        <dt>{t('importOcr')}</dt><dd>{t(ocr === 'missing' ? 'importNo' : ocr === 'available' ? 'importYes'
          : ocr === 'detected' ? 'importOcrDetected' : 'importUnknown')}</dd>
      </dl>
      <h2>{t('importWhatToTry')}</h2>
      <ul>{importAdviceItems.map(([reason, advice]) => <li key={reason}>
        <strong>{t(reason)}.</strong> {t(advice)}
        {reason === 'importOcrUnavailable' && <> {t('importCheckTesseract')} <code>tesseract --version</code>.</>}
        {reason === 'importOcrNoText' && <> {t('importTryTranscript')}</>}
        {reason === 'importTooLarge' && <> {t('importSizeLimit')}</>}
      </li>)}</ul>
    </details>
  </div>;
}
