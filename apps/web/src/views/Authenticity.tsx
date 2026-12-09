import { useState } from 'react';
import { getAuthenticity } from '../api';
import type { AuthenticityItem } from '../api';
import { useLocale } from '../i18n/context';
import { authenticityStatusText } from '../i18n/messages';
import { sourceHref } from '../shell/routes';
import { EmptyState, LoadGate, useLoad } from '../ui';

const checkLabels = {
  extension_vs_media_type: 'authenticityExtension',
  parse_status: 'authenticityParse',
  size_vs_observation_count: 'authenticitySize',
  custody_events: 'authenticityCustody',
} as const satisfies Record<AuthenticityItem['format_checks'][number]['check'], string>;

export function AuthenticityView({ token, caseId }: { token: string; caseId: string }) {
  const { t, language, locale } = useLocale();
  const [revision, setRevision] = useState(0);
  const result = useLoad((signal) => getAuthenticity(token, caseId, signal), [token, caseId, revision]);

  return <section className="panel" aria-label={t('authenticity')}>
    <p className="view-note">{t('authenticityNoDetection')}</p>
    <p className="view-note">{t('authenticityNearLimit')}</p>
    <LoadGate result={result} label={t('loading')} rows={2} retryLabel={t('retry')}
      onRetry={() => setRevision((current) => current + 1)}>
      {({ items, truncated }) => {
        const filenames = new Map(items.map(({ evidence_id, filename }) => [evidence_id, filename]));
        const percent = new Intl.NumberFormat(locale, { style: 'percent' });
        const evidenceLink = (id: string) =>
          <a className="result-value" href={sourceHref(caseId, id)}>{filenames.get(id) ?? id}</a>;

        return <>
          {truncated && <p role="status"><strong>{t('authenticityTruncated')}</strong></p>}
          {items.length === 0 ? <EmptyState title={t('noEvidence')} /> : <ul className="result-list">
            {items.map((item) => <li className="result-card" key={item.evidence_id}>
              <h2>{evidenceLink(item.evidence_id)}</h2>
              <p>{authenticityStatusText(language)}</p>
              <h3>{t('authenticityExact')}</h3>
              {item.exact_duplicate_of.length ? <ul className="link-list">
                {item.exact_duplicate_of.map((id) => <li key={id}>{evidenceLink(id)}</li>)}
              </ul> : <p>{t('authenticityNone')}</p>}
              <h3>{t('authenticityNear')}</h3>
              {item.near_duplicates.length ? <ul className="link-list">
                {item.near_duplicates.map(({ evidence_id, similarity }) => <li key={evidence_id}>
                  {evidenceLink(evidence_id)} <span>· {percent.format(similarity)} {t('authenticitySimilarity')}</span>
                </li>)}
              </ul> : <p>{t('authenticityNone')}</p>}
              <h3>{t('authenticityFormat')}</h3>
              <ul>{item.format_checks.map(({ check, result, detail }) => <li key={check}>
                {t(checkLabels[check])} · {result === 'attention'
                  ? <strong>{t('authenticityAttention')}</strong> : t('authenticityOk')}
                {' · '}<span lang="en">{detail}</span>
              </li>)}</ul>
              <h3>{t('authenticityPrompts')}</h3>
              <ul lang="en">{item.review_prompts.map((prompt) => <li key={prompt}>{prompt}</li>)}</ul>
            </li>)}
          </ul>}
        </>;
      }}
    </LoadGate>
  </section>;
}
