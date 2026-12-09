import { useState } from 'react';
import { useLocale } from '../i18n/context';
import { EmptyState } from '../ui';
import { searchPlaybooks } from './playbookLibrary';

export function PlaybooksView() {
  const { t } = useLocale();
  const [query, setQuery] = useState('');
  const results = searchPlaybooks(query);

  return <section className="panel playbooks-panel" aria-label={t('playbooks')}>
    <div className="field playbooks-search">
      <label htmlFor="playbooks-search">{t('searchPlaybooks')}</label>
      <input id="playbooks-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
    </div>
    {!results.length && <EmptyState title={t('noPlaybooks')} />}
    {results.map(({ id, title, version, steps, source }) => <details className="playbook" key={id}>
      <summary><strong lang="en">{title}</strong></summary>
      <p className="muted">{t('playbookVersion').replace('{version}', version)} · {t('playbookReviewStatus')}</p>
      <ol className="playbook-list" lang="en">{steps.map((step) => <li key={step}>{step}</li>)}</ol>
      {source && <p lang="en"><a href={source.href}>{source.label}</a></p>}
    </details>)}
  </section>;
}
