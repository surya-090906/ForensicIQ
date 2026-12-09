import type { AuthenticityItem } from '../api';

export function needsAuthenticityReview(item: AuthenticityItem): boolean {
  return item.near_duplicates.length > 0 || item.format_checks.some(({ result }) => result === 'attention');
}
