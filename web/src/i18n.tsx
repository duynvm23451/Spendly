// A minimal i18n layer: a dictionary per language, a context holding the
// current language, and a hook. No library: ~100 strings don't need one.
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { en, ja, vi, type MessageKey, type Messages } from './messages'

export type Lang = 'en' | 'vi' | 'ja'

export const languages: { code: Lang; messages: Messages; locale: string }[] = [
  { code: 'en', messages: en, locale: 'en-US' },
  { code: 'vi', messages: vi, locale: 'vi-VN' },
  { code: 'ja', messages: ja, locale: 'ja-JP' },
]

const STORAGE_KEY = 'spendly.lang'

// First visit: follow the browser; afterwards: the user's choice.
function initialLang(): Lang {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (saved === 'en' || saved === 'vi' || saved === 'ja') return saved
  const browser = navigator.language.toLowerCase()
  if (browser.startsWith('vi')) return 'vi'
  if (browser.startsWith('ja')) return 'ja'
  return 'en'
}

type Vars = Record<string, string | number>

interface I18n {
  lang: Lang
  locale: string
  setLang: (lang: Lang) => void
  /** Text with {name} placeholders filled from vars. */
  t: (key: MessageKey, vars?: Vars) => string
  /** Same, but placeholders may be React elements (a link, a styled figure). */
  tx: (key: MessageKey, parts: Record<string, ReactNode>) => ReactNode
  /** Translates an error message from the API or the browser; unknown text passes through. */
  tError: (message: string | null) => string | null
}

const I18nContext = createContext<I18n | null>(null)

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang)
  const entry = languages.find((l) => l.code === lang)!

  const setLang = useCallback((next: Lang) => {
    localStorage.setItem(STORAGE_KEY, next)
    setLangState(next)
  }, [])

  // <html lang> drives screen readers, hyphenation and font fallback for CJK.
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const value = useMemo<I18n>(() => {
    const t = (key: MessageKey, vars: Vars = {}) =>
      entry.messages[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`))

    const tx = (key: MessageKey, parts: Record<string, ReactNode>) =>
      // "Add an {expense} or set a {budget}" → ["Add an ", <Link/>, " or set a ", <Link/>]
      entry.messages[key].split(/(\{\w+\})/).map((piece, i) => {
        const name = piece.match(/^\{(\w+)\}$/)?.[1]
        return <Fragment key={i}>{name && name in parts ? parts[name] : piece}</Fragment>
      })

    const tError = (message: string | null) => {
      if (!message) return null
      const key = errorKey(message)
      return key ? entry.messages[key] : message
    }

    return { lang, locale: entry.locale, setLang, t, tx, tError }
  }, [lang, entry, setLang])

  return <I18nContext value={value}>{children}</I18nContext>
}

export function useT(): I18n {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useT must be used inside <LanguageProvider>')
  return ctx
}

// The Go API answers in English (it is shared by every client), so the
// frontend maps the messages it knows to translated keys.
function errorKey(message: string): MessageKey | null {
  const m = message.toLowerCase()
  if (m.includes('invalid email or password')) return 'err.invalidCredentials'
  if (m.includes('email already registered')) return 'err.emailTaken'
  if (m.includes('password must be')) return 'err.passwordLength'
  if (m.includes('email') && m.includes('password are required')) return 'err.credentialsRequired'
  if (m.includes('bearer token') || m.includes('expired token') || m.includes('no longer exists')) return 'err.session'
  if (m.startsWith('invalid expense') || m.includes('category must')) return 'err.invalidExpense'
  if (m.includes('amount must be') || m.includes('whole number of yen')) return 'common.amountError'
  if (m.includes('budget with that category already exists')) return 'err.budgetExists'
  if (m.includes('not found')) return 'err.notFound'
  if (m.includes('internal error') || /request failed \(5\d\d\)/.test(m)) return 'err.server'
  if (m.includes('failed to fetch') || m.includes('networkerror')) return 'err.network'
  return null
}
