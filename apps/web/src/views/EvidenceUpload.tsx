import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { uploadEvidence } from '../api';
import { useLocale } from '../i18n/context';

const mediaTypes = new Map([
  ['.csv', 'text/csv'], ['.json', 'application/json'], ['.txt', 'text/plain'],
  ['.pdf', 'application/pdf'], ['.tsv', 'text/tab-separated-values'],
  ['.log', 'text/plain'], ['.md', 'text/markdown'],
]);
const extensions = [...mediaTypes.keys()].join(', ');
const maxBytes = 2 * 1024 * 1024;

export function EvidenceUpload({ token, caseId, onUploaded }: {
  token: string; caseId: string; onUploaded: () => void;
}) {
  const { t } = useLocale();
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const key = useRef('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uploaded, setUploaded] = useState(false);
  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const file = input.current?.files?.[0];
    if (!file) return;
    const mediaType = mediaTypes.get(/\.[^.]+$/.exec(file.name.trim().toLowerCase())?.[0] ?? '');
    setUploaded(false);
    if (!mediaType) {
      setError(t('uploadExtensions').replace('{extensions}', extensions));
      return;
    }
    if (file.size > maxBytes) {
      setError(t('uploadSize'));
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      await uploadEvidence(token, caseId, { filename: file.name, content: file, mediaType }, key.current, controller.signal);
      if (controller.signal.aborted) return;
      if (input.current) input.current.value = '';
      setUploaded(true);
      onUploaded();
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : t('failed'));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <form className="lookup-form" onSubmit={submit}>
    <div className="field">
      <label htmlFor="evidence-upload">{t('uploadEvidence')}</label>
      <input id="evidence-upload" type="file" accept={extensions} ref={input} required disabled={busy}
        aria-describedby="evidence-upload-help" onChange={() => {
          key.current = crypto.randomUUID();
          setError('');
          setUploaded(false);
        }} />
      <p className="muted" id="evidence-upload-help">{extensions} · 2 MiB. {t('uploadPdf')}</p>
      {error && <p className="field-error" role="alert">{error}</p>}
      {uploaded && <p role="status">{t('evidenceUploaded')}</p>}
    </div>
    <div className="actions"><button type="submit" disabled={busy}>{t(busy ? 'loading' : 'uploadEvidence')}</button></div>
  </form>;
}
