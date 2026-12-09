import { useEffect, useRef, useState } from 'react';
import { ApiError, listEvidence, searchCase } from '../api';
import type { SearchResults } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { sourceHref } from '../shell/routes';
import { EmptyState, ErrorState, Feedback, LoadingSkeleton, useLoad } from '../ui';
import { mergeSearchPages, snippetSegments } from './searchLogic';

export function SearchView({ token, caseId, initialQuery }: { token: string; caseId: string; initialQuery?: string }) {
  const { t } = useLocale();
  const [q, setQuery] = useState(initialQuery ?? '');
  const [evidenceId, setEvidenceId] = useState('');
  const [filename, setFilename] = useState('');
  const [delay, setDelay] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [error, setError] = useState<Message>();
  const [busy, setBusy] = useState(Boolean(initialQuery));
  const pending = useRef<AbortController | null>(null);
  const evidence = useLoad((signal) => listEvidence(token, caseId, signal), [token, caseId]);

  async function run(after?: string) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const next = await searchCase(token, caseId, { q: q.trim(), evidence_id: evidenceId, filename, after }, controller.signal);
      if (!controller.signal.aborted) setResults((previous) => mergeSearchPages(after ? previous : null, next));
    } catch (error) {
      if (!controller.signal.aborted) {
        const status = error instanceof ApiError ? error.status : undefined;
        setError(status === 400 ? 'searchLength' : status === 401 || status === 403 || status === 404 ? 'forbidden' : 'failed');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  function cancel() {
    pending.current?.abort();
    pending.current = null;
  }

  function reset() {
    cancel();
    setResults(null);
    setError(undefined);
  }

  function submit() {
    reset();
    setDelay(0);
    setAttempt((previous) => previous + 1);
  }

  useEffect(() => {
    reset();
    const length = Array.from(q.trim()).length;
    if (!length || length > 200) {
      setBusy(false);
      if (length > 200 || q || attempt || (initialQuery === '' && delay === 0)) setError('searchLength');
      return;
    }
    setBusy(true);
    const timer = window.setTimeout(() => void run(), delay);
    return () => {
      window.clearTimeout(timer);
      cancel();
    };
  }, [token, caseId, q, evidenceId, filename, delay, attempt, initialQuery]);

  return <section className="panel search-panel">
    <form className="lookup-form" role="search" aria-label={t('searchEvidence')}
      onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <div className="field">
        <label htmlFor="case-search-query">{t('searchEvidence')}</label>
        <input id="case-search-query" type="search" value={q} spellCheck={false} autoComplete="off"
          aria-invalid={error === 'searchLength'} aria-describedby={error === 'searchLength' ? 'search-length' : undefined}
          onChange={(event) => {
            reset();
            setAttempt(0);
            setDelay(300);
            setQuery(event.currentTarget.value);
          }} />
      </div>
      <div className="field">
        <label htmlFor="case-search-evidence">{t('evidence')}</label>
        <select id="case-search-evidence" value={evidenceId} disabled={evidence.status !== 'ready'}
          onChange={(event) => { reset(); setDelay(300); setEvidenceId(event.currentTarget.value); }}>
          <option value="">{t('searchAllEvidence')}</option>
          {evidence.status === 'ready' && evidence.value.map((item) =>
            <option key={item.id} value={item.id}>{item.filename} · {item.id.slice(0, 8)}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor="case-search-filename">{t('searchFilename')}</label>
        <input id="case-search-filename" value={filename} spellCheck={false}
          onChange={(event) => { reset(); setDelay(300); setFilename(event.currentTarget.value); }} />
      </div>
      <div className="actions"><button type="submit">{t('search')}</button></div>
    </form>
    {error === 'searchLength' && <div id="search-length"><Feedback>{t(error)}</Feedback></div>}
    {error === 'forbidden' && <Feedback>{t(error)}</Feedback>}
    {error === 'failed' && <ErrorState message={t(error)} retryLabel={t('retry')}
      onRetry={() => results?.next_cursor ? void run(results.next_cursor) : submit()} />}
    {!results && busy && <LoadingSkeleton label={t('loading')} rows={3} />}
    {!results && !busy && !error && <EmptyState title={t('searchPrompt')} />}
    {results && <>
      {!results.hits.length && !results.identifier_matches.length && <EmptyState title={t('searchEmpty')} />}
      {results.identifier_matches.length > 0 && <section aria-labelledby="search-exact">
        <h2 id="search-exact">{t('searchExact')}</h2>
        <ul className="result-list">{results.identifier_matches.map((item) => <li className="result-card" key={item.id}>
          <div className="result-head">
            <span className="badge">{item.kind}</span>
            <code className="result-value">{item.normalized}</code>
          </div>
          <a href={sourceHref(caseId, item.evidence_id, item.observation_id)}>{t('evidence')} · {item.locator}</a>
        </li>)}</ul>
      </section>}
      {results.hits.length > 0 && <ul className="result-list" aria-label={t('search')}>
        {results.hits.map((hit) => <li className="result-card" key={hit.observation_id}>
          <div className="result-head">
            <a href={sourceHref(caseId, hit.evidence_id, hit.observation_id)}>{hit.filename} · {hit.locator}</a>
            {hit.corrected && <span className="badge">{t('searchCorrected')}</span>}
          </div>
          <p className="search-snippet">{snippetSegments(hit.snippet, hit.matched_terms).map((segment, index) =>
            segment.matched ? <mark key={index}>{segment.text}</mark> : segment.text)}</p>
        </li>)}
      </ul>}
      {busy && <p role="status">{t('loading')}</p>}
      {results.next_cursor && !error && <div className="actions">
        <button type="button" className="secondary" disabled={busy}
          onClick={() => void run(results.next_cursor ?? undefined)}>{t('searchMore')}</button>
      </div>}
    </>}
  </section>;
}
