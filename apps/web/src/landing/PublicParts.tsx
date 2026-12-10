import { useEffect, useState } from 'react';
import { usePublicLocale } from '../i18n/publicMessages';
import { isLanguage, languages } from '../i18n/messages';
import type { Language } from '../i18n/messages';
import { ProductMark } from '../shell/BrandMarks';
import { href } from '../shell/routes';
import './public.css';

export type LanguageProps = { onLanguage: (language: Language) => void };

export function Brand() {
  return <a className="public-brand" href={href('welcome')}><ProductMark />ForensicIQ</a>;
}

export function LanguagePicker({ onLanguage }: LanguageProps) {
  const { t, language } = usePublicLocale();
  return <select className="public-language" aria-label={t('language')} value={language} onChange={(event) => {
    if (isLanguage(event.target.value)) onLanguage(event.target.value);
  }}>
    {Object.entries(languages).map(([value, entry]) =>
      <option key={value} value={value} lang={value}>{entry.name}</option>)}
  </select>;
}

export function useReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return reduced;
}

export function Backdrop({ src }: { src: string }) {
  const reduced = useReducedMotion();
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  if (reduced || status === 'failed') return null;
  return <video className={`public-video ${status === 'ready' ? 'is-ready' : ''}`} src={src}
    aria-hidden="true" autoPlay loop muted playsInline onPlaying={() => setStatus('ready')}
    onError={() => setStatus('failed')} />;
}

export function SafetyFooter() {
  const { t } = usePublicLocale();
  return <footer className="public-footer"><Brand /><p>{t('landingSafety')}</p></footer>;
}
