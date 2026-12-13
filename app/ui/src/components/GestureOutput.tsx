// What one output of a gesture does (one row of the profile), as a button that opens the output selector: used by the panel of
// a part in the mouthpiece view, once per output of the gesture.
import { cn } from 'cn'
import type { RowView } from '@/api/generated/RowView'
import { briefLabel, inputsLabel, outputLabel, rowReasonText } from '@/logic/labels'
import { useGameController } from '@/components/useGameController'
import { useTexts } from '@/i18n/state'

/**
 * The button with a gesture's output («→ A (saltar)»), its reason and the «Cambiado» mark.
 *
 * Its accessible name comes from what is seen, and behind it, for screen readers only, the long name
 * of the output and what the button does: this way the name CONTAINS the visible label (WCAG 2.5.3) and anyone
 * giving voice commands can say «LB» or «Stick izquierdo ↑» just as it is read.
 */
export function GestureOutput({ row, changed, onChange }: { row: RowView; changed: boolean; onChange(f: RowView): void }) {
  const t = useTexts()
  const kind = useGameController()
  const gesture = inputsLabel(row.inputs).text
  const brief = row.output === null ? null : briefLabel(row.output, kind)
  const long = row.output === null ? null : outputLabel(row.output, kind).text
  const off = !row.available || !row.supported
  return (
    <>
      <button
        type="button"
        onClick={() => onChange(row)}
        className={cn(
          // `relative`: the screen-reader text (`sr-only`) is placed inside the button. `min-h-8` (2 rem): touch target of 32 px or more.
          'relative min-h-8 w-full rounded-md border border-transparent px-1.5 py-0.5 text-center leading-snug transition-colors hover:border-input hover:bg-card',
          off && 'text-muted-foreground',
        )}
      >
        {brief === null ? (
          <span className="italic text-muted-foreground">{t.editor.nothing}</span>
        ) : (
          <span className="font-semibold">{brief}</span>
        )}
        {/* The spaces go outside the `span`s: inside, they are lost when computing the accessible name. */}
        {row.action && (
          <>
            {' '}
            <span className="text-muted-foreground">{`(${row.action})`}</span>
          </>
        )}{' '}
        <span className="sr-only">{t.gestureOutput.wideCell(long !== brief ? long : null, gesture)}</span>
      </button>
      {changed && (
        <span className="mx-1.5 inline-block rounded-full border border-pending-border px-1.5 text-xs font-semibold text-pending-text">
          {t.editor.changed}
        </span>
      )}
      {row.reason && (
        <span className="block px-1.5 text-center text-xs leading-tight break-words text-muted-foreground first-letter:uppercase">
          {rowReasonText(t, row.reason)}
        </span>
      )}
    </>
  )
}
