import type { AppLocale, LanguagePref, ThemePref } from '../../../shared/types';

export function resolveLocale(pref: LanguagePref = 'auto', systemLocale?: string): AppLocale {
  if (pref === 'ru' || pref === 'en') return pref;
  const raw =
    systemLocale ??
    (typeof navigator !== 'undefined' ? navigator.language || navigator.languages?.[0] || 'ru' : 'ru');
  return raw.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

export function resolveTheme(pref: ThemePref = 'dark'): 'dark' | 'light' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

import { EN_LOCALE } from './locales/en';
import { RU_LOCALE } from './locales/ru';

export const I18N = {
  ru: RU_LOCALE,
  en: EN_LOCALE,
} as const;

export type I18nStrings = (typeof I18N)[AppLocale];
