import type { Language } from '../i18n/messages';

const draftKey = 'forensiciq.complaint-draft';
const maxMinor = 9223372036854775807n;

export function currencyDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function parseAmount(input: string, digits = 2): bigint | undefined {
  const match = /^([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})+,[0-9]{3})(?:\.([0-9]+))?$/.exec(input.trim());
  if (!match) return;
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return;
  const whole = match[1].replaceAll(',', '').replace(/^0+/, '');
  if (whole.length + digits > 19) return;
  const minor = BigInt(whole + fraction.padEnd(digits, '0') || '0');
  return minor > 0n && minor <= maxMinor ? minor : undefined;
}

export type ComplaintDraft = {
  language: Language;
  summary: string;
  incident: string;
  unknown: boolean;
  amount: string;
  currency: string;
  reference: string;
  serverId?: string;
};

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readDraft(language: Language, storage?: DraftStorage): ComplaintDraft {
  const empty: ComplaintDraft = { language, summary: '', incident: '', unknown: false, amount: '', currency: '', reference: '' };
  try {
    const raw = (storage ?? localStorage).getItem(draftKey);
    if (!raw) return empty;
    const value = JSON.parse(raw);
    if (Object.keys(empty).some((key) => typeof value[key] !== typeof empty[key as keyof ComplaintDraft])
      || !['en', 'hi', 'ta', 'te', 'kn', 'ml', 'bn', 'mr'].includes(value.language)
      || (value.serverId !== undefined && !/^[0-9a-f-]{36}$/.test(value.serverId))) return empty;
    return { language: value.language, summary: value.summary, incident: value.incident, unknown: value.unknown,
      amount: value.amount, currency: value.currency, reference: value.reference, serverId: value.serverId };
  } catch {
    return empty;
  }
}

export function saveDraft(draft: ComplaintDraft | null, storage?: DraftStorage): boolean {
  try {
    const target = storage ?? localStorage;
    if (draft) target.setItem(draftKey, JSON.stringify(draft));
    else target.removeItem(draftKey);
    return true;
  } catch {
    return false;
  }
}

export function validComplaintText(value: string, limit: number): boolean {
  return Boolean(value.trim()) && Array.from(value).length <= limit && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(value);
}
