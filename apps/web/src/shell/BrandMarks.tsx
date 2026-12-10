import { useId } from 'react';

export function ProductMark() {
  const gradient = useId();
  return <svg className="product-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={gradient} x2="1" y2="1">
        <stop stopColor="#5268ed" />
        <stop offset="1" stopColor="#243bb9" />
      </linearGradient>
    </defs>
    <rect width="32" height="32" rx="8" fill={`url(#${gradient})`} />
    <g fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 24H9a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h8l4 4v2m-4-6v4h4M11 12h3m-3 4h3" />
      <circle cx="20" cy="19" r="4.5" />
      <path d="m23.3 22.3 3.2 3.2" />
    </g>
  </svg>;
}

export function AssistantMark() {
  return <svg className="assistant-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M8 4h8a5 5 0 0 1 5 5v4a5 5 0 0 1-5 5h-5l-5 3v-3.5A5 5 0 0 1 3 13V9a5 5 0 0 1 5-5Z" />
    <path d="M12 7c.6 2.5 1.5 3.4 4 4-2.5.6-3.4 1.5-4 4-.6-2.5-1.5-3.4-4-4 2.5-.6 3.4-1.5 4-4Z" />
  </svg>;
}
