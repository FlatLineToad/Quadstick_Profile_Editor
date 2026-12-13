// A card's cover art, by its key in the covers loader (`coverKey` in logic/covers.ts: the profile's cover for a card with a
// profile, the game's Steam cover for one without). It is requested only when the card is visible (IntersectionObserver)
// and through the loader capped at 2 requests at a time. With no cover art (none, or an image that cannot be shown):
// `fallback`, by default the initial over a neutral pattern.
// When the loader forgets the key (its cover changed: `Loader.forget`), the card asks for it again and keeps showing the
// one it had until the new one arrives, without remounting.
// The incoming image may not be vertical (Steam's capsule, header or hero when the portrait is missing):
// it is cropped to the centre (`object-cover`, `object-center`) to fill the vertical card, without distorting it.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useCoverLoader } from '@/state'
import { initialLetter } from '@/logic/text'

/** What a cover shows, and of which key and version of it: `url` is `undefined` while it has not arrived. */
interface Shown {
  key: string
  version: number
  url: string | null | undefined
}

export function Cover({ coverKey: key, name, fallback }: { coverKey: string; name: string; fallback?: ReactNode }) {
  const loader = useCoverLoader()
  const version = useSyncExternalStore(
    useCallback((changed: () => void) => loader.watch(key, changed), [loader, key]),
    () => loader.version(key),
  )
  const ref = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState<Shown>(() => ({ key, version, url: loader.inCache(key)?.value }))
  // Another cover (the card has a profile now, the slot carries another one): what the loader already has of it, or nothing.
  if (shown.key !== key) setShown({ key, version, url: loader.inCache(key)?.value })
  // It has to be asked for: it never was, or it was forgotten since (the old one stays on screen meanwhile).
  const wanted = shown.key === key && (shown.url === undefined || shown.version !== version)

  useEffect(() => {
    if (!wanted) return
    const el = ref.current
    if (!el) return
    let live = true
    const request = () => {
      loader.load(key).then(
        (url) => live && setShown({ key, version, url }),
        () => live && setShown({ key, version, url: null }),
      )
    }
    if (typeof IntersectionObserver === 'undefined') {
      request()
      return () => {
        live = false
      }
    }
    const observer = new IntersectionObserver(
      (inputs) => {
        if (inputs.some((e) => e.isIntersecting)) {
          observer.disconnect()
          request()
        }
      },
      // Asked a little before it comes into view.
      { rootMargin: '160px' }, // ds-allow-hardcode: an observer margin, not a style
    )
    observer.observe(el)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [key, version, loader, wanted])

  const url = shown.key === key ? shown.url : undefined
  return (
    <div ref={ref} className="aspect-[2/3] w-full overflow-hidden rounded-lg bg-muted">
      {url ? (
        <img
          data-cover=""
          src={url}
          alt=""
          draggable={false}
          // An image that cannot be shown is no cover: what is shown without one, never a broken image.
          onError={() => setShown((s) => (s.key === key && s.url === url ? { ...s, url: null } : s))}
          className="size-full object-cover object-center"
        />
      ) : (
        (fallback ?? (
          // The initial is part of the drawing that replaces the cover, not the button's label: it is
          // drawn (a hidden SVG) in the theme's full colour, without transparency.
          <div className="cover-hatch size-full">
            <svg viewBox="0 0 60 90" aria-hidden="true" className="size-full">
              <text x={30} y={46} textAnchor="middle" dominantBaseline="middle" fontSize={19} className="fill-muted-foreground font-display font-semibold">
                {initialLetter(name)}
              </text>
            </svg>
          </div>
        ))
      )}
    </div>
  )
}
