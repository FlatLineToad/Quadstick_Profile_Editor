// Choosing the output of an input without typing: one click on the category and another on the output.
//
// The categories are Buttons, Triggers, Left stick, Right stick and D-pad (plus «Nada» to
// remove the assignment). The directions are drawn in a cross, as on the controller. Each output shows the
// name of the action it already has in this profile («En el juego: saltar»), if it has one.
//
// Opened to add an output to a gesture that already has some («+ Otra salida»), it has no «Nada» and marks no output as
// the current one: what it chooses goes besides what the gesture does.
//
// Without a scroll bar: with room, the categories go in a column beside the outputs; without it, in a row above them,
// which takes less height. The dialog is at most 960 px wide whatever the system text, so with large text (where a column
// would make it too tall) it has less room in `rem` and goes to the row. The cross shares out the width it has.
import { useMemo, useState, type ReactNode } from 'react'
import { Ban, Check } from 'lucide-react'
import { cn } from 'cn'
import type { RowView } from '@/api/generated/RowView'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { type Category, categoryOf, CATEGORIES, DIRECTIONALS, shortLabel, inputsLabel } from '@/logic/labels'
import { useTexts } from '@/i18n/state'

type Choice = Category | 'nothing'

interface Props {
  /** The row being changed; `null` with the selector closed. */
  row: RowView | null
  /** What is chosen is one more output of the row's gesture, not the row's new output. */
  adding?: boolean
  /** All the profile's rows, to know which action each output already has. */
  rows: RowView[]
  onChoose(output: string): void
  onRemove(): void
  onClose(): void
  /** Where the focus goes on closing if what opened it is gone (see `DialogContent`). */
  focusIfNotRestored?: () => HTMLElement | null
}

/** Where each direction goes in the cross (row, column of a 3 × 3 grid). */
const POSITION: Record<string, string> = {
  up: 'col-start-2 row-start-1',
  left: 'col-start-1 row-start-2',
  right: 'col-start-3 row-start-2',
  down: 'col-start-2 row-start-3',
}

function direction(output: string): keyof typeof POSITION {
  if (/(_up|_N)$/.test(output)) return 'up'
  if (/(_left|_W)$/.test(output)) return 'left'
  if (/(_right|_E)$/.test(output)) return 'right'
  return 'down'
}

export function OutputSelector({ row, adding = false, rows, onChoose, onRemove, onClose, focusIfNotRestored }: Props) {
  return (
    <Dialog open={row !== null} onOpenChange={(o) => !o && onClose()}>
      {row && (
        <Content row={row} adding={adding} rows={rows} onChoose={onChoose} onRemove={onRemove} focusIfNotRestored={focusIfNotRestored} />
      )}
    </Dialog>
  )
}

