import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, createRequest, getRequest, listRequests, recipientKinds, transitionRequest } from '../api';
import type { EvidenceRequest, RequestDetail, RequestTransition } from '../api';
import { useLocale } from '../i18n/context';
import type { Message } from '../i18n/messages';
import { Dialog } from '../shell/Dialog';
import { EmptyState, Feedback, LoadGate, useLoad } from '../ui';
import type { DemoRole } from './Investigation';
import { allowedRequestActions, requestActionLabels, requestOverdueLabel } from './requestLogic';
import { localDueToRfc3339 } from './taskLogic';

const statusLabels = {
  draft: 'draft', pending_approval: 'requestPending', approved: 'approved', rejected: 'requestRejected',
  sent_mock: 'requestSimulated', acknowledged: 'requestAcknowledged', responded: 'requestResponded',
  closed: 'requestClosed',
} as const;

const eventLabels = { ...statusLabels, created: 'requestCreated', submitted: 'requestSubmitted' } as const;
const kindLabels = { bank: 'requestBank', telecom: 'requestTelecom', platform: 'requestPlatform', other: 'requestOther' } as const;
const fields = [
  ['recipient_name', 'requestRecipient', 200], ['purpose', 'requestPurpose', 1000],
  ['legal_authority', 'requestAuthority', 500], ['scope', 'requestScope', 1000],
] as const;

function RequestTime({ value }: { value: string }) {
  const { locale } = useLocale();
  return <time dateTime={value}>{new Date(value).toLocaleString(locale, {
    dateStyle: 'medium', timeStyle: 'short',
  })}</time>;
}

function RequestSummary({ item }: { item: EvidenceRequest }) {
  const { t } = useLocale();
  const overdue = requestOverdueLabel(item, t('overdue'));
  return <>
    <p><span className="badge">{t(statusLabels[item.status])}</span>
      {overdue && <> <span className="badge badge-warning">{overdue}</span></>}</p>
    <p>{t(kindLabels[item.recipient_kind])} · {t('requestDue')} <RequestTime value={item.due_at} /></p>
  </>;
}

function DemoNotice() {
  const { t } = useLocale();
  return <p className="assistant-notice"><strong>{t('requestDemo')}</strong></p>;
}

export function RequestsView({ token, caseId, role, setRole }: {
  token: string; caseId: string; role: DemoRole; setRole: (role: DemoRole) => void;
}) {
  const { t } = useLocale();
  const [selected, setSelected] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<Message>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const mutation = useRef<AbortController>(null);
  useEffect(() => () => mutation.current?.abort(), []);
  const refresh = () => setRevision((current) => current + 1);
  const list = useLoad((signal) => listRequests(token, caseId, signal), [token, caseId, revision]);
  const detail = useLoad((signal) => selected ? getRequest(token, caseId, selected, signal) : Promise.resolve(null),
    [token, caseId, selected, revision]);

  async function mutate(run: (signal: AbortSignal) => Promise<void>) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError(undefined);
    setFailure('');
    try {
      await run(controller.signal);
      if (!controller.signal.aborted) refresh();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = cause instanceof ApiError ? cause.status : undefined;
      if (status === 409) {
        setError('requestConflict');
        refresh();
      } else if (status === 403) setError('requestForbidden');
      else if (status === 422) setError('requestInvalid');
      else setFailure(cause instanceof Error ? cause.message : t('failed'));
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const due_at = localDueToRfc3339(String(data.get('due_at')));
    if (!due_at || Date.parse(due_at) <= Date.now()) {
      setFailure('');
      setError('requestInvalidDue');
      return;
    }
    void mutate(async (signal) => {
      const item = await createRequest(token, caseId, {
        recipient_kind: data.get('recipient_kind') as EvidenceRequest['recipient_kind'],
        recipient_name: String(data.get('recipient_name')),
        purpose: String(data.get('purpose')),
        legal_authority: String(data.get('legal_authority')),
        scope: String(data.get('scope')),
        due_at,
      }, signal);
      if (!signal.aborted) {
        form.reset();
        setSelected(item.id);
      }
    });
  }

  return <>
    <DemoNotice />
    <section className="panel">
      <div className="field">
        <label htmlFor="request-role">{t('role')}</label>
        <select id="request-role" value={role} disabled={busy}
          onChange={(event) => setRole(event.target.value as DemoRole)}>
          <option value="">{t('roleUnknown')}</option>
          <option value="investigator">{t('investigator')}</option>
          <option value="reviewer">{t('reviewer')}</option>
        </select>
      </div>
      <LoadGate result={list} label={t('loading')} rows={3} retryLabel={t('retry')} onRetry={refresh}>
        {({ items }) => items.length ? <ul className="result-list">{items.map((item) => <li key={item.id} className="panel">
          <button type="button" className="secondary" aria-pressed={selected === item.id} disabled={busy}
            onClick={() => setSelected(item.id)}>{item.recipient_name}</button>
          <RequestSummary item={item} />
        </li>)}</ul> : <EmptyState title={t('requestEmpty')} />}
      </LoadGate>
    </section>
    {(error || failure) && <Feedback>{error ? t(error) : failure}</Feedback>}
    {selected && <section className="panel">
      <LoadGate result={detail} label={t('loading')} rows={3} retryLabel={t('retry')} onRetry={refresh}>
        {(item) => item?.id === selected && <RequestHistory key={item.id} item={item} role={role} busy={busy}
          onAction={(input) => void mutate(async (signal) => {
            await transitionRequest(token, caseId, item.id, input, signal);
          })} />}
      </LoadGate>
    </section>}
    {role === 'investigator' && list.status !== 'error' && <section className="panel">
      <h2>{t('requestCreate')}</h2>
      <form onSubmit={create}>
        <div className="field"><label htmlFor="request-kind">{t('requestKind')}</label>
          <select id="request-kind" name="recipient_kind">
            {recipientKinds.map((kind) => <option key={kind} value={kind}>{t(kindLabels[kind])}</option>)}
          </select></div>
        {fields.map(([name, label, maxLength]) => <div className="field" key={name}>
          <label htmlFor={`request-${name}`}>{t(label)}</label>
          {name === 'purpose' || name === 'scope'
            ? <textarea id={`request-${name}`} name={name} required maxLength={maxLength} rows={2} />
            : <input id={`request-${name}`} name={name} required maxLength={maxLength}
              aria-describedby={name === 'legal_authority' ? 'request-authority-help' : undefined} />}
          {name === 'legal_authority' && <p className="muted" id="request-authority-help">{t('requestAuthorityHelp')}</p>}
        </div>)}
        <div className="field"><label htmlFor="request-due">{t('requestDueLocal')}</label>
          <input id="request-due" name="due_at" type="datetime-local" required /></div>
        <button disabled={busy}>{t('requestCreate')}</button>
      </form>
    </section>}
  </>;
}

