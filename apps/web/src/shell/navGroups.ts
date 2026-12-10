import type { ShellPage } from './routes';

const groups = [
  ['workspace', ['cases', 'imports', 'evidence', 'search', 'lookup', 'graph', 'timeline', 'findings', 'matches']],
  ['review', ['claims', 'gaps', 'authenticity', 'what-if', 'ledger', 'recovery', 'audit', 'manifest', 'tasks', 'requests', 'handover']],
  ['assist', ['assistant', 'playbooks', 'settings']],
] as const;

export function navigationGroups() {
  return groups;
}

export function navigationPages(): ShellPage[] {
  const pages: ShellPage[] = ['home'];
  for (const [, group] of navigationGroups()) pages.push(...group);
  return pages;
}
