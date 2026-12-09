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

export class ApiError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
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
    case 413: return 'The case request is too large. Shorten the title or purpose.';
    case 415: return 'The API expected a JSON request.';
    case 422: return 'Use 1–120 characters for the title and 1–1,000 for the purpose.';
    case 500: return 'The API could not complete the request. Check the Rust server logs.';
    case 502:
    case 503:
    case 504: return 'The API is unavailable. Check that the Rust demo server is running on port 3000.';
    default: return `The API returned an error (HTTP ${status}).`;
  }
}

async function request<T>(path: string, token: string, signal: AbortSignal, input?: CaseInput): Promise<T> {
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

  if (!response.ok) throw new ApiError(statusMessage(response.status, path), response.status);

  try {
    return await response.json() as T;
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
