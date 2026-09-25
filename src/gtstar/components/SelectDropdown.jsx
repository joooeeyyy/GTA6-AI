// Ported verbatim (minus types) from
// outlaunch/web/app/components/select-dropdown.tsx.
//
// The menu renders through a portal onto document.body and positions itself
// from the trigger's bounding box, so the feed's own overflow rules cannot
// clip it. That is why it listens to scroll in the capture phase — a scroll on
// any ancestor has to move the menu, not just a scroll on the window.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'

export default function SelectDropdown({ value, options, onChange, className = '', 'aria-label': ariaLabel }) {
  const [open, setOpen] = useState(false)
  const [focusedIndex, setFocusedIndex] = useState(
    Math.max(0, options.findIndex((option) => option.value === value)),
  )
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0, width: 0 })
  const selected = options.find((option) => option.value === value) ?? options[0]

  const updateMenuPosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) setMenuPosition({ top: rect.bottom + 6, left: rect.left, width: rect.width })
  }

  useEffect(() => {
    const closeOnOutsideClick = (event) => {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', closeOnOutsideClick)
    return () => document.removeEventListener('mousedown', closeOnOutsideClick)
  }, [])

  useEffect(() => {
    setFocusedIndex(Math.max(0, options.findIndex((option) => option.value === value)))
  }, [options, value])

  useEffect(() => {
    if (!open) return
    updateMenuPosition()
    window.addEventListener('resize', updateMenuPosition)
    window.addEventListener('scroll', updateMenuPosition, true)
    return () => {
      window.removeEventListener('resize', updateMenuPosition)
      window.removeEventListener('scroll', updateMenuPosition, true)
    }
  }, [open])

  const choose = (option) => {
    onChange(option.value)
    setOpen(false)
  }

  const onTriggerKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      setFocusedIndex((current) =>
        event.key === 'ArrowDown' ? Math.min(options.length - 1, current + 1) : Math.max(0, current - 1),
      )
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) choose(options[focusedIndex])
      else setOpen(true)
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className={`select-dropdown ${className}`.trim()}>
      <button
        ref={triggerRef}
        className="select-dropdown-trigger"
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onTriggerKeyDown}
      >
        <span>{selected?.label}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className="select-dropdown-menu"
            role="listbox"
            aria-label={ariaLabel}
            style={{ top: menuPosition.top, left: menuPosition.left, width: menuPosition.width }}
          >
            {options.map((option, index) => (
              <button
                className={`select-dropdown-option ${option.value === value ? 'selected' : ''}`}
                type="button"
                role="option"
                aria-selected={option.value === value}
                key={option.value}
                onMouseEnter={() => setFocusedIndex(index)}
                onClick={() => choose(option)}
              >
                {option.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  )
}
