// The system text size relative to the usual 16 px (the root font size divided by 16): 1 is the normal one, 1.5 is
// «text at 150 %». The controller map measures in screen pixels and needs to know it so that its text, heights and
// columns grow with it. It is looked at again when the window is resized (zoom also changes it) and when returning to it.
import { useEffect, useState } from 'react'

/** The root font size divided by 16 px; 1 if it cannot be read (in the tests, without a stylesheet). */
export function readTextScale(): number {
  const px = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(px) && px > 0 ? px / 16 : 1
}

export function useTextScale(): number {
  const [scale, setScale] = useState(readTextScale)
  useEffect(() => {
    const reread = () => setScale(readTextScale())
    reread()
    window.addEventListener('resize', reread)
    window.addEventListener('focus', reread)
    return () => {
      window.removeEventListener('resize', reread)
      window.removeEventListener('focus', reread)
    }
  }, [])
  return scale
}
