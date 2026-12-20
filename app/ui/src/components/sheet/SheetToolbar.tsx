// The buttons over the sheet: «Editar celda», which opens the active cell, and the ones that change its rows: «Insertar fila»,
// «Borrar filas», «Subir» and «Bajar», on the selected rows, or on the row of the active cell if none is selected. Visible
// buttons, not a context menu or only a double click: nothing here depends on a right click, on a fast hand or on dragging
// (the app is driven with an imprecise pointer). A button that can't act stays focusable (`aria-disabled`); in the mock-up
// all of them say why.
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTexts } from '@/i18n/state'

interface Props {
  /** Nothing can be changed (the mock-up): every button is disabled and described by `readOnlyNoteId`. */
  readOnly: boolean
  readOnlyNoteId: string
  canEdit: boolean
  canInsert: boolean
  canDelete: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onEdit(): void
  onInsert(): void
  onDelete(): void
  onMoveUp(): void
  onMoveDown(): void
  /** How many rows are selected (said next to the buttons). */
  selected: number
}

export function SheetToolbar(p: Props) {
  const t = useTexts()
  const tb = t.sheet.toolbar
  const buttons = [
    { name: tb.editCell, icon: Pencil, can: p.canEdit, run: p.onEdit },
    { name: tb.insertRow, icon: Plus, can: p.canInsert, run: p.onInsert },
    { name: tb.deleteRows, icon: Trash2, can: p.canDelete, run: p.onDelete },
    { name: tb.moveUp, icon: ArrowUp, can: p.canMoveUp, run: p.onMoveUp },
    { name: tb.moveDown, icon: ArrowDown, can: p.canMoveDown, run: p.onMoveDown },
  ]
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div role="group" aria-label={tb.label} className="flex flex-wrap items-center gap-1.5">
        {buttons.map(({ name, icon: Icon, can, run }) => {
          const off = p.readOnly || !can
          return (
            <Button
              key={name}
              variant="secondary"
              size="sm"
              aria-disabled={off || undefined}
              aria-describedby={p.readOnly ? p.readOnlyNoteId : undefined}
              onClick={() => {
                if (!off) run()
              }}
            >
              <Icon aria-hidden="true" />
              {name}
            </Button>
          )
        })}
      </div>
      <p role="status" className="text-sm">
        {p.selected > 0 && t.sheet.grid.selection(p.selected)}
      </p>
    </div>
  )
}
