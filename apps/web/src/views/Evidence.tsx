import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { getEvidence, listEvidence } from '../api';
import { useLocale } from '../i18n/context';
import { href, sourceHref, whatIfHref } from '../shell/routes';
import { CaseDate, isForbidden, useLoad } from '../ui';
import type { Load } from '../ui';
import { EvidenceUpload } from './EvidenceUpload';
import { CertificateDraftPanel } from './CertificateDraft';
import type { DemoRole } from './Investigation';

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

export function EvidenceView({ token, caseId, role, setRole }: Scope & {
  role: DemoRole; setRole: (role: DemoRole) => void;
}) {
  const { t, number } = useLocale();
  const [reload, setReload] = useState(0);
  const list = useLoad((signal) => listEvidence(token, caseId, signal), [token, caseId, reload]);
  return <section className="panel">
    {role !== 'reviewer' && (list.status === 'ready' || (reload > 0 && list.status === 'loading')) && <EvidenceUpload token={token} caseId={caseId}
      onUploaded={() => setReload((version) => version + 1)} />}
    <EvidenceLoad result={list} retry={() => setReload(reload + 1)}>
      {(items) => items.length ? <>
        <div className="field">
          <label htmlFor="evidence-role">{t('role')}</label>
          <select id="evidence-role" value={role} onChange={(event) => {
            const value = event.target.value;
            setRole(value === 'investigator' || value === 'reviewer' ? value : '');
          }}>
            <option value="">{t('roleUnknown')}</option>
            <option value="investigator">{t('investigator')}</option>
            <option value="reviewer">{t('reviewer')}</option>
          </select>
        </div>
        <ul className="result-list">
          {items.map((item) => <li className="result-card" key={item.id}>
            <a href={sourceHref(caseId, item.id)}>{item.filename}</a>
            <p className="result-meta"><CaseDate value={item.created_at} /> · {number(item.observation_count)}</p>
            <div className="actions"><a className="secondary action-link"
              href={whatIfHref(caseId, 'evidence', item.id)}>{t('whatIfExclude')}</a></div>
            {role === 'investigator' && <CertificateDraftPanel token={token} caseId={caseId} evidenceId={item.id} />}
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
      {({ filename, observations }) => <>
        <h2>{filename}</h2>
        {observations.length ? <ul className="result-list">{observations.map((observation) =>
          <li key={observation.id} id={`observation-${observation.id}`} tabIndex={-1}
            className={observation.id === observationId ? 'result-card cited-observation' : 'result-card'}>
            <strong>{observation.locator}</strong>
            <p className="answer-text">{observation.content}</p>
          </li>)}</ul> : <p>{t('noObservations')}</p>}
      </>}
    </EvidenceLoad>
  </section>;
}
