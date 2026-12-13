// Choosing which gesture activates a controller button (the reverse of the output selector): the list of all
// the gestures per tube, saying what each one does now. A click gives the button to it, besides what it already does.
//
// Without a scroll bar: the tubes go side by side as far as the width allows (three, two or one per row), with their
// gestures one below another, and each gesture shows what it does now on its own line only if it does not fit beside it.
// If even so the whole list does not fit in the window's height (a small window, large system text), the dialog goes
// compact before it is painted: first the tube (or the lip, or the joystick) is chosen, and then the gesture, as in the
// output selector.
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { cn } from 'cn'
import type { RowView } from '@/api/generated/RowView'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CategoryButton } from '@/components/OutputSelector'
import { inputLabel, outputLabel, GROUPS, rowReasonText } from '@/logic/labels'
import { useGameController } from '@/components/useGameController'
import { gestureOptions, outputsText, type GestureOption } from '@/logic/controller'
import { useTexts } from '@/i18n/state'

interface Props {
  /** The button a gesture is being chosen for; `null` with the selector closed. */
  output: string | null
  rows: RowView[]
  onChoose(input: string): void
  onClose(): void
  /** Where the focus goes on closing if what opened it is gone («Elegir un gesto» disappears once chosen; see `DialogContent`). */
  focusIfNotRestored?: () => HTMLElement | null
}

export function GestureSelector({ output, rows, onChoose, onClose, focusIfNotRestored }: Props) {
  return (
    <Dialog open={output !== null} onOpenChange={(o) => !o && onClose()}>
      {output !== null && <Content output={output} rows={rows} onChoose={onChoose} focusIfNotRestored={focusIfNotRestored} />}
    </Dialog>
  )
}

function Content({
  output,
  rows,
  onChoose,
  focusIfNotRestored,
}: Omit<Props, 'output' | 'onClose'> & { output: string }) {
  const t = useTexts()
  const kind = useGameController()
  const options = gestureOptions(rows, output)
  const groups = GROUPS.filter((g) => options.some((o) => o.group === g))
  // The group shown when compact: the one of the gesture that already triggers the button, or the first.
  const [group, setGroup] = useState(() => options.find((o) => o.alreadyThere)?.group ?? groups[0])
  // Once compact it stays so while open (the next opening tries the whole list again).
  const [compact, setCompact] = useState(false)
  const section = (g: (typeof groups)[number]) => (
    <section key={g} aria-labelledby={`gesture-group-${g}`} className="grid min-w-0 content-start gap-1.5">
      <h3 id={`gesture-group-${g}`} className="text-sm font-semibold">
        {t.editor.groups[g]}
      </h3>
      <div className="grid gap-1.5">
        {options
          .filter((o) => o.group === g)
          .map((o) => (
            <OptionButton key={o.input} option={o} onChoose={onChoose} />
          ))}
      </div>
    </section>
  )
  return (
    <DialogContent className="sm:max-w-[min(64rem,calc(100%-2rem))]" focusIfNotRestored={focusIfNotRestored}>
      <DialogHeader>
        <DialogTitle>{t.gestureSelector.title(outputLabel(output, kind).text)}</DialogTitle>
        <DialogDescription>{t.gestureSelector.description}</DialogDescription>
      </DialogHeader>
      <div className="@container" data-compact={compact || undefined}>
        {!compact && <FitCheck onOverflow={() => setCompact(true)} />}
        {compact ? (
          <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] gap-4">
            <div role="group" aria-label={t.gestureSelector.groupsAria} className="grid content-start gap-1">
              {groups.map((g) => (
                <CategoryButton key={g} active={g === group} onClick={() => setGroup(g)}>
                  {t.editor.groups[g]}
                </CategoryButton>
              ))}
            </div>
            {section(group)}
          </div>
        ) : (
          <div className="grid gap-x-4 gap-y-3 @min-[30rem]:grid-cols-2 @min-[45rem]:grid-cols-3">{groups.map(section)}</div>
        )}
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">{t.gestureSelector.cancel}</Button>
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  )
}

/**
 * Calls `onOverflow` before painting if the dialog it is in is taller than the window lets it be. It goes inside the
 * dialog because the dialog's contents reach the page a render later than the component that opens it.
 */
function FitCheck({ onOverflow }: { onOverflow(): void }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current?.closest<HTMLElement>('[data-slot="dialog-content"]')
    if (dialog && dialog.scrollHeight > dialog.clientHeight + 1) onOverflow()
  })
  return <span ref={ref} hidden />
}

// The button's name comes from what is seen: the gesture and what it does now, and after them the tube, which is not repeated on screen
// because it is the group's heading («Sorbo suave Ahora: A (saltar) · tubo izquierdo»). So it contains all its visible text in the same
// order (WCAG 2.5.3; before, the state went only as a description and axe flagged it). The reason it cannot be
// used («sensor 3 no montado») goes apart, as a description: it is taken out of the name (`aria-hidden`) and named in `aria-describedby`.
function OptionButton({ option, onChoose }: { option: GestureOption; onChoose(input: string): void }) {
  const t = useTexts()
  const kind = useGameController()
  const id = useId()
  // What it does now, every output with its action name («Ahora: A (saltar) · LB»): choosing it adds this button to them.
  const state = option.alreadyThere
    ? t.gestureSelector.alreadyTriggers
    : option.outputs.length > 0
      ? t.gestureSelector.current(outputsText(option.outputs, kind))
      : t.gestureSelector.free
  // «Sorbo suave · tubo izquierdo»: what is seen and, apart, the tube (from the first « · »; a gesture without one, all of it).
  const label = inputLabel(option.input).text
  const cut = label.indexOf(' · ')
  const gesture = cut < 0 ? label : label.slice(0, cut)
  const tube = cut < 0 ? '' : label.slice(cut)
  return (
    <button
      type="button"
      disabled={option.alreadyThere}
      onClick={() => onChoose(option.input)}
      aria-describedby={option.reason ? `${id}-reason` : undefined}
      className={cn(
        'flex min-h-10 min-w-0 flex-wrap content-center items-baseline gap-x-2 rounded-md border bg-card px-2.5 py-1 text-left shadow-xs transition-colors wrap-anywhere hover:border-primary hover:bg-selection disabled:cursor-not-allowed disabled:border-dashed disabled:border-muted-foreground disabled:bg-muted disabled:shadow-none',
        !option.available && 'bg-muted',
      )}
    >
      <span className="text-sm font-semibold">{gesture}</span>
      {/* The spaces go outside the `span`s: inside, they are lost when computing the accessible name. */}{' '}
      <span className="text-xs text-muted-foreground">
        {state}
      </span>
      {tube && (
        <>
          {' '}
          <span className="sr-only">{tube.trimStart()}</span>
        </>
      )}
      {option.reason && (
        <span id={`${id}-reason`} aria-hidden="true" className="w-full text-xs text-muted-foreground first-letter:uppercase">
          {rowReasonText(t, option.reason)}
        </span>
      )}
    </button>
  )
}
