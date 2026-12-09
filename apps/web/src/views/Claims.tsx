import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, getClaims, getClaimSource, revalidateClaim, reviewClaim } from '../api';
import type { Claim, ClaimSource } from '../api';
import { useLocale } from '../i18n/context';
import { href, whatIfHref } from '../shell/routes';
import { EmptyState, Feedback, ForbiddenState, LoadGate, useLoad } from '../ui';
import type { DemoRole } from './Investigation';

type CaseProps = { token: string; caseId: string };

const claimStatuses = { draft: 'Draft', stale: 'Stale', approved: 'Approved' };
const blockedReasons: ReadonlyMap<string, string> = new Map([
  ['stale', 'An investigator must revalidate this stale claim.'],
  ['source_revision_changed', 'A cited source has changed since the claim’s recorded revision.'],
  ['missing_support', 'This observation claim has no supporting source.'],
]);

export function ClaimsView({ token, caseId, subjectId, role, setRole }: CaseProps & {
  subjectId?: string; role: DemoRole; setRole: (role: DemoRole) => void;
}) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const [savingClaim, setSavingClaim] = useState<string | null>(null);
  const refresh = () => setReload((version) => version + 1);
  const result = useLoad((signal) => getClaims(token, caseId, signal), [token, caseId, reload]);

  return (
    <>
    {subjectId && <p><a href={href('claims', caseId)}>{t('allClaims')}</a></p>}
    <LoadGate result={result} label="Loading claims…" rows={3} retryLabel="Retry claims" onRetry={refresh}>
      {(data) => {
        const claims = subjectId ? data.filter((claim) => claim.id === subjectId) : data;
        return claims.length === 0 ? <EmptyState title={subjectId ? t('subjectMissing') : 'No claims for this case.'} /> : (
        <>
          <div className="field">
            <label htmlFor="claims-role">{t('role')}</label>
            <select id="claims-role" value={role} disabled={savingClaim !== null}
              onChange={(event) => {
                const value = event.target.value;
                setRole(value === 'investigator' || value === 'reviewer' ? value : '');
              }}>
              <option value="">{t('roleUnknown')}</option>
              <option value="investigator">{t('investigator')}</option>
              <option value="reviewer">{t('reviewer')}</option>
            </select>
          </div>
          <ul className="finding-list">
            {claims.map((claim) => (
              <li className="finding-card" key={claim.id}>
                <div className="finding-head">
                  <h3 className="finding-summary result-value">{claim.proposition}</h3>
                  <span className={claim.status === 'stale' ? 'badge badge-shared' : 'badge'}>
                    {claimStatuses[claim.status]}
                  </span>
                </div>
                {claim.stale_reason && <p className="result-meta">Stale reason: {claim.stale_reason}</p>}
                <p className="result-meta">Review count: {claim.review_count}</p>
                <div className="finding-section">
                  <h4>Sources</h4>
                  {claim.sources.length === 0 ? <p className="result-meta">No cited observations.</p> : (
                    <ul className="link-list">
                      {claim.sources.map((source) => (
                        <SourceLink key={source.observation_id} source={source} token={token} caseId={caseId} />
                      ))}
                    </ul>
                  )}
                </div>
                {(role === 'reviewer' || (role === 'investigator' && claim.status === 'stale')) && (
                  <ClaimAction key={role} token={token} caseId={caseId} claim={claim}
                    reviewing={role === 'reviewer'} savingClaim={savingClaim} setSavingClaim={setSavingClaim}
                    onSaved={refresh} />
                )}
              </li>
            ))}
          </ul>
        </>
        );
      }}
    </LoadGate>
    </>
  );
}

function SourceLink({ source, token, caseId }: CaseProps & { source: ClaimSource }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <li>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          Observation <code>{source.observation_id}</code> ({source.role}, latest revision {source.revision})
        </summary>
        {open && <SourceObservation token={token} caseId={caseId} observationId={source.observation_id} />}
      </details>
      <div className="actions"><a className="secondary action-link"
        href={whatIfHref(caseId, 'observation', source.observation_id)}>{t('whatIfExclude')}</a></div>
    </li>
  );
}

function SourceObservation({ token, caseId, observationId }: CaseProps & { observationId: string }) {
  const [reload, setReload] = useState(0);
  const result = useLoad(
    (signal) => getClaimSource(token, caseId, observationId, signal),
    [token, caseId, observationId, reload],
  );
  return (
    <LoadGate result={result} label="Loading source…" rows={1} retryLabel="Retry source"
      onRetry={() => setReload((version) => version + 1)}>
      {(source) => source ? (
        <>
          <p className="result-meta">{source.filename} · {source.locator}</p>
          <p className="claim-source-content"><strong>Original observation</strong><br />{source.content}</p>
        </>
      ) : <EmptyState title="Observation unavailable in the case evidence listing." />}
    </LoadGate>
  );
}

function ClaimAction({ token, caseId, claim, reviewing, savingClaim, setSavingClaim, onSaved }: CaseProps & {
  claim: Claim;
  reviewing: boolean;
  savingClaim: string | null;
  setSavingClaim: (id: string | null) => void;
  onSaved: () => void;
}) {
  const reasonId = useId();
  const pending = useRef<AbortController | null>(null);
  const saving = savingClaim === claim.id;
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || savingClaim !== null) return;
    const form = event.currentTarget;
    const reasonInput = form.elements.namedItem('reason') as HTMLTextAreaElement;
    const reason = reasonInput.value.trim();
    if (!reason || Array.from(reason).length > 500) {
      setError(new ApiError('Enter a reason of 1 to 500 characters.'));
      reasonInput.focus();
      return;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const decision = submitter instanceof HTMLButtonElement ? submitter.value : '';
    if (reviewing && decision !== 'approve' && decision !== 'reject') return;

    const controller = new AbortController();
    pending.current = controller;
    setSavingClaim(claim.id);
    setError(null);
    try {
      if (decision === 'approve' || decision === 'reject') {
        await reviewClaim(token, caseId, claim.id, decision, reason, controller.signal);
      } else {
        await revalidateClaim(token, caseId, claim.id, reason, controller.signal);
      }
      if (!controller.signal.aborted) onSaved();
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof ApiError ? failure : new ApiError('Could not save the claim action.'));
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setSavingClaim(null);
    }
  }

  return (
    <form aria-label={`${reviewing ? 'Review' : 'Revalidate'} claim: ${claim.proposition}`} onSubmit={submit}>
      <div className="field">
        <label htmlFor={reasonId}>{reviewing ? 'Review reason' : 'Revalidation reason'} (required)</label>
        <textarea id={reasonId} name="reason" required readOnly={saving} rows={2} />
      </div>
      {error && (error.blockedBy.length > 0 ? (
        <div className="panel-message" role="alert">
          <p className="notice-title">Approval blocked</p>
          <ul>
            {error.blockedBy.map((code) => <li key={code}>{blockedReasons.get(code) ?? code.replaceAll('_', ' ')}</li>)}
          </ul>
        </div>
      ) : error.status === 403 || error.status === 404 ? (
        <ForbiddenState message={error.message} />
      ) : <Feedback>{error.message}</Feedback>)}
      {saving && <p className="muted" role="status">Saving claim…</p>}
      <div className="actions">
        {reviewing ? (
          <>
            <button type="submit" value="approve" disabled={savingClaim !== null}>Approve</button>
            <button type="submit" value="reject" className="secondary" disabled={savingClaim !== null}>Reject</button>
          </>
        ) : <button type="submit" disabled={savingClaim !== null}>Revalidate</button>}
      </div>
    </form>
  );
}
