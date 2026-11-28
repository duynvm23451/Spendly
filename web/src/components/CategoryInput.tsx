// A category field: type freely, or pick from a list that is never empty.
// The list is the user's own categories first, then presets in the UI language.
//
// Follows the WAI-ARIA combobox pattern: the input owns a listbox, arrow keys
// move through it (aria-activedescendant), Enter picks, Escape closes.
// The input's text is never rewritten while typing (only replaced when an
// option is picked), so Vietnamese IMEs such as Unikey keep working.
import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { useT } from '../i18n'

interface Props {
  value: string
  onChange: (value: string) => void
  /** The user's existing categories (from budgets and expenses). */
  known?: string[]
  name?: string
  required?: boolean
  className?: string
}

export function CategoryInput({ value, onChange, known = [], name, required, className = '' }: Props) {
  const { t } = useT()
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  // Known categories first, then presets not already known (case-insensitive).
  const options = useMemo(() => {
    const seen = new Set(known.map((k) => k.toLowerCase()))
    const presets = t('cat.presets').split('|').filter((p) => !seen.has(p.toLowerCase()))
    return [...known, ...presets]
  }, [known, t])

  const query = value.trim().toLowerCase()
  const exact = options.some((o) => o.toLowerCase() === query)
  // While typing, filter; once the text matches an option exactly, show everything.
  const shown = query && !exact ? options.filter((o) => o.toLowerCase().includes(query)) : options

  function pick(option: string) {
    onChange(option)
    setOpen(false)
    setActive(-1)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (shown.length ? (i + step + shown.length) % shown.length : -1))
    } else if (e.key === 'Enter' && open && active >= 0 && shown[active]) {
      e.preventDefault() // pick the option instead of submitting the form
      pick(shown[active])
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
      setActive(-1)
    }
  }

  return (
    <div className="relative">
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        name={name}
        required={required}
        maxLength={50}
        autoComplete="off"
        placeholder={t('cat.presets').split('|')[0]}
        className={`${className} pr-10`}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        tabIndex={-1}
        className="combo-toggle"
        aria-label={t('cat.showList')}
        // mousedown, not click: keeps focus in the input so onBlur doesn't close the list first
        onMouseDown={(e) => {
          e.preventDefault()
          setOpen((o) => !o)
        }}
      >
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M3 4.5 6 7.5 9 4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && shown.length > 0 && (
        <ul id={listId} role="listbox" className="combo-list">
          {shown.map((option, i) => (
            <li
              key={option}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={option.toLowerCase() === query}
              data-active={i === active || undefined}
              className="combo-option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(option)}
            >
              {option}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
