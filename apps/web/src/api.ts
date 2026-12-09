export interface CaseInput {
  title: string;
  purpose: string;
}

export interface CaseRecord extends CaseInput {
  id: string;
  created_at: string;
}

export const identifierKinds = ['email', 'phone', 'ipv4', 'url', 'timestamp'] as const;
export type IdentifierKind = (typeof identifierKinds)[number];

export interface Identifier {
  id: string;
  kind: IdentifierKind;
  raw: string;
  normalized: string;
  evidence_id: string;
  observation_id: string;
  locator: string;
}

export interface IdentifierQuery {
  kind?: IdentifierKind;
  value?: string;
}

export interface IdentifierList {
  items: Identifier[];
}

export interface GraphNode {
  id: string;
  kind: 'evidence' | 'identifier';
  label: string;
  shared?: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
  observation_id: string;
  locator: string;
}

export interface CaseGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type TimelinePrecision = 'second' | 'minute' | 'day';

export interface TimelineEvent {
  observation_id: string;
  evidence_id: string;
  locator: string;
  raw: string;
  utc: string | null;
  offset: string;
  precision: TimelinePrecision;
}

export interface CaseTimeline {
  events: TimelineEvent[];
}

export interface Finding {
  rule_id: string;
  summary: string;
  observed: string[];
  evidence_ids: string[];
  limitations: string;
  review_status: string;
}

export interface CaseFindings {
  findings: Finding[];
}

export interface ClaimSource {
  observation_id: string;
  role: 'supports' | 'contradicts';
  revision: number;
}

export interface Claim {
  id: string;
  proposition: string;
  kind: 'observation' | 'inference';
  status: 'draft' | 'stale' | 'approved';
  stale_reason: string | null;
  version: number;
  created_by: string;
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_count: number;
  sources: ClaimSource[];
}

export type ReviewDecision = 'approve' | 'reject';

export interface ObservationCorrection {
  content: string;
  reason: string;
}

export interface CorrectionResult {
  observation_id: string;
  revision: number;
  stale_claim_ids: string[];
}

export interface EvidenceRecord {
  id: string;
  filename: string;
  created_at: string;
  observation_count: number;
}

interface EvidenceDetail extends EvidenceRecord {
  observations: { id: string; locator: string; content: string }[];
}

export interface Answer {
  mode: 'model' | 'deterministic';
  answer: string | null;
  citations: { evidence_id: string; observation_id: string; locator: string }[];
  fallback_reason: 'no_provider' | 'timeout' | 'invalid_json' | 'invalid_citation' | 'provider_error' | null;
}

export interface Transaction {
  id: string;
  provider: string;
  provider_reference: string;
  amount_minor: bigint;
  currency: string;
  direction: 'debit' | 'credit';
  occurred_at: string | null;
  created_by: string;
  created_at: string;
  sources: { observation_id: string; evidence_id: string; locator: string }[];
  source_count: number;
}

export interface Ledger {
  transactions: Transaction[];
  open_exceptions: {
    id: string;
    provider: string;
    provider_reference: string;
    reason: string;
    detail: string;
    status: 'open';
    created_at: string;
  }[];
}

export interface RecoveryTotals {
  loss_minor: bigint;
  refunded_minor: bigint;
  held_minor: bigint;
  outstanding_minor: bigint;
  unaccounted_minor: bigint;
}

export interface RecoverySummary {
  transactions: (RecoveryTotals & { transaction_id: string; currency: string })[];
  totals_by_currency: Record<string, RecoveryTotals>;
}

export class ApiError extends Error {
  readonly status?: number;
  readonly blockedBy: string[];

  constructor(message: string, status?: number, blockedBy: string[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.blockedBy = blockedBy;
  }
}

const casesPath = '/api/v1/cases';

export function normalizeToken(value: string): string {
  const token = value.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(token)) {
    throw new ApiError('Enter the 64-character hexadecimal demo token.');
  }
  return token;
}

function statusMessage(status: number, path: string): string {
  switch (status) {
    case 401: return 'Unauthorized. Check the demo token and connect again.';
    case 403: return 'Access denied. This demo identity does not have permission for this action.';
    case 404: return path === casesPath
      ? 'The case endpoint is unavailable. Check the API version and proxy configuration.'
      : 'Case unavailable. It may no longer be assigned to this demo identity.';
    case 400: return 'The API could not read the request.';
    case 413: return path === casesPath
      ? 'The case request is too large. Shorten the title or purpose.'
      : 'The request is too large.';
    case 415: return 'The API expected a JSON request.';
    case 422: return path === casesPath
      ? 'Use 1–120 characters for the title and 1–1,000 for the purpose.'
      : 'The API rejected the submitted values.';
    case 500: return 'The API could not complete the request. Check the Rust server logs.';
    case 502:
    case 503:
    case 504: return 'The API is unavailable. Check that the Rust demo server is running on port 3000.';
    default: return `The API returned an error (HTTP ${status}).`;
  }
}

