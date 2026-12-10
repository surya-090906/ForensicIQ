export interface CaseInput {
  title: string;
  purpose: string;
}

export interface CaseRecord extends CaseInput {
  id: string;
  created_at: string;
}

export const identifierKinds = ['email', 'phone', 'ipv4', 'url', 'timestamp', 'upi_id', 'transaction_id', 'ifsc', 'account_number', 'amount'] as const;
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

export interface SearchHit {
  evidence_id: string;
  filename: string;
  observation_id: string;
  locator: string;
  snippet: string;
  matched_terms: string[];
  observation_revision: number;
  corrected: boolean;
}

export interface SearchResults {
  hits: SearchHit[];
  identifier_matches: Identifier[];
  next_cursor: string | null;
}

export interface SearchQuery {
  q: string;
  evidence_id?: string;
  filename?: string;
  after?: string;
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

export type OriginalIntegrity = 'verified' | 'mismatch' | 'missing';

export interface EvidenceManifest {
  items: {
    id: string;
    filename: string;
    media_type: string;
    size_bytes: number;
    sha256: string;
    custody_event_count: number;
    parser_versions: string[];
    integrity: OriginalIntegrity;
  }[];
  all_verified: boolean;
  manifest_sha256: string;
  generated_at: string;
  audit: { last_sequence: number; chain_valid: boolean };
}

export interface CertificateDraft {
  draft: true;
  status: 'draft_not_issued';
  part_a: {
    description_of_record: string;
    hash_algorithm: string;
    hash_value: string;
    collected_at: string;
    collected_by: string;
    custody_events: { sequence: number; kind: string; actor_id: string; recorded_at: string }[];
    source_notes: string;
  };
  part_b: { status: 'to_be_completed_by_authorized_expert'; fields: [] };
  notices: string[];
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

export const taskStatuses = ['open', 'done', 'cancelled'] as const;
export const taskAssignees = { 'demo-investigator': 'investigator', 'demo-reviewer': 'reviewer' } as const;
export type TaskStatus = typeof taskStatuses[number];
export type TaskAssignee = keyof typeof taskAssignees;

export interface TaskInput {
  title: string;
  detail?: string;
  due_at?: string;
  assignee_id?: TaskAssignee;
  depends_on_task_id?: string;
}

export interface Task {
  id: string;
  title: string;
  detail: string | null;
  status: TaskStatus;
  due_at: string | null;
  assignee_id: TaskAssignee | null;
  depends_on_task_id: string | null;
  created_by: string;
  created_at: string;
  completed_at: string | null;
}

export interface Handover {
  case: Pick<CaseRecord, 'id' | 'title' | 'purpose'>;
  generated_at: string;
  evidence_count: number;
  observation_count: number;
  claims: Record<Claim['status'], number>;
  stale_claims: Pick<Claim, 'id' | 'proposition' | 'stale_reason'>[];
  open_tasks: (Task & { overdue: boolean })[];
  open_reconciliation_exceptions: Ledger['open_exceptions'];
  recovery: RecoverySummary['totals_by_currency'];
  audit: { last_sequence: number; chain_valid: boolean };
  unresolved_notes: [];
}

export class ApiError extends Error {
  readonly status?: number;
  readonly blockedBy: string[];
  readonly integrity?: Exclude<OriginalIntegrity, 'verified'>;

