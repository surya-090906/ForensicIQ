import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { getAudit, getEvidence, listEvidence, runWhatIf } from '../api';
import type { WhatIfScenario } from '../api';
import { useLocale } from '../i18n/context';
import { subjectHref } from '../shell/routes';
import { EmptyState, ErrorState, Feedback, isForbidden, LoadingSkeleton, useLoad } from '../ui';
import type { Load } from '../ui';
import { exclusionLimit, isStaleScenario, summarizeWhatIf, toggleExclusion } from './whatIfLogic';

type Scope = { token: string; caseId: string };

function WhatIfLoad<T>({ result, retry, children }: {
  result: Load<T>; retry?: () => void; children: (value: T) => ReactNode;
}) {
  const { t } = useLocale();
  if (result.status === 'loading') return <LoadingSkeleton label={t('loading')} rows={2} />;
  if (result.status === 'error') {
    if (isForbidden(result)) return <Feedback>{t('forbidden')}</Feedback>;
    return <ErrorState message={t(result.statusCode === 422 ? 'whatIfInvalid' : 'failed')}
      onRetry={retry} retryLabel={t('retry')} />;
  }
  return <>{children(result.value)}</>;
}

export function WhatIfView({ token, caseId, evidenceId, observationId }: Scope & {
  evidenceId?: string; observationId?: string;
}) {
  const { t, number } = useLocale();
  const [reload, setReload] = useState(0);
  const [evidenceIds, setEvidenceIds] = useState(evidenceId ? [evidenceId] : []);
  const [observationIds, setObservationIds] = useState(observationId ? [observationId] : []);
  const [attempt, setAttempt] = useState(0);
  const evidence = useLoad((signal) => listEvidence(token, caseId, signal), [token, caseId, reload]);
  const selected = evidenceIds.length + observationIds.length > 0;

  return <section className="panel what-if" aria-label={t('what-if')}>
    <p className="assistant-notice">{t('whatIfNotice')}</p>
    <WhatIfLoad result={evidence} retry={() => setReload(reload + 1)}>
      {(items) => items.length === 0 ? <EmptyState title={t('noEvidence')} /> : <>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (selected) setAttempt((value) => value + 1);
        }}>
          <fieldset className="what-if-picker">
            <legend>{t('whatIfPick')}</legend>
            <p className="muted">{t('whatIfLimits').replaceAll('{limit}', number(exclusionLimit))}</p>
            <ul className="result-list">
              {items.map((item) => {
                const excluded = evidenceIds.includes(item.id);
                return <li className="result-card" key={item.id}>
                  <label>
                    <input type="checkbox" checked={excluded} disabled={!excluded && evidenceIds.length >= exclusionLimit}
                      onChange={() => {
                        setEvidenceIds((ids) => toggleExclusion(ids, item.id));
                        setAttempt(0);
                      }} />
                    {item.filename}
                  </label>
                  {item.observation_count > 0 && <ObservationPicker token={token} caseId={caseId} evidenceId={item.id}
                    wholeEvidenceExcluded={excluded} selectedIds={observationIds}
                    toggle={(id) => {
                      setObservationIds((ids) => toggleExclusion(ids, id));
                      setAttempt(0);
                    }} />}
                </li>;
              })}
            </ul>
          </fieldset>
          <p role="status">{t('whatIfSelected').replace('{evidence}', number(evidenceIds.length))
            .replace('{observations}', number(observationIds.length))}</p>
          <div className="actions">
            <button type="submit" disabled={!selected}>{t(attempt ? 'whatIfRerun' : 'whatIfRun')}</button>
            {selected && <button type="button" className="secondary" onClick={() => {
              setEvidenceIds([]);
              setObservationIds([]);
              setAttempt(0);
            }}>{t('whatIfClear')}</button>}
          </div>
        </form>
        {attempt > 0 && <ScenarioRun key={attempt} token={token} caseId={caseId}
          evidenceIds={evidenceIds} observationIds={observationIds} rerun={() => setAttempt((value) => value + 1)} />}
      </>}
    </WhatIfLoad>
  </section>;
}

function ObservationPicker({ token, caseId, evidenceId, wholeEvidenceExcluded, selectedIds, toggle }: Scope & {
  evidenceId: string; wholeEvidenceExcluded: boolean; selectedIds: string[]; toggle: (id: string) => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('whatIfObservations')}</summary>
    {open && <ObservationOptions token={token} caseId={caseId} evidenceId={evidenceId}
      wholeEvidenceExcluded={wholeEvidenceExcluded} selectedIds={selectedIds} toggle={toggle} />}
  </details>;
}

