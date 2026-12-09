import { useState } from 'react';
import { listVictimComplaints } from '../api';
import { useLocale } from '../i18n/context';
import { complaintHref } from '../shell/routes';
import { CaseDate, EmptyState, LoadGate, useLoad } from '../ui';

export function VictimComplaints({ token }: { token: string }) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => listVictimComplaints(token, signal), [token, reload]);
  return <section className="panel complaint-panel">
    <LoadGate result={result} label={t('loading')} rows={3} retryLabel={t('retry')} onRetry={() => setReload(reload + 1)}>
      {({ items }) => items.length ? <ul className="case-list">
        {items.map((item) => <li key={item.id}>
          <a className="case-row complaint-row" href={complaintHref(item.id)}>
            <span>{Array.from(item.summary).slice(0, 140).join('')}{Array.from(item.summary).length > 140 ? '…' : ''}</span>
            <small>{t(item.status)} · <CaseDate value={item.created_at} /></small>
            {item.external_reference && <small>{item.external_reference} ({t('complaintUnverified')})</small>}
          </a>
        </li>)}
      </ul> : <EmptyState title={t('complaintEmpty')} />}
    </LoadGate>
  </section>;
}