async function request<T>(path: string, token: string, signal: AbortSignal, input?: object): Promise<T> {
  const normalizedToken = normalizeToken(token);
  let headers: Headers;
  try {
    headers = new Headers({ Authorization: `Bearer ${normalizedToken}` });
    if (input) headers.set('Content-Type', 'application/json');
  } catch {
    throw new ApiError('Could not prepare the API request headers. Reconnect and try again.');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: input ? 'POST' : 'GET',
      headers,
      body: input ? JSON.stringify(input) : undefined,
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('Network error. Check that the Rust demo server is running and try again.');
  }

  if (!response.ok) {
    let blockedBy: string[] = [];
    if (response.status === 409 && path.endsWith('/review')) {
      const body = await response.json().catch(() => null) as { blocked_by?: unknown } | null;
      if (Array.isArray(body?.blocked_by)) {
        blockedBy = body.blocked_by.filter((code): code is string => typeof code === 'string');
      }
    }
    const message = response.status === 409 && path.endsWith('/revalidate')
      ? 'Only stale claims can be revalidated. Refresh the claims list and check the current status.'
      : statusMessage(response.status, path);
    throw new ApiError(message, response.status, blockedBy);
  }

  if (response.status === 204) return undefined as T;
  try {
    return JSON.parse(await response.text(), (key, value: unknown, context?: { source?: string }) => {
      if (!key.endsWith('_minor') || typeof value !== 'number') return value;
      if (context?.source) return BigInt(context.source);
      if (Number.isSafeInteger(value)) return BigInt(value);
      throw new RangeError('Amount exceeds the browser’s exact integer range.');
    }) as T;
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('The API returned an unreadable response.', response.status);
  }
}

export function listCases(token: string, signal: AbortSignal) {
  return request<CaseRecord[]>(casesPath, token, signal);
}

export function getCase(token: string, id: string, signal: AbortSignal) {
  return request<CaseRecord>(`${casesPath}/${encodeURIComponent(id)}`, token, signal);
}

export function createCase(token: string, input: CaseInput, signal: AbortSignal) {
  return request<CaseRecord>(casesPath, token, signal, input);
}

function investigationPath(caseId: string, view: string, search = '') {
  const path = `${casesPath}/${encodeURIComponent(caseId)}/${view}`;
  return search ? `${path}?${search}` : path;
}

export function getIdentifiers(
  token: string,
  caseId: string,
  query: IdentifierQuery,
  signal: AbortSignal,
) {
  const params = new URLSearchParams();
  if (query.kind) params.set('kind', query.kind);
  if (query.value) params.set('value', query.value);
  return request<IdentifierList>(
    investigationPath(caseId, 'identifiers', params.toString()),
    token,
    signal,
  );
}

export function getGraph(token: string, caseId: string, signal: AbortSignal) {
  return request<CaseGraph>(investigationPath(caseId, 'graph'), token, signal);
}

export function getTimeline(token: string, caseId: string, signal: AbortSignal) {
  return request<CaseTimeline>(investigationPath(caseId, 'timeline'), token, signal);
}

export function getFindings(token: string, caseId: string, signal: AbortSignal) {
  return request<CaseFindings>(investigationPath(caseId, 'findings'), token, signal);
}

export type AuditEvent = {
  id: string;
  sequence: number;
  actor_id: string;
  action: string;
  target_kind: string;
  target_id: string;
  detail: string;
  request_id: string | null;
  previous_hash: string;
  event_hash: string;
  created_at: string;
};

export type AuditPage = { events: AuditEvent[]; next_after: number | null };
export type AuditVerification = { valid: true; events: number }
  | { valid: false; first_invalid_sequence: number; reason: string };

export function getAudit(token: string, caseId: string, signal: AbortSignal, after = 0) {
  const search = new URLSearchParams({ after: String(after), limit: '50' });
  return request<AuditPage>(investigationPath(caseId, 'audit', search.toString()), token, signal);
}

export function verifyAudit(token: string, caseId: string, signal: AbortSignal) {
  return request<AuditVerification>(investigationPath(caseId, 'audit/verify'), token, signal);
}

export function getClaims(token: string, caseId: string, signal: AbortSignal) {
  return request<Claim[]>(investigationPath(caseId, 'claims'), token, signal);
}

export function reviewClaim(
  token: string, caseId: string, claimId: string, decision: ReviewDecision, reason: string, signal: AbortSignal,
) {
  return request<void>(investigationPath(caseId, `claims/${encodeURIComponent(claimId)}/review`),
    token, signal, { decision, reason });
}

export function revalidateClaim(token: string, caseId: string, claimId: string, reason: string, signal: AbortSignal) {
  return request<void>(investigationPath(caseId, `claims/${encodeURIComponent(claimId)}/revalidate`),
    token, signal, { reason });
}

export function correctObservation(
  token: string, caseId: string, observationId: string, input: ObservationCorrection, signal: AbortSignal,
) {
  return request<CorrectionResult>(
    investigationPath(caseId, `observations/${encodeURIComponent(observationId)}/corrections`), token, signal, input,
  );
}

export async function getClaimSource(token: string, caseId: string, observationId: string, signal: AbortSignal) {
  const evidence = await listEvidence(token, caseId, signal);
  for (const { id } of evidence) {
    const detail = await getEvidence(token, caseId, id, signal);
    const observation = detail.observations.find((entry) => entry.id === observationId);
    if (observation) return { filename: detail.filename, ...observation };
  }
  return null;
}

export function listEvidence(token: string, caseId: string, signal: AbortSignal) {
  return request<EvidenceRecord[]>(investigationPath(caseId, 'evidence'), token, signal);
}

export function getEvidence(token: string, caseId: string, evidenceId: string, signal: AbortSignal) {
  return request<EvidenceDetail>(investigationPath(caseId, `evidence/${encodeURIComponent(evidenceId)}`), token, signal);
}

export function askCase(token: string, caseId: string, question: string, signal: AbortSignal) {
  return request<Answer>(investigationPath(caseId, 'ask'), token, signal, { question });
}

export function getTransactions(token: string, caseId: string, signal: AbortSignal) {
  return request<Ledger>(investigationPath(caseId, 'transactions'), token, signal);
}

export function getRecovery(token: string, caseId: string, signal: AbortSignal) {
  return request<RecoverySummary>(investigationPath(caseId, 'recovery'), token, signal);
}
