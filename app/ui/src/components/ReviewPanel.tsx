// The review of the open profile: what the controller will not do as the profile says, in the order the core sends it (the
// most serious first). Each finding says its severity in a word and an icon (not by color alone), what happens and why it
// matters, and has «Ir» if it is in a mode; a `force_off` that does nothing also has «Quitar esta fila». With hundreds of
// findings (an imported profile) it shows the first 50 and a button with the rest.
import { useId, useState, type KeyboardEvent } from 'react'
import { Copy, X } from 'lucide-react'
import type { Finding } from '@/api/generated/Finding'
import { Button } from '@/components/ui/button'
import { useKeepFocus } from '@/components/useKeepFocus'
import { SEVERITY_ICON as ICON, SEVERITY_TONE as TONE } from '@/components/severity'
import { cn } from 'cn'
import { findingText, removableInput } from '@/logic/findings'
import type { ControllerKind } from '@/logic/game-controller'
import { useTexts } from '@/i18n/state'

/** How many findings show before «y N más». */
export const FIRST_FINDINGS = 50

interface Props {
  findings: readonly Finding[]
  onGoTo(f: Finding): void
  onRemove(f: Finding): void
  onClose(): void
  /** The plain-text summary of the profile; with it, the panel has the button that copies it. */
  summary?(): string
  /** The id of the panel, for the counter's `aria-controls`. */
  id?: string
  /** «Ir» also takes to a row outside a mode (the CSV sheet is on screen: every row has its place in it). */
  goToRows?: boolean
  /** The controller the game sees, for the names of its buttons («L1» in a PS5 profile); the Xbox one if not given. */
  controller?: ControllerKind
}

/**
 * A key per finding from what it says, so that after «Quitar esta fila» the next finding does not slide into the DOM node
 * of the removed one (with the focus on its button). Two findings that say the same take their place as tie-breaker.
 */
function findingKeys(findings: readonly Finding[]): string[] {
  const seen = new Map<string, number>()
  return findings.map((f) => {
    const key = `${f.code}-${f.mode}-${f.cell_row}-${f.input}`
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    return n === 0 ? key : `${key}-${n}`
  })
}

export function ReviewPanel({ findings, onGoTo, onRemove, onClose, summary, id, goToRows = false, controller = 'xbox' }: Props) {
  const t = useTexts()
  const base = useId()
  const [all, setAll] = useState(false)
  const [copy, setCopy] = useState<'copied' | 'failed' | null>(null)
  const shown = all ? findings : findings.slice(0, FIRST_FINDINGS)
  const rest = findings.length - shown.length
  const keys = findingKeys(shown)
  // «Quitar esta fila» takes its own finding away: the focus goes to the title, not to the start of the page.
  const { title, onFocus, onBlur } = useKeepFocus()
  // The clipboard can refuse (no permission, no clipboard): then it says so, never that it copied.
  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(summary!())
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    onClose()
  }

  return (
    <section
      id={id}
      aria-labelledby={`${base}-title`}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-foreground/30 bg-background px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 ref={title} id={`${base}-title`} tabIndex={-1} className="text-base font-semibold">
          {t.review.title}
        </h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X aria-hidden="true" />
          {t.review.close}
        </Button>
      </div>
      {findings.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.review.none}</p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {shown.map((f, i) => {
            const { what, why } = findingText(t, f, controller)
            const Icon = ICON[f.severity]
            const where =
              f.mode !== null && f.cell_row !== null ? t.review.inModeRow(f.mode, f.cell_row)
              : f.mode !== null ? t.review.inMode(f.mode)
              : f.cell_row !== null ? t.review.atRow(f.cell_row)
              : null
            const removable = removableInput(f) !== null
            const reachable = f.mode !== null || (goToRows && f.cell_row !== null)
            const whatId = `${base}-what-${keys[i]}`
            return (
              <li key={keys[i]} className="grid gap-1 border-t border-border pt-2 first:border-t-0 first:pt-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                  <span className={cn('inline-flex items-center gap-1 font-semibold', TONE[f.severity])}>
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    {t.review[f.severity]}
                  </span>
                  {where !== null && <span className="text-xs text-muted-foreground">{where}</span>}
                </p>
                <p id={whatId} className="text-sm font-medium wrap-anywhere">
                  {what}
                </p>
                <p className="text-xs text-muted-foreground wrap-anywhere">{why}</p>
                {(reachable || removable) && (
                  <div className="flex flex-wrap gap-2">
                    {reachable && (
                      <Button variant="secondary" size="sm" aria-describedby={whatId} onClick={() => onGoTo(f)}>
                        {t.review.goTo}
                      </Button>
                    )}
                    {removable && (
                      <Button variant="secondary" size="sm" aria-describedby={whatId} onClick={() => onRemove(f)}>
                        {t.review.remove}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {rest > 0 && (
        <Button variant="ghost" size="sm" className="w-fit" onClick={() => setAll(true)}>
          {t.review.more(rest)}
        </Button>
      )}
      {summary && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void copySummary()}>
            <Copy aria-hidden="true" />
            {t.review.copySummary}
          </Button>
          <span aria-live="polite" className="text-sm text-muted-foreground">
            {copy === 'copied' ? t.review.copied : copy === 'failed' ? t.review.copyFailed : ''}
          </span>
        </div>
      )}
    </section>
  )
}
