// Live pressure, outside the app's general state.
//
// Telemetry arrives up to 30 times per second. If it went into the Zustand store, every sample
// would repaint everything that watches it. Here only the latest is kept, and subscribers (the pressure
// bars) receive at most one notice per frame.
//
// And it only costs something while someone is looking: with no subscribed screen no frame is requested, and the listener of the
// Tauri event is registered with the first screen that uses it and removed with the last (`listenOnDemand`):
// with a listener registered, the core evaluates a script in the WebView for every sample, even if no screen draws it.

import { useMemo, useSyncExternalStore } from 'react'
import type { Pad } from '@/api/generated/Pad'
import type { Telemetry } from '@/api/generated/Telemetry'

/**
 * How long to wait, with nobody looking, before considering the demand over (releasing the listener and forgetting the last
 * sample). Changing screen unmounts one and mounts another at the same instant: without this wait the listener would be released and
 * requested again, and the controller would flicker with no sample.
 */
export const RELEASE_DELAY_MS = 300

export interface TelemetrySource {
  publish(t: Telemetry): void
  last(): Telemetry | null
  /** Called at most once per frame. Returns the function to stop listening. */
  subscribe(fn: () => void): () => void
  /** No controller: there is no sample any more. */
  clear(): void
  /**
   * Reports whether anyone is looking at the pressure (some screen subscribed with the window visible): `true` right away, `false`
   * after [`RELEASE_DELAY_MS`] with nobody, and then the last sample is forgotten. On registering it calls once with the
   * state of that moment. Returns the function to stop reporting.
   */
  onDemandChange(fn: (hasWatcher: boolean) => void): () => void
  /** Whether the window is visible. Hidden, it does not count as demand even if screens are subscribed. */
  setVisible(visible: boolean): void
}

type RequestFrame = (fn: FrameRequestCallback) => number

const browserFrame: RequestFrame = (fn) =>
  typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : (setTimeout(() => fn(0), 16) as unknown as number)

export function createTelemetrySource(requestFrame: RequestFrame = browserFrame): TelemetrySource {
  let last: Telemetry | null = null
  let requested = false
  let visible = true
  /** The last thing told to the demand watchers. */
  let demandWarned = false
  let wait: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()
  const watchers = new Set<(hasWatcher: boolean) => void>()

  const warn = () => {
    requested = false
    for (const fn of [...listeners]) fn()
  }
  const schedule = () => {
    // With nobody subscribed there is no one to notify: requesting the frame would only make the browser (and the GPU) work for nothing.
    if (requested || listeners.size === 0) return
    requested = true
    requestFrame(warn)
  }

  const hasDemand = () => visible && listeners.size > 0
  const warnDemand = (has: boolean) => {
    if (has === demandWarned) return
    demandWarned = has
    for (const fn of [...watchers]) fn(has)
  }
  /** Check whether the demand changed: requesting it is immediate; ending it is not. */
  const evaluate = () => {
    if (hasDemand()) {
      if (wait !== null) {
        clearTimeout(wait)
        wait = null
      }
      warnDemand(true)
      return
    }
    if (!demandWarned || wait !== null) return
    wait = setTimeout(() => {
      wait = null
      if (hasDemand()) return
      last = null
      schedule()
      warnDemand(false)
    }, RELEASE_DELAY_MS)
  }

  return {
    publish(t) {
      last = t
      schedule()
    },
    last: () => last,
    subscribe(fn) {
      listeners.add(fn)
      evaluate()
      return () => {
        listeners.delete(fn)
        evaluate()
      }
    },
    clear() {
      last = null
      schedule()
    },
    onDemandChange(fn) {
      watchers.add(fn)
      fn(demandWarned)
      return () => {
        watchers.delete(fn)
      }
    },
    setVisible(v) {
      visible = v
      evaluate()
    },
  }
}

/**
 * Registers the telemetry listener (`listen`) when someone starts looking at the pressure and removes it when they stop
 * doing so. `listen` returns, like Tauri's `listen`, a promise with the function that removes it: if the demand ends
 * before it answers, it is removed on answering, so that no orphaned listener remains. A listening failure is reported
 * (`onFail`) once, and the next demand retries. Returns the function that stops it altogether.
 */
export function listenOnDemand(
  source: TelemetrySource,
  listen: () => Promise<() => void>,
  onFail: (reason: unknown) => void,
): () => void {
  let active: Promise<() => void> | null = null
  const onChange = (has: boolean) => {
    if (has) {
      if (active) return
      let thisOne: Promise<() => void>
      try {
        thisOne = listen()
      } catch (reason) {
        thisOne = Promise.reject(reason)
      }
      active = thisOne
      thisOne.catch((reason: unknown) => {
        if (active === thisOne) active = null
        onFail(reason)
      })
    } else if (active) {
      const thisOne = active
      active = null
      void thisOne.then(
        (remove) => remove(),
        () => {},
      )
    }
  }
  const leave = source.onDemandChange(onChange)
  return () => {
    leave()
    onChange(false)
  }
}

/** The latest sample, repainting the component at most once per frame. */
export function useTelemetry(source: TelemetrySource): Telemetry | null {
  return useSyncExternalStore(source.subscribe, source.last, source.last)
}

/**
 * The `getSnapshot` of `useTelemetrySelection`: computes the part of the latest sample and, if it equals the one it returned the
 * previous time, returns THAT one (the same reference), which is what `useSyncExternalStore` needs to avoid repainting.
 */
function createSnapshot<T>(
  source: TelemetrySource,
  select: (sample: Telemetry | null) => T,
  equal: (a: T, b: T) => boolean,
): () => T {
  let has = false
  let sampleView: Telemetry | null = null
  let value: T
  return () => {
    const sample = source.last()
    if (has && sample === sampleView) return value
    const updated = select(sample)
    sampleView = sample
    if (has && equal(value, updated)) return value
    has = true
    value = updated
    return updated
  }
}

/**
 * A part of the latest sample: the component only repaints when that part really changes (according to `equal`), not with
 * every sample. The sample is a new object each time, so with `useTelemetry` a component that only looks at the `pad` used to
 * repaint 30 times per second even if the controller did not move. `select` and `equal` must be stable (module-level,
 * or memoised): if they change, it is recomputed.
 */
export function useTelemetrySelection<T>(
  source: TelemetrySource,
  select: (sample: Telemetry | null) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): T {
  const snapshot = useMemo(() => createSnapshot(source, select, equal), [source, select, equal])
  return useSyncExternalStore(source.subscribe, snapshot, snapshot)
}

/** The pad of a sample (`null` with no controller). */
export const padOfSample = (sample: Telemetry | null): Pad | null => sample?.pad ?? null

/** The mode the controller says it is in (from 1); `null` with no sample. */
export const modeOfSample = (sample: Telemetry | null): number | null => sample?.mode ?? null

/** Two pads are the same if every button, trigger and axis is. */
export function padEquals(a: Pad | null, b: Pad | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.buttons === b.buttons && a.lt === b.lt && a.rt === b.rt && a.lx === b.lx && a.ly === b.ly && a.rx === b.rx && a.ry === b.ry
}
