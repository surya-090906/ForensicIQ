import { useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ClaimsView } from './Claims';
import { FindingsView } from './Findings';
import { GraphView } from './Graph';
import { LedgerView } from './Ledger';
import { LookupView } from './Lookup';
import { RecoveryView } from './Recovery';
import { TimelineView } from './Timeline';

const tabs = [
  { id: 'lookup', label: 'Lookup' },
  { id: 'graph', label: 'Graph' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'findings', label: 'Findings' },
  { id: 'claims', label: 'Claims' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'recovery', label: 'Recovery' },
] as const;

type TabId = (typeof tabs)[number]['id'];

export function CaseInvestigation({ token, caseId }: { token: string; caseId: string }) {
  const [active, setActive] = useState<TabId>('lookup');
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set<TabId>(['lookup']));
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    lookup: null,
    graph: null,
    timeline: null,
    findings: null,
    claims: null,
    ledger: null,
    recovery: null,
  });

  function activate(id: TabId) {
    setActive(id);
    setVisited((previous) => {
      if (previous.has(id)) return previous;
      const next = new Set(previous);
      next.add(id);
      return next;
    });
  }

  function selectTab(id: TabId) {
    activate(id);
    tabRefs.current[id]?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = tabs.findIndex((tab) => tab.id === active);
    let next = current;
    switch (event.key) {
      case 'ArrowRight':
        next = (current + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        next = (current - 1 + tabs.length) % tabs.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    selectTab(tabs[next].id);
  }

  return (
    <div className="investigation">
      <div className="tab-strip" role="tablist" aria-label="Investigation views" onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`investigation-tab-${tab.id}`}
            className="tab"
            aria-selected={active === tab.id}
            aria-controls={`investigation-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => activate(tab.id)}
            ref={(node) => { tabRefs.current[tab.id] = node; }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          id={`investigation-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`investigation-tab-${tab.id}`}
          className="tab-panel"
          hidden={active !== tab.id}
          tabIndex={0}
        >
          {tab.id === 'lookup' && visited.has('lookup') && <LookupView token={token} caseId={caseId} />}
          {tab.id === 'graph' && visited.has('graph') && <GraphView token={token} caseId={caseId} />}
          {tab.id === 'timeline' && visited.has('timeline') && <TimelineView token={token} caseId={caseId} />}
          {tab.id === 'findings' && visited.has('findings') && <FindingsView token={token} caseId={caseId} />}
          {tab.id === 'claims' && visited.has('claims') && <ClaimsView token={token} caseId={caseId} />}
          {tab.id === 'ledger' && visited.has('ledger') && <LedgerView token={token} caseId={caseId} />}
          {tab.id === 'recovery' && visited.has('recovery') && <RecoveryView token={token} caseId={caseId} />}
        </div>
      ))}
    </div>
  );
}
