import { useState } from 'react';
import { getRecovery } from '../api';
import { EmptyState, formatMinorUnits, LoadGate, useLoad } from '../ui';

const metrics = [
  ['loss_minor', 'Loss'],
  ['refunded_minor', 'Refunded'],
  ['held_minor', 'Held (not recovered)'],
  ['outstanding_minor', 'Outstanding'],
  ['unaccounted_minor', 'Unaccounted'],
] as const;

export function RecoveryView({ token, caseId }: { token: string; caseId: string }) {
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getRecovery(token, caseId, signal), [token, caseId, reload]);

  return (
    <LoadGate result={result} label="Loading recovery…" rows={3} retryLabel="Retry recovery"
      onRetry={() => setReload((version) => version + 1)}>
      {({ totals_by_currency }) => {
        const currencies = Object.entries(totals_by_currency);
        return currencies.length === 0 ? <EmptyState title="No recovery totals for this case." /> : (
          <ul className="result-list" aria-label="Recovery totals by currency">
            {currencies.map(([currency, totals]) => (
              <li className="result-card" key={currency}>
                <h3 className="finding-summary">{currency}</h3>
                <dl className="case-meta">
                  {metrics.map(([field, label]) => (
                    <div key={field}>
                      <dt>{label}</dt>
                      <dd>{formatMinorUnits(totals[field], currency)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        );
      }}
    </LoadGate>
  );
}
