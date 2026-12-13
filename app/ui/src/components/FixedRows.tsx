// The profile rows that v1 does not change (sequences, repeated inputs, joystick zones…), with their reason: a block of
// the editor under the drawing, only when the mode on screen has any. The settings a mode changes that this controller
// runs are not here: they are edited in «Solo en este modo» (`ModeSettings`, from `ModeView.settings`). Each one has «Editar
// en la hoja», which opens the CSV sheet with the focus on that row.
import { Table2 } from 'lucide-react'
import { cn } from 'cn'
import type { RowView } from '@/api/generated/RowView'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { inputOf, inputsLabel, modeSettingLabel, outputLabel, rowReasonText } from '@/logic/labels'
import { useGameController } from '@/components/useGameController'
import { useTexts } from '@/i18n/state'

export function FixedRows({ rows, className }: { rows: readonly RowView[]; className?: string }) {
  const t = useTexts()
  const fixed = rows.filter((f) => !f.editable)
  if (fixed.length === 0) return null
  return (
    <section aria-labelledby="fixed-rows" className={cn('grid content-start gap-1', className)}>
      <h2 id="fixed-rows" tabIndex={-1} className="text-lg font-semibold">
        {t.fixedRows.title}
      </h2>
      <p className="help">{t.fixedRows.help}</p>
      <ul className="grid gap-1">
        {fixed.map((f, i) => (
          <FixedRowItem key={`${inputOf(f)}-${i}`} row={f} editorLine />
        ))}
      </ul>
    </section>
  )
}

/**
 * A row that can't be changed here, as one line of a list: its inputs → its output, the action, the reason the controller
 * doesn't run it and, for the names without a label, «Technical details». `editorLine`: it is a line of the editor of the
 * mode on screen, carries the plain name of its input in `data-input-name` (the tests find the editor's lines by it; the
 * read-only lists elsewhere, such as the import report, don't carry it, so they are never taken for an editor line) and has
 * «Editar en la hoja», where the row can be changed.
 */
export function FixedRowItem({ row, editorLine = false }: { row: RowView; editorLine?: boolean }) {
  const t = useTexts()
  const openSheetAt = useAppState((e) => e.openSheetAt)
  const csvRow = row.row
  const kind = useGameController()
  const input = inputsLabel(row.inputs)
  const output = row.output === null ? null : outputLabel(row.output, kind)
  // A row that sets a preference while the mode is active: its column C is a value, not a gesture. In the editor only the
  // QuadStick settings this controller does not run reach here (the others are in «Solo en este modo»); the import report
  // lists them all.
  const setting = modeSettingLabel(row)
  const known = setting ? setting.known : input.known && (output === null || output.known)
  return (
    <li data-input-name={editorLine ? (setting?.text ?? input.text) : undefined} className="text-xs leading-snug">
      {setting ? (
        <span className="font-medium">{setting.text}</span>
      ) : (
        <>
          <span className="font-medium">{input.text}</span>
          <span className="text-muted-foreground">{` ${t.editor.arrow} `}</span>
          <span>{output ? output.text : t.editor.nothing}</span>
        </>
      )}
      {row.action && <span className="text-muted-foreground">{` (${row.action})`}</span>}
      {row.reason && <span className="block text-muted-foreground first-letter:uppercase">{rowReasonText(t, row.reason)}</span>}
      {!known && (
        <details className="text-xs text-muted-foreground">
          <summary className="w-fit">{t.technicalDetails}</summary>
          <p className="mt-1 font-mono">
            {t.editor.inputDetail(row.inputs.join(t.thenSeparator))}
            {row.output && ` · ${t.editor.outputDetail(row.output)}`}
          </p>
        </details>
      )}
      {editorLine && csvRow !== null && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-1"
          aria-label={t.fixedRows.editInSheetAria(csvRow)}
          onClick={() => openSheetAt(csvRow)}
        >
          <Table2 aria-hidden="true" />
          {t.fixedRows.editInSheet}
        </Button>
      )}
    </li>
  )
}
