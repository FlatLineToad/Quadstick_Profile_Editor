// The «Datos del perfil» dialog (spec 2026-12-04 §5.1), mounted once in `App` and driven by the store's `profileDetails`:
// - create («Perfil nuevo» in Games): an empty name and the platform chosen last; «Crear perfil» creates the profile and
//   opens it in the Editor;
// - import with nothing open: the file's name; «Importar» imports the file into a new profile with these details;
// - edit (the pencil next to a card in Games, the button next to the name in the Editor): «Guardar» writes the details to
//   the index at once, even with unsaved changes (it does not touch the profile itself).
// Its fields: the name (required, up to 100 characters), the platform (four radios moved with the arrow keys, each with its
// colour and its name written; none checked when editing a profile that has none, and once one is chosen there is no going
// back to none) and the cover («Elegir imagen…», «Quitar portada», and a line that says in words which cover there is: no
// image of its own (with a game, the Steam one; on creating, that the game's cover will be looked for on Steam, and while it
// is created, that it is being looked for), its own, the image chosen or that it goes on saving; announced when it
// changes). Beside them, the card as Games will show it: the cover cropped to 2:3 from the centre, with the slot's and the
// platform's corners.
// - and, editing, «Borrar perfil», apart from the other buttons: it asks first (what is lost, what stays), and then the
//   core deletes the file, its details and its cover, leaving a copy in the backups folder.
// The core's refusals show under the field they belong to; any other error (an import the core refuses, a disk failure),
// under the fields: none is lost. While it is being sent the primary button is disabled and Enter does nothing. Esc and
// «Cancelar» close it without doing anything, and the focus goes back to what opened it; while it is being sent they do
// nothing either (the core would still create or import what was sent): the dialog closes when the core is done.
import { useId, useRef, useState, type FormEvent } from 'react'
import { FileText, ImagePlus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Cover } from '@/components/Cover'
import { CoverCorners } from '@/components/CoverCorners'
import { errorCause, errorText, type ErrorContext } from '@/api/errors'
import type { CoreError } from '@/api/generated/CoreError'
import type { GamePlatform } from '@/api/generated/GamePlatform'
import type { GameView } from '@/api/generated/GameView'
import type { StandaloneProfileView } from '@/api/generated/StandaloneProfileView'
import { coverKey } from '@/logic/covers'
import { slotOf } from '@/logic/slots'
import { sameFile, useAppState, type AppState, type ProfileDetailsRequest } from '@/state'
import { useTexts } from '@/i18n/state'

/** The four platforms, in the order they are offered. */
const PLATFORMS: readonly GamePlatform[] = ['pc', 'ps5', 'switch', 'xbox']

/** The longest name the core takes (`ProfileDataReason::NameTooLong`). */
const NAME_MAX = 100

/** The largest cover image the core takes, in MiB (`games::MAX_COVER`, `ProfileDataReason::CoverTooLarge`). */
const COVER_MAX_MIB = 8

/** Where an error shows: under one of the fields, or under all of them. */
type Place = 'name' | 'platform' | 'cover' | 'general'

/** The field a refusal of the core belongs to; `general` for any other error. */
function placeOf(error: CoreError): Place {
  const cause = errorCause(error)
  if (cause?.kind !== 'profile_data') return 'general'
  switch (cause.reason.code) {
    case 'empty_name':
    case 'name_too_long':
      return 'name'
    case 'platform_removed':
      return 'platform'
    case 'cover_not_image':
    case 'cover_too_large':
      return 'cover'
  }
  return 'general'
}

/** The card of the profile `file` in Games (a game's or one without a game), as the lists have it. */
function cardOf(s: AppState, file: string): GameView | StandaloneProfileView | null {
  const same = (f: string | null) => f !== null && f.toLowerCase() === file.toLowerCase()
  return s.games?.find((g) => same(g.file)) ?? s.standaloneProfiles.find((p) => same(p.file)) ?? null
}

