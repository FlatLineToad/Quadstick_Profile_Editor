// The tabs of the profile's modes in the Editor: «Mode N · name», one tab each. Arrows move and choose (automatic activation: the
// change is only of the interface), Home and End go to the first and the last, and Tab leaves for the panel: a single tab is a
// Tab stop (roving tabindex). The marks: «On the controller» in the mode the controller runs, and a warning icon (with its text
// for screen readers) in the one the controller doesn't simply run and in the one nothing leads to or that has no way out (as
// the review panel says: `modeFlaws`). What a tab says (`ModeTabContent`) is the same in the CSV sheet's tabs. The buttons of
// the mode on screen go on the line below (`ModeActions`).
import { useRef, type KeyboardEvent } from 'react'
import { TriangleAlert } from 'lucide-react'
import { cn } from 'cn'
import type { ModeView } from '@/api/generated/ModeView'
import { ModeName } from '@/components/ModeHeader'
import type { ModeFlaw } from '@/logic/findings'
import { modeTabId } from '@/logic/view'
import { useTexts } from '@/i18n/state'

interface Props {
  modes: ModeView[]
  /** The number of the mode on screen (from 1). */
  selected: number
  onSelect(n: number): void
  /** The mode the controller runs if it runs THIS profile; `null` if not (or there is no data). A number with no tab marks none. */
  controllerMode: number | null
  /** The modes nothing leads to or with no way out (`modeFlaws`), by number. */
  flaws: ReadonlyMap<number, ModeFlaw>
  /** The `id` of the `role="tabpanel"` the tabs control. */
  panelId: string
}

/**
 * What a mode's tab says, in the visual editor and in the CSV sheet: «Mode N · name», a warning icon with its text for
 * screen readers if the controller doesn't simply run the mode, or if nothing leads to it or it has no way out (`flaw`), and
 * «On the controller» in the mode the controller runs.
 */
export function ModeTabContent({ mode, on, onController, flaw }: { mode: ModeView; on: boolean; onController: boolean; flaw?: ModeFlaw }) {
  const t = useTexts()
  // A mode the controller doesn't run says only that: how it is reached or left no longer matters.
  const warning = mode.state.code !== 'runs' ? t.editor.modes.warning : flaw !== undefined ? t.editor.modes.flaws[flaw] : null
  return (
    <>
      <span>
        <ModeName n={mode.n} name={mode.name} />
      </span>
      {warning !== null && (
        <>
          <TriangleAlert aria-hidden="true" className={cn('size-4 shrink-0', on ? 'text-primary-foreground' : 'text-pending-text')} />
          {/* The space outside the span (it trims its own text), so the accessible name doesn't glue the mode's name and «Warning». */}
          {' '}
          <span className="sr-only">{warning}</span>
        </>
      )}
      {onController && (
        <>
          {' '}
          <span className="rounded bg-card px-1.5 text-xs font-medium text-foreground">{t.editor.modes.onController}</span>
        </>
      )}
    </>
  )
}

export function ModeTabs({ modes, selected, onSelect, controllerMode, flaws, panelId }: Props) {
  const t = useTexts()
  const tabs = useRef<Record<number, HTMLButtonElement | null>>({})

  const go = (n: number) => {
    onSelect(n)
    tabs.current[n]?.focus()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>, index: number) => {
    const last = modes.length - 1
    const target =
      e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null
    if (target === null) return
    e.preventDefault()
    go(modes[target].n)
  }

  return (
    <div role="tablist" aria-label={t.editor.modes.tabsLabel} className="flex flex-wrap items-center gap-1.5">
      {modes.map((m, i) => {
        const on = m.n === selected
        return (
          <button
            key={m.n}
            ref={(el) => {
              tabs.current[m.n] = el
            }}
            type="button"
            role="tab"
            id={modeTabId(m.n)}
            aria-selected={on}
            aria-controls={panelId}
            tabIndex={on ? 0 : -1}
            onClick={() => onSelect(m.n)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'inline-flex min-h-8 items-center gap-2 rounded-md px-3 py-1 text-sm transition-colors',
              // Filled and bold when selected; unselected, a muted tint with no border, unlike the action buttons beside them.
              on ? 'bg-primary font-semibold text-primary-foreground' : 'bg-muted font-medium text-foreground hover:bg-accent',
            )}
          >
            <ModeTabContent mode={m} on={on} onController={controllerMode === m.n} flaw={flaws.get(m.n)} />
          </button>
        )
      })}
    </div>
  )
}
