import { useState } from 'react';
import { getTransactions } from '../api';
import { EmptyState, formatMinorUnits, LoadGate, useLoad } from '../ui';

export function LedgerView({ token, caseId }: { token: string; caseId: string }) {
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getTransactions(token, caseId, signal), [token, caseId, reload]);

  return (
    <LoadGate result={result} label="Loading ledger…" rows={3} retryLabel="Retry ledger"
      onRetry={() => setReload((version) => version + 1)}>
      {({ transactions, open_exceptions }) => (
        <>
          {open_exceptions.length > 0 && (
            <section className="ledger-exceptions" aria-labelledby="ledger-exceptions-heading">
              <h3 id="ledger-exceptions-heading">Open reconciliation exceptions</h3>
              <ul className="result-list">
                {open_exceptions.map((exception) => (
                  <li key={exception.id} className="result-card forbidden-state">
                    <div className="result-head">
                      <strong className="result-value">{exception.provider} · {exception.provider_reference}</strong>
                      <span className="badge badge-shared">Open</span>
                    </div>
                    <p className="result-meta">{exception.reason.replaceAll('-', ' ')} · {exception.detail}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {transactions.length === 0 ? <EmptyState title="No transactions for this case." /> : (
            <ul className="result-list" aria-label="Canonical transactions">
              {transactions.map((transaction) => (
                <li key={transaction.id} className="result-card">
                  <div className="result-head">
                    <strong className="result-value">{transaction.provider} · {transaction.provider_reference}</strong>
                    <span className="badge">{transaction.direction}</span>
                  </div>
                  <p className="result-meta">{formatMinorUnits(transaction.amount_minor, transaction.currency)}</p>
                  <p className="result-meta">
                    Sources: {transaction.source_count}
                    {transaction.source_count > 1 && <> · Duplicate receipt merged</>}
                  </p>
                  {transaction.occurred_at && <p className="result-meta">Reported time: {transaction.occurred_at}</p>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </LoadGate>
  );
}
