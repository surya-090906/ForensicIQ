import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { getEvidence, listEvidence } from '../api';
import { useLocale } from '../i18n/context';
import { href, sourceHref, whatIfHref } from '../shell/routes';
import { CaseDate, isForbidden, useLoad } from '../ui';
import type { Load } from '../ui';
import { evidenceFailure, isOcrEvidence } from './evidenceLogic';
import type { EvidenceRecord } from '../api';
import { EvidenceUpload } from './EvidenceUpload';
import { CertificateDraftPanel } from './CertificateDraft';

function EvidenceLoad<T>({ result, retry, children }: {
  result: Load<T>; retry: () => void; children: (value: T) => ReactNode;
}) {
  const { t } = useLocale();
  if (result.status === 'loading') return <p role="status">{t('loading')}</p>;
  if (result.status === 'error') return <>
    <p role="alert">{t(isForbidden(result) ? 'forbidden' : 'failed')}</p>
    <button className="secondary" onClick={retry}>{t('retry')}</button>
  </>;
  return <>{children(result.value)}</>;
}

type Scope = { token: string; caseId: string };

function EvidenceParseNotes({ item }: { item: EvidenceRecord }) {
  const { t } = useLocale();
  return <>
    {isOcrEvidence(item) && <>
      <span className="badge badge-warning">{t('machineRead')}</span>
      <p className="result-meta evidence-ocr-note">{t('ocrWarning')}</p>
    </>}
    {item.parse_status === 'failed' && <p className="field-error">{t(evidenceFailure(item.parse_detail))}</p>}
  </>;
}

export function EvidenceView({ token, caseId }: Scope) {
  const { t, number } = useLocale();
  const [reload, setReload] = useState(0);
  const [uploads, setUploads] = useState(0);
  const list = useLoad((signal) => listEvidence(token, caseId, signal), [token, caseId, reload, uploads]);
  return <section className="panel">
    {(list.status === 'ready' || uploads > 0) && <EvidenceUpload token={token} caseId={caseId}
      onUploaded={() => setUploads((version) => version + 1)} />}
    <EvidenceLoad result={list} retry={() => setReload(reload + 1)}>
      {(items) => items.length ? <>
        <ul className="result-list">
          {items.map((item) => <li className="result-card" key={item.id}>
            <a href={sourceHref(caseId, item.id)}>{item.filename}</a>
            <p className="result-meta"><CaseDate value={item.created_at} /> · {number(item.observation_count)}</p>
            <EvidenceParseNotes item={item} />
            <div className="actions"><a className="secondary action-link"
              href={whatIfHref(caseId, 'evidence', item.id)}>{t('whatIfExclude')}</a></div>
            <CertificateDraftPanel token={token} caseId={caseId} evidenceId={item.id} />
          </li>)}
        </ul>
      </> : <p>{t('noEvidence')}</p>}
    </EvidenceLoad>
  </section>;
}

export function EvidenceSource({ token, caseId, evidenceId, observationId }: Scope & {
  evidenceId: string; observationId?: string;
}) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getEvidence(token, caseId, evidenceId, signal), [token, caseId, evidenceId, reload]);
  useEffect(() => {
    if (!observationId || result.status !== 'ready') return;
    const target = document.getElementById(`observation-${observationId}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  }, [result, observationId]);
  return <section className="panel">
    <a href={href('evidence', caseId)}>{t('evidence')}</a>
    <EvidenceLoad result={result} retry={() => setReload(reload + 1)}>
      {(item) => <>
        <h2>{item.filename}</h2>
        <EvidenceParseNotes item={item} />
        {item.observations.length ? <ul className="result-list">{item.observations.map((observation) =>
          <li key={observation.id} id={`observation-${observation.id}`} tabIndex={-1}
            className={observation.id === observationId ? 'result-card cited-observation' : 'result-card'}>
            <strong>{observation.locator}</strong>
            <p className="answer-text">{observation.content}</p>
          </li>)}</ul> : <p>{t('noObservations')}</p>}
      </>}
    </EvidenceLoad>
  </section>;
}
