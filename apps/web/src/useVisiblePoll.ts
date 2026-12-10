import { useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { pollingDelay } from './pollingLogic';
import type { Load } from './ui';

export function useVisiblePoll<T>(
  load: (signal: AbortSignal) => Promise<T>,
  dependencies: readonly unknown[],
  interval: number,
  enabled = true,
) {
  const [result, setResult] = useState<Load<T>>({ status: 'loading' });
  const [error, setError] = useState<{ message: string; statusCode?: number }>();
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    setResult({ status: 'loading' });
    setError(undefined);
    if (!enabled) return;

    let timer: number | undefined;
    let active: AbortController | undefined;
    let failures = 0;
    function pause() {
      window.clearTimeout(timer);
      active?.abort();
      active = undefined;
    }

    async function run() {
      if (document.hidden || active) return;
      const controller = new AbortController();
      active = controller;
      try {
        const value = await load(controller.signal);
        if (controller.signal.aborted) return;
        failures = 0;
        setResult({ status: 'ready', value });
        setError(undefined);
      } catch (failure) {
        if (controller.signal.aborted) return;
        failures += 1;
        const detail = {
          message: failure instanceof Error ? failure.message : 'Unexpected error.',
          statusCode: failure instanceof ApiError ? failure.status : undefined,
        };
        setError(detail);
        setResult((previous) => previous.status === 'ready' ? previous : { status: 'error', ...detail });
      } finally {
        if (!controller.signal.aborted) {
          active = undefined;
          timer = window.setTimeout(run, pollingDelay(interval, failures));
        }
      }
    }

    function restart() {
      pause();
      void run();
    }

    refresh.current = restart;
    // Give Strict Mode's effect probe time to clean up before issuing a request.
    timer = window.setTimeout(run, 0);
    document.addEventListener('visibilitychange', restart);
    return () => {
      pause();
      refresh.current = () => {};
      document.removeEventListener('visibilitychange', restart);
    };
  }, [enabled, interval, ...dependencies]);

  return { result, error, refresh: () => refresh.current() };
}
