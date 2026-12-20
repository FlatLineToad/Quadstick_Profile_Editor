// «Editor» screen of the open profile: a single page, like the bench one (firmware/web/config.html).
// - Next to the title, «Datos del perfil» (its name, platform and cover), and which controller slot the profile is in (with a controller with slots). Below, where the profile stands relative to the controller (if the controller runs something else, it offers to test this one).
// - Top left, the drawing, with two views: the mouthpiece (the default) and the Xbox controller the game sees.
//   The mouthpiece: one card per part (each tube, the joystick, the lip, the IN jack and the tube combinations) with what
//   each gesture does; a click opens the part's panel. The Xbox controller: next to each button, which gesture activates
//   it; it lights up green when it is being sent. A click on a button opens its panel («Este botón lo activa: …»,
//   «Cambiar», «Quitar», «Elegir un gesto»).
// - Top right, the live pressure of each sensor with its soft and hard zones, across the full width
//   of the card, and below it the two sticks. (With less than 1400 px of space, this part goes below the controller: so the controller map takes the full width and its photo does not shrink
//   suddenly when switching to two columns.)
// - Below, the rows that cannot be changed (only if the mode has any); «Solo en este modo», the settings the mode changes
//   while it is active (only if it has any; otherwise just its «+ Añadir ajuste»); this game's sensitivity (thresholds,
//   soft gesture wait and joystick, with the controller's default value in the same block); the PlayStation notice. The
//   profile's modes are tabs: everything from the map to «Solo en este modo» is of the mode on screen, and the
//   sensitivity, which is the profile's, goes after, outside the tab's panel, and says under each preference what a mode
//   gives it. (The table of gestures per tube went on 2026-12-04: the drawings already say and change the same.)
// - Next to the name, the switch between this visual view and the «Hoja CSV» (`SheetPanel`): the profile row by row as its
//   CSV holds it, edited like a spreadsheet. With the sheet on screen go the header, its tabs, the sheet and the review;
//   the drawing, the live pressure and the sensitivity don't. The choice is remembered on this computer.
import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardCheck, Gamepad2, LayoutGrid, Pencil, Table2, TriangleAlert } from "lucide-react";
import { cn } from "cn";
import type { RowView } from "@/api/generated/RowView";
import type { ProfileView } from "@/api/generated/ProfileView";
import type { Finding } from "@/api/generated/Finding";
import { ReviewPanel } from "@/components/ReviewPanel";
import { modeFlaws } from "@/logic/findings";
import { profileSummary } from "@/logic/summary";
import { partOf } from "@/logic/device";
import { FactoryNotice } from "@/components/FactoryNotice";
import { PlayStationNotice } from "@/components/PlayStationNotice";
import { SensorBar } from "@/components/SensorBar";
import { ControllerMap } from "@/components/Gamepad";
import { useGameController } from "@/components/useGameController";
import { gameControllerTexts } from "@/logic/labels";
import { OutputDetail } from "@/components/OutputDetail";
import { DeviceMap } from "@/components/DeviceMap";
import { PartDetail } from "@/components/PartDetail";
import type { Part } from "@/logic/device";
import { BarGroup } from "@/components/BarGroup";
import { ProfileOnController } from "@/components/ProfileOnController";
import { EditorSlot } from "@/components/EditorSlot";
import { SensitivityBlock } from "@/components/Sensitivity";
import { GestureSelector } from "@/components/GestureSelector";
import { OutputSelector } from "@/components/OutputSelector";
import { Sticks } from "@/components/Sticks";
import { FixedRows } from "@/components/FixedRows";
import { ModeSettings } from "@/components/ModeSettings";
import { ModeStateNotice } from "@/components/ModeHeader";
import { ModeTabs } from "@/components/ModeTabs";
import { ModeActions } from "@/components/ModeActions";
import { Button } from "@/components/ui/button";
import { useAppState, usePlatform, useTelemetrySource, type EditorSurface } from "@/state";
import { SheetPanel } from "@/components/sheet/SheetPanel";
import { useUndoKeys } from "@/components/useUndoKeys";
import { modeStateText, TUBES } from "@/logic/labels";
import { modeOfSample, useTelemetrySelection } from "@/logic/telemetry";
import { groupPrefs } from "@/logic/prefs";
import { allRows, changedRows, hasPlayStation, modeTabId } from "@/logic/view";
import { useTexts } from "@/i18n/state";
import { inputOf } from '@/logic/labels'
import { rowsOf } from '@/logic/gesture-rows'

