import { useState } from 'react';
import { getAudit, verifyAudit } from '../api';
import type { AuditEvent } from '../api';
import { useLocale } from '../i18n/context';
import { CaseDate, EmptyState, ErrorState, Feedback, isForbidden, LoadingSkeleton, useLoad } from '../ui';
import { filterAuditEvents, nextAuditCursor } from './auditLogic';

export function AuditView({ token, caseId }: { token: string; caseId: string }) {
  const { t, number } = useLocale();
  const [action, setAction] = useState('');
  const [retry, setRetry] = useState(0);
  const [after, setAfter] = useState(0);
  const [previous, setPrevious] = useState<AuditEvent[]>([]);
  const load = useLoad(async (signal) => ({ after, page: await getAudit(token, caseId, signal, after) }),
    [token, caseId, after, retry]);
  const page = load.status === 'ready' && load.value.after !== after ? { status: 'loading' as const } : load;
  const verification = useLoad((signal) => verifyAudit(token, caseId, signal), [token, caseId, retry]);
  const events = page.status === 'ready' ? [...previous, ...page.value.page.events] : previous;
  const next = page.status === 'ready' ? nextAuditCursor(page.value.page, after) : null;
  const actions = [...new Set(events.map((event) => event.action))].sort();
  const filtered = filterAuditEvents(events, action);
  const check = verification.status === 'ready' ? verification.value : undefined;
  const retryLoad = () => setRetry((attempt) => attempt + 1);

  if (isForbidden(page) || isForbidden(verification)) return <Feedback>{t('forbidden')}</Feedback>;

  return <section className="panel" aria-label={t('audit')}>
    <div className={check?.valid === false ? 'assistant-notice audit-invalid' : 'assistant-notice'} role="status">
      {check ? check.valid
        ? t('auditValid').replace('{count}', number(check.events))
        : t('auditInvalid').replace('{sequence}', number(check.first_invalid_sequence))
        : t(verification.status === 'error' ? 'auditVerifyFailed' : 'auditVerifying')}
    </div>
    <p className="muted">{t('auditLimitation')}</p>
    {events.length > 0 && <>
      <div className="field">
        <label htmlFor="audit-action">{t('auditFilter')}</label>
        <select id="audit-action" value={action} onChange={(event) => setAction(event.target.value)}>
          <option value="">{t('auditAllActions')}</option>
          {actions.map((item) => <option key={item}>{item}</option>)}
        </select>
      </div>
      {filtered.length ? <div className="audit-table" role="region" aria-label={t('audit')} tabIndex={0}>
        <table>
          <thead><tr>{(['auditSequence', 'auditTime', 'auditActor', 'auditAction', 'auditTarget', 'auditDetail'] as const)
            .map((column) => <th scope="col" key={column}>{t(column)}</th>)}</tr></thead>
          <tbody>{filtered.map((event) => <tr key={event.id}>
            <th scope="row">{number(event.sequence)}</th>
            <td><CaseDate value={event.created_at} includeTime /></td>
            <td>{event.actor_id}</td><td>{event.action}</td>
            <td>{event.target_kind} / {event.target_id}</td>
            <td className="audit-detail">{event.detail.length > 160
              ? `${Array.from(event.detail).slice(0, 157).join('')}…` : event.detail}</td>
          </tr>)}</tbody>
        </table>
      </div> : <EmptyState title={t('auditNoMatches')} />}
    </>}
    {page.status === 'loading' && <LoadingSkeleton label={t('loading')} rows={3} />}
    {page.status === 'ready' && !events.length && <EmptyState title={t('auditEmpty')} />}
    {page.status === 'error' && <ErrorState message={t('failed')} onRetry={retryLoad} retryLabel={t('retry')} />}
    {verification.status === 'error' && page.status !== 'error' &&
      <button type="button" className="secondary" onClick={retryLoad}>{t('retry')}</button>}
    {next !== null && <div className="actions">
      <button type="button" className="secondary" onClick={() => { setPrevious(events); setAfter(next); }}>
        {t('auditMore')}
      </button>
    </div>}
  </section>;
}
