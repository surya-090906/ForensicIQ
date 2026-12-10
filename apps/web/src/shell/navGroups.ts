import type { ShellPage } from './routes';

const staffGroups = [
  ['workspace', ['cases', 'complaints', 'evidence', 'search', 'lookup', 'graph', 'timeline', 'findings', 'matches']],
  ['review', ['claims', 'gaps', 'authenticity', 'what-if', 'ledger', 'recovery', 'audit', 'manifest', 'tasks', 'requests', 'handover']],
  ['assist', ['assistant', 'playbooks', 'settings']],
] as const;

const portalGroups = [['victimPortal', ['victimNew', 'victimList']]] as const;

export type NavigationRole = '' | 'investigator' | 'reviewer' | 'victim';

// Navigation filtering is a convenience. The server enforces authorization.
export function navigationGroups(role: NavigationRole) {
  return role === 'victim' ? portalGroups : staffGroups;
}

export function navigationPages(role: NavigationRole): ShellPage[] {
  const pages: ShellPage[] = role === 'victim' ? [] : ['home'];
  for (const [, group] of navigationGroups(role)) pages.push(...group);
  return pages;
}