const card = "border-t border-border pt-4";
const PANEL_ID = "mode-panel";
const REVIEW_ID = "review-panel";

/**
 * Which drawing the editor shows: the mouthpiece unless the controller the game sees was chosen last on this computer.
 * «xbox» stands for that controller, whichever it is (the DualSense in a PS5 profile, the Switch 2 Pro in a Switch one).
 */
type Drawing = "xbox" | "mouthpiece";
const DRAWING_KEY = "editor-view";

function rememberedDrawing(): Drawing {
  try {
    return localStorage.getItem(DRAWING_KEY) === "xbox" ? "xbox" : "mouthpiece";
  } catch {
    return "mouthpiece";
  }
}

export function Editor() {
  const t = useTexts();
  const view = useAppState((e) => e.view);
  const name = useAppState((e) => e.profileName);
  const file = useAppState((e) => e.openProfile);
  const goTo = useAppState((e) => e.goTo);

  if (!view) {
    return (
      <div className="mx-auto grid max-w-5xl gap-6 px-8 py-6">
        <h1 tabIndex={-1} className="text-2xl font-semibold">
          {t.editor.title}
        </h1>
        <section
          aria-labelledby="no-profile"
          className="grid justify-items-start gap-2 border-t py-6"
        >
          <h2 id="no-profile" className="text-lg font-semibold">
            {t.editor.noProfileTitle}
          </h2>
          <p className="text-muted-foreground">{t.editor.noProfileText}</p>
          <Button className="mt-2" onClick={() => goTo("games")}>
            <LayoutGrid aria-hidden="true" />
            {t.editor.goToGames}
          </Button>
        </section>
      </div>
    );
  }

  // Another profile opens on mode 1: the panel (and the tab it remembers) is rebuilt.
  return <Panel key={file ?? name} view={view} name={name ?? ""} file={file} />;
}

