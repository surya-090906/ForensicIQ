import { useState } from 'react';
import type { CasePage } from '../shell/routes';
import { ClaimsView } from './Claims';
import { FindingsView } from './Findings';
import { GraphView } from './Graph';
import { LedgerView } from './Ledger';
import { LookupView } from './Lookup';
import { RecoveryView } from './Recovery';
import { TimelineView } from './Timeline';

const views = { lookup: LookupView, graph: GraphView, timeline: TimelineView, findings: FindingsView,
  ledger: LedgerView, recovery: RecoveryView };
type ViewPage = keyof typeof views | 'claims';

export type DemoRole = '' | 'investigator' | 'reviewer';

export function CaseInvestigation({ token, caseId, page, subjectId, role, setRole }: {
  token: string; caseId: string; page?: CasePage; subjectId?: string; role: DemoRole; setRole: (role: DemoRole) => void;
}) {
  const active = page === 'claims' || (page && page in views) ? page as ViewPage : undefined;
  const [visited, setVisited] = useState<ReadonlySet<ViewPage>>(() => new Set());
  if (active && !visited.has(active)) setVisited(new Set([...visited, active]));

  return [...visited].map((item) => {
    const View = item === 'claims' ? null : views[item];
    return <section key={item} className="panel" hidden={item !== active}>
      {View ? <View token={token} caseId={caseId} subjectId={item === active ? subjectId : undefined} />
        : <ClaimsView token={token} caseId={caseId} subjectId={item === active ? subjectId : undefined}
          role={role} setRole={setRole} />}
    </section>;
  });
}
