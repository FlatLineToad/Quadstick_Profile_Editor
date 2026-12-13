// «Banco de pruebas»: to check at a glance that tubes, lip, buttons and joystick respond.
// On the left, what the controller has mounted; in the middle, the mouthpiece with a circle that lights up at
// the hole of the tube being sipped or puffed; on the right, the joystick's range with its
// live position. Everything lights up in the same colour (`active`); the state is also written out, so that
// it does not depend on colour alone.
import { Check, Minus } from "lucide-react";
import { cn } from "cn";
import type { ControllerState } from "@/api/generated/ControllerState";
import mouthpiece from "@/assets/mouthpiece.png";
import { useAppState, useTelemetrySource } from "@/state";
import { SwitchGesture } from "@/components/SwitchGesture";
import { SlotChip } from "@/components/SlotChip";
import { SLOT_COLOR } from "@/logic/slots";
import dpadRest from "@/assets/dpad/rest.svg";
import dpadUp from "@/assets/dpad/up.svg";
import dpadDown from "@/assets/dpad/down.svg";
import leftDpad from "@/assets/dpad/left.svg";
import rightDpad from "@/assets/dpad/right.svg";
import { TUBES } from "@/logic/labels";
import type { JoystickSettings } from "@/logic/joystick";
import { useTelemetry } from "@/logic/telemetry";
import { useTexts, type Texts } from "@/i18n/state";

type Connected = Extract<ControllerState, { kind: "connected" }>;

/** From what lip position (0 to 1) it counts as activated. */
const LIP_THRESHOLD = 0.5;

/** Where each tube's hole is in the mouthpiece image, in % of its width and height. */
const HOLES = [
  { x: 12.9, y: 63.4 },
  { x: 20.6, y: 77.5 },
  { x: 39.0, y: 84.5 },
  { x: 52.8, y: 88.8 },
] as const;

interface Part {
  name: string;
  detail: string | null;
  fitted: boolean;
  active: boolean;
  state: string | null;
}

/** The joystick's full travel, in the same unit: the reading goes from 0 to 1 and the centre is at 0.5. */
const FULL_TRAVEL = 50;

