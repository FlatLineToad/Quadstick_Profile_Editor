// «Importar y exportar» block (it goes at the end of the «Juegos» screen, it is no longer a separate screen): import a QuadStick profile (.csv or .xlsx) and see in plain
// language which rows this controller does and which it does not (and how many advanced settings it brings); export the open profile to CSV or
// Excel. The advanced settings travel INSIDE the profile, in both directions: there is no separate file.
import { useEffect, useRef } from 'react'
import { CircleAlert, FileDown, FileSpreadsheet, FileUp, Info, SlidersHorizontal, TriangleAlert } from 'lucide-react'
import { cn } from 'cn'
import type { ModeReport } from '@/api/generated/ModeReport'
import type { ReportRow } from '@/api/generated/ReportRow'
import { ModeName, ModeStateNotice } from '@/components/ModeHeader'
import { ProfilesFolder } from '@/components/ProfilesFolder'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { inputsLabel, modeIsLoaded, modeSettingLabel, outputLabel, rowReasonText } from '@/logic/labels'
import { problemText } from '@/logic/problems'
import { capitalize } from '@/logic/text'
import { useTexts } from '@/i18n/state'
import { advancedReasonsText } from '@/logic/advanced'
import { PlayStationNotice } from '@/components/PlayStationNotice'
import { allRows, hasPlayStation } from '@/logic/view'

// `min-w-0`: a card in a grid does not shrink below its content; with it, it shrinks and what does not fit wraps.
const card = 'grid min-w-0 content-start gap-3 wrap-anywhere'

export function ImportExport() {
  const t = useTexts()
  const name = useAppState((e) => e.profileName)
  const open = useAppState((e) => e.openProfile)
  const importing = useAppState((e) => e.importing)
  const runImport = useAppState((e) => e.importProfile)
  const runExport = useAppState((e) => e.exportProfile)

  return (
    // `@container` and `@min-[…rem]`, not `md:`: the columns depend on the width of the screen in `rem` (which grows with the text size),
    // not on that of the window in pixels.
    <div className="@container grid gap-6 border-t pt-6">
      <h2 className="text-2xl font-semibold">{t.importExport.title}</h2>

      <div className="grid gap-6 @min-[38rem]:grid-cols-2">
        <section aria-labelledby="import" className={card}>
          <h2 id="import" className="text-lg font-semibold">
            {t.importExport.importTitle}
          </h2>
          <p className="text-sm">{t.importExport.importText}</p>
          <p className="text-sm text-muted-foreground">
            {open && name ? t.importExport.intoOpenProfile(name) : t.importExport.intoNewProfile}
          </p>
          <Button className="w-fit" disabled={importing} onClick={() => void runImport()}>
            <FileUp aria-hidden="true" />
            {importing ? t.importExport.importing : t.importExport.choose}
          </Button>
        </section>

        <section aria-labelledby="export" className={card}>
          <h2 id="export" className="text-lg font-semibold">
            {t.importExport.exportTitle}
          </h2>
          <p className="text-sm">{t.importExport.exportText}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!open} onClick={() => void runExport('csv')}>
              <FileDown aria-hidden="true" />
              {t.importExport.exportCsv}
            </Button>
            <Button variant="secondary" disabled={!open} onClick={() => void runExport('xlsx')}>
              <FileSpreadsheet aria-hidden="true" />
              {t.importExport.exportXlsx}
            </Button>
          </div>
          {!open && <p className="text-sm font-medium">{t.importExport.exportNoProfile}</p>}
        </section>
      </div>

      <Report />

      <ProfilesFolder />
    </div>
  )
}

