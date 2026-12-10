import type { EvidenceRequest, RequestStatus } from '../api';

export const requestActionLabels = {
  submit: 'requestSubmit',
  approve: 'requestApprove',
  reject: 'requestReject',
  'mock-send': 'requestSimulate',
  acknowledge: 'requestAcknowledge',
  response: 'requestRespond',
  close: 'requestClose',
} as const;

export type RequestAction = keyof typeof requestActionLabels;

export function allowedRequestActions(
  request: Pick<EvidenceRequest, 'status' | 'created_by' | 'approved_by'>,
): readonly RequestAction[] {
  switch (request.status) {
    case 'draft': return request.created_by === 'demo-investigator' ? ['submit'] : [];
    case 'pending_approval': return ['approve', 'reject'];
    case 'approved': return request.approved_by !== null ? ['mock-send'] : [];
    case 'sent_mock': return ['acknowledge'];
    case 'acknowledged': return ['response'];
    case 'responded': return ['close'];
    default: return [];
  }
}

export function isOpenRequest(status: RequestStatus) {
  return status !== 'rejected' && status !== 'closed';
}

export function requestOverdueLabel(request: Pick<EvidenceRequest, 'overdue'>, label = 'Overdue') {
  return request.overdue ? label : '';
}
