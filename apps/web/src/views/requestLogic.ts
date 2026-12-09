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
  role: '' | 'investigator' | 'reviewer',
): readonly RequestAction[] {
  if (role === 'reviewer') {
    return request.status === 'pending_approval' && request.created_by !== 'demo-reviewer'
      ? ['approve', 'reject'] : [];
  }
  if (role !== 'investigator') return [];
  switch (request.status) {
    case 'draft': return request.created_by === 'demo-investigator' ? ['submit'] : [];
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
