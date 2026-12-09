import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ApiError, generateCertificateDraft } from '../api';
import type { CertificateDraft } from '../api';
import { useLocale } from '../i18n/context';
import { Feedback } from '../ui';
import { buildDraftText, custodyLines, draftFields, draftTitle, partBTitle } from './certificateDraftLogic';
import './certificateDraft.css';

function DraftContent({ draft }: { draft: CertificateDraft }) {
  return <>
    <h2>{draftTitle}</h2>
    <ul className="assistant-notice draft-notices" aria-label="Draft notices">
      {draft.notices.map((notice, index) => <li key={index}>{notice}</li>)}
    </ul>
    <h3>Part A</h3>
    <dl className="summary-breakdown">
      {draftFields(draft.part_a).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <h4>Custody events</h4>
    <ul>{custodyLines(draft.part_a.custody_events).map((line) => <li key={line}>{line}</li>)}</ul>
    <section className="assistant-notice"><strong>{partBTitle}</strong></section>
  </>;
}

export function CertificateDraftPanel({ token, caseId, evidenceId }: {
  token: string; caseId: string; evidenceId: string;
}) {
  const { t } = useLocale();
  const request = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState<CertificateDraft | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [copy, setCopy] = useState('');
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const stopPrinting = () => setPrinting(false);
    window.addEventListener('afterprint', stopPrinting);
    return () => {
      request.current?.abort();
      window.removeEventListener('afterprint', stopPrinting);
    };
  }, []);

  async function generate() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setDraft(null);
    setError('');
    setCopy('');
    try {
      setDraft(await generateCertificateDraft(token, caseId, evidenceId, controller.signal));
    } catch (err) {
      if (controller.signal.aborted) return;
      const detail = err instanceof ApiError && err.status === 409
        ? err.integrity === 'missing' ? 'The original is missing.'
          : err.integrity === 'mismatch' ? 'The original no longer matches its recorded integrity data.'
            : 'The original could not be verified.'
        : null;
      setError(detail ? `Draft generation blocked. ${detail}` : err instanceof Error ? err.message : t('failed'));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  async function copyText(value: CertificateDraft) {
    try {
      await navigator.clipboard.writeText(buildDraftText(value));
      setCopy('Copied.');
    } catch {
      setCopy('Could not copy the draft.');
    }
  }

  return <div className="certificate-draft">
    <button type="button" className="secondary" disabled={pending} onClick={() => void generate()}>
      Generate section 63 draft
    </button>
    {pending && <p role="status">{t('loading')}</p>}
    {error && <Feedback>{error}</Feedback>}
    {draft && <>
      <DraftContent draft={draft} />
      <div className="actions">
        <button type="button" className="secondary" onClick={() => {
          flushSync(() => setPrinting(true));
          window.print();
        }}>Print draft</button>
        <button type="button" className="secondary" onClick={() => void copyText(draft)}>Copy as text</button>
        <span role="status">{copy}</span>
      </div>
      {printing && createPortal(<article className="certificate-print">
        <DraftContent draft={draft} />
      </article>, document.body)}
    </>}
  </div>;
}
