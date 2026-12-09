import { StrictMode, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, createCase, getCase, listCases, normalizeToken } from './api';
import type { CaseInput, CaseRecord } from './api';
import './styles.css';

type Load<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'error'; message: string; statusCode?: number };

function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, dependencies: readonly unknown[]) {
  const [result, setResult] = useState<Load<T>>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    setResult({ status: 'loading' });
    load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult({ status: 'ready', value });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          const message = error instanceof Error ? error.message : 'Unexpected error.';
          const statusCode = error instanceof ApiError ? error.status : undefined;
          setResult({ status: 'error', message, statusCode });
        }
      },
    );
    return () => controller.abort();
  }, dependencies);

  return result;
}

function Feedback({ children }: { children: ReactNode }) {
  return <p className="error" role="alert">{children}</p>;
}

function LoadingSkeleton({ label, rows }: { label: string; rows: number }) {
  return (
    <div className="panel-message" role="status">
      <p className="muted">{label}</p>
      <div className="skeleton-stack" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <div className="skeleton-line" key={index} />
        ))}
      </div>
    </div>
  );
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

function CaseDate({ value, includeTime = false }: { value: string; includeTime?: boolean }) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return <span>{value}</span>;
  const formatted = includeTime ? dateTimeFormat.format(parsed) : dateFormat.format(parsed);
  return <time dateTime={value}>{formatted}</time>;
}

function App() {
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState('');

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      setToken(normalizeToken(String(new FormData(form).get('token') ?? '')));
      setTokenError('');
    } catch (error) {
      setTokenError(error instanceof Error ? error.message : 'Check the demo token and try again.');
      form.querySelector('input')?.focus();
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <span className="wordmark">ForensicIQ</span>
          <span className="demo-label">Synthetic demo</span>
          {token && (
            <button type="button" className="secondary disconnect" onClick={() => setToken('')}>
              Disconnect
            </button>
          )}
        </div>
      </header>
      <main>
        <h1>Case workspace</h1>
        {token ? <Workspace token={token} onDisconnect={() => setToken('')} /> : (
          <section className="panel connect-panel" aria-labelledby="connect-heading">
            <h2 id="connect-heading">Connect to the demo</h2>
            <p className="muted" id="token-help">
              Enter the bearer token configured on your local ForensicIQ API to view assigned cases. The token stays in memory only.
            </p>
            <form onSubmit={connect} noValidate>
              <div className="field">
                <label htmlFor="token">Demo bearer token</label>
                <input
                  id="token"
                  name="token"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  aria-invalid={Boolean(tokenError)}
                  aria-describedby={tokenError ? 'token-help token-error' : 'token-help'}
                  onChange={() => setTokenError('')}
                />
                {tokenError && <p className="field-error" id="token-error" role="alert">{tokenError}</p>}
              </div>
              <button type="submit">Connect</button>
            </form>
          </section>
        )}
      </main>
    </>
  );
}

function Workspace({ token, onDisconnect }: { token: string; onDisconnect: () => void }) {
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState<string>();
  const [creating, setCreating] = useState(false);
  const newCaseButtonRef = useRef<HTMLButtonElement | null>(null);

  const cases = useLoad((signal) => listCases(token, signal), [token, reload]);
  const refresh = () => setReload((version) => version + 1);

  function caseCreated(record: CaseRecord) {
    setCreating(false);
    setSelection(record.id);
    refresh();
  }

  function cancelCreate() {
    setCreating(false);
    requestAnimationFrame(() => newCaseButtonRef.current?.focus());
  }

  return (
    <div className="workspace">
      <section className="panel list-panel" aria-labelledby="assigned-heading">
        <div className="panel-heading">
          <h2 id="assigned-heading">Assigned cases</h2>
          <button
            ref={newCaseButtonRef}
            type="button"
            onClick={() => setCreating(true)}
            disabled={creating || cases.status !== 'ready'}
          >
            New case
          </button>
        </div>
        {cases.status === 'loading' && <LoadingSkeleton label="Loading assigned cases…" rows={3} />}
        {cases.status === 'error' && (
          <div className="panel-message">
            <Feedback>{cases.message}</Feedback>
            <div className="actions">
              <button type="button" className="secondary" onClick={refresh}>Retry list</button>
              {cases.statusCode === 401 && (
                <button type="button" className="secondary" onClick={onDisconnect}>Change token</button>
              )}
            </div>
          </div>
        )}
        {cases.status === 'ready' && (cases.value.length === 0 ? (
          <div className="panel-message empty-state" role="status">
            <p className="muted">No cases are assigned to this demo identity.</p>
            <p className="empty-hint">Create a synthetic case to open a workspace, or disconnect to switch demo tokens.</p>
          </div>
        ) : (
          <ul className="case-list">
            {cases.value.map((record) => (
              <li key={record.id}>
                <button
                  type="button"
                  className="case-row"
                  disabled={creating}
                  aria-current={!creating && selection === record.id ? 'true' : undefined}
                  onClick={() => { setSelection(record.id); setCreating(false); }}
                >
                  <span>{record.title}</span>
                  <small><CaseDate value={record.created_at} /></small>
                </button>
              </li>
            ))}
          </ul>
        ))}
      </section>
      {creating ? (
        <CreateCaseForm token={token} onCreated={caseCreated} onCancel={cancelCreate} />
      ) : selection ? (
        <CaseDetail key={selection} token={token} id={selection} onDisconnect={onDisconnect} />
      ) : (
        <section className="panel detail-panel" aria-labelledby="empty-detail-heading">
          <h2 id="empty-detail-heading">Case details</h2>
          <p className="panel-message muted">Select an assigned case from the list to inspect its scope and metadata.</p>
        </section>
      )}
    </div>
  );
}

