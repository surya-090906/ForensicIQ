import type { Language } from '../i18n/messages';

export const themes = ['system', 'light', 'dark'] as const;
type Theme = typeof themes[number];
export type Preferences = { language: Language; theme: Theme; voice: boolean; speech: Language | '' };

type Reader = Pick<Storage, 'getItem'>;
type Writer = Pick<Storage, 'setItem'>;

export function readPreference(key: string, storage?: Reader): string | null {
  try { return (storage ?? globalThis.localStorage).getItem(key); } catch { return null; }
}

export function writePreference(key: string, value: string, storage?: Writer): void {
  try { (storage ?? globalThis.localStorage).setItem(key, value); } catch { /* In-memory preferences still work. */ }
}

const sidebarKey = 'forensiciq.sidebar.collapsed';
export const preferenceKeys = {
  language: 'forensiciq.language',
  theme: 'forensiciq.theme',
  voice: 'forensiciq.voice',
  speech: 'forensiciq.speechLanguage',
  sidebar: sidebarKey,
};

export function clearPreferences(): boolean {
  try {
    for (const key of Object.values(preferenceKeys)) globalThis.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function readSidebar(storage?: Reader): boolean {
  return readPreference(sidebarKey, storage) === 'true';
}

export function saveSidebar(collapsed: boolean, storage?: Writer): void {
  writePreference(sidebarKey, String(collapsed), storage);
}
