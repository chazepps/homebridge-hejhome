import ja from './locales/ja.json';
import simplified from './locales/zh-Hans.json';
import traditional from './locales/zh-Hant.json';

export const languages = [
  { id: 'ko', flag: '🇰🇷', label: '한국어' },
  { id: 'en', flag: '🇺🇸', label: 'English' },
  { id: 'ja', flag: '🇯🇵', label: '日本語' },
  { id: 'zh-Hans', flag: '🇨🇳', label: '简体中文' },
  { id: 'zh-Hant', flag: '🇹🇼', label: '繁體中文' },
] as const;

export type Locale = typeof languages[number]['id'];
export type Translate = (ko: string, en: string) => string;

const catalogs: Partial<Record<Locale, Readonly<Record<string, string>>>> = {
  ja, 'zh-Hans': simplified, 'zh-Hant': traditional,
};
const storageKey = 'homebridge-hejhome:language';

export function isLocale(value: unknown): value is Locale {
  return languages.some(language => language.id === value);
}

export function homebridgeLocale(value?: string): Locale {
  const parts = value?.toLowerCase().split(/[-_]/) ?? [];
  const [base, variant] = parts;
  if (base === 'zh') {
    return ['hant', 'tw', 'hk', 'mo'].includes(variant ?? '') ? 'zh-Hant' : 'zh-Hans';
  }
  return base === 'en' || base === 'ja' ? base : 'ko';
}

export function readLocale(): Locale | undefined {
  try {
    const saved = localStorage.getItem(storageKey);
    return isLocale(saved) ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function saveLocale(locale: Locale) {
  try {
    localStorage.setItem(storageKey, locale);
  } catch {
    // The current view still uses the selected language when browser storage is blocked.
  }
}

export function translate(locale: Locale): Translate {
  const catalog = catalogs[locale];
  return (ko, en) => locale === 'ko' ? ko : catalog && Object.hasOwn(catalog, ko) ? catalog[ko]! : en;
}
