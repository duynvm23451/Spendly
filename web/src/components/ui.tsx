// Small shared building blocks. The Almanac styles live in index.css as
// component classes; these helpers keep the markup consistent.
import type { ReactNode } from 'react'
import { languages, useT, type Lang } from '../i18n'

export const inputClass = 'input'
export const buttonClass = 'btn btn--primary'
export const quietButtonClass = 'btn'
export const ghostButtonClass = 'btn-text'

// The printed sheet. Used once per region, never nested.
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`sheet ${className}`}>{children}</div>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
    </label>
  )
}

// Errors are stored as the raw message and translated when shown, so a
// language switch also changes an error already on screen.
export function ErrorBanner({ message }: { message: string | null }) {
  const { tError } = useT()
  if (!message) return null
  return (
    <p role="alert" className="notice">
      {tError(message)}
    </p>
  )
}

// Each language is named in its own language, so anyone can find theirs.
export function LanguageSwitcher() {
  const { lang, setLang, t } = useT()
  return (
    <select
      className="input w-auto"
      aria-label={t('lang.label')}
      value={lang}
      onChange={(e) => setLang(e.target.value as Lang)}
    >
      {languages.map((l) => (
        <option key={l.code} value={l.code} lang={l.code}>
          {l.messages['lang.name']}
        </option>
      ))}
    </select>
  )
}

// Loading state: still rows in the shape of the table that is coming.
export function Spinner({ rows = 4, columns = 3 }: { rows?: number; columns?: number }) {
  const { t } = useT()
  return (
    <div className="sheet" aria-busy="true" aria-label={t('common.loading')}>
      <table className="ledger">
        <tbody>
          {Array.from({ length: rows }, (_, r) => (
            <tr key={r}>
              {Array.from({ length: columns }, (_, c) => (
                <td key={c}>
                  <span className="skeleton" style={{ width: c === 0 ? '60%' : '40%' }} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="sheet px-6 py-10">
      <h2>{title}</h2>
      {children && <p className="mt-2 text-sm text-muted">{children}</p>}
    </div>
  )
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}
