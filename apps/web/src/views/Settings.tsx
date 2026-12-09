import { useState } from 'react';
import { useLocale } from '../i18n/context';
import { isLanguage, languages } from '../i18n/messages';
import type { Language } from '../i18n/messages';

export const themes = ['system', 'light', 'dark'] as const;
export type Theme = typeof themes[number];

export type Preferences = { language: Language; theme: Theme; voice: boolean; speech: Language | '' };

export function SettingsView({ preferences, onChange, onClear }: {
  preferences: Preferences;
  onChange: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  onClear: () => boolean;
}) {
  const { t } = useLocale();
  const [clearResult, setClearResult] = useState<boolean>();
  const languageOptions = Object.entries(languages).map(([value, entry]) =>
    <option key={value} value={value} lang={value}>{entry.name}</option>);

  return <>
    <section className="panel settings-panel" aria-label={t('settings')}>
      <div className="field">
        <label htmlFor="settings-language">{t('language')}</label>
        <select id="settings-language" value={preferences.language} onChange={(event) => {
          if (isLanguage(event.target.value)) onChange('language', event.target.value);
        }}>{languageOptions}</select>
      </div>
      <div className="field">
        <label htmlFor="settings-theme">{t('theme')}</label>
        <select id="settings-theme" value={preferences.theme} onChange={(event) => {
          const theme = themes.find((item) => item === event.target.value);
          if (theme) onChange('theme', theme);
        }}>{themes.map((theme) => <option key={theme} value={theme}>{t(theme)}</option>)}</select>
      </div>
      <div className="field">
        <label><input type="checkbox" checked={preferences.voice}
          onChange={(event) => onChange('voice', event.target.checked)} /> {t('voiceEnabled')}</label>
      </div>
      <div className="field">
        <label htmlFor="settings-speech">{t('speechLanguage')}</label>
        <select id="settings-speech" value={preferences.speech} onChange={(event) => {
          const value = event.target.value;
          if (value === '' || isLanguage(value)) onChange('speech', value);
        }}><option value="">{t('speechFollowsUi')}</option>{languageOptions}</select>
      </div>
      <button type="button" className="secondary" onClick={() => setClearResult(onClear())}>
        {t('clearPreferences')}
      </button>
      <p role="status">{clearResult === undefined ? '' : t(clearResult ? 'preferencesCleared' : 'preferencesClearFailed')}</p>
    </section>
    <section className="panel settings-panel" aria-labelledby="settings-about">
      <h2 id="settings-about">{t('about')}</h2>
      <ul>
        <li>{t('trustLead')}</li>
        <li>{t('trustUnknown')}</li>
        <li>{t('trustReview')}</li>
      </ul>
    </section>
  </>;
}