export function TestBench({
  connected,
  joystick,
}: {
  connected: Connected | null;
  joystick: JoystickSettings;
}) {
  const t = useTexts();
  const sample = useTelemetry(useTelemetrySource());
  const live = connected !== null && sample !== null;

  const tubes = TUBES.map((tube, i) => {
    const fitted = connected?.fitted.ps[i] ?? false;
    const level = live && fitted ? sample.lvl[i] : 0;
    return {
      name: t.editor.groups[tube],
      detail: t.controller.sensor(i + 1),
      fitted,
      level,
    };
  });
  const lipFitted = connected?.fitted.lip ?? false;
  const lipActive = live && lipFitted && sample.lip >= LIP_THRESHOLD;
  const joyFitted = connected?.fitted.joy ?? false;
  // The jacks: absent from a firmware that does not send them (then the switches show no signal) and on the rev04b.
  const jacks = live ? sample.jacks : undefined;
  const lipUnplugged = lipFitted && jacks?.lip === 2;
  const inFitted = connected?.fitted.in ?? false;

  const parts: Part[] = [
    ...tubes.map((p) => ({
      ...p,
      active: p.level !== 0,
      state: tubeState(p.level, t),
    })),
    {
      name: t.editor.groups.lip,
      detail: null,
      fitted: lipFitted,
      active: lipActive,
      state: lipActive
        ? t.controller.testBench.pressed
        : lipUnplugged
          ? t.controller.testBench.lipUnplugged
          : null,
    },
    // The two switches of the IN jack: digital_in_1 on the tip, digital_in_2 on the ring.
    ...[1, 2].map((n) => {
      const active = jacks !== undefined && (jacks.din & n) !== 0;
      return {
        name: t.controller.testBench.externalSwitch(n),
        detail: inFitted ? t.controller.testBench.inJackContact(n) : null,
        fitted: inFitted,
        active,
        state: !inFitted
          ? null
          : jacks === undefined
            ? t.controller.testBench.noSignal
            : active
              ? t.controller.testBench.pressed
              : jacks.in === 2
                ? t.controller.testBench.unplugged
                : n === 2 && jacks.mono
                  ? t.controller.testBench.monoPlug
                  : null,
      };
    }),
    {
      name: t.editor.groups.joystick,
      detail: null,
      fitted: joyFitted,
      active: false,
      state: null,
    },
  ];

  return (
    <div className="grid content-start gap-6 @min-[48rem]:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_minmax(0,1fr)]">
      {connected ? (
        <ul className="grid content-start gap-2 grid-cols-1 @min-[22rem]:grid-cols-2 @min-[48rem]:row-span-2 @min-[48rem]:grid-cols-1">
          {parts.map((p) => (
            <li
              key={p.name}
              className={cn(
                "flex items-center gap-3 border-b py-2",
                !p.fitted && "text-muted-foreground",
                p.active && "border-b-active",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full",
                  p.active
                    ? "bg-active text-active-text"
                    : p.fitted
                      ? "bg-success-surface text-success-text"
                      : "bg-track",
                )}
              >
                {p.fitted ? (
                  <Check className="size-3.5" />
                ) : (
                  <Minus className="size-3.5" />
                )}
              </span>
              <span className="grid leading-tight">
                <span className="font-medium text-foreground">{p.name}</span>
                <span className="text-xs">
                  {p.detail ? `${p.detail} · ` : ""}
                  {p.state ??
                    (p.fitted ? t.controller.mounted : t.controller.notMounted)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t.controller.noData}</p>
      )}

      <figure className="grid content-start justify-items-center gap-3">
        <div className="relative w-full max-w-72">
          <img
            src={mouthpiece}
            alt={t.controller.testBench.mouthpiece}
            className="block h-auto w-full"
          />
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="absolute inset-0 size-full"
          >
            {tubes.map((p, i) =>
              p.level !== 0 ? (
                <ellipse
                  key={i}
                  cx={HOLES[i].x}
                  cy={HOLES[i].y}
                  rx={3.4}
                  ry={4.8}
                  className="fill-active stroke-card"
                  strokeWidth={0.6}
                />
              ) : null,
            )}
          </svg>
        </div>
        <ul className="flex flex-wrap justify-center gap-x-5 gap-y-2">
          <Indicator
            text={t.controller.testBench.lip}
            active={lipActive}
            noSignal={!live || !lipFitted || lipUnplugged}
          />
          {/* The two switches of the IN jack, as in the list (jacks.din): no signal without the IN jack, from a
              firmware that does not send the jacks, or with the jack empty. */}
          {[1, 2].map((n) => (
            <Indicator
              key={n}
              text={t.controller.testBench.externalSwitch(n)}
              active={jacks !== undefined && (jacks.din & n) !== 0}
              noSignal={!inFitted || jacks === undefined || jacks.in === 2}
            />
          ))}
        </ul>
      </figure>

      <div className="grid content-start justify-items-center gap-4">
        <div className="grid w-full grid-cols-2 gap-3">
          <JoystickRange
            title={t.controller.testBench.leftStick}
            xy={live && joyFitted ? sample.joy : null}
            settings={joystick}
          />
          <JoystickRange
            title={t.controller.testBench.rightStick}
            xy={live ? [sample.pad.rx / 32767, sample.pad.ry / 32767] : null}
            settings={joystick}
          />
        </div>
        <Dpad buttons={live ? sample.pad.buttons : 0} />
      </div>

      <div className="grid content-start gap-4 @min-[30rem]:grid-cols-2 @min-[48rem]:col-span-2 @min-[48rem]:col-start-2">
        <ProfilePanel />
        <ModePanel mode={live ? sample.mode : null} />
      </div>
    </div>
  );
}

function tubeState(level: number, t: Texts): string | null {
  if (level > 0) return t.controller.testBench.puffing;
  if (level < 0) return t.controller.testBench.sipping;
  return null;
}

function Indicator({
  text,
  active,
  noSignal,
}: {
  text: string;
  active: boolean;
  noSignal: boolean;
}) {
  const t = useTexts();
  return (
    <li
      className={cn(
        "grid justify-items-center gap-1 text-xs",
        noSignal ? "text-muted-foreground" : "text-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-6 rounded-full border",
          active ? "border-active bg-active" : "border-border bg-track",
        )}
      />
      <span>{text}</span>
      <span className="sr-only">
        {active
          ? t.controller.testBench.pressed
          : noSignal
            ? t.controller.testBench.noSignal
            : ""}
      </span>
    </li>
  );
}

const C = 100; // centre of the drawing
const R_MAX = 88;

/** What part of the full travel a profile value is (in %), from 0 to 1. */
const fraction = (pct: number) =>
  Math.max(0, Math.min(1, pct / FULL_TRAVEL));

/** The joystick's three ranges (maximum, active and dead zone), with a dot that follows the joystick. */
function JoystickRange({
  title,
  xy,
  settings,
}: {
  title: string;
  /** The position from -1 to 1 (or `null` with no signal). */
  xy: readonly [number, number] | null;
  settings: JoystickSettings;
}) {
  const t = useTexts();
  const active = fraction(settings.maxDeflection);
  const dead = fraction(settings.minDeflection);
  // The telemetry brings the output (already without dead zone and with the active travel stretched to 1): this is undone
  // to draw the dot where the joystick really is. With a curve other than linear it is approximate.
  const apposition = (v: number) => {
    const m = Math.min(1, Math.abs(v));
    if (m === 0) return 0;
    const dz = active > 0 ? dead / active : 0;
    return Math.sign(v) * (dz + m * (1 - dz)) * active;
  };
  const [x, y] = xy ?? [0, 0];
  const vx = apposition(x);
  const vy = apposition(y);
  const legend = [
    {
      name: t.controller.testBench.maximumRange,
      text: t.controller.testBench.maximumRangeText,
      value: null as number | null,
      sample: (
        <circle
          cx={8}
          cy={8}
          r={6.5}
          className="fill-muted stroke-foreground"
          strokeWidth={1.5}
        />
      ),
    },
    {
      name: t.controller.testBench.activeRange,
      text: t.controller.testBench.activeRangeText,
      value: Math.round(active * 100) as number | null,
      sample: (
        <circle
          cx={8}
          cy={8}
          r={6.5}
          className="fill-none stroke-active"
          strokeWidth={1.5}
          strokeDasharray="3 2.5"
        />
      ),
    },
    {
      name: t.controller.testBench.deadZone,
      text: t.controller.testBench.deadZoneText,
      value: Math.round(dead * 100) as number | null,
      sample: (
        <circle
          cx={8}
          cy={8}
          r={6.5}
          className="fill-active/25 stroke-active"
          strokeWidth={1.5}
        />
      ),
    },
  ];
  return (
    <figure className="grid content-start justify-items-center gap-3">
      <figcaption className="text-center text-xs text-muted-foreground">
        {title}
      </figcaption>
      {/* The legend appears over the drawing on mouse hover or focus; screen readers always have it. */}
      <div
        tabIndex={0}
        className="group relative w-full max-w-56 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg
          viewBox="0 0 200 200"
          role="img"
          aria-label={t.controller.testBench.position}
          className="h-auto w-full"
        >
          <circle
            cx={C}
            cy={C}
            r={R_MAX}
            className="fill-muted stroke-foreground"
            strokeWidth={1.5}
          />
          <circle
            cx={C}
            cy={C}
            r={R_MAX * active}
            className="fill-none stroke-active"
            strokeWidth={2}
            strokeDasharray="7 5"
          />
          <g
            className="stroke-muted-foreground"
            strokeWidth={1}
            strokeDasharray="3 3"
            fill="none"
          >
            <line x1={6} y1={C} x2={194} y2={C} />
            <line x1={C} y1={6} x2={C} y2={194} />
          </g>
          <g
            className="stroke-muted-foreground"
            strokeWidth={1.2}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M11 95 L6 100 L11 105" />
            <path d="M189 95 L194 100 L189 105" />
            <path d="M95 11 L100 6 L105 11" />
            <path d="M95 189 L100 194 L105 189" />
          </g>
          <circle
            cx={C}
            cy={C}
            r={R_MAX * dead}
            className="fill-active/25 stroke-active"
            strokeWidth={2}
          />
          {xy && (
            <circle
              cx={C + vx * R_MAX}
              cy={C - vy * R_MAX}
              r={6}
              className="fill-active stroke-card"
              strokeWidth={1.5}
            />
          )}
        </svg>
        <ul className="pointer-events-none absolute left-1/2 top-1/2 hidden w-48 -translate-x-1/2 -translate-y-1/2 gap-2 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md group-hover:grid group-focus-visible:grid">
          {legend.map((l) => (
            <li
              key={l.name}
              className="grid grid-cols-[0.75rem_1fr] items-start gap-x-2"
            >
              <svg
                viewBox="0 0 16 16"
                aria-hidden="true"
                className="mt-0.5 size-3"
              >
                {l.sample}
              </svg>
              <span className="font-semibold text-foreground">
                {l.name}
                {l.value !== null &&
                  ` · ${t.controller.testBench.ofTravel(l.value)}`}
              </span>
            </li>
          ))}
        </ul>
        <ul className="sr-only">
          {legend.map((l) => (
            <li key={l.name}>
              {l.name}
              {l.value !== null && ` · ${t.controller.testBench.ofTravel(l.value)}`}
              . {l.text}
            </li>
          ))}
        </ul>
      </div>
    </figure>
  );
}

// XInput: the four bits of the d-pad in `pad.buttons`.
const DPAD_BITS = [
  { bit: 0x0001, icon: dpadUp, text: (t: Texts) => t.controller.testBench.dpadUp },
  { bit: 0x0008, icon: rightDpad, text: (t: Texts) => t.controller.testBench.dpadRight },
  { bit: 0x0002, icon: dpadDown, text: (t: Texts) => t.controller.testBench.dpadDown },
  { bit: 0x0004, icon: leftDpad, text: (t: Texts) => t.controller.testBench.dpadLeft },
] as const;

/** An SVG icon painted in the text colour (as a mask, so it follows the light or dark theme). */
function Icon({ src }: { src: string }) {
  return (
    <span
      aria-hidden="true"
      className="absolute inset-0 bg-foreground"
      style={{
        maskImage: `url("${src}")`,
        WebkitMaskImage: `url("${src}")`,
        maskSize: "contain",
        WebkitMaskSize: "contain",
        maskRepeat: "no-repeat",
        WebkitMaskRepeat: "no-repeat",
        maskPosition: "center",
        WebkitMaskPosition: "center",
      }}
    />
  );
}

/** The virtual controller's d-pad: the drawing unpressed and, on top, the key (or keys) being sent. */
function Dpad({ buttons }: { buttons: number }) {
  const t = useTexts();
  const pressed = DPAD_BITS.filter((b) => (buttons & b.bit) !== 0);
  return (
    <figure className="grid justify-items-center gap-2">
      <figcaption className="text-center text-xs text-muted-foreground">
        {t.controller.testBench.dpad}
      </figcaption>
      <div
        role="img"
        aria-label={
          pressed.length === 0
            ? t.controller.testBench.dpadAtRest
            : `${t.controller.testBench.dpad}: ${pressed.map((b) => b.text(t)).join(", ")}`
        }
        className="relative size-28 rounded-lg bg-muted"
      >
        <Icon src={dpadRest} />
        {pressed.map((b) => (
          <Icon key={b.bit} src={b.icon} />
        ))}
      </div>
    </figure>
  );
}

/** Numbered circles, one per slot or mode; the one in use is filled. Five, and up to the one in use if it is further on
 * (a profile has up to 16 modes). */
function Numbers({ active, color }: { active: number | null; color?: string }) {
  const count = Math.max(5, active ?? 0);
  return (
    <ol className="flex flex-wrap gap-3">
      {Array.from({ length: count }, (_, i) => i + 1).map((n) =>
        color !== undefined && active === n ? (
          <li key={n}>
            <SlotChip n={n} color={color} className="size-7" />
          </li>
        ) : (
          <li key={n}>
            <span
              aria-hidden="true"
              className={cn(
                "grid size-7 place-items-center rounded-full border text-xs font-semibold tabular-nums",
                active === n
                  ? "border-active bg-active text-active-text"
                  : "border-border bg-track text-muted-foreground",
              )}
            >
              {n}
            </span>
          </li>
        ),
      )}
    </ol>
  );
}

const panel = "grid content-start gap-3 border-t pt-3";

function ProfilePanel() {
  const t = useTexts();
  const active = useAppState((e) => e.activeSlot);
  const hasSlots = useAppState((e) => e.slots !== null);
  if (!hasSlots) return null;
  return (
    <section aria-label={t.controller.testBench.profile} className={panel}>
      <h3 className="text-xs font-normal text-muted-foreground">{t.controller.testBench.profile}</h3>
      <Numbers active={active} color={SLOT_COLOR} />
      {active !== null && <p className="sr-only">{t.controller.testBench.activeProfile(active)}</p>}
      <SwitchGesture compact />
    </section>
  );
}

export function ModePanel({ mode }: { mode: number | null }) {
  const t = useTexts();
  const g = t.slots.gesture;
  return (
    <section aria-label={t.controller.testBench.mode} className={panel}>
      <h3 className="text-xs font-normal text-muted-foreground">{t.controller.testBench.mode}</h3>
      <Numbers active={mode} />
      {mode !== null && <p className="sr-only">{t.controller.testBench.activeMode(mode)}</p>}
      {/* Like the profile one, but the controller does not yet change mode with a gesture: it is seen and not touched. */}
      <fieldset disabled aria-describedby="mode-gesture-pending" className="flex flex-wrap items-start gap-x-6 gap-y-3 text-muted-foreground">
        <div className="grid gap-1.5">
          <label htmlFor="mode-time" className="font-medium">{g.timeShort}</label>
          <span className="inline-flex items-center gap-2">
            <input
              type="text"
              readOnly
              value="2000"
              id="mode-time"
              className="h-9 w-20 rounded-md border bg-muted px-2 text-right tabular-nums text-muted-foreground"
            />
            <span>{g.unit}</span>
          </span>
          <span className="text-xs text-muted-foreground">{t.field.range("500", "5000", g.unit)}</span>
        </div>
        <div className="grid gap-1.5">
          <span className="font-medium">{g.direction}</span>
          {(["puff", "sip"] as const).map((d) => (
            <label key={d} className="inline-flex min-h-6 items-center gap-2">
              <input type="radio" name="gesture-mode" defaultChecked={d === "puff"} className="size-4 accent-primary" />
              {d === "puff" ? g.puff : g.sip}
            </label>
          ))}
        </div>
      </fieldset>
      <p id="mode-gesture-pending" className="help">
        {t.controller.testBench.modeGesturePending}
      </p>
    </section>
  );
}
