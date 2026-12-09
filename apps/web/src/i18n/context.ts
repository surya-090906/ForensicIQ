import { createContext, useContext } from 'react';
import { languages, translator } from './messages';
import type { Language } from './messages';

export function localeTools(language: Language) {
  const { locale } = languages[language];
  const numbers = new Intl.NumberFormat(locale);
  return { t: translator(language), language, locale, number: numbers.format };
}

export const Locale = createContext(localeTools('en'));
export const useLocale = () => useContext(Locale);
