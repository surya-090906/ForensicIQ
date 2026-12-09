import { useState } from 'react';
import { getFindings } from '../api';
import { EmptyState, LoadGate, useLoad } from '../ui';

export function FindingsView({ token, caseId }: { token: string; caseId: string }) {
  const [reload, setReload] = useState(0);
  const result = useLoad(
    (signal) => getFindings(token, caseId, signal),
    [token, caseId, reload],
  );

  return (
    <LoadGate
      result={result}
      label="Loading findings…"
      rows={3}
      retryLabel="Retry findings"
      onRetry={() => setReload((version) => version + 1)}
    >
      {(data) => data.findings.length === 0 ? (
        <EmptyState
          title="No findings for this case."
          hint="Findings appear when the basic rules detect shared identifiers or unknown timestamp offsets."
        />
      ) : (
        <>
          <p className="view-note">
            Rule output for human review. These findings are not proof of identity, common ownership, or guilt.
          </p>
          <ul className="finding-list">
            {data.findings.map((finding, index) => (
              <li className="finding-card" key={`${finding.rule_id}:${index}`}>
                <div className="finding-head">
                  <h3 className="finding-summary">{finding.summary}</h3>
                  <span className="badge">{finding.review_status}</span>
                </div>
                <p className="finding-rule">Rule <code>{finding.rule_id}</code></p>
                <div className="finding-section">
                  <h4>Observed</h4>
                  {finding.observed.length === 0 ? (
                    <p className="muted">No observed values listed.</p>
                  ) : (
                    <ul className="observed-list">
                      {finding.observed.map((value, observedIndex) => (
                        <li key={`${value}:${observedIndex}`}><code>{value}</code></li>
                      ))}
                    </ul>
                  )}
                </div>
                <p className="finding-limitations"><strong>Limitations:</strong> {finding.limitations}</p>
                <div className="finding-section">
                  <h4>Evidence</h4>
                  {finding.evidence_ids.length === 0 ? (
                    <p className="muted">No linked evidence IDs.</p>
                  ) : (
                    <ul className="evidence-list">
                      {finding.evidence_ids.map((evidenceId) => (
                        <li key={evidenceId}><code>{evidenceId}</code></li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </LoadGate>
  );
}
