// The tabs of the sheet view: one per sheet of the CSV, in file order. A mode's tab says what the visual editor's says, with the
// same marks (`ModeTabContent`: the warning for a mode the controller doesn't simply run, «En el mando»), and has its id, so
// the mode buttons below take the focus back to it; the preferences sheet says
// «Preferencias»; any other sheet, its keyword as the file writes it. Arrows move and choose, Home and End go to the first
// and the last, and Tab leaves for the sheet (roving tabindex). Below them, the mode buttons of the visual editor
// (`ModeActions`): with a sheet that is not a mode on screen, only «Añadir modo».
import { useRef, type KeyboardEvent } from 'react'
import { cn } from 'cn'
import type { ModeView } from '@/api/generated/ModeView'
import type { SheetView } from '@/api/generated/SheetView'
import { ModeName } from '@/components/ModeHeader'
import { ModeActions } from '@/components/ModeActions'
import { ModeTabContent } from '@/components/ModeTabs'
import type { ModeFlaw } from '@/logic/findings'
import { useTexts } from '@/i18n/state'
import { sheetTabId } from './sheet-model'

interface Props {
  sheets: readonly SheetView[]
  modes: ModeView[]
  /** The place in `sheets` of the sheet on screen. */
  selected: number
  onSelect(index: number): void
  /**
   * Shows mode `n`'s sheet: what the mode buttons ask for. By number, not by place: after «Añadir modo» or «Duplicar» the new
   * mode's sheet is not yet in `sheets`, and the panel finds it in the view that comes next.
   */
  onSelectMode(n: number): void
  /** The mode the controller runs if it runs this profile (`ModeTabs`); `null` if not. */
  controllerMode: number | null
  /** The modes nothing leads to or with no way out (`modeFlaws`), by number. */
  flaws: ReadonlyMap<number, ModeFlaw>
  /** The `id` of the `role="tabpanel"` the tabs control. */
  panelId: string
}

export function SheetTabs({ sheets, modes, selected, onSelect, onSelectMode, controllerMode, flaws, panelId }: Props) {
  const t = useTexts()
  const tabs = useRef<Record<number, HTMLButtonElement | null>>({})
  const current = sheets[selected]

  const go = (index: number) => {
    onSelect(index)
    tabs.current[index]?.focus()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>, index: number) => {
    const last = sheets.length - 1
    const target =
      e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null
    if (target === null) return
    e.preventDefault()
    go(target)
  }
  const selectedMode = current?.mode ?? modes.length

  return (
    <div className="grid gap-1.5">
      <div role="tablist" aria-label={t.sheet.tabsLabel} className="flex flex-wrap items-center gap-1.5">
        {sheets.map((s, i) => {
          const on = i === selected
          const mode = s.mode === null ? undefined : modes[s.mode - 1]
          return (
            <button
              key={`${s.index}-${s.mode ?? s.kind}`}
              ref={(el) => {
                tabs.current[i] = el
              }}
              type="button"
              role="tab"
              id={sheetTabId(s)}
              aria-selected={on}
              aria-controls={panelId}
              tabIndex={on ? 0 : -1}
              onClick={() => onSelect(i)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cn(
                'inline-flex min-h-8 items-center gap-2 rounded-md px-3 py-1 text-sm transition-colors',
                on ? 'bg-primary font-semibold text-primary-foreground' : 'bg-muted font-medium text-foreground hover:bg-accent',
              )}
            >
              {mode !== undefined ? (
                <ModeTabContent mode={mode} on={on} onController={controllerMode === mode.n} flaw={flaws.get(mode.n)} />
              ) : s.mode !== null ? (
                // A mode sheet whose mode the view doesn't have yet (the two come from the same edit, so only for a moment).
                <span>
                  <ModeName n={s.mode} name={s.name === '' ? null : s.name} />
                </span>
              ) : (
                // A keyword from the file (`Infrared`…): shown as written, as text.
                <span>{s.kind === 'preferences' ? t.sheet.preferences : s.name}</span>
              )}
            </button>
          )
        })}
      </div>
      {modes.length > 0 && <ModeActions modes={modes} selected={selectedMode} onSelect={onSelectMode} addOnly={current?.mode === null} />}
    </div>
  )
}