function ObservationOptions({ token, caseId, evidenceId, wholeEvidenceExcluded, selectedIds, toggle }: Scope & {
  evidenceId: string; wholeEvidenceExcluded: boolean; selectedIds: string[]; toggle: (id: string) => void;
}) {
  const { t } = useLocale();
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getEvidence(token, caseId, evidenceId, signal), [token, caseId, evidenceId, reload]);
  return <WhatIfLoad result={result} retry={() => setReload(reload + 1)}>
    {({ observations }) => observations.length === 0 ? <p>{t('noObservations')}</p> :
      <ul className="result-list what-if-observations">{observations.map(({ id, locator, content }) => {
        const checked = selectedIds.includes(id);
        const preview = content.trim().replace(/\s+/g, ' ');
        return <li key={id}><label>
          <input type="checkbox" checked={checked || wholeEvidenceExcluded}
            disabled={wholeEvidenceExcluded || (!checked && selectedIds.length >= exclusionLimit)}
            onChange={() => toggle(id)} />
          <span><strong>{locator}</strong> {preview.length > 120 ? `${preview.slice(0, 120)}…` : preview}</span>
        </label></li>;
      })}</ul>}
  </WhatIfLoad>;
}

function ScenarioRun({ token, caseId, evidenceIds, observationIds, rerun }: Scope & {
  evidenceIds: string[]; observationIds: string[]; rerun: () => void;
}) {
  const result = useLoad((signal) => runWhatIf(token, caseId, {
    exclude_evidence_ids: evidenceIds, exclude_observation_ids: observationIds,
  }, signal), [token, caseId, evidenceIds, observationIds]);
  return <WhatIfLoad result={result}>
    {(scenario) => <ScenarioResults token={token} caseId={caseId} scenario={scenario} rerun={rerun} />}
  </WhatIfLoad>;
}

function ScenarioResults({ token, caseId, scenario, rerun }: Scope & { scenario: WhatIfScenario; rerun: () => void }) {
  const { t, number } = useLocale();
  const baseline = scenario.baseline_version.last_audit_sequence;
  const [check, setCheck] = useState(0);
  const audit = useLoad((signal) => getAudit(token, caseId, signal, baseline, 1), [token, caseId, baseline, check]);
  const stale = audit.status === 'ready' && isStaleScenario(baseline, audit.value.events[0]?.sequence);
  useEffect(() => {
    if (stale) return;
    const refresh = () => setCheck((value) => value + 1);
    window.addEventListener('focus', refresh);
    const interval = window.setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearInterval(interval);
    };
  }, [stale]);

  const { diff } = scenario;
  return <section className="what-if-results">
    <h2>{t('whatIfResults')}</h2>
    <p>{t('whatIfBaseline').replace('{sequence}', number(baseline))}</p>
    <div role="status">
      {stale && <p className="assistant-notice audit-invalid">{t('whatIfStale')}</p>}
      {audit.status === 'error' && <p className="muted">{t(isForbidden(audit) ? 'forbidden' : 'whatIfAuditFailed')}</p>}
    </div>
    {stale && <button type="button" className="secondary" onClick={rerun}>{t('whatIfRerun')}</button>}
    <ul>{summarizeWhatIf(diff, t, number).map((sentence) => <li key={sentence}>{sentence}</li>)}</ul>
    <DiffTable title={t('graph')} columns={[t('whatIfChange'), t('whatIfNode')]} rows={[
      ...diff.graph.nodes_removed.map((id) => [t('whatIfNodeRemoved'), id]),
      ...diff.graph.nodes_no_longer_shared.map((id) => [t('whatIfNoLongerShared'), id]),
    ]} />
    {([['findings', diff.findings], ['gaps', diff.gaps]] as const).map(([kind, changes]) =>
      <DiffTable key={kind} title={t(kind)} columns={[t('whatIfChange'), t('whatIfRule'), t('whatIfSubject')]}
        rows={(['added', 'removed'] as const).flatMap((change) => changes[change].map(({ rule_id, subject }) =>
          [t(change === 'added' ? 'whatIfAdded' : 'whatIfRemoved'), rule_id, subject]))} />)}
    <DiffTable title={t('claims')} columns={[t('whatIfClaim'), t('whatIfRemaining'), t('whatIfChange')]}
      rows={diff.claims.map((claim) => [
        <a href={subjectHref('claims', caseId, claim.claim_id)}>{claim.proposition}</a>,
        number(claim.remaining_supporting_sources),
        claim.would_have_no_support_left ? <strong>{t('whatIfNoSupport')}</strong>
          : t(claim.would_lose_support ? 'whatIfLosesSupport' : 'whatIfLinkedSources'),
      ])} />
    <DiffTable title={t('ledger')} columns={[t('transaction'), t('whatIfBefore'), t('whatIfAfter'), t('whatIfChange')]}
      rows={diff.transactions.map((entry) => [
        <a href={subjectHref('ledger', caseId, entry.transaction_id)}>{entry.transaction_id}</a>,
        number(entry.source_count_before), number(entry.source_count_after),
        entry.would_be_unsupported ? <strong>{t('whatIfUnsupported')}</strong> : t('whatIfLosesSources'),
      ])} />
    {diff.recovery_unaffected && <p>{t('whatIfRecovery')}</p>}
  </section>;
}

function DiffTable({ title, columns, rows }: { title: string; columns: string[]; rows: ReactNode[][] }) {
  if (!rows.length) return null;
  return <div className="audit-table" role="region" aria-label={title} tabIndex={0}>
    <table>
      <caption>{title}</caption>
      <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>
        {row.map((cell, column) => <td key={columns[column]}>{cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}
