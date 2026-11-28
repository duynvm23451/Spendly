// A pick-from-a-list field drawn in the app's own style (the native <select>
// popup is drawn by the OS and ignores the theme).
//
// WAI-ARIA "select-only combobox": a button opens a listbox; arrow keys move,
// Enter or Space picks, Escape closes, typing a letter jumps to the next option
// starting with it. The list shares its look with the category combobox.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

export interface Option {
  value: string
  label: string
}

interface Props {
  value: string
  onChange: (value: string) => void
  options: Option[]
  placeholder: string
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

export function SelectInput({ value, onChange, options, placeholder, disabled, className = '', ...aria }: Props) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const wrapRef = useRef<HTMLDivElement>(null)
  const selected = options.findIndex((o) => o.value === value)

  // Opening starts on the selected option (or the first one).
  useEffect(() => {
    if (open) setActive(selected >= 0 ? selected : 0)
  }, [open, selected])

  // Close on a click outside.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  function pick(i: number) {
    onChange(options[i].value)
    setOpen(false)
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (i + step + options.length) % options.length)
    } else if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault()
      if (active >= 0) pick(active)
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      // Type-ahead: jump to the next option that starts with the typed letter.
      const from = open ? active : selected
      const k = e.key.toLowerCase()
      for (let n = 1; n <= options.length; n++) {
        const i = (from + n + options.length) % options.length
        if (options[i].label.toLowerCase().startsWith(k)) {
          if (open) setActive(i)
          else onChange(options[i].value)
          break
        }
      }
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={aria['aria-label']}
        disabled={disabled}
        className={`${className} select-trigger`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
      >
        <span className={selected >= 0 ? 'truncate' : 'truncate text-muted'}>
          {selected >= 0 ? options[selected].label : placeholder}
        </span>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M3 4.5 6 7.5 9 4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <ul id={listId} role="listbox" className="combo-list">
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.value === value}
              data-active={i === active || undefined}
              className="combo-option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
