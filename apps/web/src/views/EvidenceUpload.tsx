import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { uploadEvidence } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { evidenceExtensions, updateUpload, uploadResult, validateEvidenceFile } from './evidenceLogic';
import type { UploadEntry, UploadResult } from './evidenceLogic';
import './evidence.css';

const statusLabels: Record<UploadResult['status'], Message> = {
  pending: 'uploadPending',
  uploading: 'uploadUploading',
  parsed: 'uploadParsed',
  truncated: 'uploadTruncated',
  failed: 'uploadFailed',
};

export function EvidenceUpload({ token, caseId, onUploaded }: {
  token: string; caseId: string; onUploaded: () => void;
}) {
  const { t } = useLocale();
  const request = useRef<AbortController | null>(null);
  const [queue, setQueue] = useState<UploadEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => request.current?.abort(), []);

  function enqueue(files: FileList) {
    const entries = Array.from(files, (file): UploadEntry => ({
      file, id: crypto.randomUUID(), status: 'pending',
    }));
    setQueue((current) => [...current, ...entries]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const pending = queue.filter(({ status }) => status === 'pending');
    if (!pending.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setBusy(true);
    let uploaded = false;

    function update(id: string, result: UploadResult) {
      if (!signal.aborted) setQueue((current) => updateUpload(current, id, result));
    }

    try {
      for (const { id, file } of pending) {
        if (signal.aborted) break;
        try {
          const validation = await validateEvidenceFile(file);
          if (signal.aborted) break;
          if ('reason' in validation) {
            update(id, { status: 'failed', reason: validation.reason });
            continue;
          }
          update(id, { status: 'uploading' });
          const record = await uploadEvidence(token, caseId, {
            filename: file.name, content: file, mediaType: validation.mediaType,
          }, id, signal);
          uploaded = true;
          update(id, uploadResult(record));
        } catch {
          update(id, { status: 'failed', reason: 'uploadRequestFailed' });
        }
      }
    } finally {
      request.current = null;
      if (!signal.aborted) {
        setBusy(false);
        if (uploaded) onUploaded();
      }
    }
  }

  return <form className="evidence-upload" onSubmit={submit}>
    <div className="evidence-drop" data-dragging={dragging}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        enqueue(event.dataTransfer.files);
      }}>
      <label htmlFor="evidence-upload">{t('uploadDrop')}</label>
      <input id="evidence-upload" type="file" accept={evidenceExtensions} multiple
        aria-describedby="evidence-upload-help" onChange={(event) => {
          if (event.currentTarget.files) enqueue(event.currentTarget.files);
          event.currentTarget.value = '';
        }} />
      <p className="muted" id="evidence-upload-help">{evidenceExtensions} · {t('uploadLimit')} {t('uploadPdf')}</p>
    </div>
    <div aria-live="polite" aria-relevant="additions text">
      {queue.length > 0 && <ul className="evidence-queue">
        {queue.map((entry) => <li key={entry.id} aria-atomic="true">
          <span>{entry.file.name}</span>
          <span data-status={entry.status}>
            {t(statusLabels[entry.status])}
            {entry.status === 'failed' && <> · {t(entry.reason).replace('{extensions}', evidenceExtensions)}</>}
          </span>
        </li>)}
      </ul>}
    </div>
    <div className="actions">
      <button type="submit" disabled={busy || !queue.some(({ status }) => status === 'pending')}>
        {t('uploadEvidence')}
      </button>
    </div>
  </form>;
}
