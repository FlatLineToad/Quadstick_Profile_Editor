// The «En el mando» row of the Juegos screen: the controller's 5 slots, always in view, one tile each with the small cover of its
// profile, the yellow number and the name (or «Libre», with a dashed border).
//
// - The slot in use is marked and says «En uso»; one changed and not yet saved is painted amber and says «Sin guardar». The
//   colour is never the only signal: both are written.
// - Pressing a tile opens a small menu with the profiles (of a game and with no game). Those already in another slot say so
//   («ahora en la 2»). Choosing one changes the slot without saving (the core decides what happens to the other slot); the changes are
//   saved by «Guardar las ranuras en el mando» (`SlotsBar`, under the row), which only writes `slots.csv`. A slot with a profile
//   cannot be left free: the core does not allow it.
// - If the slot has a profile on the controller and is not in use, the menu carries «Probar en el mando»: the controller switches
//   to it without saving anything. The mark of the active one is moved by the controller's event (also by the side-tube gesture).
// - The menu is a Radix popover: Esc closes it and the focus goes back to the tile.
// - With no slots (no controller, or a firmware with one profile) the row is still there, off: five numbered tiles that do
//   nothing and a line that says why, so that it is known where the slots are chosen (owner, 2026-12-04).
import { useState } from 'react'
import { FileText, Play } from 'lucide-react'
import { Popover } from 'radix-ui'
import { cn } from 'cn'
import { Cover } from '@/components/Cover'
import { SlotChip } from '@/components/SlotChip'
import { SlotsBar } from '@/components/SlotsBar'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { coverKey } from '@/logic/covers'
import { sortByName } from '@/logic/order'
import { SLOT_COLOR, sameSlot, profileName, slotOf } from '@/logic/slots'
import { useTexts } from '@/i18n/state'

export function ControllerSlots({ className }: { className?: string }) {
  const slots = useAppState((e) => e.slots)
  const controller = useAppState((e) => e.controller)
  const active = useAppState((e) => e.activeSlot)
  const t = useTexts()
  const tm = t.slots.controller
  if (slots === null || controller?.kind !== 'connected') {
    // No controller: connect it. One being updated, in rescue mode, with another firmware…: when it is ready (the Controller
    // screen says what is going on). A firmware with no slots says so; slots still being read say nothing for a moment.
    const why =
      controller === null || controller.kind === 'searching'
        ? tm.offline
        : controller.kind !== 'connected'
          ? tm.notReady
          : controller.slots == null
            ? tm.noSlots
            : null
    return <SlotsOff className={className} why={why} />
  }
  const fromController = controller.slots?.slots

  return (
    <section aria-labelledby="controller-slots" className={cn('grid gap-2', className)}>
      <h2 id="controller-slots" className="text-lg font-semibold">
        {tm.title}
      </h2>
      <p className="sr-only">{tm.text}</p>
      {/* Five in a row; in a narrow window or with large text they wrap to more rows, never sideways. */}
      <ol className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-2">
        {slots.slots.map((r, i) => (
          <SlotTile
            key={i}
            n={i + 1}
            file={r.file}
            unsaved={!sameSlot(r, fromController?.[i])}
            active={active === i + 1}
            withProfileOnController={fromController?.[i]?.file != null}
          />
        ))}
      </ol>
      <SlotsBar />
    </section>
  )
}

