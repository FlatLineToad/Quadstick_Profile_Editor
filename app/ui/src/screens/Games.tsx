// «Juegos» screen, top to bottom: the search box, the «En el mando» row (the controller's 5 slots, `ControllerSlots`), the grid of
// Steam games with their cover art and of the profiles with no game (a click opens the editor), and «Importar y exportar».
// Without Steam, it explains. The search filters the grid by name, ignoring case and accents.
// The grid always starts with the «Perfil nuevo» card, a big + where the cover goes: it opens «Datos del perfil» to create a
// profile with no game (§5.1); with no image chosen, the core looks for its game's cover on Steam. It is there while the games
// load and when the search finds nothing, which it does not filter.
// Over each cover, the slot and platform corners (`CoverCorners`); under the name, the platform written out (spec 2026-12-04
// §5.2), so the platform is never told by colour alone. Next to each card with a profile, a pencil that opens its «Datos del
// perfil» (§5.1).

import { useEffect, useId, useMemo, useState } from 'react'
import { Check, FileText, Gamepad2, LoaderCircle, Pencil, Plus, Search } from 'lucide-react'
import { cn } from 'cn'
import type { GamePlatform } from '@/api/generated/GamePlatform'
import type { GameView } from '@/api/generated/GameView'
import type { StandaloneProfileView } from '@/api/generated/StandaloneProfileView'
import { ControllerSlots } from '@/components/ControllerSlots'
import { Cover } from '@/components/Cover'
import { CoverCorners } from '@/components/CoverCorners'
import { Button } from '@/components/ui/button'
import { ImportExport } from '@/screens/ImportExport'
import { useAppState } from '@/state'
import { coverKey } from '@/logic/covers'
import { sortByName, sortGames } from '@/logic/order'
import { slotOf } from '@/logic/slots'
import { searchKey } from '@/logic/text'
import { useTexts } from '@/i18n/state'

export function Games() {
  const t = useTexts()
  const games = useAppState((e) => e.games)
  const loadGames = useAppState((e) => e.loadGames)
  const open = useAppState((e) => e.openProfile)
  const openAppid = useAppState((e) => e.openAppid)
  const standalone = useAppState((e) => e.standaloneProfiles)
  const openNewProfile = useAppState((e) => e.openNewProfile)
  const [query, setQuery] = useState('')
  const searchId = useId()

  useEffect(() => {
    if (games === null) void loadGames()
  }, [games, loadGames])

  const key = searchKey(query)
  const matches = (name: string) => key === '' || searchKey(name).includes(key)
  const sorted = useMemo(() => (games ? sortGames(games) : []), [games])
  const shownGames = sorted.filter((j) => matches(j.name))
  const shownStandalone = sortByName(standalone).filter((p) => matches(p.name))
  const nothing = shownGames.length === 0 && shownStandalone.length === 0

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-8 py-8">
      <h1 tabIndex={-1} className="sr-only">
        {t.games.title}
      </h1>

      <div className="relative">
        <label htmlFor={searchId} className="sr-only">
          {t.games.search}
        </label>
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          id={searchId}
          type="search"
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
          placeholder={t.games.search}
          className="h-10 w-full rounded-md border border-input bg-card pr-3 pl-9 text-base text-foreground placeholder:text-muted-foreground"
        />
      </div>

      <ControllerSlots className="min-w-0" />

      {games === null ? (
        <p role="status" className="text-muted-foreground">
          {t.games.loading}
        </p>
      ) : (
        <>
          {games.length === 0 && (
            <section aria-labelledby="no-steam" className="grid justify-items-start gap-2 border-t py-6">
              <Gamepad2 aria-hidden="true" className="size-8 text-muted-foreground" />
              <h2 id="no-steam" className="text-lg font-semibold">
                {t.games.emptyTitle}
              </h2>
              <p className="max-w-prose text-muted-foreground">{t.games.emptyText}</p>
            </section>
          )}
          {nothing && key !== '' && (
            <p role="status" className="text-muted-foreground">
              {t.games.noMatch}
            </p>
          )}
        </>
      )}

      <ul aria-label={t.games.gameList} className="grid grid-cols-[repeat(auto-fill,minmax(9.25rem,1fr))] gap-x-4 gap-y-5">
        <li data-new-profile="" className="grid content-start">
          <NewProfileCard onClick={() => void openNewProfile()} />
        </li>
        {games !== null && (
          <>
            {shownGames.map((j) => (
              <li key={j.appid} data-game="" className="relative grid content-start gap-1.5">
                <GameCard game={j} open={open !== null && j.appid === openAppid} />
                {j.file !== null && <EditDetails file={j.file} name={j.name} />}
              </li>
            ))}
            {shownStandalone.map((p) => (
              <li key={p.file} className="relative grid content-start gap-1.5">
                <StandaloneCard profile={p} open={open === p.file} />
                <EditDetails file={p.file} name={p.name} />
              </li>
            ))}
          </>
        )}
      </ul>

      <ImportExport />
    </div>
  )
}