function Report() {
  const t = useTexts()
  const report = useAppState((e) => e.report)
  const converted = useAppState((e) => e.convertedReport)
  const view = useAppState((e) => e.view)
  const advanced = useAppState((e) => e.advancedReport)
  const goTo = useAppState((e) => e.goTo)
  const ref = useRef<HTMLElement>(null)
  // On importing, the report appears below everything: it is scrolled into view so it does not go unnoticed.
  useEffect(() => {
    if (report) ref.current?.scrollIntoView?.({ block: 'start' })
  }, [report])
  if (!report) return null

  // The summary adds up the modes the controller loads; one it ignores or misreads shows its warning instead.
  const loaded = report.modes.filter((m) => modeIsLoaded(m.state))
  const does = loaded.reduce((n, m) => n + m.supported.length, 0)
  const total = loaded.reduce((n, m) => n + m.supported.length + m.unsupported.length, 0)
  const [first, ...others] = report.modes
  return (
    <section ref={ref} aria-labelledby="report" className="grid min-w-0 gap-5 border-t pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-0.5">
          <h2 id="report" className="text-lg font-semibold">
            {t.importExport.reportTitle}
          </h2>
          {/* With no mode loaded (mode 1 misread, so all of them) a count would read «0 of 0»: the sentence points at the
              errors instead. */}
          <p className={cn((report.uses_factory_profile || loaded.length === 0) && 'font-medium')}>
            {report.uses_factory_profile
              ? t.importExport.factorySummary
              : loaded.length === 0
                ? t.importExport.misreadSummary
                : t.importExport.summary(does, total, loaded.length)}
          </p>
        </div>
        <Button variant="secondary" onClick={() => goTo('editor')}>
          <SlidersHorizontal aria-hidden="true" />
          {t.importExport.goToEditor}
        </Button>
      </div>

      {!converted && view && hasPlayStation(allRows(view)) && <PlayStationNotice />}
      {report.converted_to_xbox > 0 && (
        <p className="flex items-start gap-2 rounded-lg bg-info-surface px-4 py-2.5 text-sm text-info-text">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t.importExport.convertedOnImport(report.converted_to_xbox)}
        </p>
      )}
      {converted && (
        <p className="flex items-start gap-2 rounded-lg bg-info-surface px-4 py-2.5 text-sm text-info-text">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t.importExport.convertedNote}
        </p>
      )}

      {/* Mode 1 open, with its two lists, as the report always was; the other modes folded, their warning in view. Each
          mode is a region named by its h3, and its lists' h4 sit under it (in a folded mode, the h3 is in the summary, as
          the groups of Advanced do). */}
      {first && (
        <section aria-labelledby={`mode-${first.n}`} className="grid gap-3">
          <h3 id={`mode-${first.n}`}>
            <ModeHeading mode={first} />
          </h3>
          {/* A mode 1 that isn't for USB has no warning of its own: the controller doesn't enter it, it runs the factory
              profile, and the summary above and the channel error below already say so. */}
          {first.state.code !== 'not_usb' && <ModeStateNotice state={first.state} />}
          <ModeLists mode={first} />
        </section>
      )}
      {others.length > 0 && (
        <div className="grid gap-3">
          {others.map((m) => (
            <section key={m.n} aria-labelledby={`mode-${m.n}`}>
              <details>
                <summary className="w-fit">
                  <h3 id={`mode-${m.n}`} className="inline">
                    <ModeHeading mode={m} />
                  </h3>
                  <ModeStateNotice state={m.state} className="mt-1.5" />
                </summary>
                <ModeLists mode={m} className="mt-3" />
              </details>
            </section>
          ))}
        </div>
      )}

      {advanced && (
        <section aria-labelledby="advanced" className="grid gap-1.5">
          <h3 id="advanced" className="text-sm font-semibold">
            {t.importExport.advancedTitle}
          </h3>
          <p className="text-sm">{t.importExport.advancedRead(advanced.own)}</p>
          {advanced.invalid.length > 0 && (
            <>
              <p className="text-sm">{t.importExport.advancedDiscarded(advanced.invalid.length)}</p>
              <ul className="grid gap-0.5 text-sm">
                {advanced.invalid.map(({ key, reasons }, i) => (
                  <li key={`${key}-${i}`} className="wrap-anywhere">
                    {t.advanced.problem(key, advancedReasonsText(t, key, reasons))}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {report.problems.length > 0 && (
        <section aria-labelledby="problems" className="grid gap-2">
          <h3 id="problems" className="text-sm font-semibold">
            {t.importExport.problemsTitle}
          </h3>
          <ul className="grid gap-1.5">
            {report.problems.map((p, i) => (
              <li key={i} className="flex items-start gap-2 text-sm">
                {p.is_error ? (
                  <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                ) : (
                  <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-pending-border" />
                )}
                <span>
                  <span className="font-semibold">{p.is_error ? t.importExport.error : t.importExport.warning}</span>
                  {p.cell && <span className="text-muted-foreground">{` · ${t.importExport.cell(p.cell)}`}</span>}
                  {`: ${capitalize(problemText(t, p))}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}

/** «Mode 1 · Normal — 18 of 20»: the count only for a mode the controller loads; one it ignores or misreads says so below. */
function ModeHeading({ mode }: { mode: ModeReport }) {
  const t = useTexts()
  return (
    <>
      <span className="font-semibold">
        <ModeName n={mode.n} name={mode.name} />
      </span>
      {/* The space outside the span: an accessible name trims each element's own text, and would glue «Normal—». */}
      {modeIsLoaded(mode.state) && (
        <>
          {' '}
          <span className="text-muted-foreground">
            {`— ${t.importExport.modeCount(mode.supported.length, mode.supported.length + mode.unsupported.length)}`}
          </span>
        </>
      )}
    </>
  )
}

/** A mode's two lists: what the controller runs and what it doesn't, with the reason of each row. */
function ModeLists({ mode, className }: { mode: ModeReport; className?: string }) {
  const t = useTexts()
  return (
    <div className={cn('grid gap-5 @min-[46rem]:grid-cols-2', className)}>
      <RowList title={t.importExport.supportedTitle} rows={mode.supported} />
      <RowList title={t.importExport.unsupportedTitle} rows={mode.unsupported} />
    </div>
  )
}

/**
 * One of a mode's lists, under its `h4`. Not a region of its own: the region is the mode (with 16 modes they would be 32
 * more landmarks, and two of them with the same name, «What this controller runs (0)», in two modes).
 */
function RowList({ title, rows }: { title: string; rows: ReportRow[] }) {
  const t = useTexts()
  return (
    <div className="grid min-w-0 content-start gap-2">
      <h4 className="text-sm font-semibold">{`${title} (${rows.length})`}</h4>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.importExport.none}</p>
      ) : (
        <ul className="divide-y border-y">
          {rows.map((f) => {
            // A row that sets a preference while the mode is active has a value in column C, not a gesture.
            const setting = modeSettingLabel(f)
            return (
              <li key={f.row} className="grid gap-0.5 px-3 py-2 text-sm">
                {setting ? (
                  <span className="font-medium">{setting.text}</span>
                ) : (
                  <span>
                    <span className="font-medium">{inputsLabel(f.inputs).text}</span>
                    <span className="text-muted-foreground">{` ${t.editor.arrow} `}</span>
                    <span className="font-medium">{outputLabel(f.output).text}</span>
                  </span>
                )}
                {f.reason && <span className="block text-xs text-muted-foreground first-letter:uppercase">{rowReasonText(t, f.reason)}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
