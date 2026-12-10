import type { ShellPage } from './routes';

const paths: Record<ShellPage | 'menu' | 'collapse' | 'voice' | 'search' | 'close', string> = {
  home: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  cases: 'M3 7V5h7l2 2h9v12H3z',
  complaints: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  victimNew: 'M5 3h14v18H5z M8 12h8 M12 8v8',
  victimList: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  victimDetail: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  evidence: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h8',
  lookup: 'M10 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14 M15 15l6 6',
  graph: 'M4 4h5v5H4z M15 3h5v5h-5z M11 16h5v5h-5z M9 6h6 M7 9l5 7 M17 8l-3 8',
  timeline: 'M4 5h16 M4 12h12 M4 19h8 M7 3v4 M13 10v4 M9 17v4',
  matches: 'M9 6H4v7h5 M15 11h5v7h-5 M8 12h8 M8 9h4 M12 15h4',
  findings: 'M9 3h6l1 3h4v15H4V6h4z M8 13l3 3 5-6',
  claims: 'M4 4h16v12H9l-5 4z M8 8h8 M8 12h5',
  gaps: 'M5 4h14v16H5z M8 8h8 M8 12h4 M8 16h2 M14 16h2',
  authenticity: 'M4 3h10l4 4v4 M14 3v4h4 M10 21H4V3 M8 8h3 M8 12h2 M15 12a4 4 0 1 0 0 8 4 4 0 1 0 0-8 M18 19l3 3',
  'what-if': 'M5 19v-4a3 3 0 0 1 3-3h8 M12 16l4-4-4-4 M5 5v3',
  ledger: 'M4 4h16v16H4z M4 9h16 M9 9v11 M4 14h16',
  recovery: 'M4 16l6-6 4 4 6-8 M14 6h6v6',
  audit: 'M5 3h14v18H5z M8 8h1 M11 8h5 M8 12h1 M11 12h5 M8 16h1 M11 16h5',
  manifest: 'M5 3h14v18H5z M8 8l1 1 2-2 M13 8h3 M8 13l1 1 2-2 M13 13h3 M8 18h8',
  tasks: 'M4 4h16v16H4z M8 9l2 2 5-5 M8 15h8',
  requests: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h5',
  handover: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 15h8 M13 12l3 3-3 3',
  assistant: 'M4 4h16v12h-8l-5 4v-4H4z M8 10h2m1 0h2m1 0h2',
  playbooks: 'M3 5h5l4 2 4-2h5v14h-5l-4 2-4-2H3z M12 7v14',
  settings: 'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  collapse: 'M3 4h18v16H3z M9 4v16 M16 9l-3 3 3 3',
  voice: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v3 M8 21h8',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14 M15 15l6 6',
  close: 'M6 6l12 12 M18 6L6 18',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
