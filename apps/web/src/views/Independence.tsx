import { useState } from 'react';
import { getIndependence } from '../api';
import { useLocale } from '../i18n/context';
import { sourceHref } from '../shell/routes';
import { EmptyState, LoadGate, useLoad } from '../ui';
import { byteGroupCount, copyCount } from './independenceLogic';

export function Independence({ token, caseId }: { token: string; caseId: string }) {
  const { t, number } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getIndependence(token, caseId, signal), [token, caseId, reload]);

  return <section className="panel" aria-labelledby="independence-heading">
    <h2 id="independence-heading">{t('independence')}</h2>
    <p className="view-note">{t('identicalCopies')}</p>
    <LoadGate result={result} label={t('loading')} rows={2} retryLabel={t('retry')}
      onRetry={() => setReload((version) => version + 1)}>
      {({ groups, independent_group_count, limitations }) => <>
        <p>{byteGroupCount(t, number(independent_group_count))}</p>
        <p className="view-note" lang="en">{limitations}</p>
        {groups.length === 0 ? <EmptyState title={t('noEvidence')} /> : <ul className="result-list">
          {groups.map(({ sha256, copies, filenames, evidence_ids }) => <li className="result-card" key={sha256}>
            <div className="result-head">
              <code className="result-value">{sha256}</code>
              <span className="badge">{copyCount(t, number(copies))}</span>
            </div>
            <ul className="link-list">{evidence_ids.map((id, index) =>
              <li key={id}><a className="result-value" href={sourceHref(caseId, id)}>{filenames[index]}</a></li>)}</ul>
          </li>)}
        </ul>}
      </>}
    </LoadGate>
  </section>;
}
