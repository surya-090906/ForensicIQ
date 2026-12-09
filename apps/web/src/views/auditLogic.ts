import type { AuditEvent, AuditPage } from '../api';

export function filterAuditEvents(events: AuditEvent[], action: string) {
  return action ? events.filter((event) => event.action === action) : events;
}

export function nextAuditCursor(page: AuditPage, after: number): number | null {
  const next = page.next_after;
  return next !== null && Number.isSafeInteger(next) && next > after
    && next === page.events.at(-1)?.sequence ? next : null;
}
