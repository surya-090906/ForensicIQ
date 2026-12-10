import { lazy, Suspense, useState } from 'react';
import { useLocale } from '../i18n/context';
import type { CasePage } from '../shell/routes';

const ClaimsView = lazy(() => import('./Claims').then((module) => ({ default: module.ClaimsView })));
const FindingsView = lazy(() => import('./Findings').then((module) => ({ default: module.FindingsView })));
const MatchesView = lazy(() => import('./Matches').then((module) => ({ default: module.MatchesView })));
const GraphView = lazy(() => import('./Graph').then((module) => ({ default: module.GraphView })));
const LedgerView = lazy(() => import('./Ledger').then((module) => ({ default: module.LedgerView })));
const LookupView = lazy(() => import('./Lookup').then((module) => ({ default: module.LookupView })));
const RecoveryView = lazy(() => import('./Recovery').then((module) => ({ default: module.RecoveryView })));
const TimelineView = lazy(() => import('./Timeline').then((module) => ({ default: module.TimelineView })));

const views = { lookup: LookupView, graph: GraphView, timeline: TimelineView, findings: FindingsView, matches: MatchesView,
  ledger: LedgerView, recovery: RecoveryView };
type ViewPage = keyof typeof views | 'claims';

export type DemoRole = '' | 'investigator' | 'reviewer';

export function CaseInvestigation({ token, caseId, page, subjectId, role, setRole }: {
  token: string; caseId: string; page?: CasePage; subjectId?: string; role: DemoRole; setRole: (role: DemoRole) => void;
}) {
  const { t } = useLocale();
  const active = page === 'claims' || (page && page in views) ? page as ViewPage : undefined;
  const [visited, setVisited] = useState<ReadonlySet<ViewPage>>(() => new Set());
  if (active && !visited.has(active)) setVisited(new Set([...visited, active]));

  return [...visited].filter((item) => item !== 'matches' || item === active).map((item) => {
    const View = item === 'claims' ? null : views[item];
    return <section key={item} className="panel" hidden={item !== active}>
      <Suspense fallback={<p className="muted" role="status">{t('loading')}</p>}>
        {View ? <View token={token} caseId={caseId} subjectId={item === active ? subjectId : undefined} />
          : <ClaimsView token={token} caseId={caseId} subjectId={item === active ? subjectId : undefined}
            role={role} setRole={setRole} />}
      </Suspense>
    </section>;
  });
}
