/**
 * The translation catalog (JH-046).
 *
 * `en.json` is the source of truth: every key the UI uses lives there, and
 * `id.json` carries the same keys in Indonesian. There is no i18n library
 * behind this, just a lookup with an English fallback, because a dependency
 * would cost more than it saves for two locales.
 *
 * The module has no React import on purpose:
 *
 * - the unit test in `scripts/i18n.test.ts` can import it without a DOM, so
 *   the lookup, the fallback, the interpolation, the plural form, and the
 *   storage handling are checked in CI (CI runs `bun test scripts/`, it does
 *   not run the web app);
 * - the React part lives in `provider.tsx`, which only wires this module into
 *   the component tree.
 *
 * A key that is missing in `id.json` shows the English string, never a blank
 * label. A key that is missing everywhere shows the fallback the caller gave,
 * or the key itself, so a gap is loud instead of silent.
 */
import { formatDistanceToNow } from 'date-fns'
import { enUS } from 'date-fns/locale/en-US'
import { id as idLocale } from 'date-fns/locale/id'
import enCatalog from './en.json'
import idCatalog from './id.json'

/** The locales the web app ships with. */
export type Locale = 'en' | 'id'

/** The locale every other language falls back to. */
export const DEFAULT_LOCALE: Locale = 'en'

/** Every locale the UI can be in. */
export const LOCALES: readonly Locale[] = ['en', 'id']

/** Where the chosen locale is remembered. */
export const LOCALE_STORAGE_KEY = 'jh-locale'

/** The values a translation can be given. */
export type TranslationParams = Record<string, string | number>

/** The second argument of a translation: a fallback text, or the values. */
export type TranslateArgs = string | TranslationParams | undefined

/**
 * The text of one catalog entry.
 *
 * A plain string is one text for every count. The object form holds the
 * plural forms, which is what "1 job" versus "3 jobs" needs.
 */
export type CatalogValue = string | { one?: string; other?: string }

/** A catalog: key to text. */
export type Catalog = Record<string, CatalogValue>

/** The English catalog, the source of truth. */
export const EN: Catalog = enCatalog

/** The Indonesian catalog. */
export const ID: Catalog = idCatalog

/** Every catalog, by locale. */
export const CATALOGS: Record<Locale, Catalog> = { en: EN, id: ID }

/** Whether a value is one of the locales the app knows. */
export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'id'
}

/** The locale to use for a stored value. Anything unknown means the default. */
export function resolveLocale(value: string | null | undefined): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE
}

/**
 * The locale to use when nothing was stored yet.
 *
 * The browser language wins, so an Indonesian browser starts in Indonesian
 * without the user touching the switcher. Anything else means English.
 */
export function detectLocale(language: string | null | undefined): Locale {
  if (!language) return DEFAULT_LOCALE
  const tag = language.toLowerCase()
  // `in` is the old code for Indonesian; some browsers still send it.
  if (tag === 'id' || tag.startsWith('id-')) return 'id'
  if (tag === 'in' || tag.startsWith('in-')) return 'id'
  if (tag === 'en' || tag.startsWith('en-')) return 'en'
  return DEFAULT_LOCALE
}

/** The placeholders a template uses, in the order they appear. */
export function placeholders(template: string): string[] {
  const found: string[] = []
  for (const match of template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    const name = match[1]
    if (name && !found.includes(name)) found.push(name)
  }
  return found
}

/**
 * Put the values into the placeholders of a template.
 *
 * A placeholder without a value is left alone: it is a bug in the caller, and
 * showing `{count}` is easier to spot than an empty hole.
 */
export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, name: string) => {
    const value = params[name]
    return value === undefined ? whole : String(value)
  })
}

/**
 * The plural form of a count.
 *
 * English and Indonesian both have two forms: one for a count of exactly one,
 * and one for everything else.
 */
export function pluralForm(count: number): 'one' | 'other' {
  return count === 1 ? 'one' : 'other'
}

/** The text of one key in one catalog, or null when the key is not there. */
function lookup(catalog: Catalog, key: string, params?: TranslationParams): string | null {
  const value = catalog[key]
  if (value === undefined) return null
  if (typeof value === 'string') return value
  const form = params?.count === undefined ? 'other' : pluralForm(Number(params.count))
  const text = value[form] ?? value.other ?? value.one
  return text ?? null
}

/**
 * The text of a key in a locale.
 *
 * The lookup falls back to English, and then to the fallback the caller gave.
 * It never returns a blank string: a missing key shows the fallback, or the
 * key itself.
 */
export function translate(
  locale: Locale,
  key: string,
  args?: TranslateArgs,
  fallback?: string,
): string {
  const params = typeof args === 'object' && args !== null ? args : undefined
  const fallbackText = typeof args === 'string' ? args : fallback
  const local = lookup(CATALOGS[locale], key, params)
  if (local !== null) return interpolate(local, params)
  const english = lookup(CATALOGS[DEFAULT_LOCALE], key, params)
  if (english !== null) return interpolate(english, params)
  return fallbackText ?? key
}

/** The part of the Storage API the locale needs. */
export interface LocaleStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The stored locale, or null when nothing usable was stored. */
export function readStoredLocale(storage: LocaleStorage | null | undefined): Locale | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(LOCALE_STORAGE_KEY)
    return isLocale(raw) ? raw : null
  } catch {
    // A browser in private mode can throw on storage access.
    return null
  }
}

/** Remember the locale, so it survives a reload. */
export function writeStoredLocale(
  storage: LocaleStorage | null | undefined,
  locale: Locale,
): void {
  if (!storage) return
  try {
    storage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    // Storage is unavailable: the locale is used for this page load only.
  }
}

/** The date-fns locale type, taken from the function that needs it. */
type DateFnsLocale = NonNullable<
  NonNullable<Parameters<typeof formatDistanceToNow>[1]>['locale']
>

/** The BCP 47 tags the Intl formatters use. */
const INTL_TAGS: Record<Locale, string> = { en: 'en-US', id: 'id-ID' }

/** The date-fns locales the relative times use. */
const DATE_LOCALES: Record<Locale, DateFnsLocale> = { en: enUS, id: idLocale }

/** A date from anything the API hands over, or null when it is not a date. */
function toDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** A date as a readable string in the locale. */
export function formatDate(locale: Locale, value: Date | string | number): string {
  const date = toDate(value)
  if (!date) return ''
  return date.toLocaleString(INTL_TAGS[locale])
}

/** A number as a readable string in the locale. */
export function formatNumber(locale: Locale, value: number): string {
  return new Intl.NumberFormat(INTL_TAGS[locale]).format(value)
}

/** How long ago a moment was, in the words of the locale. */
export function formatRelative(locale: Locale, value: Date | string | number): string {
  const date = toDate(value)
  if (!date) return ''
  return formatDistanceToNow(date, { addSuffix: true, locale: DATE_LOCALES[locale] })
}
