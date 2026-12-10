import type { GlobalSearchHit, SearchResults } from '../api';

function foldAscii(text: string) {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function snippetSegments(snippet: string, terms: readonly string[]) {
  const folded = foldAscii(snippet);
  const marked = new Uint8Array(snippet.length);
  for (const term of terms.filter(Boolean).map(foldAscii)) {
    for (let start = folded.indexOf(term); start !== -1; start = folded.indexOf(term, start + 1)) {
      marked.fill(1, start, start + term.length);
    }
  }
  const segments: { text: string; matched: boolean }[] = [];
  for (let start = 0, end = 1; end <= snippet.length; end++) {
    if (marked[start] === marked[end]) continue;
    segments.push({ text: snippet.slice(start, end), matched: Boolean(marked[start]) });
    start = end;
  }
  return segments;
}

function mergeRows<T>(previous: T[], next: T[], key: (row: T) => string) {
  const rows = new Map(previous.map((row) => [key(row), row]));
  for (const row of next) {
    if (!rows.has(key(row))) rows.set(key(row), row);
  }
  return [...rows.values()];
}

export function mergeSearchPages(previous: SearchResults | null, next: SearchResults): SearchResults {
  return {
    hits: mergeRows(previous?.hits ?? [], next.hits, (row) => row.observation_id),
    identifier_matches: mergeRows(previous?.identifier_matches ?? [], next.identifier_matches, (row) => row.id),
    next_cursor: next.next_cursor,
  };
}
export function groupSearchHits(hits: readonly GlobalSearchHit[]) {
  const groups = new Map<string, { caseId: string; title: string; hits: GlobalSearchHit[] }>();
  for (const hit of hits) {
    const group = groups.get(hit.case_id);
    if (group) group.hits.push(hit);
    else groups.set(hit.case_id, { caseId: hit.case_id, title: hit.case_title, hits: [hit] });
  }
  return Array.from(groups.values());
}
