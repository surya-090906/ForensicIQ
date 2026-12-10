import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { getIdentifiers, identifierKinds } from '../api';
import type { IdentifierKind, IdentifierList, IdentifierQuery } from '../api';
import { EmptyState, LoadingSkeleton, LoadGate, useLoad } from '../ui';
import { useLocale } from '../i18n/context';
import { searchHref } from '../shell/routes';

const kindLabels: Record<IdentifierKind, string> = {
  email: 'Email',
  phone: 'Phone',
  ipv4: 'IPv4',
  url: 'URL',
  timestamp: 'Timestamp',
  upi_id: 'UPI ID',
  transaction_id: 'Transaction ID',
  ifsc: 'IFSC',
  account_number: 'Account number',
  amount: 'Amount (INR)',
};

export function LookupView({ token, caseId }: { token: string; caseId: string }) {
  const { t } = useLocale();
  const [kind, setKind] = useState<IdentifierKind | ''>('');
  const [value, setValue] = useState('');
  const [query, setQuery] = useState<IdentifierQuery | null>(null);
  const [validation, setValidation] = useState('');
  const [reload, setReload] = useState(0);
  const kindRef = useRef<HTMLSelectElement | null>(null);

  const result = useLoad<IdentifierList | null>(
    (signal) => query ? getIdentifiers(token, caseId, query, signal) : Promise.resolve(null),
    [token, caseId, query, reload],
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!kind) {
      setValidation('Choose an identifier kind before searching.');
      kindRef.current?.focus();
      return;
    }
    setValidation('');
    const trimmed = value.trim();
    setQuery({ kind, ...(trimmed ? { value: trimmed } : {}) });
  }

  return (
    <div>
      <p className="view-note" id="lookup-help">
        Exact matches on normalized values. Choose a kind and optionally enter a value; leave the value
        empty to list every identifier of that kind.
      </p>
      <form className="lookup-form" onSubmit={submit} noValidate aria-describedby="lookup-help">
        <div className="field">
          <label htmlFor="lookup-kind">Identifier kind</label>
          <select
            ref={kindRef}
            id="lookup-kind"
            name="kind"
            value={kind}
            aria-invalid={Boolean(validation)}
            aria-describedby={validation ? 'lookup-kind-error' : undefined}
            onChange={(event) => {
              setKind(event.currentTarget.value as IdentifierKind | '');
              setValidation('');
            }}
          >
            <option value="">Select a kind</option>
            {identifierKinds.map((item) => (
              <option key={item} value={item}>{kindLabels[item]}</option>
            ))}
          </select>
          {validation && <p className="field-error" id="lookup-kind-error" role="alert">{validation}</p>}
        </div>
        <div className="field">
          <label htmlFor="lookup-value">Value (optional)</label>
          <input
            id="lookup-value"
            name="value"
            value={value}
            spellCheck={false}
            autoComplete="off"
            placeholder="e.g. a@example.com"
            onChange={(event) => setValue(event.currentTarget.value)}
          />
        </div>
        <div className="actions">
          <button type="submit">Look up</button>
        </div>
      </form>
      {query === null ? (
        <EmptyState
          title="No lookup has been run yet."
          hint="Choose a kind, then enter a value or leave it empty to list identifiers of that kind."
        />
      ) : (
        <LoadGate
          result={result}
          label="Looking up identifiers…"
          rows={3}
          retryLabel="Retry lookup"
          onRetry={() => setReload((version) => version + 1)}
        >
          {(data) => !data ? (
            <LoadingSkeleton label="Looking up identifiers…" rows={3} />
          ) : data.items.length === 0 ? (
            <EmptyState
              title="No identifiers match this lookup."
              hint="Values are matched exactly after normalization, so check the kind and spelling."
            />
          ) : (
            <ul className="result-list">
              {data.items.map((item) => (
                <li className="result-card" key={item.id}>
                  <div className="result-head">
                    <span className="badge">{kindLabels[item.kind]}</span>
                    <code className="result-value">{item.normalized}</code>
                  </div>
                  {item.raw !== item.normalized && (
                    <p className="result-raw">Raw: <span>{item.raw}</span></p>
                  )}
                  <p className="result-meta">
                    Evidence <code>{item.evidence_id}</code>
                    <span className="meta-separator">·</span>
                    Locator <code>{item.locator}</code>
                    <span className="meta-separator">·</span>
                    Observation <code>{item.observation_id}</code>
                  </p>
                  <a href={searchHref(caseId, item.normalized)}>{t('searchValue')}</a>
                </li>
              ))}
            </ul>
          )}
        </LoadGate>
      )}
    </div>
  );
}
