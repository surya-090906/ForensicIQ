import type { CasePage } from './routes';

// All UI languages currently use these English navigation phrases.
const commands = new Map<string, CasePage>([
  ['open graph', 'graph'],
  ['open timeline', 'timeline'],
  ['show claims', 'claims'],
]);

export function voiceCommand(transcript: string): CasePage | undefined {
  return commands.get(transcript.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' '));
}
