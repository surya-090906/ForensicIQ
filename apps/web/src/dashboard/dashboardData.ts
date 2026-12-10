import { getAuthenticity, getClaims, getFindings, getGaps, getHandover, getIdentifiers, getManifest, getMatches, getRecovery, getTimeline, getTransactions, listEvidence, listRequests, listTasks } from '../api';
import { useVisiblePoll } from '../useVisiblePoll';

export async function loadDashboard(token: string, caseId: string, signal: AbortSignal) {
  // Let React's development effect probe cancel before starting the shared requests.
  await Promise.resolve();
  signal.throwIfAborted();
  const [evidence, manifest, identifiers, findings, claims, ledger, recovery, timeline, tasks, handover, requests, gaps, authenticity, matches] = await Promise.all([
    listEvidence(token, caseId, signal), getManifest(token, caseId, signal),
    getIdentifiers(token, caseId, {}, signal), getFindings(token, caseId, signal),
    getClaims(token, caseId, signal), getTransactions(token, caseId, signal),
    getRecovery(token, caseId, signal), getTimeline(token, caseId, signal),
    listTasks(token, caseId, { status: '', assignee: '' }, signal), getHandover(token, caseId, signal),
    listRequests(token, caseId, signal), getGaps(token, caseId, signal), getAuthenticity(token, caseId, signal),
    getMatches(token, caseId, signal),
  ]);
  return { evidence, manifest, identifiers, findings, claims, ledger, recovery, timeline, tasks, handover, requests, gaps, authenticity, matches };
}

export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>;

export function useDashboardData(token: string, caseId: string, revision: number) {
  return useVisiblePoll((signal) => loadDashboard(token, caseId, signal), [token, caseId, revision], 10_000).result;
}