/** The row with no slots to choose: the five places, off, and why. Nothing in it is a button. */
function SlotsOff({ className, why }: { className?: string; why: string | null }) {
  const t = useTexts()
  const tm = t.slots.controller
  return (
    <section aria-labelledby="controller-slots" data-slots-off="" className={cn('grid gap-2', className)}>
      <h2 id="controller-slots" className="text-lg font-semibold">
        {tm.title}
      </h2>
      {why !== null && <p className="text-sm text-muted-foreground">{why}</p>}
      <ol className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <li
            key={n}
            data-slot-off={n}
            className="flex min-h-16 min-w-0 items-center gap-1.5 rounded-lg border border-dashed border-input p-2 text-sm text-muted-foreground"
          >
            <SlotChip n={n} color={SLOT_COLOR} />
            {tm.slot(n)}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** A profile the slots can carry: a game's (with its `appid`) or one with no game, which has a cover if `ownCover`. */
interface Choice {
  name: string
  file: string
  appid: number | null
  ownCover: boolean
}

function useChoices(): Choice[] {
  const games = useAppState((e) => e.games)
  const standalone = useAppState((e) => e.standaloneProfiles)
  return sortByName([
    ...(games ?? []).flatMap((j) => (j.file === null ? [] : [{ name: j.name, file: j.file, appid: j.appid, ownCover: j.own_cover }])),
    ...standalone.map((p) => ({ name: p.name, file: p.file, appid: null, ownCover: p.own_cover })),
  ])
}

/** What a profile with no game (or whose cover does not come) shows in its tile: a small file icon. */
function SmallFileIcon() {
  return (
    <span className="grid size-full place-items-center text-muted-foreground">
      <FileText className="size-4" />
    </span>
  )
}

function SlotTile({
  n,
  file,
  unsaved,
  active,
  withProfileOnController,
}: {
  n: number
  file: string | null
  unsaved: boolean
  active: boolean
  withProfileOnController: boolean
}) {
  const t = useTexts()
  const tm = t.slots.controller
  const games = useAppState((e) => e.games)
  const standalone = useAppState((e) => e.standaloneProfiles)
  const activateSlot = useAppState((e) => e.activateSlot)
  const assign = useAppState((e) => e.assignSlot)
  const slots = useAppState((e) => e.slots)
  const choices = useChoices()
  const [open, setOpen] = useState(false)

  // The slot's profile may be in no list (another PC saved it): it is shown anyway, by its file.
  const current = file === null ? null : (choices.find((p) => p.file.toLowerCase() === file.toLowerCase()) ?? null)
  const name = file === null ? null : (current?.name ?? profileName(file, games ?? [], standalone))
  const list = file !== null && current === null ? [...choices, { name: name!, file, appid: null, ownCover: false }] : choices
  const withSameName = (nm: string) => list.filter((p) => p.name === nm).length > 1

  return (
    <li data-slot-number={n} aria-current={active ? 'true' : undefined} className="grid">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className={cn(
              'flex min-h-16 w-full min-w-0 items-center gap-2.5 rounded-lg border p-2 text-left transition-colors',
              file === null ? 'border-dashed border-input text-muted-foreground hover:bg-accent' : 'bg-card hover:border-input',
              active && !unsaved && 'border-transparent bg-selection ring-2 ring-primary',
              unsaved && 'border-pending-border bg-pending-surface',
            )}
          >
            {/* The profile's cover, small and with no corners: the number is the slot's, and there is no room to write the platform. */}
            {file !== null && (
              <span aria-hidden="true" className="w-8 shrink-0">
                {current !== null && (current.appid !== null || current.ownCover) ? (
                  <Cover
                    coverKey={coverKey({ file: current.file, appid: current.appid })}
                    name={current.name}
                    fallback={current.appid === null ? <SmallFileIcon /> : undefined}
                  />
                ) : (
                  <span className="block aspect-[2/3] w-full rounded-lg bg-muted">
                    <SmallFileIcon />
                  </span>
                )}
              </span>
            )}
            <span className="grid min-w-0 gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <SlotChip n={n} color={SLOT_COLOR} />
                {/* The number is read here (the chip is only for looking). The spaces go outside the `span`s: inside, they are lost
                    when the name is computed. */}
                <span className="sr-only">{tm.slot(n)}:</span>{' '}
                <span className={cn('min-w-0 truncate text-sm', file !== null && 'font-medium text-foreground')}>{name ?? tm.free}</span>
              </span>
              {(unsaved || active) && (
                <>
                  {' '}
                  <span className={cn('text-xs font-semibold', unsaved ? 'text-pending-text' : 'text-primary')}>
                    {unsaved ? tm.unsaved : tm.active}
                  </span>
                </>
              )}
            </span>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            collisionPadding={16}
            aria-label={tm.slot(n)}
            className="z-50 grid max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-2rem)] gap-2 overflow-y-auto rounded-lg border bg-card p-2.5 text-foreground shadow-lg"
          >
            <h3 className="px-1 pt-0.5 text-sm font-semibold">{tm.slot(n)}</h3>
            <ul role="group" aria-label={tm.slotProfile(n)} className="grid">
              {list.map((p) => {
                const inSlot = slots ? slotOf(slots, p.file) : null
                const chosen = file !== null && p.file.toLowerCase() === file.toLowerCase()
                return (
                  <li key={p.file}>
                    <button
                      type="button"
                      aria-pressed={chosen}
                      onClick={() => {
                        setOpen(false)
                        if (!chosen) void assign(p.file, n, true)
                      }}
                      className={cn(
                        'flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent',
                        chosen && 'bg-selection font-semibold',
                      )}
                    >
                      <span className="min-w-0 flex-1 wrap-anywhere">{withSameName(p.name) ? t.slots.optionWithFile(p.name, p.file) : p.name}</span>
                      {inSlot !== null && inSlot !== n && (
                        <>
                          {' '}
                          <span className="shrink-0 text-xs text-muted-foreground">{tm.nowIn(inSlot)}</span>
                        </>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
            {!active && withProfileOnController && (
              <div className="flex justify-end border-t pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setOpen(false)
                    void activateSlot(n)
                  }}
                >
                  <Play aria-hidden="true" />
                  {tm.try}
                </Button>
              </div>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </li>
  )
}