function Content({
  row,
  adding,
  rows,
  onChoose,
  onRemove,
  focusIfNotRestored,
}: Omit<Props, 'row' | 'onClose' | 'adding'> & { row: RowView; adding: boolean }) {
  const t = useTexts()
  // Adding, nothing is the current output: the new one goes besides the gesture's.
  const current = adding ? null : row.output
  const [category, setCategory] = useState<Choice>(() =>
    adding ? 'buttons' : current === null ? 'nothing' : (categoryOf(current) ?? 'buttons'),
  )
  const actions = useMemo(() => {
    const m = new Map<string, string>()
    for (const f of rows) if (f.output && f.action && !m.has(f.output)) m.set(f.output, f.action)
    return m
  }, [rows])
  const outputs = category === 'nothing' ? [] : (CATEGORIES.find((c) => c.id === category)?.outputs ?? [])
  const crosswise = category !== 'nothing' && DIRECTIONALS.includes(category)
  const inputName = inputsLabel(row.inputs).text

  return (
    <DialogContent className="sm:max-w-[min(42rem,960px)]" focusIfNotRestored={focusIfNotRestored}>
      <DialogHeader>
        <DialogTitle>{adding ? t.outputSelector.addTitle(inputName) : t.outputSelector.title(inputName)}</DialogTitle>
        <DialogDescription>{t.outputSelector.description}</DialogDescription>
      </DialogHeader>

      <div className="@container">
      <div className="grid gap-2 @min-[38rem]:grid-cols-[11rem_minmax(0,1fr)] @min-[38rem]:gap-5">
        <div role="group" aria-label={t.outputSelector.categoriesAria} className="flex flex-wrap content-start gap-1 @min-[38rem]:grid">
          {CATEGORIES.map((c) => (
            <CategoryButton key={c.id} active={category === c.id} onClick={() => setCategory(c.id)}>
              {t.outputSelector.categories[c.id]}
            </CategoryButton>
          ))}
          {!adding && (
            <>
              <div className="my-1 hidden border-t @min-[38rem]:block" />
              <CategoryButton active={category === 'nothing'} onClick={() => setCategory('nothing')}>
                {t.outputSelector.nothing}
              </CategoryButton>
            </>
          )}
        </div>

        <div role="group" aria-label={t.outputSelector.outputsAria} className="@container/outputs min-w-0 rounded-lg bg-muted/60 p-2 @min-[38rem]:min-h-56 @min-[38rem]:p-3">
          {category === 'nothing' ? (
            <div className="grid content-start gap-2">
              <OutputButton
                title={t.outputSelector.remove}
                detail={t.outputSelector.removeHelp}
                current={current === null}
                icon={<Ban aria-hidden="true" className="size-4" />}
                onClick={onRemove}
              />
            </div>
          ) : (
            <div className={cn('grid gap-2', crosswise ? 'mx-auto max-w-[29rem] grid-cols-3 grid-rows-3' : 'grid-cols-2 @min-[30rem]/outputs:grid-cols-3')}>
              {outputs.map((s) => {
                const action = actions.get(s)
                return (
                  <OutputButton
                    key={s}
                    className={crosswise ? POSITION[direction(s)] : undefined}
                    title={shortLabel(s)}
                    detail={action ? t.outputSelector.inGame(action) : undefined}
                    current={current === s}
                    onClick={() => onChoose(s)}
                  />
                )
              })}
            </div>
          )}
        </div>
      </div>
      </div>

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">{t.outputSelector.cancel}</Button>
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  )
}

/** A category of a selector (the buttons, a stick… or, in the gesture selector, a tube): pressed while it is the one shown. */
export function CategoryButton({ active, onClick, children }: { active: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex h-9 items-center rounded-md px-3 text-left text-sm transition-colors',
        active ? 'bg-primary font-semibold text-primary-foreground' : 'hover:bg-accent',
      )}
    >
      {children}
    </button>
  )
}

function OutputButton({
  title,
  detail,
  current,
  icon,
  className,
  onClick,
}: {
  title: string
  detail?: string
  current: boolean
  icon?: ReactNode
  className?: string
  onClick(): void
}) {
  const t = useTexts()
  // The button's name comes from what is seen: the output, «Ahora» if it is the current one and the game's action («B Ahora En el juego:
  // esquivar»). This way it contains all its visible text (WCAG 2.5.3); before, «Ahora» and the action went only as a description.
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'grid min-h-11 min-w-0 content-center gap-0.5 rounded-md border bg-card px-2.5 py-1.5 text-left shadow-xs transition-colors wrap-anywhere hover:border-primary hover:bg-selection',
        current && 'border-primary ring-1 ring-primary',
        className,
      )}
    >
      {/* The spaces go outside the `span`s: inside, they are lost when computing the accessible name. */}
      <span className="flex flex-wrap items-center gap-x-1.5 text-sm font-semibold">
        {icon}
        <span>{title}</span>
        {current && (
          <>
            {' '}
            <span className="ml-auto inline-flex items-center gap-0.5 text-xs font-medium text-primary">
              <Check aria-hidden="true" className="size-3.5" />
              {t.outputSelector.current}
            </span>
          </>
        )}
      </span>
      {detail && (
        <>
          {' '}
          <span className="text-xs text-muted-foreground">{detail}</span>
        </>
      )}
    </button>
  )
}
