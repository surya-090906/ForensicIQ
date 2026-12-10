import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError } from './api';
import { useLocale } from './i18n/context';

export type Load<T> =
  | { status: 'loading' }
  | { status: 'ready'; value: T }
  | { status: 'error'; message: string; statusCode?: number };

export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, dependencies: readonly unknown[]) {
  const [result, setResult] = useState<Load<T>>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    setResult({ status: 'loading' });
    load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult({ status: 'ready', value });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          const message = error instanceof Error ? error.message : 'Unexpected error.';
          const statusCode = error instanceof ApiError ? error.status : undefined;
          setResult({ status: 'error', message, statusCode });
        }
      },
    );
    return () => controller.abort();
  }, dependencies);

  return result;
}

export function isForbidden(load: Load<unknown>): boolean {
  return load.status === 'error' && (load.statusCode === 403 || load.statusCode === 404);
}

export function Feedback({ children }: { children: ReactNode }) {
  return <p className="error" role="alert">{children}</p>;
}

export function LoadingSkeleton({ label, rows }: { label: string; rows: number }) {
  return (
    <div className="panel-message" role="status">
      <p className="muted">{label}</p>
      <div className="skeleton-stack" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <div className="skeleton-line" key={index} />
        ))}
      </div>
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="panel-message empty-state" role="status">
      <svg className="empty-illustration" viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
        <rect width="48" height="48" rx="12" fill="var(--accent-tint)" />
        <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 28V12h12l6 6v10M27 12v6h6M20 21h4m-4 4h8" />
          <path d="m11 31 4-4h18l4 4v6H11v-6h9l2 2h4l2-2h9" />
        </g>
      </svg>
      <div>
        <p className="notice-title">{title}</p>
        {hint && <p className="empty-hint">{hint}</p>}
      </div>
    </div>
  );
}

export function ForbiddenState({ message }: { message: string }) {
  return (
    <div className="panel-message empty-state forbidden-state" role="alert">
      <p className="notice-title">Not available</p>
      <p className="empty-hint">{message}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry, retryLabel = 'Retry' }: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="panel-message">
      <Feedback>{message}</Feedback>
      {onRetry && (
        <div className="actions">
          <button type="button" className="secondary" onClick={onRetry}>{retryLabel}</button>
        </div>
      )}
    </div>
  );
}

export function LoadGate<T>({ result, label, rows, retryLabel = 'Retry', onRetry, children }: {
  result: Load<T>;
  label: string;
  rows: number;
  retryLabel?: string;
  onRetry?: () => void;
  children: (value: T) => ReactNode;
}) {
  if (result.status === 'loading') return <LoadingSkeleton label={label} rows={rows} />;
  if (result.status === 'error') {
    if (isForbidden(result)) return <ForbiddenState message={result.message} />;
    return <ErrorState message={result.message} onRetry={onRetry} retryLabel={retryLabel} />;
  }
  return <>{children(result.value)}</>;
}

export function CaseDate({ value, includeTime = false }: { value: string; includeTime?: boolean }) {
  const { locale } = useLocale();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return <span>{value}</span>;
  const formatted = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium', timeStyle: includeTime ? 'short' : undefined, timeZone: 'UTC',
  }).format(parsed);
  return <time dateTime={value}>{formatted}</time>;
}

export function formatMinorUnits(amount: bigint, currency: string | undefined, locale?: string): string {
  const options: Intl.NumberFormatOptions = currency
    ? { style: 'currency', currency, currencyDisplay: 'code' }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  const formatter = new Intl.NumberFormat(locale ?? 'en', options);
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  const scale = 10n ** BigInt(digits);
  const magnitude = amount < 0n ? -amount : amount;
  const whole = magnitude / scale;
  const fraction = (magnitude % scale).toString().padStart(digits, '0');
  if (locale) {
    const fractionFormat = new Intl.NumberFormat(locale, { useGrouping: false });
    const signedWhole = amount < 0n ? (whole ? -whole : -0) : whole;
    return formatter.formatToParts(signedWhole).map((part) => part.type === 'fraction'
      ? Array.from(fraction, (digit) => fractionFormat.format(Number(digit))).join('') : part.value).join('');
  }
  return `${currency ? `${currency} ` : ''}${amount < 0n ? '-' : ''}${whole}${digits ? `.${fraction}` : ''}`;
}
