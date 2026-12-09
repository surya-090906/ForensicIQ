import { useState } from 'react';
import { getComplaint } from '../api';
import { useLocale } from '../i18n/context';
import { href } from '../shell/routes';
import { CaseDate, EmptyState, formatMinorUnits, LoadGate, useLoad } from '../ui';

export function VictimComplaintDetail({ token, id }: { token: string; id: string }) {
  const { t, locale } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getComplaint(token, id, signal), [token, id, reload]);
  return <section className="panel complaint-panel">
    <a href={href('victimList')}>{t('victimList')}</a>
    <LoadGate result={result} label={t('loading')} rows={3} retryLabel={t('retry')} onRetry={() => setReload(reload + 1)}>
      {(item) => <>
        <dl className="complaint-details">
          <dt>{t('complaintStatus')}</dt><dd>{t(item.status)}</dd>
          <dt>{t('complaintSummary')}</dt><dd lang={item.language}>{item.summary}</dd>
          <dt>{t('complaintWhen')}</dt><dd>{item.incident_at_text ?? t('complaintUnknown')}</dd>
          {item.amount_minor !== null && <><dt>{t('complaintAmount')}</dt>
            <dd>{formatMinorUnits(item.amount_minor, item.currency ?? undefined, locale)}</dd></>}
          {item.external_reference && <><dt>{t('complaintReference')}</dt>
            <dd>{item.external_reference} ({t('complaintUnverified')})</dd></>}
        </dl>
        <h2>{t('victimUpdates')}</h2>
        {item.updates.length ? <ul className="case-list">{item.updates.map((update) => <li key={update.id}>
          <small><CaseDate value={update.created_at} /></small>
          <p className="complaint-message" lang={update.language}>{update.message}</p>
        </li>)}</ul> : <EmptyState title={t('victimUpdatesEmpty')} />}
      </>}
    </LoadGate>
  </section>;
}
