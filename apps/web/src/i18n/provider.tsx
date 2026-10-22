/**
 * The locale in the React tree (JH-046).
 *
 * The provider owns the state (the active locale) and the persistence in
 * localStorage. The catalog itself lives in `catalog.ts`, which knows nothing
 * about React, so it can be unit tested without a DOM.
 *
 * The provider sits above the router, because the navigation, the tour
 * overlay, and the pages all show translated text.
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  LOCALES,
  detectLocale,
  formatDate as formatDateIn,
  formatNumber as formatNumberIn,
  formatRelative as formatRelativeIn,
  readStoredLocale,
  translate,
  writeStoredLocale,
  type Locale,
  type LocaleStorage,
  type TranslateArgs,
} from '@/i18n/catalog'

export interface I18nContextValue {
  /** The locale the UI is in. */
  locale: Locale
  /** Every locale the UI can be in. */
  locales: readonly Locale[]
  /** Switch the UI to another locale. */
  setLocale: (locale: Locale) => void
  /** The text of a key, in the active locale. */
  t: (key: string, args?: TranslateArgs, fallback?: string) => string
  /** A date as a readable string in the active locale. */
  formatDate: (value: Date | string | number) => string
  /** A number as a readable string in the active locale. */
  formatNumber: (value: number) => string
  /** How long ago a moment was, in the active locale. */
  formatRelative: (value: Date | string | number) => string
}

const I18nContext = createContext<I18nContextValue | null>(null)

/** The browser storage, or null when the browser does not have one. */
function browserStorage(): LocaleStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** The locale to start with: the stored one, or the one the browser asks for. */
function initialLocale(): Locale {
  const stored = readStoredLocale(browserStorage())
  if (stored) return stored
  const language = typeof navigator === 'undefined' ? null : navigator.language
  return detectLocale(language)
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(initialLocale)

  useEffect(() => {
    writeStoredLocale(browserStorage(), locale)
    document.documentElement.lang = locale
  }, [locale])

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      locales: LOCALES,
      setLocale,
      t: (key, args, fallback) => translate(locale, key, args, fallback),
      formatDate: (value) => formatDateIn(locale, value),
      formatNumber: (value) => formatNumberIn(locale, value),
      formatRelative: (value) => formatRelativeIn(locale, value),
    }),
    [locale],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

/** The locale, for the components that show translated text. */
export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext)
  if (!context) throw new Error('useI18n must be used inside LocaleProvider')
  return context
}
