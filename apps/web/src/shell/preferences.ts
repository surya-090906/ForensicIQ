type Reader = Pick<Storage, 'getItem'>;
type Writer = Pick<Storage, 'setItem'>;

export function readPreference(key: string, storage?: Reader): string | null {
  try { return (storage ?? globalThis.localStorage).getItem(key); } catch { return null; }
}

export function writePreference(key: string, value: string, storage?: Writer): void {
  try { (storage ?? globalThis.localStorage).setItem(key, value); } catch { /* In-memory preferences still work. */ }
}

const sidebarKey = 'forensiciq.sidebar.collapsed';

export function readSidebar(storage?: Reader): boolean {
  return readPreference(sidebarKey, storage) === 'true';
}

export function saveSidebar(collapsed: boolean, storage?: Writer): void {
  writePreference(sidebarKey, String(collapsed), storage);
}
