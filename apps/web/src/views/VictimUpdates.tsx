import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, approveVictimUpdate, createVictimUpdate, getAudit } from '../api';
import { useLocale } from '../i18n/context';
import { isLanguage } from '../i18n/messages';
import type { Language } from '../i18n/messages';
import { Feedback, LoadGate, useLoad } from '../ui';
import { StaffRole } from './Complaints';
import { ComplaintLanguage } from './ComplaintWizard';
import { validComplaintText } from './complaintLogic';
import type { DemoRole } from './Investigation';

type Handoff = { caseId: string; id: string; message: string; language: Language };

function readHandoff(value: string, caseId: string): Handoff | undefined {
  try {
    const item = JSON.parse(value);
    if (item?.caseId === caseId && typeof item.id === 'string' && /^[\da-f-]{36}$/i.test(item.id)
      && typeof item.language === 'string' && isLanguage(item.language) && typeof item.message === 'string'
      && validComplaintText(item.message, 1000)) return item;
  } catch {
    // While the reviewer is pasting, an incomplete handoff cannot be approved.
  }
}

export function VictimUpdates({ token, caseId, role, setRole }: {
  token: string; caseId: string; role: DemoRole; setRole: (role: DemoRole) => void;
}) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const [language, setLanguage] = useState<Language>('en');
  const [message, setMessage] = useState('');
  const [shared, setShared] = useState('');
  const [received, setReceived] = useState('');
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const handoff = readHandoff(received, caseId);
  const result = useLoad(async (signal) => {
    if (role !== 'investigator') return;
    let after = 0;
    while (!signal.aborted) {
      const { events, next_after: next } = await getAudit(token, caseId, signal, after);
      const link = events.find((event) => event.action === 'complaint.linked' && event.target_kind === 'complaint');
      if (link) return link.target_id;
      if (next === null || next <= after) return;
      after = next;
    }
  }, [token, caseId, role, reload]);
  useEffect(() => () => pending.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>, complaintId?: string) {
    event.preventDefault();
    if (pending.current) return;
    if (role === 'investigator' && (!validComplaintText(message, 1000) || /@|[0-9]{7}/.test(message))) {
      setError(t('victimUpdateInvalid'));
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    setApproved(false);
    try {
      if (role === 'investigator' && complaintId) {
        const { id } = await createVictimUpdate(token, caseId, { complaint_id: complaintId, message, language }, controller.signal);
        if (!controller.signal.aborted) {
          setShared(JSON.stringify({ caseId, id, message, language } satisfies Handoff));
          setMessage('');
        }
      }
      if (role === 'reviewer' && handoff) {
        await approveVictimUpdate(token, caseId, handoff.id, controller.signal);
        if (!controller.signal.aborted) {
          setApproved(true);
          setReceived('');
        }
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(t(failure instanceof ApiError && [403, 404].includes(failure.status ?? 0)
        ? 'complaintForbidden' : 'complaintSaveFailed'));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="panel complaint-panel">
    <h2>{t('victimUpdates')}</h2>
    <p>{t('victimUpdatesVisibility')}</p>
    <StaffRole role={role} setRole={setRole} />
    {role === 'investigator' && <LoadGate result={result} label={t('loading')} rows={2} retryLabel={t('retry')}
      onRetry={() => setReload(reload + 1)}>
      {(complaintId) => complaintId ? <form onSubmit={(event) => void submit(event, complaintId)}>
        <label className="field">{t('language')}<ComplaintLanguage value={language} onChange={setLanguage} /></label>
        <label className="field">{t('victimUpdateMessage')}<textarea required rows={4} value={message}
          readOnly={busy} onChange={(event) => setMessage(event.target.value)} /></label>
        <button disabled={busy}>{t('victimUpdateDraft')}</button>
        {shared && <label className="field">{t('victimUpdateShare')}<textarea readOnly value={shared}
          onFocus={(event) => event.currentTarget.select()} /></label>}
      </form> : <p>{t('complaintNoLink')}</p>}
    </LoadGate>}
    {role === 'reviewer' && <form onSubmit={(event) => void submit(event)}>
      <p>{t('victimUpdateCheck')}</p>
      <label className="field">{t('victimUpdatePaste')}<textarea required rows={3} value={received}
        readOnly={busy} onChange={(event) => { setReceived(event.target.value); setApproved(false); }} /></label>
      {handoff && <blockquote className="complaint-message" lang={handoff.language}>{handoff.message}</blockquote>}
      <button disabled={!handoff || busy}>{t('victimUpdateApprove')}</button>
      {approved && <p role="status">{t('approved')}</p>}
    </form>}
    {busy && <p role="status">{t('loading')}</p>}
    {error && <Feedback>{error}</Feedback>}
  </section>;
}
