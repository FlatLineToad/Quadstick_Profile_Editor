// The two sticks live, as on the bench page: the controller's own joystick (with its four
// directions; the one being pushed lights up) and the Xbox controller's right stick, which the
// sensors move. They go below the pressure bars, side by side and centred, at a fixed size; if
// the two do not fit in one row, the second drops down.
import type { ReactNode } from "react";
import { cn } from "cn";
import { useTelemetrySource } from "@/state";
import { useTelemetry } from "@/logic/telemetry";
import { useTexts } from "@/i18n/state";

/** From where a joystick direction counts in the drawing (fraction of the travel). */
const DIRECTION_THRESHOLD = 0.5;
const L = 50; // half the side of the square
const C = 60; // centre

const ARROWS = [
  { d: "up", x: 0, y: -1, arrow: "↑" },
  { d: "down", x: 0, y: 1, arrow: "↓" },
  { d: "left", x: -1, y: 0, arrow: "←" },
  { d: "right", x: 1, y: 0, arrow: "→" },
] as const;

function Frame({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 120 120"
      aria-hidden="true"
      className="h-auto w-[180px] shrink-0"
    >
      <rect
        x={C - L}
        y={C - L}
        width={2 * L}
        height={2 * L}
        rx={4}
        className="fill-card stroke-border"
        strokeWidth={1}
      />
      <line
        x1={C - L}
        y1={C}
        x2={C + L}
        y2={C}
        className="stroke-border"
        strokeWidth={1}
      />
      <line
        x1={C}
        y1={C - L}
        x2={C}
        y2={C + L}
        className="stroke-border"
        strokeWidth={1}
      />
      <circle
        cx={C}
        cy={C}
        r={L * 0.7}
        className="fill-none stroke-border"
        strokeWidth={1}
      />
      {children}
    </svg>
  );
}

function Point({ x, y }: { x: number; y: number }) {
  const vx = Math.max(-1, Math.min(1, x));
  const vy = Math.max(-1, Math.min(1, y));
  const moving = Math.hypot(vx, vy) > 0.05;
  return (
    <circle
      cx={C + vx * L}
      cy={C - vy * L}
      r={5}
      className={moving ? "fill-active" : "fill-foreground"}
    />
  );
}

export function Sticks({
  joystickFitted,
  className,
}: {
  joystickFitted: boolean;
  className?: string;
}) {
  const t = useTexts();
  const sample = useTelemetry(useTelemetrySource());
  const [jx, jy] = joystickFitted && sample ? sample.joy : [0, 0];
  const rx = sample ? sample.pad.rx / 32767 : 0;
  const ry = sample ? sample.pad.ry / 32767 : 0;
  const active = (x: number, y: number) =>
    x !== 0 ? jx * x >= DIRECTION_THRESHOLD : -jy * y >= DIRECTION_THRESHOLD;

  return (
    <div
      className={cn(
        "flex flex-wrap justify-center gap-x-6 gap-y-3",
        className ?? "mt-2",
      )}
    >
      <figure className="grid max-w-56 justify-items-center gap-1">
        <figcaption className="text-center text-xs text-muted-foreground">
          {t.live.joystick}
        </figcaption>
        <Frame>
          {ARROWS.map((f) => {
            const on = sample !== null && active(f.x, f.y);
            return (
              <g key={f.d}>
                <circle
                  cx={C + f.x * L * 0.86}
                  cy={C + f.y * L * 0.86}
                  r={8}
                  className={cn(
                    on
                      ? "fill-active stroke-active"
                      : "fill-card stroke-muted-foreground",
                  )}
                  strokeWidth={on ? 2.5 : 1}
                />
                <text
                  x={C + f.x * L * 0.86}
                  y={C + f.y * L * 0.86 + 0.5}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={10}
                  className={
                    on ? "fill-active-text font-bold" : "fill-muted-foreground"
                  }
                >
                  {f.arrow}
                </text>
              </g>
            );
          })}
          <Point x={jx} y={jy} />
        </Frame>
      </figure>
      <figure className="grid max-w-56 justify-items-center gap-1">
        <figcaption className="text-center text-xs text-muted-foreground">
          {t.live.rightStick}
        </figcaption>
        <Frame>
          <Point x={rx} y={ry} />
        </Frame>
      </figure>
    </div>
  );
}