function RequestHistory({ item, role, busy, onAction }: {
  item: RequestDetail; role: DemoRole; busy: boolean; onAction: (input: RequestTransition) => void;
}) {
  const { t, number } = useLocale();
  const [confirm, setConfirm] = useState(false);
  const actions = allowedRequestActions(item, role);
  const review = actions.includes('approve');
  const noteAction = actions.includes('acknowledge') ? 'acknowledge' : actions.includes('response') ? 'response' : undefined;

  function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (review) {
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const decision = submitter instanceof HTMLButtonElement ? submitter.value : '';
      if (decision === 'approve' || decision === 'reject') {
        onAction({ action: 'decision', decision, reason: String(data.get('reason')) });
      }
    } else if (noteAction) onAction({ action: noteAction, note: String(data.get('note')) });
  }

  return <>
    <h2>{item.recipient_name}</h2>
    <RequestSummary item={item} />
    <dl className="summary-breakdown">{fields.slice(1).map(([name, label]) =>
      <div key={name}><dt>{t(label)}</dt><dd>{item[name]}</dd></div>)}</dl>
    <h3>{t('requestHistory')}</h3>
    <ol className="timeline-list">{item.events.map((event) => <li key={event.sequence} className="timeline-item">
      <strong>{number(event.sequence)}. {t(eventLabels[event.kind])}</strong>
      <p>{event.actor_id} · <RequestTime value={event.created_at} /></p>
      {event.detail && event.kind !== 'sent_mock' && <p>{event.detail}</p>}
    </li>)}</ol>
    {(review || noteAction) ? <form onSubmit={record}>
      <div className="field"><label htmlFor="request-action-text">{t(review ? 'requestReason' : 'requestNote')}</label>
        <textarea id="request-action-text" name={review ? 'reason' : 'note'} required maxLength={review ? 500 : 2000} /></div>
      <div className="actions">{actions.map((action) => <button key={action} value={action}
        disabled={busy}>{t(requestActionLabels[action])}</button>)}</div>
    </form> : actions.map((action) => <button key={action} type="button" disabled={busy} onClick={() => {
      if (action === 'mock-send') setConfirm(true);
      else if (action === 'submit' || action === 'close') onAction({ action });
    }}>{t(requestActionLabels[action])}</button>)}
    {confirm && actions.includes('mock-send') && <Dialog open className="panel"
      label={t('requestSimulate')} onClose={() => setConfirm(false)}>
      <DemoNotice />
      <div className="actions">
        <button type="button" className="secondary" autoFocus onClick={() => setConfirm(false)}>{t('close')}</button>
        <button type="button" disabled={busy} onClick={() => {
          setConfirm(false);
          onAction({ action: 'mock-send' });
        }}>{t('requestSimulate')}</button>
      </div>
    </Dialog>}
  </>;
}