/** A path's last part («C:\…\Racing_PS4.csv» → «Racing_PS4.csv»), as the errors name the file. */
const fileNoFolder = (path: string) => path.split(/[\\/]/).pop() || path

export function ProfileDetailsDialog() {
  const request = useAppState((e) => e.profileDetails)
  const close = useAppState((e) => e.closeProfileDetails)
  // The details are being sent: closing (Esc, «Cancelar», a click outside) is ignored until the core answers.
  const busy = useRef(false)
  const setBusy = (on: boolean) => {
    busy.current = on
  }
  return (
    <Dialog
      open={request !== null}
      onOpenChange={(o) => {
        if (!o && !busy.current) close()
      }}
    >
      {request && <Content key={`${request.mode}:${request.file ?? request.importPath ?? ''}`} request={request} onBusy={setBusy} />}
    </Dialog>
  )
}

/** `onBusy` tells the dialog when the details start and stop being sent, so that it does not close meanwhile. */
function Content({ request, onBusy }: { request: ProfileDetailsRequest; onBusy: (on: boolean) => void }) {
  const t = useTexts()
  const td = t.profileDetails
  const submitDetails = useAppState((e) => e.submitProfileDetails)
  const chooseCoverImage = useAppState((e) => e.chooseCoverImage)
  const deleteProfile = useAppState((e) => e.deleteProfile)
  // Deleting the open profile loses what it has unsaved: the question says so.
  const losesChanges = useAppState((e) => request.mode === 'edit' && e.hasChanges && sameFile(request.file, e.openProfile))
  const [asking, setAsking] = useState(false)
  const card = useAppState((e) => (request.mode === 'edit' ? cardOf(e, request.file) : null))
  const slot = useAppState((e) => (request.mode === 'edit' && e.slots ? slotOf(e.slots, request.file) : null))
  const id = useId()

  const [name, setName] = useState(request.initial.name)
  const [platform, setPlatform] = useState(request.initial.platform)
  // The image chosen in the dialog, still to be copied, and its preview. (`initial.coverPath` is always `null`: the dialog
  // starts with the profile's own cover, if it has one.)
  const [chosen, setChosen] = useState<{ path: string; url: string } | null>(null)
  const [removeCover, setRemoveCover] = useState(request.initial.removeCover)
  const [errors, setErrors] = useState<Partial<Record<Place, string>>>({})
  const [pending, setPending] = useState(false)
  // Enter pressed twice quickly must not send the details twice, nor «Elegir imagen…» open two dialogs.
  const sending = useRef(false)
  const choosing = useRef(false)
  // The image chosen before the last one (or none): it comes back if the last one cannot be drawn.
  const chosenBefore = useRef<{ path: string; url: string } | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const chooseButton = useRef<HTMLButtonElement>(null)
  const platforms = useRef<HTMLDivElement>(null)

  const hasOwnCover = card?.own_cover === true
  const canRemove = chosen !== null || (hasOwnCover && !removeCover)
  // In words, the cover there is (the preview is only for looking): what a screen reader has instead of the picture.
  const statusTexts = t.profileDetails.coverStatus
  const coverStatus =
    chosen !== null
      ? statusTexts.chosen(fileNoFolder(chosen.path))
      : removeCover
        ? statusTexts.removed
        : hasOwnCover
          ? statusTexts.own
          : request.mode === 'create'
            ? pending
              ? statusTexts.searching
              : statusTexts.searchOnCreate
            : statusTexts.none(card !== null && 'appid' in card)
  const context: ErrorContext =
    request.mode === 'import' ? { file: fileNoFolder(request.importPath) } : request.mode === 'edit' ? { file: request.file } : {}

  const clear = (place: Place) => setErrors((e) => (e[place] === undefined && e.general === undefined ? e : { ...e, [place]: undefined, general: undefined }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (sending.current) return
    if (name.trim() === '') {
      // Checked here as the core checks it, so the error shows next to the field without a trip to the core.
      setErrors({ name: t.errors.cause.profile_data.empty_name })
      nameField.current?.focus()
      return
    }
    sending.current = true
    onBusy(true)
    setPending(true)
    setErrors({})
    try {
      const error = await submitDetails({ name, platform, coverPath: chosen?.path ?? null, removeCover })
      // Taken: the store has closed the dialog.
      if (error === null) return
      const place = placeOf(error)
      setErrors({ [place]: errorText(error, context) })
      if (place === 'name') nameField.current?.focus()
      else if (place === 'cover') chooseButton.current?.focus()
      else if (place === 'platform') platforms.current?.querySelector<HTMLInputElement>('input:checked, input')?.focus()
    } finally {
      sending.current = false
      onBusy(false)
      setPending(false)
    }
  }

  const chooseImage = async () => {
    if (choosing.current) return
    choosing.current = true
    try {
      const choice = await chooseCoverImage()
      // Cancelled: nothing changes.
      if (choice === null) return
      if ('error' in choice) {
        // Refused (not an image, too large): the error under the cover, and the image shown before stays.
        setErrors((e) => ({ ...e, cover: errorText(choice.error), general: undefined }))
        return
      }
      chosenBefore.current = chosen
      setChosen(choice)
      clear('cover')
    } finally {
      choosing.current = false
    }
  }

  // An image with a JPEG or PNG signature that is not whole (a PNG cut short) gets past the core and only fails to draw:
  // it is refused like one that is not an image, and the image shown before comes back.
  const imageNotDrawn = () => {
    setChosen(chosenBefore.current)
    chosenBefore.current = null
    setErrors((e) => ({ ...e, cover: t.errors.cause.profile_data.cover_not_image, general: undefined }))
  }

  const removeImage = () => {
    setChosen(null)
    setRemoveCover(hasOwnCover)
    clear('cover')
    // The button is disabled now: the focus goes to «Elegir imagen…», next to it.
    chooseButton.current?.focus()
  }

  const remove = async () => {
    if (request.mode !== 'edit' || sending.current) return
    sending.current = true
    onBusy(true)
    setPending(true)
    setErrors({})
    try {
      const error = await deleteProfile(request.file, losesChanges)
      // Deleted: the store has closed the dialog.
      if (error !== null) setErrors({ general: errorText(error, context) })
    } finally {
      sending.current = false
      onBusy(false)
      setPending(false)
    }
  }

  const changed =
    name !== request.initial.name || platform !== request.initial.platform || chosen !== null || removeCover !== request.initial.removeCover
  const primary = request.mode === 'create' ? td.create : request.mode === 'import' ? td.import : td.save
  const describedBy = (help: string | null, place: Place) =>
    [help, errors[place] !== undefined ? `${id}-${place}-error` : null].filter((x) => x !== null).join(' ') || undefined

  return (
    <DialogContent
      aria-describedby={undefined}
      className="sm:max-w-2xl"
      focusIfNotRestored={() => document.querySelector<HTMLElement>('main h1')}
      // A click outside closes it only while nothing has been changed: a pointer that slips must not throw away a typed name or a
      // chosen image. Esc and «Cancelar» still close it.
      onInteractOutside={(e) => {
        if (changed) e.preventDefault()
      }}
    >
      {/* The preview goes beside the fields only if the dialog has room for both (a container query in `rem`: it follows the
          text size); otherwise, below them. */}
      <form noValidate onSubmit={(e) => void submit(e)} className="@container grid gap-5">
        <DialogHeader>
          <DialogTitle>{td.title}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-6 @min-[34rem]:grid-cols-[minmax(0,1fr)_9.25rem]">
          <div className="grid content-start gap-5">
            <div className="grid gap-1">
              <label htmlFor={`${id}-name`} className="text-sm font-medium">
                {td.name}
              </label>
              <input
                ref={nameField}
                id={`${id}-name`}
                type="text"
                required
                maxLength={NAME_MAX}
                autoComplete="off"
                className="min-h-9 rounded-md border border-foreground/30 bg-background px-2 py-1"
                value={name}
                aria-invalid={errors.name !== undefined}
                aria-describedby={describedBy(`${id}-name-help`, 'name')}
                onChange={(e) => {
                  setName(e.target.value)
                  clear('name')
                }}
              />
              <p id={`${id}-name-help`} className="help">
                {td.nameHelp(NAME_MAX)}
              </p>
              <FieldError id={`${id}-name-error`} text={errors.name} />
            </div>

            <div className="grid gap-1.5">
              <p id={`${id}-platform`} className="text-sm font-medium">
                {td.platform}
              </p>
              <div
                ref={platforms}
                role="radiogroup"
                aria-labelledby={`${id}-platform`}
                aria-describedby={describedBy(null, 'platform')}
                className="flex flex-wrap gap-2"
              >
                {PLATFORMS.map((p) => (
                  <label
                    key={p}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium transition-colors hover:bg-accent has-checked:border-primary has-checked:bg-selection"
                  >
                    <input
                      type="radio"
                      name={`${id}-platform`}
                      value={p}
                      checked={platform === p}
                      className="size-4 accent-primary"
                      onChange={() => {
                        setPlatform(p)
                        clear('platform')
                      }}
                    />
                    <span
                      aria-hidden="true"
                      data-swatch={p}
                      className="size-3.5 rounded-sm ring-1 ring-border"
                      style={{ backgroundColor: `var(--platform-${p})` }}
                    />
                    {t.platforms[p]}
                  </label>
                ))}
              </div>
              <FieldError id={`${id}-platform-error`} text={errors.platform} />
            </div>

            <div
              role="group"
              aria-labelledby={`${id}-cover`}
              aria-describedby={describedBy(`${id}-cover-status ${id}-cover-help`, 'cover')}
              className="grid gap-1.5"
            >
              <p id={`${id}-cover`} className="text-sm font-medium">
                {td.cover}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button ref={chooseButton} variant="secondary" onClick={() => void chooseImage()}>
                  <ImagePlus aria-hidden="true" />
                  {td.chooseImage}
                </Button>
                <Button variant="secondary" disabled={!canRemove} onClick={removeImage}>
                  <Trash2 aria-hidden="true" />
                  {td.removeCover}
                </Button>
              </div>
              {/* A polite live region: choosing or removing an image is announced. */}
              <p id={`${id}-cover-status`} role="status" className="text-xs wrap-anywhere">
                {coverStatus}
              </p>
              <p id={`${id}-cover-help`} className="help">
                {td.coverHelp(COVER_MAX_MIB)}
              </p>
              <FieldError id={`${id}-cover-error`} text={errors.cover} />
            </div>
          </div>

          <Preview
            name={name.trim()}
            platform={platform}
            slot={slot}
            chosenUrl={chosen?.url ?? null}
            onChosenError={imageNotDrawn}
            file={request.mode === 'edit' ? request.file : null}
            appid={card !== null && 'appid' in card ? card.appid : null}
            removeCover={removeCover}
            caption={td.inGames}
            platformName={platform === null ? null : t.platforms[platform]}
          />
        </div>

        <FieldError id={`${id}-general-error`} text={errors.general} />

        <DialogFooter>
          {request.mode === 'edit' && (
            // On its own at the start of the line, away from «Guardar»: an imprecise pointer does not go from one to the other.
            <Button variant="secondary" className="mr-auto" aria-disabled={pending || undefined} onClick={() => !sending.current && setAsking(true)}>
              <Trash2 aria-hidden="true" />
              {td.delete}
            </Button>
          )}
          <DialogClose asChild>
            <Button variant="secondary" aria-disabled={pending || undefined}>
              {td.cancel}
            </Button>
          </DialogClose>
          {/* `aria-disabled` and not `disabled` while it is being sent: a disabled button loses the focus, and an error that
              comes back would leave it nowhere. A second press or Enter is stopped in `submit`; «Cancelar», in the
              dialog's `onOpenChange`. */}
          <Button type="submit" aria-disabled={pending || undefined}>
            {primary}
          </Button>
        </DialogFooter>
      </form>

      <AlertDialog open={asking} onOpenChange={(o) => !o && setAsking(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{td.deleteTitle(request.initial.name)}</AlertDialogTitle>
            <AlertDialogDescription asChild className="text-foreground">
              <div className="grid gap-2">
                {losesChanges && <p className="font-medium">{td.deleteChanges}</p>}
                <p>{td.deleteText}</p>
                {card !== null && 'appid' in card && <p>{td.deleteGame}</p>}
                {slot !== null && <p>{td.deleteSlot(slot)}</p>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">{td.cancel}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button variant="danger" onClick={() => void remove()}>
                {td.delete}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  )
}

/** An error under a field (or under all of them), announced as it appears. */
function FieldError({ id, text }: { id: string; text: string | undefined }) {
  if (text === undefined) return null
  return (
    <p id={id} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
      {text}
    </p>
  )
}

interface PreviewProps {
  name: string
  platform: GamePlatform | null
  slot: number | null
  /** The image chosen in the dialog, if any: it wins. */
  chosenUrl: string | null
  /** The image chosen could not be drawn. */
  onChosenError: () => void
  /** The profile being edited (to show its cover as it is now), or `null` when creating or importing. */
  file: string | null
  /** Its game, if it has one: without its own cover, a game's profile shows the Steam cover. */
  appid: number | null
  removeCover: boolean
  caption: string
  platformName: string | null
}

/**
 * The card as Games will show it, only for looking (`aria-hidden`: the fields already say all of it). The cover: the image
 * chosen; if none, the profile's as it is now (unless it is being removed: then the game's Steam cover, or the file icon of a
 * profile with no game); creating or importing, the file icon.
 */
function Preview({ name, platform, slot, chosenUrl, onChosenError, file, appid, removeCover, caption, platformName }: PreviewProps) {
  let cover
  if (chosenUrl !== null) {
    cover = (
      <div className="aspect-[2/3] w-full overflow-hidden rounded-lg bg-muted">
        <img
          data-preview=""
          src={chosenUrl}
          alt=""
          draggable={false}
          className="size-full object-cover object-center"
          onError={onChosenError}
        />
      </div>
    )
  } else if (file !== null && !removeCover) {
    cover = <Cover coverKey={coverKey({ file, appid })} name={name} fallback={appid === null ? <FileIcon /> : undefined} />
  } else if (appid !== null) {
    cover = <Cover coverKey={coverKey({ file: null, appid })} name={name} />
  } else {
    cover = (
      <div className="aspect-[2/3] w-full rounded-lg bg-muted">
        <FileIcon />
      </div>
    )
  }
  return (
    <div aria-hidden="true" className="grid content-start justify-items-start gap-1.5 @min-[34rem]:justify-items-stretch">
      <p className="help">{caption}</p>
      <div className="grid w-[9.25rem] gap-2 rounded-xl p-1.5 @min-[34rem]:w-full">
        <div className="relative rounded-lg ring-1 ring-border">
          {cover}
          <CoverCorners slot={slot} platform={platform} />
        </div>
        <span className="line-clamp-3 px-0.5 text-sm leading-snug font-medium break-words">{name}</span>
        {platformName !== null && <span className="px-0.5 text-xs font-medium text-muted-foreground">{platformName}</span>}
      </div>
    </div>
  )
}

/** What a profile with no cover shows, as in Games: a file icon over the muted background. */
function FileIcon() {
  return (
    <div className="grid size-full place-items-center text-muted-foreground">
      <FileText aria-hidden="true" className="size-10" strokeWidth={1.5} />
    </div>
  )
}
