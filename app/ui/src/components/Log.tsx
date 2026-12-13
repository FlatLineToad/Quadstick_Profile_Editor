// The log of what has happened (connected, saved, errors), collapsible, at the bottom. Collapsed it shows the
// last line, on a single row. The level goes with an icon and a word, not just colour.
//
// Open, it stays at the very bottom as new entries arrive, also when there are already 500 and the new ones
// keep pushing out the old ones (that is why the list is watched, not its length). Each line has a
// stable identifier given by the store.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, CircleAlert, TriangleAlert } from 'lucide-react'
import { cn } from 'cn'
import type { LogEntry } from '@/api/generated/LogEntry'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

/**
 * The language the log's entries are written in, for `lang` on their text (a screen reader reads them with that voice
 * even if the interface is in another one). Only the entries: the level words and «empty» are the interface's, in the
 * active language. The entries are always English (translations plan §2.5, D-3): the core's and the ones `state.ts` notes.
 */
const LOG_LANGUAGE = 'en'

function ThresholdLevel({ level }: { level: string }) {
  const t = useTexts()
  if (level === 'error')
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-destructive">
        <CircleAlert aria-hidden="true" className="size-3.5" />
        {t.log.level.error}
      </span>
    )
  if (level === 'warn')
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-pending-text">
        <TriangleAlert aria-hidden="true" className="size-3.5" />
        {t.log.level.warn}
      </span>
    )
  return <span className="sr-only">{t.log.level.info}</span>
}

function Line({ e }: { e: LogEntry }) {
  return (
    <>
      <time className="shrink-0 tabular-nums text-muted-foreground">{e.time}</time>
      <ThresholdLevel level={e.level} />
      <span lang={LOG_LANGUAGE} className={cn('min-w-0', e.level === 'error' && 'text-destructive')}>
        {e.text}
      </span>
    </>
  )
}

/** `extra` goes at the end of the collapsed row (the demo panel's handle). */
export function Log({ extra }: { extra?: ReactNode }) {
  const t = useTexts()
  const log = useAppState((e) => e.log)
  const [open, setOpen] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const last = log.at(-1)

  useEffect(() => {
    const el = list.current
    if (open && el) el.scrollTop = el.scrollHeight
  }, [open, log])

  return (
    <footer className="border-t bg-card">
      <section aria-label={t.log.title}>
        <div className="flex h-9 items-center gap-3 px-4">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? 'log-list' : undefined}
            onClick={() => setOpen((a) => !a)}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium hover:bg-accent"
          >
            {open ? <ChevronDown aria-hidden="true" className="size-4" /> : <ChevronUp aria-hidden="true" className="size-4" />}
            {open ? t.log.hide : t.log.show}
          </button>
          <p className="flex min-w-0 flex-1 items-center gap-2 truncate text-xs">
            {!open && (last ? <Line e={last} /> : <span className="text-muted-foreground">{t.log.empty}</span>)}
          </p>
          {extra}
        </div>
        {open && (
          <ol
            id="log-list"
            ref={list}
            tabIndex={0}
            aria-label={t.log.title}
            className="relative max-h-44 overflow-y-auto border-t px-4 py-2 font-mono text-xs leading-relaxed"
          >
            {log.length === 0 && <li className="text-muted-foreground">{t.log.empty}</li>}
            {log.map((e) => (
              <li key={e.id} className="flex items-start gap-2">
                <Line e={e} />
              </li>
            ))}
          </ol>
        )}
      </section>
    </footer>
  )
}
