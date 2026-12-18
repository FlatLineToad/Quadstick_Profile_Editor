// The guide to the behaviors (the «Function» column of a row): the «?» next to the «Behavior» selector opens it on the row's
// behavior. On one side, the list of the twelve; on the other, what the chosen one does, when it helps, an example, its
// settings with the value the controller uses when a box is left empty, and its drawing over time.
//
// It only explains: nothing in it changes the profile. The list is a vertical tab list with manual activation (the arrows,
// Home and End move the focus; Enter, Space or a click choose), so reading the names one by one does not change the panel
// under a screen reader. The same texts are in the README (`tools/behaviors-doc.mjs`).
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTexts } from '@/i18n/state'
import { FUNCTIONS, defOf } from '@/logic/behaviors'
import { unitsOf } from '@/logic/behavior-guide'
import { cn } from 'cn'
import { Button } from './ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { BehaviorTimeline } from './BehaviorTimeline'

interface Props {
  /** The behavior it opens on: the row's (a name of `FUNCTIONS`; anything else opens on «Normal»). */
  initial: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** What the guide opens on when the row's behavior is not one the controller runs (the selector shows «Normal» then too). */
const FALLBACK = FUNCTIONS[0].name

export function BehaviorGuide({ initial, open, onOpenChange }: Props) {
  const t = useTexts()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" data-behavior-guide>
        <DialogHeader>
          <DialogTitle>{t.functions.guideTitle}</DialogTitle>
          <DialogDescription>
            {t.functions.guideIntro} {t.functions.guideReadOnly}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted with the dialog: each opening starts again on the row's behavior. */}
        <GuideBody initial={defOf(initial) ? initial : FALLBACK} />
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">{t.functions.guideClose}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function GuideBody({ initial }: { initial: string }) {
  const t = useTexts()
  const id = useId()
  const [chosen, setChosen] = useState(initial)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const tabId = (fn: string) => `${id}-tab-${fn}`
  const panelId = `${id}-panel`

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = FUNCTIONS.length - 1
    const to = { ArrowDown: i === last ? 0 : i + 1, ArrowUp: i === 0 ? last : i - 1, Home: 0, End: last }[e.key]
    if (to === undefined) return
    e.preventDefault()
    tabs.current[to]?.focus()
  }

  return (
    <div className="@container">
      <div className="grid gap-4 @min-[38rem]:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        <div role="tablist" aria-orientation="vertical" aria-label={t.functions.guideList} className="flex flex-col gap-0.5">
          {FUNCTIONS.map((def, i) => {
            const selected = def.name === chosen
            return (
              <button
                key={def.name}
                ref={(el) => {
                  tabs.current[i] = el
                }}
                type="button"
                role="tab"
                id={tabId(def.name)}
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                className={cn(
                  'min-h-9 rounded-md px-2 py-1.5 text-left text-sm',
                  selected ? 'bg-selection font-medium text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
                onClick={() => setChosen(def.name)}
                onKeyDown={(e) => onKeyDown(e, i)}
              >
                {t.functions.names[def.name as keyof typeof t.functions.names]}
              </button>
            )
          })}
        </div>
        <GuidePanel fn={chosen} id={panelId} labelledBy={tabId(chosen)} />
      </div>
    </div>
  )
}

function GuidePanel({ fn, id, labelledBy }: { fn: string; id: string; labelledBy: string }) {
  const t = useTexts()
  const def = defOf(fn)
  const entry = t.functions.guide[fn]
  if (!def || !entry) return null
  const units = unitsOf(fn)
  const unitText = (i: number) => {
    const unit = units[i] ?? ''
    return unit === '' ? '' : (t.sensitivity.units[unit] ?? '')
  }
  return (
    <div role="tabpanel" id={id} aria-labelledby={labelledBy} tabIndex={0} className="grid min-w-0 content-start gap-3 rounded-md text-sm">
      <h3 className="text-base font-semibold">{t.functions.names[fn as keyof typeof t.functions.names]}</h3>
      <section className="grid gap-1">
        <h4 className="font-medium">{t.functions.guideWhat}</h4>
        <p className="max-w-prose">{entry.what}</p>
        {/* As under the selector: a game that toggles the action too would need two gestures for each change. */}
        {fn === 'toggle' && <p className="max-w-prose">{t.functions.toggleTwice}</p>}
      </section>
      <section className="grid gap-1">
        <h4 className="font-medium">{t.functions.guideWhen}</h4>
        <p className="max-w-prose">{entry.when}</p>
      </section>
      <section className="grid gap-1">
        <h4 className="font-medium">{t.functions.guideExample}</h4>
        <p className="max-w-prose">{entry.example}</p>
      </section>
      <section className="grid gap-1">
        <h4 className="font-medium">{t.functions.guideSettings}</h4>
        {def.params === 0 ? (
          <p className="text-muted-foreground">{t.functions.guideNoSettings}</p>
        ) : (
          <dl className="grid gap-2" data-guide-settings>
            {Array.from({ length: def.params }, (_, i) => (
              <div key={i} className="grid gap-0.5">
                <dt className="font-medium">{t.functions.params[fn][i]}</dt>
                <dd className="max-w-prose">
                  {entry.params[i]} <span className="text-muted-foreground">{t.functions.guideDefault(String(def.defaults[i]), unitText(i))}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <BehaviorTimeline fn={fn} />
    </div>
  )
}
