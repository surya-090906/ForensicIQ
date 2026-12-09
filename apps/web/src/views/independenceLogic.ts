import type { Translate } from '../i18n/messages';

export function byteGroupCount(t: Translate, count: string) {
  return `${count} · ${t('distinctBytes')}`;
}

export function copyCount(t: Translate, count: string) {
  return t('copyCount').replace('{count}', count);
}