function GameCard({ game, open }: { game: GameView; open: boolean }) {
  const t = useTexts()
  const openGame = useAppState((e) => e.openGame)
  const opening = useAppState((e) => e.opening === game.appid)
  const id = useId()
  const slot = useAppState((e) => (e.slots && game.file !== null ? slotOf(e.slots, game.file) : null))
  const withPlates = open || game.has_profile || opening || slot !== null || game.platform !== null
  return (
    <button
      type="button"
      onClick={() => void openGame(game)}
      aria-current={open ? 'true' : undefined}
      aria-busy={opening || undefined}
      className={cn(
        'group grid w-full gap-2 rounded-xl p-1.5 text-left transition-colors hover:bg-accent',
        open && 'bg-selection hover:bg-selection',
      )}
    >
      <div className={cn('relative rounded-lg ring-1 ring-border transition-shadow group-hover:ring-input', open && 'ring-2 ring-primary')}>
        <Cover coverKey={coverKey({ file: game.file, appid: game.appid })} name={game.name} />
        <CoverCorners slot={slot} platform={game.platform} />
      </div>
      <span id={`${id}-name`} className={cn('line-clamp-3 px-0.5 text-sm leading-snug font-medium break-words', game.file !== null && NAME_BESIDE_PENCIL)}>
        {game.name}
      </span>
      {/* The badges («Abierto», «Tiene perfil») and the platform go in the button's name, which comes from what is seen: so it
          contains it whole (WCAG 2.5.3; before they were description only). The spaces go outside the `span`s: inside, when the name
          is computed, they are lost. */}
      {withPlates && (
        <>
          {' '}
          <span className="flex flex-wrap gap-1 px-0.5">
            {opening && (
              <span className="inline-flex items-center gap-1 rounded-full bg-info-surface px-2 py-0.5 text-xs font-medium text-info-text">
                <LoaderCircle aria-hidden="true" className="size-3 animate-spin" />
                {t.games.opening}
              </span>
            )}
            {opening && (open || game.has_profile) && ' '}
            {open && (
              <span className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                {t.games.open}
              </span>
            )}
            {open && game.has_profile && ' '}
            {game.has_profile && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success-surface px-2 py-0.5 text-xs font-medium text-success-text">
                <Check aria-hidden="true" className="size-3" />
                {t.games.hasProfile}
              </span>
            )}
            <SlotText n={slot} />
            <PlatformText platform={game.platform} />
          </span>
        </>
      )}
    </button>
  )
}

/**
 * The pencil next to a card with a profile: opens «Datos del perfil» for it. It goes outside the card's button (a button
 * cannot hold another), under the cover, at the right of the first line of the name, grey and with no box; its name carries
 * the profile's («Editar los datos de «Hades»»). 32 px square to press, however light it looks.
 *
 * It is placed by a transparent layer over the card that repeats its padding and its gap (`p-1.5`, `gap-2`) with an empty
 * 2:3 box where the cover is: so it falls on the name at any width and with large text (everything is in `rem`). The
 * button is pulled up by about half of what it is taller than a line of the name (2 rem against 0.875 × 1.375 rem), so it
 * is centred on it. The layer lets the clicks through to the card; only the button takes them. The name leaves its room
 * (`NAME_BESIDE_PENCIL`).
 */