function CaseDetail({ token, id, onDisconnect }: { token: string; id: string; onDisconnect: () => void }) {
  const [reload, setReload] = useState(0);
  const result = useLoad((signal) => getCase(token, id, signal), [token, id, reload]);

  return (
    <section className="panel detail-panel" aria-labelledby="detail-heading">
      <h2 id="detail-heading">{result.status === 'ready' ? result.value.title : 'Case details'}</h2>
      {result.status === 'loading' && <LoadingSkeleton label="Loading case details…" rows={2} />}
      {result.status === 'error' && (
        <div className="panel-message">
          <Feedback>{result.message}</Feedback>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setReload((version) => version + 1)}>
              Retry details
            </button>
            {result.statusCode === 401 && (
              <button type="button" className="secondary" onClick={onDisconnect}>Change token</button>
            )}
          </div>
        </div>
      )}
      {result.status === 'ready' && (
        <dl className="case-meta">
          <div className="purpose"><dt>Purpose</dt><dd>{result.value.purpose}</dd></div>
          <div><dt>Created (UTC)</dt><dd><CaseDate value={result.value.created_at} includeTime /></dd></div>
          <div><dt>Case ID</dt><dd className="case-id">{result.value.id}</dd></div>
        </dl>
      )}
    </section>
  );
}

const fields = [
  { name: 'title', label: 'Case title', max: 120, hint: '1 to 120 characters' },
  { name: 'purpose', label: 'Purpose', max: 1000, hint: '1 to 1,000 characters' },
] as const;

function CreateCaseForm({ token, onCreated, onCancel }: {
  token: string;
  onCreated: (record: CaseRecord) => void;
  onCancel: () => void;
}) {
  const [fieldErrors, setFieldErrors] = useState<Partial<CaseInput>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    titleRef.current?.focus();
    return () => pending.current?.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = {
      title: String(data.get('title') ?? '').trim(),
      purpose: String(data.get('purpose') ?? '').trim(),
    };
    const errors: Partial<CaseInput> = {};
    for (const { name, label, max } of fields) {
      const length = Array.from(input[name]).length;
      if (length === 0 || length > max) errors[name] = `${label} must be between 1 and ${max} characters.`;
    }
    setFieldErrors(errors);
    setError('');
    const firstInvalid = fields.find(({ name }) => errors[name]);
    if (firstInvalid) {
      form.querySelector<HTMLElement>(`#${firstInvalid.name}`)?.focus();
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    try {
      const record = await createCase(token, input, controller.signal);
      if (!controller.signal.aborted) onCreated(record);
    } catch (failure) {
      if (!controller.signal.aborted && failure instanceof Error) setError(failure.message);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <section className="panel detail-panel" aria-labelledby="new-case-heading">
      <h2 id="new-case-heading">New case</h2>
      <p className="muted">Use fictional case details for this synthetic demo.</p>
      <form onSubmit={submit} noValidate>
        {fields.map(({ name, label, hint }) => {
          const hintId = `${name}-hint`;
          const errorId = `${name}-error`;
          const describedBy = fieldErrors[name] ? `${hintId} ${errorId}` : hintId;
          return (
            <div className="field" key={name}>
              <label htmlFor={name}>{label}</label>
              {name === 'purpose' ? (
                <textarea
                  id={name}
                  name={name}
                  required
                  readOnly={saving}
                  aria-invalid={Boolean(fieldErrors[name])}
                  aria-describedby={describedBy}
                  onChange={() => setFieldErrors((previous) => ({ ...previous, [name]: undefined }))}
                />
              ) : (
                <input
                  ref={titleRef}
                  id={name}
                  name={name}
                  required
                  readOnly={saving}
                  aria-invalid={Boolean(fieldErrors[name])}
                  aria-describedby={describedBy}
                  onChange={() => setFieldErrors((previous) => ({ ...previous, [name]: undefined }))}
                />
              )}
              <p className="field-hint" id={hintId}>{hint}</p>
              {fieldErrors[name] && <p className="field-error" id={errorId} role="alert">{fieldErrors[name]}</p>}
            </div>
          );
        })}
        {error && <Feedback>{error}</Feedback>}
        {saving && <p className="muted" role="status">Creating case…</p>}
        <div className="actions">
          <button type="submit" disabled={saving}>Create case</button>
          <button type="button" className="secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        </div>
      </form>
    </section>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
