import { useState } from 'react';
import { searchAllCases } from '../api';
import { useLocale } from '../i18n/context';
import { sourceHref } from '../shell/routes';
import { EmptyState, ErrorState, Feedback, LoadingSkeleton, useLoad } from '../ui';
import { groupSearchHits, snippetSegments } from './searchLogic';

export default function GlobalSearch({ token, query }: { token: string; query?: string }) {
  const { t } = useLocale();
  const [attempt, setAttempt] = useState(0);
  const text = query?.trim() ?? '';
  const invalid = Array.from(text).length > 200;
  const result = useLoad(async (signal) => {
    await Promise.resolve();
    signal.throwIfAborted();
    return text && !invalid ? searchAllCases(token, text, signal) : { hits: [] };
  }, [token, text, attempt]);

  return <section className="panel">
    {invalid ? <Feedback>{t('searchLength')}</Feedback>
      : !text ? <EmptyState title={t('globalSearch')} />
        : result.status === 'loading' ? <LoadingSkeleton label={t('loading')} rows={3} />
          : result.status === 'error' ? <ErrorState message={t(result.statusCode === 400 ? 'searchLength'
            : result.statusCode === 401 || result.statusCode === 403 ? 'forbidden' : 'failed')}
            retryLabel={t('retry')} onRetry={() => setAttempt((value) => value + 1)} />
            : !result.value.hits.length ? <EmptyState title={t('searchEmpty')} />
              : groupSearchHits(result.value.hits).map((group) => <section key={group.caseId}>
                <h2>{group.title || group.caseId}</h2>
                <ul className="result-list" aria-label={group.title || group.caseId}>
                  {group.hits.map((hit, index) => <li className="result-card" key={index}>
                    <div className="result-head">
                      <a href={sourceHref(group.caseId, hit.evidence_id, hit.observation_id)}>{hit.filename} · {hit.locator}</a>
                    </div>
                    <p className="search-snippet">{snippetSegments(hit.snippet, hit.matched_terms).map((segment, index) =>
                      segment.matched ? <mark key={index}>{segment.text}</mark> : segment.text)}</p>
                  </li>)}
                </ul>
              </section>)}
  </section>;
}