  constructor(message: string, status?: number, blockedBy: string[] = [],
    integrity?: Exclude<OriginalIntegrity, 'verified'>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.blockedBy = blockedBy;
    this.integrity = integrity;
  }
}

const casesPath = '/api/v1/cases';

export type DemoSession = {
  investigator_token: string;
  reviewer_token: string;
  victim_token: string | null;
};

export async function getDemoSession(signal: AbortSignal): Promise<DemoSession> {
  const path = '/api/v1/demo/session';
  const response = await fetch(path, { signal, cache: 'no-store', redirect: 'error', credentials: 'omit' });
  if (!response.ok) throw new ApiError(statusMessage(response.status, path), response.status);
  const data = await response.json() as DemoSession;
  return {
    investigator_token: normalizeToken(data.investigator_token),
    reviewer_token: normalizeToken(data.reviewer_token),
    victim_token: data.victim_token === null ? null : normalizeToken(data.victim_token),
  };
}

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

async function request<T>(
  path: string, token: string, signal: AbortSignal, input?: object | string | Blob, method = input ? 'POST' : 'GET',
  acceptedConflict = false,
  upload?: { mediaType: string; key: string },
): Promise<T> {
  const normalizedToken = normalizeToken(token);
  let headers: Headers;
  try {
    headers = new Headers({ Authorization: `Bearer ${normalizedToken}` });
    if (upload) {
      headers.set('Content-Type', upload.mediaType);
      headers.set('Idempotency-Key', upload.key);
    } else if (input) headers.set('Content-Type', 'application/json');
  } catch {
    throw new ApiError('Could not prepare the API request headers. Reconnect and try again.');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: typeof input === 'string' || input instanceof Blob ? input : input ? JSON.stringify(input) : undefined,
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
    throw new ApiError('Network error. Check that the Rust demo server is running and try again.');
  }

  if (!response.ok && !(acceptedConflict && response.status === 409)) {
    if (path.endsWith('/certificate-draft')) {
      if (response.status === 409) {
        const body = await response.json().catch(() => null) as { integrity?: unknown } | null;
        const integrity = body?.integrity;
        throw new ApiError(statusMessage(409, path), 409, [],
          integrity === 'missing' || integrity === 'mismatch' ? integrity : undefined);
      }
      if (response.status === 403) {
        const body = (await response.text()).trim();
        const json: unknown = response.headers.get('content-type')?.includes('application/json')
          ? await new Response(body).json().catch(() => null) : null;
        const message = json && typeof json === 'object' && 'message' in json && typeof json.message === 'string'
          ? json.message : typeof json === 'string' ? json : body;
        throw new ApiError(message || statusMessage(403, path), 403);
      }
    }
    let blockedBy: string[] = [];
    if (response.status === 409 && (path.endsWith('/review') || path.endsWith('/complete'))) {
      const body = await response.json().catch(() => null) as { blocked_by?: unknown } | null;
      if (Array.isArray(body?.blocked_by)) {
        blockedBy = body.blocked_by.filter((code): code is string => typeof code === 'string');
      } else if (typeof body?.blocked_by === 'string') {
        blockedBy = [body.blocked_by];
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

const victimComplaintsPath = '/api/v1/victim/complaints';
const complaintsPath = '/api/v1/complaints';
const officialSubmission = 'not confirmed by this system' as const;

export type Complaint = {
  id: string;
  language: string;
  summary: string;
  incident_at_text: string | null;
  amount_minor: bigint | null;
  currency: string | null;
  external_reference: string | null;
  status: 'draft' | 'submitted' | 'linked';
  linked_case_id: string | null;
  created_at: string;
  updated_at: string;
  official_submission: typeof officialSubmission;
  external_reference_status: 'unverified, supplied by complainant' | null;
};

type ComplaintList = { items: Complaint[]; official_submission: typeof officialSubmission };
type ComplaintDetail = Complaint & {
  updates: { id: string; message: string; language: string; created_at: string }[];
  guidance: { message: string; language: string }[];
};

export function listVictimComplaints(token: string, signal: AbortSignal) {
  return request<ComplaintList>(victimComplaintsPath, token, signal);
}

export async function isVictimToken(token: string, signal: AbortSignal) {
  try {
    await listVictimComplaints(token, signal);
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) return false;
    throw error;
  }
}

export function getComplaint(token: string, id: string, signal: AbortSignal) {
  return request<ComplaintDetail>(`${victimComplaintsPath}/${encodeURIComponent(id)}`, token, signal);
}

export function createComplaint(token: string, input: {
  language: string; summary: string; incident_at_text?: string; currency?: string; amount_minor?: bigint;
}, signal: AbortSignal) {
  const { amount_minor, ...fields } = input;
  // Emit the exact i64 as a JSON number, without converting through a JS number.
  const body = JSON.stringify(fields);
  return request<Complaint>(victimComplaintsPath, token, signal, amount_minor === undefined
    ? body : `${body.slice(0, -1)},"amount_minor":${amount_minor}}`);
}

export function submitComplaint(token: string, id: string, reference: string, signal: AbortSignal) {
  return request<Complaint>(`${victimComplaintsPath}/${encodeURIComponent(id)}/submit`, token, signal,
    reference.trim() ? { external_reference: reference } : {});
}

export function listStaffComplaints(token: string, signal: AbortSignal) {
  return request<ComplaintList>(complaintsPath, token, signal);
}

export async function openComplaintCase(token: string, id: string, signal: AbortSignal) {
  const result = await request<{ case_id: string }>(
    `${complaintsPath}/${encodeURIComponent(id)}/open-case`, token, signal, undefined, 'POST', true);
  return result.case_id;
}

export function createVictimUpdate(token: string, caseId: string, input: {
  complaint_id: string; message: string; language: string;
}, signal: AbortSignal) {
  return request<{ id: string; status: 'draft' }>(investigationPath(caseId, 'updates'), token, signal, input);
}

export function approveVictimUpdate(token: string, caseId: string, id: string, signal: AbortSignal) {
  return request<void>(investigationPath(caseId, `updates/${encodeURIComponent(id)}/approve`),
    token, signal, undefined, 'POST');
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

export function searchCase(token: string, caseId: string, query: SearchQuery, signal: AbortSignal) {
  const params = new URLSearchParams({ q: query.q });
  if (query.evidence_id) params.set('evidence_id', query.evidence_id);
  if (query.filename) params.set('filename', query.filename);
  if (query.after) params.set('after', query.after);
  return request<SearchResults>(investigationPath(caseId, 'search', params.toString()), token, signal);
}

export function getGraph(token: string, caseId: string, signal: AbortSignal) {
  return request<CaseGraph>(investigationPath(caseId, 'graph'), token, signal);
}

export function getTimeline(token: string, caseId: string, signal: AbortSignal) {
  return request<CaseTimeline>(investigationPath(caseId, 'timeline'), token, signal);
}

export const matchTiers = ['exact', 'normalized', 'near'] as const;
export type MatchTier = (typeof matchTiers)[number];

export type PossibleMatch = {
  tier: MatchTier;
  kind: IdentifierKind;
  reason: 'identical_raw' | 'same_normalized_value' | 'phone_same_last10'
    | 'email_edit_distance_1' | 'upi_same_handle_other_psp' | 'ip_same_slash24'
    | 'url_same_host' | 'transaction_id_same_ignoring_leading_zeros' | 'amount_equal_across_evidence';
  values: string[];
  observations: { evidence_id: string; observation_id: string; locator: string }[];
  limitations: string;
};

export function getMatches(token: string, caseId: string, signal: AbortSignal) {
  return request<{ items: PossibleMatch[] }>(investigationPath(caseId, 'matches'), token, signal);
}

export function getFindings(token: string, caseId: string, signal: AbortSignal) {
  return request<CaseFindings>(investigationPath(caseId, 'findings'), token, signal);
}

export interface Gap {
  rule_id: string;
  subject_kind: 'claim' | 'evidence' | 'transaction';
  subject_id: string;
  summary: string;
  suggested_next_step: string;
  limitations: string;
  review_status: 'unreviewed';
}

export interface IndependenceGroup {
  sha256: string;
  evidence_ids: string[];
  filenames: string[];
  copies: number;
  independent_origin: 'unverified';
}

export function getGaps(token: string, caseId: string, signal: AbortSignal) {
  return request<{ gaps: Gap[] }>(investigationPath(caseId, 'gaps'), token, signal);
}

export interface AuthenticityItem {
  evidence_id: string;
  filename: string;
  status: 'unresolved';
  status_note: string;
  exact_duplicate_of: string[];
  near_duplicates: { evidence_id: string; similarity: number }[];
  format_checks: {
    check: 'extension_vs_media_type' | 'parse_status' | 'size_vs_observation_count' | 'custody_events';
    result: 'ok' | 'attention';
    detail: string;
  }[];
  review_prompts: string[];
}

export function getAuthenticity(token: string, caseId: string, signal: AbortSignal) {
  return request<{ items: AuthenticityItem[]; truncated: boolean; limitations: string }>(
    investigationPath(caseId, 'authenticity'), token, signal,
  );
}

export function getIndependence(token: string, caseId: string, signal: AbortSignal) {
  return request<{ groups: IndependenceGroup[]; independent_group_count: number; limitations: string }>(
    investigationPath(caseId, 'independence'), token, signal,
  );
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

export function getAudit(token: string, caseId: string, signal: AbortSignal, after = 0, limit = 50) {
  const search = new URLSearchParams({ after: String(after), limit: String(limit) });
  return request<AuditPage>(investigationPath(caseId, 'audit', search.toString()), token, signal);
}

export type WhatIfExclusions = {
  exclude_evidence_ids: string[];
  exclude_observation_ids: string[];
};

type RuleChange = { rule_id: string; subject: string };
type RuleDiff = { added: RuleChange[]; removed: RuleChange[] };

export type WhatIfScenario = {
  baseline_version: { last_audit_sequence: number; claims_version_sum: number };
  exclusions: WhatIfExclusions;
  notice: string;
  diff: {
    graph: { nodes_removed: string[]; nodes_no_longer_shared: string[]; edges_removed: number };
    findings: RuleDiff;
    gaps: RuleDiff;
    claims: {
      claim_id: string;
      proposition: string;
      would_lose_support: boolean;
      remaining_supporting_sources: number;
      would_have_no_support_left: boolean;
    }[];
    transactions: {
      transaction_id: string;
      source_count_before: number;
      source_count_after: number;
      would_be_unsupported: boolean;
    }[];
    recovery_unaffected: true;
  };
};

export function runWhatIf(token: string, caseId: string, exclusions: WhatIfExclusions, signal: AbortSignal) {
  return request<WhatIfScenario>(investigationPath(caseId, 'what-if'), token, signal, exclusions);
}

export function getManifest(token: string, caseId: string, signal: AbortSignal) {
  return request<EvidenceManifest>(investigationPath(caseId, 'manifest'), token, signal);
}

export function generateCertificateDraft(token: string, caseId: string, evidenceId: string, signal: AbortSignal) {
  return request<CertificateDraft>(investigationPath(caseId, `evidence/${encodeURIComponent(evidenceId)}/certificate-draft`),
    token, signal, undefined, 'POST');
}

export function verifyAudit(token: string, caseId: string, signal: AbortSignal) {
  return request<AuditVerification>(investigationPath(caseId, 'audit/verify'), token, signal);
}

export function getClaims(token: string, caseId: string, signal: AbortSignal) {
  return request<Claim[]>(investigationPath(caseId, 'claims'), token, signal);
}

export function createClaim(token: string, caseId: string, input: {
  proposition: string; kind: Claim['kind']; sources: Omit<ClaimSource, 'revision'>[];
}, signal: AbortSignal) {
  return request<Claim>(investigationPath(caseId, 'claims'), token, signal, input);
}

export function uploadEvidence(token: string, caseId: string, file: {
  filename: string; content: string | Blob; mediaType: string;
}, key: string, signal: AbortSignal) {
  const path = investigationPath(caseId, 'evidence', new URLSearchParams({ filename: file.filename }).toString());
  return request<EvidenceRecord>(path, token, signal, file.content, 'POST', false, { mediaType: file.mediaType, key });
}

export function attachTransaction(token: string, caseId: string, input: {
  provider: string; provider_reference: string; currency: string; amount_minor: number;
  direction: Transaction['direction']; observation_id: string;
}, signal: AbortSignal) {
  return request<Transaction>(investigationPath(caseId, 'transactions'), token, signal, input);
}

export function allocateRecovery(token: string, caseId: string, transactionId: string, input: {
  kind: 'refund' | 'hold'; amount_minor: number; reference_note: string;
}, signal: AbortSignal) {
  return request<void>(investigationPath(caseId, `transactions/${encodeURIComponent(transactionId)}/recovery`),
    token, signal, input);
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

export function listTasks(token: string, caseId: string, filters: {
  status: TaskStatus | ''; assignee: TaskAssignee | '';
}, signal: AbortSignal) {
  const search = new URLSearchParams();
  if (filters.status) search.set('status', filters.status);
  if (filters.assignee) search.set('assignee', filters.assignee);
  return request<{ items: Task[] }>(investigationPath(caseId, 'tasks', search.toString()), token, signal);
}

export function createTask(token: string, caseId: string, input: TaskInput, signal: AbortSignal) {
  return request<Task>(investigationPath(caseId, 'tasks'), token, signal, input);
}

export function transitionTask(token: string, caseId: string, id: string, action: 'complete' | 'cancel', signal: AbortSignal) {
  return request<void>(investigationPath(caseId, `tasks/${encodeURIComponent(id)}/${action}`),
    token, signal, undefined, 'POST');
}

export function getHandover(token: string, caseId: string, signal: AbortSignal) {
  return request<Handover>(investigationPath(caseId, 'handover'), token, signal);
}

export type RequestStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected'
  | 'sent_mock' | 'acknowledged' | 'responded' | 'closed';

export const recipientKinds = ['bank', 'telecom', 'platform', 'other'] as const;

type RequestInput = {
  recipient_kind: typeof recipientKinds[number];
  recipient_name: string;
  purpose: string;
  legal_authority: string;
  scope: string;
  due_at: string;
};

export type EvidenceRequest = RequestInput & {
  id: string;
  status: RequestStatus;
  overdue: boolean;
  created_by: string;
  approved_by: string | null;
  decision_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type RequestDetail = EvidenceRequest & {
  events: {
    sequence: number;
    kind: Exclude<RequestStatus, 'draft' | 'pending_approval'> | 'created' | 'submitted';
    actor_id: string;
    detail: string;
    created_at: string;
  }[];
};

export type RequestTransition =
  | { action: 'submit' | 'mock-send' | 'close' }
  | { action: 'decision'; decision: 'approve' | 'reject'; reason: string }
  | { action: 'acknowledge' | 'response'; note: string };

export function listRequests(token: string, caseId: string, signal: AbortSignal) {
  return request<{ items: EvidenceRequest[] }>(investigationPath(caseId, 'requests'), token, signal);
}

export function getRequest(token: string, caseId: string, id: string, signal: AbortSignal) {
  return request<RequestDetail>(investigationPath(caseId, `requests/${encodeURIComponent(id)}`), token, signal);
}

export function createRequest(token: string, caseId: string, input: RequestInput, signal: AbortSignal) {
  return request<EvidenceRequest>(investigationPath(caseId, 'requests'), token, signal, input);
}

export function transitionRequest(token: string, caseId: string, id: string, input: RequestTransition, signal: AbortSignal) {
  const { action, ...payload } = input;
  return request<void | { message: string }>(investigationPath(caseId, `requests/${encodeURIComponent(id)}/${action}`),
    token, signal, Object.keys(payload).length ? payload : undefined, 'POST');
}
