// The panel of a part chosen in the mouthpiece view: for each of its gestures, what it does (a click chooses it in the output
// selector), how it behaves, what its button does in the game (the same name the Xbox map shows and edits: it belongs
// to the output, so two gestures with the same output share it) and «Quitar». A gesture can have several outputs (the
// controller runs every row it has): each has its own line, and «+ Otra salida» adds one. The tube combinations list all
// sixteen, those with no output too, under the name of each combination: it is where a new one is given a gesture.
//
// Each gesture carries its plain name in `data-input-name` (the tests find a gesture's editor by it), once however many
// outputs it has.
import { Plus, X } from 'lucide-react'
import { cn } from 'cn'
import type { RowView } from '@/api/generated/RowView'
import { GestureFunction } from '@/components/GestureFunction'
import { GestureOutput } from '@/components/GestureOutput'
import { ActionField } from '@/components/OutputDetail'
import { Button } from '@/components/ui/button'
import { useKeepFocus } from '@/components/useKeepFocus'
import { useAppState } from '@/state'
import { partName, partRows, type Part } from '@/logic/device'
import { combinationOf } from '@/logic/capabilities'
import { byGesture } from '@/logic/gesture-rows'
import { briefLabel, inputsLabel, outputLabel } from '@/logic/labels'
import { useGameController } from '@/components/useGameController'
import { useTexts } from '@/i18n/state'

interface Props {
  part: Part
  /** The mode on screen. */
  mode: number
  rows: RowView[]
  /** The inputs of the gestures with changes not saved. */
  changed: Set<string>
  /** Opens the output selector for that row: to change its output, or to give a free gesture its first one. */
  onChange(row: RowView): void
  /** Opens the output selector to give the gesture of that row one more output. */
  onAdd(row: RowView): void
  onClose(): void
}

export function PartDetail({ part, mode, rows, changed, onChange, onAdd, onClose }: Props) {
  const t = useTexts()
  const kind = useGameController()
  const removeRow = useAppState((e) => e.removeRow)
  const { title, onFocus, onBlur } = useKeepFocus()

  return (
    <section
      aria-labelledby="part-detail"
      onFocus={onFocus}
      onBlur={onBlur}
      className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-foreground/30 bg-background px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 ref={title} id="part-detail" tabIndex={-1} className="text-sm font-semibold">
          {partName(t, part)}
        </h3>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X aria-hidden="true" />
          {t.outputDetail.close}
        </Button>
      </div>
      <ul className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border">
        {byGesture(partRows(rows, part)).map(({ input, rows: mine }, i, all) => {
          const gesture = inputsLabel(mine[0].inputs).text
          // The combinations go under the name of each one, written once, before its first gesture.
          const combination = combinationOf(input)
          const previous = i === 0 ? null : combinationOf(all[i - 1].input)
          const several = mine.length > 1
          return (
            <li key={input} data-input-name={gesture} className="grid grid-cols-[minmax(0,1fr)] gap-1.5 py-2">
              {combination && combination !== previous && (
                <h4 className="text-sm font-semibold text-muted-foreground">{t.editor.groups[combination.group]}</h4>
              )}
              <p className="text-sm font-semibold first-letter:uppercase">{gesture.split(' · ')[0]}</p>
              {mine.map((r, k) => {
                const at = r.row
                // With several outputs, each one's fields say which output they are of: no two read the same.
                const named = several && r.output !== null ? t.outputDetail.withOutput(gesture, briefLabel(r.output, kind)) : gesture
                return (
                  <div
                    key={at ?? input}
                    className={cn('grid grid-cols-[minmax(0,1fr)] gap-1.5', k > 0 && 'border-t border-dashed border-border pt-1.5')}
                  >
                    <div className="flex flex-wrap items-start gap-2">
                      <div className="min-w-0 flex-1 rounded-md border border-foreground/30">
                        {/* «Cambiado» is the gesture's: once, on its first output. */}
                        <GestureOutput row={r} changed={k === 0 && changed.has(input)} onChange={onChange} />
                      </div>
                      {r.output !== null && at !== null && (
                        <Button
                          variant="secondary"
                          size="sm"
                          aria-label={t.outputDetail.removeAria(gesture, outputLabel(r.output, kind).text)}
                          onClick={() => void removeRow(mode, at, input)}
                        >
                          {t.outputDetail.remove}
                        </Button>
                      )}
                    </div>
                    {r.output !== null && <GestureFunction mode={mode} row={r} gesture={named} />}
                    {r.output !== null && (
                      <ActionField
                        key={`${mode}-${r.output}`}
                        mode={mode}
                        output={r.output}
                        current={rows.find((x) => x.output === r.output && x.action)?.action ?? ''}
                        enabled
                        label={t.outputDetail.actionOf(briefLabel(r.output, kind))}
                        help={false}
                      />
                    )}
                  </div>
                )
              })}
              {mine[0].row !== null && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-fit"
                  aria-label={t.outputDetail.anotherOutputAria(gesture)}
                  onClick={() => onAdd(mine[0])}
                >
                  <Plus aria-hidden="true" />
                  {t.outputDetail.anotherOutput}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