function EditDetails({ file, name }: { file: string; name: string }) {
  const t = useTexts()
  const edit = useAppState((e) => e.editProfileDetails)
  const label = t.profileDetails.editAria(name)
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 grid gap-2 p-1.5">
      <div aria-hidden="true" className="aspect-[2/3]" />
      <div className="-mt-1.5 flex justify-end">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          title={label}
          data-edit-details=""
          className="pointer-events-auto text-muted-foreground hover:text-foreground"
          onClick={() => void edit(file)}
        >
          <Pencil aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

/** The room the name leaves on its right for the pencil (32 px and 4 px of air), on the cards that have one. */
const NAME_BESIDE_PENCIL = 'pr-9'

/** The slot, in words, for screen readers (the triangle on the cover is hidden from them). */
function SlotText({ n }: { n: number | null }) {
  const t = useTexts()
  if (n === null) return null
  return (
    <>
      {' '}
      <span className="sr-only">{t.games.inSlot(n)}</span>
    </>
  )
}

/**
 * The profile's platform, written small and in grey after the badges: what tells it without the colour of the triangle on the
 * cover, and part of the button's name, after the slot («… En la ranura 3 Switch»).
 */
function PlatformText({ platform }: { platform: GamePlatform | null }) {
  const t = useTexts()
  if (platform === null) return null
  return (
    <>
      {' '}
      <span className="inline-flex items-center px-0.5 py-0.5 text-xs font-medium text-muted-foreground">{t.platforms[platform]}</span>
    </>
  )
}

/**
 * «Perfil nuevo», the first card of the grid: a dashed 2:3 box with a big + where the cover goes, and the words under it, which
 * are the button's name. It opens «Datos del perfil» to create a profile with no game. The whole card is the button, as big as
 * any other card (WCAG 2.5.8), and it takes Enter and Space like any button.
 */
function NewProfileCard({ onClick }: { onClick: () => void }) {
  const t = useTexts()
  return (
    <button type="button" onClick={onClick} className="group grid w-full gap-2 rounded-xl p-1.5 text-left transition-colors hover:bg-accent">
      <div className="grid aspect-[2/3] w-full place-items-center rounded-lg border-2 border-dashed border-input text-muted-foreground transition-colors group-hover:border-ring group-hover:text-foreground">
        <Plus aria-hidden="true" className="size-12" strokeWidth={1.5} />
      </div>
      <span className="px-0.5 text-sm leading-snug font-medium">{t.games.newProfile}</span>
    </button>
  )
}

/** A profile with no game, as one more card: its own cover if it has one (if not, or if it does not come, a file icon) and «Sin juego». */
function StandaloneCard({ profile, open }: { profile: StandaloneProfileView; open: boolean }) {
  const t = useTexts()
  const openStandalone = useAppState((e) => e.openStandalone)
  const slot = useAppState((e) => (e.slots ? slotOf(e.slots, profile.file) : null))
  return (
    <button
      type="button"
      onClick={() => void openStandalone(profile)}
      aria-current={open ? 'true' : undefined}
      className={cn(
        'group grid w-full gap-2 rounded-xl p-1.5 text-left transition-colors hover:bg-accent',
        open && 'bg-selection hover:bg-selection',
      )}
    >
      <div className={cn('relative rounded-lg ring-1 ring-border transition-shadow group-hover:ring-input', open && 'ring-2 ring-primary')}>
        {profile.own_cover ? (
          <Cover coverKey={coverKey({ file: profile.file, appid: null })} name={profile.name} fallback={<FileIcon />} />
        ) : (
          <div className="aspect-[2/3] w-full rounded-lg bg-muted">
            <FileIcon />
          </div>
        )}
        <CoverCorners slot={slot} platform={profile.platform} />
      </div>
      <span className={cn('line-clamp-3 px-0.5 text-sm leading-snug font-medium break-words', NAME_BESIDE_PENCIL)}>{profile.name}</span>{' '}
      <span className="flex flex-wrap gap-1 px-0.5">
        {open && (
          <span className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
            {t.games.open}
          </span>
        )}
        {open && ' '}
        <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{t.games.noGame}</span>
        <SlotText n={slot} />
        <PlatformText platform={profile.platform} />
      </span>
    </button>
  )
}

/** What a profile with no game shows instead of a cover: a file icon over the muted background. */
function FileIcon() {
  return (
    <div className="grid size-full place-items-center text-muted-foreground">
      <FileText aria-hidden="true" className="size-10" strokeWidth={1.5} />
    </div>
  )
}
