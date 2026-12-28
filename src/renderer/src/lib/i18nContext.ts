import { createContext, useContext } from 'react';
import type { AppLocale } from '../../../shared/types';
import { I18N, type I18nStrings } from './i18n';

export const I18nContext = createContext<{ locale: AppLocale; tr: I18nStrings }>({
  locale: 'ru',
  tr: I18N.ru,
});

export function useI18n() {
  return useContext(I18nContext);
}
