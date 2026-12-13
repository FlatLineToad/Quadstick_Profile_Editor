// The mock's panel (only in the demo and with `?demo` in the address): change the controller's
// state to see each notice, simulate the window closing, a CSV change in Excel, a PC without
// Steam or a cut-off save. It starts collapsed in a small handle («Demo») at the end of the log's
// row, so as not to take up room; it opens upwards.
import { useState } from 'react'
import { cn } from 'cn'
import type { ControllerState } from '@/api/generated/ControllerState'
import type { SavedOption } from '@/api/platform'
import { Button } from '@/components/ui/button'
import { useAppState, usePlatform } from '@/state'
import { useTexts } from '@/i18n/state'
import type { PrefProblem } from '@/api/generated/PrefProblem'

const STATES: ControllerState['kind'][] = [
  'searching',
  'connected',
  'bench_firmware',
  'incompatible',
  'original_quadstick',
  'bootloader',
  'rescue',
  'updating',
  'error',
]
/** The mock-up's loader A (`DEMO_LOADER` in `demo.ts`) and an older one, so the app offers its update. */
const LOADER = '0.1.0'
const OLDER_LOADER = '0.0.9'
const SAVED_OPTIONS: SavedOption[] = ['other', 'other_version', 'long', 'none', 'this']

/** The clash the core would report for a controller soft sip threshold of 20 % over this game's hard one of 12 % (as data). */
const THRESHOLD_CLASH: PrefProblem = {
  code: 'not_below',
  lower: { name: 'sip_threshold_soft', value: 20, origin: 'controller' },
  upper: { name: 'sip_threshold', value: 12, origin: 'game' },
  gap: 1,
}

export function DemoPanel() {
  const t = useTexts()
  const { demo } = usePlatform()
  const controller = useAppState((e) => e.controller)
  const loadGames = useAppState((e) => e.loadGames)
  const atFactory = useAppState((e) => e.controller?.kind === 'connected' && e.controller.at_factory)
  // The connected controller's loader A: `null` = the flash layout of before it (see `DemoControl.setLoader`).
  const loader = useAppState((e) => (e.controller?.kind === 'connected' ? e.controller.loader : undefined))
  const staleCopy = useAppState((e) => e.pcCopyStale)
  // The open profile has the hard sip threshold row wrong (to see the sensitivity notice).
  const badRow = useAppState((e) => (e.view?.prefs.find((p) => p.name === 'sip_threshold')?.problems.length ?? 0) > 0)
  const hasProfile = useAppState((e) => e.view !== null)
  // What the core would say about thresholds that do not fit together and other default values on the controller (see `DemoControl`).
  const [clash, setClash] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [open, setOpen] = useState(false)
  const [steam, setSteam] = useState(() => demo?.withSteam() ?? true)
  const folder = useAppState((e) => e.folder)
  const refreshFolder = useAppState((e) => e.refreshFolder)
  // The mock-up stands in for the core: it injects the same notice the core sends for damaged settings.
  const settingsDamaged = folder?.notice?.code === 'unreadable'
  if (!demo) return null

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? 'demo-panel' : undefined}
        onClick={() => setOpen((a) => !a)}
        className="h-7 rounded-md border border-dashed border-input px-2 text-xs font-medium hover:bg-accent"
      >
        {open ? t.demo.hide : t.demo.show}
      </button>
      {open && (
        <aside
          id="demo-panel"
          aria-label={t.demo.title}
          className="absolute right-0 bottom-full z-30 mb-2 grid w-[min(36rem,80vw)] gap-2 rounded-lg border bg-popover p-3 text-xs shadow-lg"
        >
          <p className="font-semibold">{t.demo.title}</p>
          <p className="text-muted-foreground">{t.demo.notice}</p>
          <div role="group" aria-label={t.demo.status} className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-muted-foreground">{t.demo.status}</span>
            {STATES.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={controller?.kind === kind}
                onClick={() => demo.setState(kind)}
                className={cn(
                  'h-7 rounded-md border px-2 transition-colors',
                  controller?.kind === kind ? 'border-primary bg-primary font-semibold text-primary-foreground' : 'border-input bg-card hover:bg-accent',
                )}
              >
                {t.demo.statuses[kind]}
              </button>
            ))}
          </div>
          <div role="group" aria-label={t.demo.stores} className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-muted-foreground">{t.demo.stores}</span>
            {SAVED_OPTIONS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => demo.setSaved(g)}
                className="h-7 rounded-md border border-input bg-card px-2 transition-colors hover:bg-accent"
              >
                {t.demo.storesOptions[g]}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            <Button variant="secondary" size="sm" aria-pressed={atFactory} onClick={() => demo.setControllerAtFactory(!atFactory)}>
              {t.demo.atFactory}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={loader === null}
              disabled={loader === undefined}
              onClick={() => demo.setLoader(loader === null ? LOADER : null)}
            >
              {t.demo.noRescueFirmware}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={loader === OLDER_LOADER}
              disabled={loader === undefined}
              onClick={() => demo.setLoader(loader === OLDER_LOADER ? LOADER : OLDER_LOADER)}
            >
              {t.demo.olderRescueFirmware}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={staleCopy}
              onClick={() => demo.setPcCopyStale(!staleCopy)}
            >
              {t.demo.pcCopyOutOfDate}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                demo.setPcDiskFails(false)
              }}
            >
              {t.demo.fixDisk}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={badRow}
              disabled={!hasProfile}
              onClick={() => demo.setBadPrefRow('sip_threshold', badRow ? null : 'abc')}
            >
              {t.demo.badRow}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={clash}
              disabled={!hasProfile}
              onClick={() => {
                const problem = clash ? null : THRESHOLD_CLASH
                demo.setPrefProblem('sip_threshold_soft', problem)
                demo.setPrefProblem('sip_threshold', problem)
                setClash(!clash)
              }}
            >
              {t.demo.thresholdsDontFit}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={conflict}
              disabled={!hasProfile}
              onClick={() => {
                demo.setPrefsConflict(conflict ? null : [{ name: 'sip_puff_threshold', controller: 50, app: 45 }])
                setConflict(!conflict)
              }}
            >
              {t.demo.otherControllerValues}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => demo.simulateClose()}>
              {t.demo.simulateClose}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => demo.simulateExcel()}>
              {t.demo.simulateExcel}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => demo.cutSave(true)}>
              {t.demo.cutSaveArrives}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => demo.cutSave(false)}>
              {t.demo.cutSaveLost}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={!steam}
              onClick={() => {
                demo.setSteam(!steam)
                setSteam(!steam)
                void loadGames()
              }}
            >
              {steam ? t.demo.withoutSteam : t.demo.withSteam}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={folder !== null && !folder.can_change}
              onClick={() => {
                demo.setFolder(folder?.can_change === false ? 'default' : 'argument')
                void refreshFolder()
              }}
            >
              {folder?.can_change === false ? t.demo.unlockFolder : t.demo.lockFolder}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={settingsDamaged}
              onClick={() => {
                demo.setFolderNotice(settingsDamaged ? null : { code: 'unreadable', default_used: true })
                void refreshFolder()
              }}
            >
              {settingsDamaged ? t.demo.fixSettings : t.demo.damagedSettings}
            </Button>
          </div>
        </aside>
      )}
    </div>
  )
}
