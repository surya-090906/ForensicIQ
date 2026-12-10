export const casePages = ['evidence', 'search', 'lookup', 'graph', 'timeline', 'findings', 'matches', 'claims', 'gaps', 'authenticity', 'what-if', 'ledger', 'recovery', 'audit', 'manifest', 'tasks', 'requests', 'handover'] as const;
export type CasePage = typeof casePages[number];
export type PublicPage = 'welcome' | 'signin' | 'signup';

export function isPublicPage(page: string): page is PublicPage {
  return page === 'welcome' || page === 'signin' || page === 'signup';
}

export type ShellPage = CasePage | 'home' | 'cases' | 'assistant' | 'playbooks' | 'settings' | 'complaints'
  | 'victimNew' | 'victimList' | 'victimDetail';
export type Page = ShellPage | PublicPage;
export type Route = { page: Page; caseId?: string; evidenceId?: string; observationId?: string; subjectId?: string; query?: string; complaintId?: string };

export function parseHash(hash: string): Route {
  const match = /^#?\/([^?]*)(?:\?(.*))?$/.exec(hash);
  if (!match) return { page: 'home' };
  if (!match[1]) {
    const caseId = new URLSearchParams(match[2]).get('case');
    return caseId ? { page: 'home', caseId } : { page: 'home' };
  }
  try {
    const segments = match[1].replace(/\/$/, '').split('/').map(decodeURIComponent);
    if (segments.some((segment) => !segment) || segments.length > 4) return { page: 'home' };
    const [scope, caseId, view, evidenceId] = segments;
    if (scope === 'victim' && !evidenceId) {
      if ((!caseId || caseId === 'new') && !view) return { page: 'victimNew' };
      if (caseId === 'complaints') return view ? { page: 'victimDetail', complaintId: view } : { page: 'victimList' };
    }
    if (scope === 'cases' && caseId) {
      if (!view) return { page: 'cases', caseId };
      const page = casePages.find((item) => item === view);
      if (page && (!evidenceId || page === 'evidence')) {
        const params = new URLSearchParams(match[2]);
        const query = params.get('q');
        if (page === 'search' && query !== null) return { page, caseId, query };
        const observationId = params.get('observation') ?? undefined;
        if (page === 'what-if') {
          const excludedEvidenceId = params.get('evidence');
          if (observationId) return { page, caseId, observationId };
          if (excludedEvidenceId) return { page, caseId, evidenceId: excludedEvidenceId };
        }
        const subjectId = params.get('subject');
        if (subjectId && (page === 'claims' || page === 'ledger')) return { page, caseId, subjectId };
        return evidenceId ? { page, caseId, evidenceId, observationId } : { page, caseId };
      }
    }
    if (!caseId && !view && (isPublicPage(scope) || scope === 'cases' || scope === 'assistant' || scope === 'playbooks' || scope === 'settings' || scope === 'complaints')) {
      return { page: scope };
    }
  } catch {
    // Invalid percent encoding falls back to the dashboard.
  }
  return { page: 'home' };
}

export function href(page: Page, caseId?: string): string {
  if (page === 'home') return caseId ? `#/?${new URLSearchParams({ case: caseId })}` : '#/';
  if (page === 'victimNew') return '#/victim/new';
  if (page === 'victimList' || page === 'victimDetail') return '#/victim/complaints';
  if (page === 'cases') return caseId ? `#/cases/${encodeURIComponent(caseId)}` : '#/cases';
  if (casePages.some((item) => item === page)) {
    return caseId ? `${href('cases', caseId)}/${page}` : '#/cases';
  }
  return `#/${page}`;
}

export function complaintHref(id: string): string {
  return `${href('victimList')}/${encodeURIComponent(id)}`;
}

export function sourceHref(caseId: string, evidenceId: string, observationId?: string): string {
  return `${href('evidence', caseId)}/${encodeURIComponent(evidenceId)}${observationId
    ? `?${new URLSearchParams({ observation: observationId })}` : ''}`;
}

export function whatIfHref(caseId: string, kind: 'evidence' | 'observation', id: string): string {
  return `${href('what-if', caseId)}?${new URLSearchParams({ [kind]: id })}`;
}

export function subjectHref(page: 'claims' | 'ledger', caseId: string, subjectId: string): string {
  return `${href(page, caseId)}?${new URLSearchParams({ subject: subjectId })}`;
}

export function searchHref(caseId: string, query: string): string {
  return `${href('search', caseId)}?${new URLSearchParams({ q: query })}`;
}
