// Copied from qsprofiles/ui/src/editor/Autocomplete.tsx (2026-12-09), with the app's vocabulary: each word says whether
// this controller runs it, and the ones it doesn't are offered marked (an icon and words, not only a colour).
//
// The text field of a cell being edited, with the column's words as suggestions (the ARIA combobox with a listbox).
// Typing opens the list with the words that match (`suggest.ts`); the down and up arrows move through it, and Esc closes
// it. Free text is always allowed: Enter and Tab take the highlighted word if there is one, or what was typed. A column
// without words never opens a list.
//
// The keys it does not use itself (Enter, Tab, Esc with the list closed…) go to `onKey`, with the value they would commit.
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Ban, ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import type { VocabWord } from '@/api/generated/VocabWord'
import { useTexts } from '@/i18n/state'
import { suggestions } from './suggest'

interface AutocompleteProps {
  label: string
  /** The accessible name of the list of suggestions. */
  listLabel: string
  value: string
  words: readonly VocabWord[]
  /** The words this controller doesn't run carry their mark (not in the `Preferences` sheet, whose column A isn't an output). */
  markNotRun: boolean
  /** Select the whole text when the field appears (editing started with Enter or F2), or leave the caret at the end. */
  selectAll: boolean
  onChange(value: string): void
  onKey(e: KeyboardEvent<HTMLInputElement>, value: string): void
  /** A word chosen with the mouse. */
  onPick(value: string): void
  onBlur(): void
}

export function Autocomplete({ label, listLabel, value, words, markNotRun, selectAll, onChange, onKey, onPick, onBlur }: AutocompleteProps) {
  const t = useTexts()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(-1)
  const [place, setPlace] = useState<CSSProperties>({})
  const plain = useMemo(() => words.map((w) => w.word), [words])
  const notRun = useMemo(() => new Set(markNotRun ? words.filter((w) => !w.runs).map((w) => w.word) : []), [words, markNotRun])
  const options = open && plain.length > 0 ? suggestions(plain, value) : []
  const expanded = options.length > 0
  const listId = `${id}-list`
  const optionId = (i: number) => `${id}-option-${i}`
  const close = () => {
    setOpen(false)
    setHighlight(-1)
  }

  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.focus({ preventScroll: true })
    if (selectAll) el.select()
    else el.setSelectionRange(el.value.length, el.value.length)
    // `selectAll` does not change while the field is shown: this runs when it appears.
  }, [selectAll])

  // The list floats over the page (the grid scrolls sideways and would cut it), under the field.
  useLayoutEffect(() => {
    if (!expanded || !input.current) return
    const r = input.current.getBoundingClientRect()
    setPlace({ top: r.bottom + 2, left: r.left, minWidth: Math.max(r.width, 192) })
  }, [expanded])

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && plain.length > 0 && !e.altKey) {
      e.preventDefault()
      if (!open) {
        setOpen(true)
        setHighlight(0)
      } else setHighlight((h) => Math.min(h + 1, options.length - 1))
      return
    }
    if (e.key === 'ArrowUp' && expanded) {
      e.preventDefault()
      setHighlight((h) => Math.max(h - 1, -1))
      return
    }
    if (e.key === 'Escape' && expanded) {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    const chosen = expanded && highlight >= 0 && highlight < options.length ? options[highlight] : value
    onKey(e, chosen)
    // The word was taken: if the field stays open (its edit could not go yet), the list does not, so that confirming again
    // takes what the field holds and not the word the highlight falls on then.
    if (e.defaultPrevented) close()
  }

  return (
    <>
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && highlight >= 0 ? optionId(highlight) : undefined}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
          setHighlight(-1)
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className="h-full w-full min-w-24 bg-card px-1.5 py-1 font-mono text-sm outline-2 -outline-offset-2 outline-ring"
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={listLabel}
          style={place}
          className="fixed z-40 max-h-64 overflow-y-auto rounded-md border bg-popover py-1 text-popover-foreground shadow-lg"
        >
          {options.map((o, i) => (
            <li
              key={o}
              id={optionId(i)}
              role="option"
              aria-selected={i === highlight}
              // The field keeps the focus: a click on a word must not end the editing before it is taken.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                close()
                onPick(o)
              }}
              className={cn(
                'flex min-h-8 cursor-pointer items-center gap-1 py-1 pr-2 pl-1 font-mono text-sm whitespace-nowrap',
                i === highlight ? 'bg-primary font-semibold text-primary-foreground' : 'hover:bg-accent',
              )}
            >
              {/* The highlighted word has a mark, not only another colour. */}
              <ChevronRight aria-hidden="true" className={cn('size-3.5', i !== highlight && 'invisible')} />
              {o}
              {notRun.has(o) && (
                <span className={cn('ml-2 inline-flex items-center gap-1 font-sans text-xs', i !== highlight && 'text-muted-foreground')}>
                  <Ban aria-hidden="true" className="size-3.5" />
                  {t.sheet.marks.notRunWord}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
