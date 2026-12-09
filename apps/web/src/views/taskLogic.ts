import type { Task } from '../api';

export function overdueLabel(task: Pick<Task, 'status' | 'due_at'>, now: number, label = 'Overdue') {
  return task.status === 'open' && task.due_at && Date.parse(task.due_at) < now ? label : '';
}

export function dependencyOptions<T extends Pick<Task, 'status'>>(tasks: readonly T[]) {
  return tasks.filter((task) => task.status === 'open');
}

export function localDueToRfc3339(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  const offset = -date.getTimezoneOffset();
  const wallTime = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 16);
  if (wallTime !== value) return undefined;
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  return `${value}:00${offset < 0 ? '-' : '+'}${hours}:${minutes}`;
}
