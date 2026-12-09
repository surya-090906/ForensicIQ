import { useState } from 'react';
import { getHandover } from '../api';
import type { Handover } from '../api';
import { useLocale } from '../i18n/context';
import { Feedback, formatMinorUnits, LoadGate, useLoad } from '../ui';
import { buildHandoverText, handoverSections } from './handoverLogic';

function Summary({ snapshot }: { snapshot: Handover }) {
  const { t, locale, number } = useLocale();
  const [copy, setCopy] = useState<'ready' | 'copied' | 'error'>('ready');
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const format = {
    date: (value: string) => dates.format(new Date(value)),
    money: (value: bigint, currency: string) => formatMinorUnits(value, currency, locale),
    number, overdue: t('overdue'),
  };
  const sections = handoverSections(snapshot, format);

  async function copyText() {
    try {
      await navigator.clipboard.writeText(buildHandoverText(snapshot, format));
      setCopy('copied');
    } catch {
      setCopy('error');
    }
  }

  return <article className="handover-summary">
    <div className="actions handover-actions">
      <button type="button" onClick={() => window.print()}>Print</button>
      <button type="button" className="secondary" onClick={() => void copyText()}>Copy as text</button>
      {copy === 'copied' && <p role="status">Copied.</p>}
      {copy === 'error' && <Feedback>Could not copy the handover summary.</Feedback>}
    </div>
    <h2>{snapshot.case.title}</h2>
    {sections.map(({ title, lines }) => <section key={title}>
      <h3>{title}</h3>
      {lines.length ? <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul> : <p>None</p>}
    </section>)}
  </article>;
}

export function HandoverView({ token, caseId }: { token: string; caseId: string }) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getHandover(token, caseId, signal), [token, caseId, reload]);
  return <section className="panel handover-panel">
    <LoadGate result={result} label={t('loading')} rows={4} retryLabel={t('retry')}
      onRetry={() => setReload((current) => current + 1)}>
      {(snapshot) => <Summary snapshot={snapshot} />}
    </LoadGate>
  </section>;
}
