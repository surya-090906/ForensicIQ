import { useEffect, useRef, useState } from 'react';
import { ApiError, listStaffComplaints, openComplaintCase } from '../api';
import { useLocale } from '../i18n/context';
import { href } from '../shell/routes';
import { CaseDate, EmptyState, Feedback, LoadGate, useLoad } from '../ui';
import type { DemoRole } from './Investigation';

export function StaffRole({ role, setRole }: { role: DemoRole; setRole: (role: DemoRole) => void }) {
  const { t } = useLocale();
  return <label className="field">{t('role')}
    <select value={role} onChange={(event) => {
      const value = event.target.value;
      setRole(value === 'investigator' || value === 'reviewer' ? value : '');
    }}>
      <option value="">{t('roleUnknown')}</option>
      <option value="investigator">{t('investigator')}</option>
      <option value="reviewer">{t('reviewer')}</option>
    </select>
  </label>;
}

export function Complaints({ token, role, setRole, onCase }: {
  token: string; role: DemoRole; setRole: (role: DemoRole) => void; onCase: (id: string) => void;
}) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const result = useLoad((signal) => listStaffComplaints(token, signal), [token, reload]);
  useEffect(() => () => pending.current?.abort(), []);

  async function open(id: string) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const caseId = await openComplaintCase(token, id, controller.signal);
      if (!controller.signal.aborted) onCase(caseId);
    } catch (failure) {
      if (!controller.signal.aborted) setError(t(failure instanceof ApiError && failure.status === 403
        ? 'complaintForbidden' : 'complaintSaveFailed'));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="panel complaint-panel">
    <StaffRole role={role} setRole={setRole} />
    {error && <Feedback>{error}</Feedback>}
    {busy && <p role="status">{t('loading')}</p>}
    <LoadGate result={result} label={t('loading')} rows={3} retryLabel={t('retry')} onRetry={() => setReload(reload + 1)}>
      {({ items }) => items.length ? <ul className="case-list">{items.map((item) => <li key={item.id}>
        <p className="complaint-message" lang={item.language}>{item.summary}</p>
        <small>{t(item.status)} · <CaseDate value={item.created_at} /></small>
        <div className="actions">
          {item.linked_case_id ? <a href={href('cases', item.linked_case_id)}>{t('complaintViewCase')}</a>
            : role === 'investigator' && <button type="button" disabled={busy}
              onClick={() => void open(item.id)}>{t('complaintOpenCase')}</button>}
        </div>
      </li>)}</ul> : <EmptyState title={t('complaintEmpty')} />}
    </LoadGate>
  </section>;
}
