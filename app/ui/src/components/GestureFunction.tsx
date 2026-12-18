// The behaviour of one output of a gesture (the «Function» column of its row): a selector with the ones the controller
// executes and, if the chosen one takes parameters, a numeric box for each. The name is applied when chosen; each number,
// when leaving its box. A gesture with several outputs has one per row. The «?» next to the selector opens the guide that
// explains every behavior (`BehaviorGuide`), on the chosen one.
import { useId, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import type { RowView } from '@/api/generated/RowView'
import { useAppState } from '@/state'
import { cells, validCell, composeCell, defOf, FUNCTIONS, limits } from '@/logic/behaviors'
import { useTexts } from '@/i18n/state'
import { inputOf } from '@/logic/labels'
import { BehaviorGuide } from './BehaviorGuide'
import { Button } from './ui/button'

interface Props {
  /** The mode the row belongs to (the one on screen). */
  mode: number
  /** The row it changes: one of the gesture's rows of the file (with an output). */
  row: RowView
  /** The gesture's name, for the reading labels (with the output, if the gesture has several). */
  gesture: string
}

export function GestureFunction({ mode, row, gesture }: Props) {
  const t = useTexts()
  const setFunctionAt = useAppState((e) => e.setFunctionAt)
  const setFunction = (cell: string) => {
    if (row.row !== null) void setFunctionAt(mode, row.row, inputOf(row), cell)
  }
  const id = useId()
  const name = defOf(row.function) ? row.function : 'normal'
  const def = defOf(name)
  // What is typed in each box while it is not left; `null` = what the profile says.
  const [draft, setDraft] = useState<(string | null)[]>([null, null])
  const [guide, setGuide] = useState(false)
  const valueFor = (i: number) => draft[i] ?? cells(row.params)[i] ?? ''
  const cellOf = (i: number, v: string) => {
    const written = [0, 1].map((k) => (k === i ? v : valueFor(k)))
    return composeCell(name, written)
  }
  const bad = (i: number) => {
    const v = valueFor(i).trim()
    return v !== '' && !validCell(cellOf(i, v))
  }
  const apply = (i: number) => {
    const v = valueFor(i).trim()
    setDraft((b) => b.map((x, k) => (k === i ? null : x)))
    if (bad(i)) return
    const cell = cellOf(i, v)
    const current = composeCell(name, cells(row.params))
    if (cell !== current) setFunction(cell)
  }

  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex max-w-full min-w-0 flex-wrap items-center gap-2" htmlFor={`${id}-fn`}>
          <span className="text-muted-foreground">{t.functions.label}</span>
          <select
            id={`${id}-fn`}
            aria-label={t.functions.labelAria(gesture)}
            className="min-h-9 max-w-full min-w-0 rounded-md border border-foreground/30 bg-background px-2 py-1"
            value={name}
            onChange={(e) => setFunction(e.target.value)}
          >
            {FUNCTIONS.map((d) => (
              <option key={d.name} value={d.name}>
                {t.functions.names[d.name as keyof typeof t.functions.names]}
              </option>
            ))}
          </select>
        </label>
        <Button variant="ghost" size="icon" aria-label={t.functions.guideOpen} aria-haspopup="dialog" onClick={() => setGuide(true)}>
          <CircleHelp aria-hidden="true" />
        </Button>
        <BehaviorGuide initial={name} open={guide} onOpenChange={setGuide} />
      </div>
      <p className="help">{t.functions.help[name as keyof typeof t.functions.help]}</p>
      {/* A game that toggles the action too would need two gestures for each change. */}
      {name === 'toggle' && <p className="help">{t.functions.toggleTwice}</p>}
      {def && def.params > 0 && (
        <div className="grid gap-1.5">
          {Array.from({ length: def.params }, (_, i) => {
            const [min, max] = limits(def, i === 0 ? 0 : 1)
            const label = t.functions.params[name][i]
            const err = bad(i)
            return (
              <div key={i} className="grid gap-0.5">
                <label className="flex flex-wrap items-center gap-2" htmlFor={`${id}-p${i}`}>
                  <span className="max-w-prose">{label}</span>
                  <input
                    id={`${id}-p${i}`}
                    type="text"
                    inputMode="numeric"
                    className="min-h-9 w-24 rounded-md border border-foreground/30 bg-background px-2 py-1 tabular-nums"
                    value={valueFor(i)}
                    placeholder={String(def.defaults[i])}
                    aria-invalid={err}
                    aria-describedby={`${id}-d${i}`}
                    onChange={(e) => setDraft((b) => b.map((x, k) => (k === i ? e.target.value : x)))}
                    onBlur={() => apply(i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') apply(i)
                    }}
                  />
                </label>
                <span id={`${id}-d${i}`} className={err ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                  {err ? t.functions.outOfRange(min, max) : t.functions.controllerValue(def.defaults[i])}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
