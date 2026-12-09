import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, createTask, listTasks, taskAssignees, taskStatuses, transitionTask } from '../api';
import type { Task, TaskAssignee, TaskStatus } from '../api';
import { useLocale } from '../i18n/context';
import { EmptyState, Feedback, LoadGate, useLoad } from '../ui';
import { dependencyOptions, localDueToRfc3339, overdueLabel } from './taskLogic';

const assignees = Object.keys(taskAssignees) as TaskAssignee[];

export function TasksView({ token, caseId }: { token: string; caseId: string }) {
  const { t, locale } = useLocale();
  const [status, setStatus] = useState<TaskStatus | ''>('');
  const [assignee, setAssignee] = useState<TaskAssignee | ''>('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mutation = useRef<AbortController>(null);
  useEffect(() => () => mutation.current?.abort(), []);
  const refresh = () => setRevision((current) => current + 1);
  const list = useLoad((signal) => listTasks(token, caseId, { status, assignee }, signal),
    [token, caseId, status, assignee, revision]);
  const dependencies = useLoad((signal) => listTasks(token, caseId, { status: 'open', assignee: '' }, signal),
    [token, caseId, revision]);
  const open = dependencies.status === 'ready' ? dependencyOptions(dependencies.value.items) : [];
  const visible = list.status === 'ready' ? list.value.items : [];
  const byId = new Map([...open, ...visible].map((task) => [task.id, task]));
  const dependencyTitle = (id: string) => byId.get(id)?.title ?? id;
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const now = Date.now();

  async function mutate(action: (signal: AbortSignal) => Promise<void>) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError('');
    try {
      await action(controller.signal);
      if (!controller.signal.aborted) refresh();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 409) {
        const [blocker] = failure.blockedBy;
        setError(blocker ? `Blocked by: ${dependencyTitle(blocker)}` : 'This task is already closed.');
        refresh();
      } else if (failure instanceof ApiError && failure.status === 403) {
        setError('Only the creator or assignee can complete or cancel a task. You also need case access.');
      } else {
        setError(failure instanceof Error ? failure.message : t('failed'));
      }
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const localDue = String(data.get('due_at') ?? '');
    const due_at = localDueToRfc3339(localDue);
    const title = String(data.get('title')).trim();
    if (!title || (localDue && !due_at)) {
      setError(title ? 'Enter a valid local due date and time.' : 'Enter a task title.');
      return;
    }
    void mutate(async (signal) => {
      await createTask(token, caseId, {
        title, due_at, detail: String(data.get('detail')).trim() || undefined,
        assignee_id: (data.get('assignee_id') as TaskAssignee) || undefined,
        depends_on_task_id: String(data.get('depends_on_task_id') ?? '') || undefined,
      }, signal);
      if (!signal.aborted) form.reset();
    });
  }

  function transition(task: Task, action: 'complete' | 'cancel') {
    void mutate((signal) => transitionTask(token, caseId, task.id, action, signal));
  }

  return <section className="panel">
    <div className="actions">
      <label>Status
        <select value={status} onChange={(event) => setStatus(event.target.value as TaskStatus | '')}>
          <option value="">All statuses</option>
          {taskStatuses.map((state) => <option key={state} value={state}>{t(state)}</option>)}
        </select>
      </label>
      <label>Assignee
        <select value={assignee} onChange={(event) => setAssignee(event.target.value as TaskAssignee | '')}>
          <option value="">All assignees</option>
          {assignees.map((id) => <option key={id} value={id}>{t(taskAssignees[id])}</option>)}
        </select>
      </label>
    </div>
    {error && <Feedback>{error}</Feedback>}
    <LoadGate result={list} label={t('loading')} rows={3} retryLabel={t('retry')} onRetry={refresh}>
      {({ items }) => <>
        {items.length ? <ul className="result-list">{items.map((task) => {
          const overdue = overdueLabel(task, now, t('overdue'));
          const dependency = task.depends_on_task_id;
          const dependencyStatus = dependency ? byId.get(dependency)?.status : undefined;
          const waiting = task.status === 'open' && dependencyStatus && dependencyStatus !== 'done';
          return <li key={task.id} className="panel task-row">
            <h3>{task.title}</h3>
            <p>{t(task.status)} {overdue && <span className="badge badge-unknown">{overdue}</span>}</p>
            {task.detail && <p>{task.detail}</p>}
            <p>{task.assignee_id ? t(taskAssignees[task.assignee_id]) : 'Unassigned'}
              {task.due_at && <> · Due <time dateTime={task.due_at}>{dates.format(new Date(task.due_at))}</time></>}
            </p>
            {dependency && <p>{waiting ? 'Waiting on' : 'Dependency'}: {dependencyTitle(dependency)}</p>}
            {task.status === 'open' && <div className="actions">
              <button type="button" disabled={busy} onClick={() => transition(task, 'complete')}>Complete</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => transition(task, 'cancel')}>Cancel</button>
            </div>}
          </li>;
        })}</ul> : <EmptyState title="No tasks match these filters." />}
        <form onSubmit={submit}>
          <h2>Create task</h2>
          <div className="field"><label htmlFor="task-title">Title</label>
            <input id="task-title" name="title" required maxLength={200} /></div>
          <div className="field"><label htmlFor="task-detail">Detail</label>
            <textarea id="task-detail" name="detail" maxLength={2000} /></div>
          <div className="field"><label htmlFor="task-due">Due date and time (local)</label>
            <input id="task-due" name="due_at" type="datetime-local" /></div>
          <div className="field"><label htmlFor="task-assignee">Assignee</label>
            <select id="task-assignee" name="assignee_id"><option value="">Unassigned</option>
              {assignees.map((id) => <option key={id} value={id}>{t(taskAssignees[id])}</option>)}
            </select></div>
          <div className="field"><label htmlFor="task-dependency">Dependency</label>
            <select id="task-dependency" name="depends_on_task_id" disabled={dependencies.status !== 'ready'}>
              <option value="">No dependency</option>
              {open.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
            {dependencies.status === 'loading' && <p role="status">{t('loading')}</p>}
            {dependencies.status === 'error' && <p role="alert">Could not load dependencies.
              {' '}<button type="button" className="secondary" onClick={refresh}>{t('retry')}</button>
            </p>}
          </div>
          <button disabled={busy}>Create task</button>
        </form>
      </>}
    </LoadGate>
  </section>;
}
