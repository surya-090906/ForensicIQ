import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import type { DemoSession } from '../api';
import { useLocale } from '../i18n/context';
import { runDemo } from './runDemo';
import { demoSteps } from './data';

type Status = 'Pending' | 'Running' | 'Done' | 'Skipped' | 'Failed' | 'Cancelled' | 'demoOcrSkipped';
export type DemoCase = NonNullable<ReturnType<ReturnType<typeof runDemo>['firstCase']>>;

export function DemoRunner({ session, dashboard, autoStart, onStart, onFinish }: {
  session: DemoSession; dashboard: boolean; autoStart: boolean;
  onStart: () => void; onFinish: (result: DemoCase) => void;
}) {
  const { t } = useLocale();
  const job = useRef<ReturnType<typeof runDemo> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const cursor = useRef(0);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!autoStart) return;
    const timer = window.setTimeout(() => { void start(false); }, 0);
    return () => window.clearTimeout(timer);
  }, [autoStart]);

  useEffect(() => {
    if (statuses.length) panel.current?.focus();
  }, [Boolean(statuses.length)]);

  async function start(resume: boolean) {
    if (controller.current) return;
    if (!resume || !job.current) {
      job.current = runDemo(session);
      cursor.current = 0;
      setStatuses(demoSteps.map(() => 'Pending'));
    }
    const run = job.current;
    const current = new AbortController();
    controller.current = current;
    onStart();
    setBusy(true);
    setError('');
    setComplete(false);
    function status(index: number, value: Status) {
      setStatuses((previous) => previous.map((item, i) => i === index ? value : item));
    }

    try {
      while (cursor.current < run.steps.length) {
        const index = cursor.current;
        const step = run.steps[index];
        current.signal.throwIfAborted();
        status(index, 'Running');
        setMessage(`Step ${index + 1} of ${run.steps.length} · ${step.label}`);
        const result = await step.execute(current.signal);
        status(index, result === 'skipped' ? 'Skipped' : result ?? 'Done');
        cursor.current++;
      }
      current.signal.throwIfAborted();
      const result = run.firstCase();
      if (!result) throw new Error('No demo case was found.');
      setMessage('Full demo complete.');
      setComplete(true);
      job.current = null;
      onFinish(result);
    } catch (failure) {
      status(cursor.current, current.signal.aborted ? 'Cancelled' : 'Failed');
      if (current.signal.aborted) setMessage('Demo cancelled. Resume to continue this run.');
      else setError(failure instanceof ApiError ? failure.message : failure instanceof Error ? failure.message : 'The demo step failed.');
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  return <>
    {dashboard && !statuses.length && <button type="button" onClick={() => void start(false)}>Run full demo</button>}
    {statuses.length > 0 && <section className="panel demo-progress" aria-labelledby="demo-progress-heading" ref={panel} tabIndex={-1}>
      <h2 id="demo-progress-heading">Full demo</h2>
      <p aria-live="polite" aria-atomic="true">{message}</p>
      {error && <p role="alert">{error}</p>}
      <div className="demo-actions">
        {busy && <button className="secondary" type="button" onClick={() => controller.current?.abort()}>Cancel demo</button>}
        {!busy && !complete && <button type="button" onClick={() => void start(true)}>{error ? 'Retry step' : 'Resume demo'}</button>}
        {complete && <button className="secondary" type="button" onClick={() => setStatuses([])}>Dismiss progress</button>}
      </div>
      <ol className="demo-step-list" aria-live="polite">
        {demoSteps.map((step, index) => <li key={step.id} aria-current={statuses[index] === 'Running' ? 'step' : undefined}>
          {step.label} <strong>{statuses[index] === 'demoOcrSkipped' ? t('demoOcrSkipped') : statuses[index]}</strong>
        </li>)}
      </ol>
    </section>}
  </>;
}