function Panel({
  view,
  name,
  file,
}: {
  view: ProfileView;
  name: string;
  file: string | null;
}) {
  const t = useTexts();
  useUndoKeys();
  const base = useAppState((e) => e.base);
  const controller = useAppState((e) => e.controller);
  const assign = useAppState((e) => e.assign);
  const setOutputAt = useAppState((e) => e.setOutputAt);
  const addOutput = useAppState((e) => e.addOutput);
  const removeRow = useAppState((e) => e.removeRow);
  const surface = useAppState((e) => e.surface);
  const setSurface = useAppState((e) => e.setSurface);
  const openSheetAt = useAppState((e) => e.openSheetAt);
  const openSheetOfMode = useAppState((e) => e.openSheetOfMode);
  // The mock-up only shows the sheet: its cells and its row buttons change nothing.
  const readOnly = usePlatform().demo !== null;
  const [chosen, setChosen] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(rememberedDrawing);
  const gameController = useGameController();
  const gameControllerText = gameControllerTexts(t, gameController);
  const [part, setPart] = useState<Part | null>(null);
  const show = (to: Drawing) => {
    setDrawing(to);
    try {
      localStorage.setItem(DRAWING_KEY, to);
    } catch {
      // Not remembered: next time it opens on the mouthpiece.
    }
  };
  // The row whose output is being chosen; `adding`: the output chosen is one more of its gesture («+ Otra salida»).
  const [changing, setChanging] = useState<{ row: RowView; adding: boolean } | null>(null);
  const [choosingGesture, setChoosingGesture] = useState<string | null>(null);
  // The mode on screen: only of the interface (mode 1 on opening). If the modes shrink (discard, reload) it falls to the last one.
  const [selected, setSelected] = useState(1);
  const n = Math.min(selected, view.modes.length);
  const mode = view.modes[n - 1];
  const inController = view.on_controller.kind === "trying" || view.on_controller.kind === "saved";
  const sampleMode = useTelemetrySelection(useTelemetrySource(), modeOfSample);
  // The mode the controller runs, if it runs THIS profile; a mode beyond the profile's marks no tab.
  // A mode with no tab (0, or beyond the profile's) is no datum: the map stays lit and no tab is marked.
  const controllerMode =
    inController && sampleMode !== null && sampleMode >= 1 && sampleMode <= view.modes.length ? sampleMode : null;
  const live = controllerMode === null || controllerMode === n;
  const select = (to: number) => {
    setSelected(to);
    setChosen(null);
    setPart(null);
  };

  // The review: the counter next to the name opens and closes its panel.
  const [reviewOpen, setReviewOpen] = useState(false);
  const counter = useRef<HTMLButtonElement>(null);
  const editProfileDetails = useAppState((e) => e.editProfileDetails);
  const findings = view.findings;
  const reviewText = findings.length === 0 ? t.review.none : t.review.count(findings.length);
  const closeReview = () => {
    setReviewOpen(false);
    counter.current?.focus();
  };
  // Where the focus goes once «Ir» has painted its mode: the panel it opened, or the drawing's title.
  const focusTo = useRef<string | null>(null);
  // A render after every «Ir», also when it stays in the mode on screen with nothing else to change.
  const [, setGoes] = useState(0);
  const setFocusTo = (id: string) => {
    focusTo.current = id;
    setGoes((g) => g + 1);
  };
  // Only once, on the render right after «Ir»: a target that is not there then is forgotten, not focused on a later one.
  useEffect(() => {
    if (focusTo.current === null) return;
    const el = document.getElementById(focusTo.current);
    focusTo.current = null;
    el?.focus();
  });
  /**
   * «Ir»: to the finding's mode, and to its button (or part) if it is on a gesture, to the fixed rows if it is on one of
   * them, and otherwise to the drawing's title. A gesture with no button, seen on the Xbox controller, shows the
   * mouthpiece for this time (it is not remembered): the Xbox controller has nowhere to show it.
   */
  const goToFinding = (f: Finding) => {
    // In the sheet, a finding with a row goes to it, and one about a whole mode to that mode's sheet.
    if (surface === "sheet") {
      if (f.cell_row !== null) openSheetAt(f.cell_row);
      else if (f.mode !== null) openSheetOfMode(f.mode);
      return;
    }
    if (f.mode === null) return;
    select(f.mode);
    // The finding's own row (a gesture with several outputs has a row for each), or the gesture's first one.
    const rows = view.modes[f.mode - 1]?.rows ?? [];
    const row =
      f.input === null ? undefined
      : (f.cell_row === null ? undefined : rows.find((r) => r.row === f.cell_row)) ?? rowsOf(rows, f.input)[0];
    if (f.input !== null && drawing === "xbox" && row?.output) {
      setChosen(row.output);
      setFocusTo("output-detail");
      return;
    }
    const to = f.input === null || !row ? null : partOf(f.input);
    if (to !== null) {
      setDrawing("mouthpiece");
      setPart(to);
      setFocusTo("part-detail");
      return;
    }
    // A row the editor does not change: its list, under the drawing.
    const fixed = f.input !== null && view.modes[f.mode - 1]?.rows.some((r) => !r.editable && inputOf(r) === f.input);
    setFocusTo(fixed ? "fixed-rows" : "controller-title");
  };

  const fitted = controller?.kind === "connected" ? controller.fitted : null;
  const changed = useMemo(
    () => changedRows(mode, base?.modes[n - 1] ?? null),
    [mode, base, n],
  );
  const stateText = modeStateText(t, mode.state);
  const prefs = useMemo(() => groupPrefs(view.prefs), [view.prefs]);
  const flaws = useMemo(() => modeFlaws(view.findings), [view.findings]);

  /**
   * If what opened a picker from a button's panel («Elegir un gesto», «Cambiar») is no longer there when it closes (the choice
   * removed it), the focus goes to the panel title, which stays in view. From the table, the cell stays and receives it.
   */
  const panelFocus = () => document.getElementById("output-detail") ?? document.getElementById("part-detail");

  return (
    // The breakpoints and the width cap are in `rem` (and the query is the container's): they grow with the root text size. With normal text size
    // they are the usual ones: 87.5 rem = 1400 px (the breakpoint the owner decided on 2026-10-30), 100 rem = 1600 px.
    <div className="@container mx-auto grid max-w-[100rem] grid-cols-1 gap-6 px-5 py-4">
      <div>
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h1 tabIndex={-1} className="text-2xl font-semibold break-words">
            {name}
          </h1>
          {/* How the profile is shown: the visual view (drawings) or the CSV sheet. Two buttons, not a menu. */}
          <div role="group" aria-label={t.sheet.surface.label} className="flex gap-1 self-center">
            {(["visual", "sheet"] as const satisfies readonly EditorSurface[]).map((s) => (
              <Button
                key={s}
                size="sm"
                variant={surface === s ? "default" : "secondary"}
                aria-pressed={surface === s}
                onClick={() => setSurface(s)}
              >
                {s === "visual" ? <Gamepad2 aria-hidden="true" /> : <Table2 aria-hidden="true" />}
                {t.sheet.surface[s]}
              </Button>
            ))}
          </div>
          {/* The profile's name, platform and cover (the index, not the profile: allowed with unsaved changes). */}
          {file && (
            <Button
              variant="secondary"
              size="sm"
              className="self-center"
              onClick={() => void editProfileDetails(file)}
            >
              <Pencil aria-hidden="true" />
              {t.editor.details}
            </Button>
          )}
          {file && (
            <p className="text-xs text-muted-foreground">
              {t.editor.file(file)}
            </p>
          )}
          {file && <EditorSlot file={file} />}
          <Button
            ref={counter}
            variant="secondary"
            size="sm"
            className="self-center"
            aria-expanded={reviewOpen}
            aria-controls={reviewOpen ? REVIEW_ID : undefined}
            onClick={() => setReviewOpen((o) => !o)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && reviewOpen) {
                e.preventDefault();
                setReviewOpen(false);
              }
            }}
          >
            <ClipboardCheck aria-hidden="true" />
            {reviewText}
          </Button>
        </header>
        {/* Announced when the number changes: the same text renders the same text node, and nothing is said. Outside the
            header: a modal dialog leaves live regions visible, and would hide the counter beside it one by one. */}
        <span className="sr-only" aria-live="polite" data-review-live="">
          {reviewText}
        </span>
        {reviewOpen && (
          <ReviewPanel
            id={REVIEW_ID}
            findings={findings}
            onGoTo={goToFinding}
            onRemove={(f) => {
              if (f.mode !== null && f.input !== null && f.cell_row !== null) void removeRow(f.mode, f.cell_row, f.input);
            }}
            onClose={closeReview}
            summary={() => profileSummary(t, name, view, gameController)}
            goToRows={surface === "sheet"}
            controller={gameController}
          />
        )}
        <ProfileOnController />
        {/* If the controller stores no profile, «where the profile is» already says the same: it is not repeated. */}
        <FactoryNotice hiddenIf={view.on_controller.kind === "no_profile"} />
        {/* The open profile as it would be sent, not the controller's state: once, in view, whatever modes it has. */}
        {view.uses_factory_profile && (
          <p className="mt-2 flex items-start gap-2 rounded-lg bg-pending-surface px-4 py-2.5 text-sm font-medium text-pending-text">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="wrap-anywhere">{t.editor.factoryProfile}</span>
          </p>
        )}
      </div>

      {surface === "sheet" ? (
        <SheetPanel view={view} readOnly={readOnly} mode={n} controllerMode={controllerMode} onMode={select} />
      ) : (
      <>
      <div className="grid gap-2">
        <div className="grid gap-1.5">
          <ModeTabs
            modes={view.modes}
            selected={n}
            onSelect={select}
            controllerMode={controllerMode}
            flaws={flaws}
            panelId={PANEL_ID}
          />
          <ModeActions modes={view.modes} selected={n} onSelect={select} />
        </div>
        {stateText !== null && <ModeStateNotice state={mode.state} />}
        {!live && controllerMode !== null && (
          <p className="text-sm text-muted-foreground">
            {t.editor.modes.lightsElsewhere(controllerMode)}
          </p>
        )}
      </div>

      <div
        role="tabpanel"
        id={PANEL_ID}
        aria-labelledby={modeTabId(n)}
        className="grid grid-cols-1 gap-6"
      >
      <div className="grid grid-cols-1 items-start gap-4 @min-[87.5rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="controller-title" className={cn(card, "@container/map")}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            {/* One title for both drawings: the controller's own title and its help are the map's accessible name and
                description (`ControllerMap`), not text on screen (the owner, 2026-12-11). */}
            <h2 id="controller-title" tabIndex={-1} className="text-lg font-semibold">
              {t.deviceView.title}
            </h2>
            <div role="group" aria-label={t.deviceView.drawing} className="ml-auto flex gap-1">
              {(["mouthpiece", "xbox"] as const).map((d) => (
                <Button key={d} size="sm" variant={drawing === d ? "default" : "secondary"} aria-pressed={drawing === d} onClick={() => show(d)}>
                  {d === "xbox" ? gameControllerText.name : t.deviceView[d]}
                </Button>
              ))}
            </div>
          </div>
          {/* The panel of the chosen button or part: beside the map when the card is wide enough, below it otherwise. The
              side column is there with nothing chosen too, so the map does not change size on choosing. */}
          <div className="grid grid-cols-1 items-start gap-x-4 @min-[72rem]/map:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="min-w-0">
              {drawing === "xbox" ? (
                <ControllerMap
                  controller={gameController}
                  rows={mode.rows}
                  live={live}
                  chosen={chosen}
                  onChoose={(s) => setChosen((e) => (e === s ? null : s))}
                />
              ) : (
                <DeviceMap
                  rows={mode.rows}
                  fitted={fitted}
                  live={live}
                  chosen={part}
                  onChoose={setPart}
                />
              )}
            </div>
            {/* Beside the drawing it scrolls on its own: it ends with the room of a notice too, as `main` does (`App`). */}
            <div
              data-region="output-side"
              className="min-w-0 @min-[72rem]/map:sticky @min-[72rem]/map:top-2 @min-[72rem]/map:max-h-[calc(100vh-11rem)] @min-[72rem]/map:scroll-pb-24 @min-[72rem]/map:overflow-y-auto @min-[72rem]/map:pb-24"
            >
              {drawing === "xbox" && chosen ? (
                <OutputDetail
                  output={chosen}
                  mode={n}
                  rows={mode.rows}
                  onChooseGesture={() => setChoosingGesture(chosen)}
                  onClose={() => setChosen(null)}
                />
              ) : drawing === "mouthpiece" && part ? (
                <PartDetail
                  key={part}
                  part={part}
                  mode={n}
                  rows={mode.rows}
                  changed={changed}
                  onChange={(row) => setChanging({ row, adding: false })}
                  onAdd={(row) => setChanging({ row, adding: true })}
                  onClose={() => setPart(null)}
                />
              ) : (
                <p className="mt-2 hidden rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground @min-[72rem]/map:block">
                  {drawing === "xbox" ? t.outputDetail.empty : t.deviceView.empty}
                </p>
              )}
            </div>
          </div>
        </section>

        <section
          aria-labelledby="live-title"
          className={cn(card, "grid gap-1")}
        >
          <h2 id="live-title" className="text-lg font-semibold">
            {t.sensitivity.live}
          </h2>
          <div className="flex flex-wrap items-start justify-center gap-x-8 gap-y-3">
            <div className="min-w-[19rem] max-w-[34rem] flex-1 basis-[22rem]">
              <BarGroup>
                {TUBES.map((tube, i) => (
                  <SensorBar
                    key={tube}
                    index={i}
                    tube={t.live.barName(i + 1)}
                    fitted={fitted?.ps[i] ?? true}
                    sipThresholds={prefs.sipThresholds}
                    puffThresholds={prefs.puffThresholds}
                  />
                ))}
              </BarGroup>
            </div>
            <Sticks
              joystickFitted={fitted?.joy ?? true}
              className="shrink-0 pt-6"
            />
          </div>
        </section>
      </div>

      <FixedRows rows={mode.rows} className={card} />
      <ModeSettings key={mode.n} mode={mode} className={card} />
      </div>

      <SensitivityBlock view={view} />

      {hasPlayStation(allRows(view)) && <PlayStationNotice />}

      <OutputSelector
        row={changing?.row ?? null}
        adding={changing?.adding}
        rows={mode.rows}
        focusIfNotRestored={panelFocus}
        onClose={() => setChanging(null)}
        onChoose={(output) => {
          const c = changing;
          setChanging(null);
          if (!c) return;
          // One more output; or the row's new one; or, a gesture with no output, its first (a new row).
          const at = c.row.row;
          if (c.adding) void addOutput(n, inputOf(c.row), output);
          else if (at !== null) void setOutputAt(n, at, inputOf(c.row), output);
          else void assign(n, inputOf(c.row), output);
        }}
        onRemove={() => {
          const c = changing;
          setChanging(null);
          const at = c?.row.row ?? null;
          if (c && at !== null) void removeRow(n, at, inputOf(c.row));
        }}
      />
      <GestureSelector
        output={choosingGesture}
        rows={mode.rows}
        focusIfNotRestored={panelFocus}
        onClose={() => setChoosingGesture(null)}
        onChoose={(input) => {
          const s = choosingGesture;
          setChoosingGesture(null);
          // The gesture also activates this button: what it already did stays.
          if (!s) return;
          if (rowsOf(mode.rows, input).length > 0) void addOutput(n, input, s);
          else void assign(n, input, s);
        }}
      />
      </>
      )}
    </div>
  );
}
