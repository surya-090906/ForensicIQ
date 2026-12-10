export function pollingDelay(interval: number, failures: number): number {
  return interval * 2 ** Math.min(failures, 4);
}
