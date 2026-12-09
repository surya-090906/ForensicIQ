import { useState } from 'react';
import { getGaps } from '../api';
import { useLocale } from '../i18n/context';
import { sourceHref, subjectHref } from '../shell/routes';
import { EmptyState, LoadGate, useLoad } from '../ui';
import { groupGaps } from './gapLogic';
import { Independence } from './Independence';

export function GapsView({ token, caseId }: { token: string; caseId: string }) {
  const { t, number } = useLocale();
  const [reload, setReload] = useState(0);
  const [rule, setRule] = useState('');
  const result = useLoad((signal) => getGaps(token, caseId, signal), [token, caseId, reload]);

  return <>
    <p className="view-note">{t('gapsNotice')}</p>
    <Independence token={token} caseId={caseId} />
    <section className="panel" aria-labelledby="gap-rules-heading">
      <h2 id="gap-rules-heading">{t('gapRules')}</h2>
      <LoadGate result={result} label={t('loading')} rows={3} retryLabel={t('retry')}
        onRetry={() => setReload((version) => version + 1)}>
        {({ gaps }) => {
          const groups = groupGaps(gaps);
          if (!groups.length) return <EmptyState title={t('noGaps')} />;
          const selected = groups.some(({ ruleId }) => ruleId === rule) ? rule : '';
          return <>
            <div className="field">
              <label htmlFor="gap-rule">{t('gapFilter')}</label>
              <select id="gap-rule" value={selected} onChange={(event) => setRule(event.target.value)}>
                <option value="">{t('allRules')}</option>
                {groups.map(({ ruleId, items }) =>
                  <option key={ruleId} value={ruleId}>{ruleId} ({number(items.length)})</option>)}
              </select>
            </div>
            {groups.filter(({ ruleId }) => !selected || ruleId === selected).map(({ ruleId, items }) =>
              <section className="finding-section" key={ruleId}>
                <h3><code>{ruleId}</code> · {number(items.length)}</h3>
                <ul className="finding-list">
                  {items.map((gap) => <li className="finding-card" key={`${gap.subject_kind}:${gap.subject_id}`}>
                    <div className="finding-head">
                      <h4 className="finding-summary" lang="en">{gap.summary}</h4>
                      <span className="badge">{t(gap.review_status)}</span>
                    </div>
                    <p><a className="result-value" href={gap.subject_kind === 'evidence'
                      ? sourceHref(caseId, gap.subject_id)
                      : subjectHref(gap.subject_kind === 'claim' ? 'claims' : 'ledger', caseId, gap.subject_id)}>
                      {t(gap.subject_kind)} · <code>{gap.subject_id}</code>
                    </a></p>
                    <p><strong>{t('nextStep')}</strong> · <span lang="en">{gap.suggested_next_step}</span></p>
                    <p className="finding-limitations"><strong>{t('limitations')}</strong> · <span lang="en">{gap.limitations}</span></p>
                  </li>)}
                </ul>
              </section>)}
          </>;
        }}
      </LoadGate>
    </section>
  </>;
}
