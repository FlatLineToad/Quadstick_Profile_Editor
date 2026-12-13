// The interface language selector (translations plan §3.3, D-6): under the app's name in the sidebar, on every screen,
// so someone who opened the app in a language they do not read finds it without reading the menu.
//
// - A native `<select>`: keyboard, switch access and screen readers know how to use it.
// - Its accessible name is the same in every language («Language · Idioma»). Each option is a three-letter label
//   («ENG», «SPA») with its `lang`. There is no «System» option: the language the system uses is the one chosen at
//   start-up, and picking one here saves it for next time.
// - Changing it repaints the whole window at once, without remounting: the focus stays here, as do unsaved changes and
//   open dialogs. A polite live region says it in the new language.
// - With the sidebar folded (narrow window or large text) the label is centred without the arrow.
// - At least 24 px high (WCAG 2.5.8): with the `text-xs` label alone it measured 22.
import { useState } from 'react'
import { useLanguage, useTexts } from '@/i18n/state'
import { isLanguageCode, LANGUAGES, language } from '@/i18n/languages'
import { useAppState } from '@/state'

export function LanguageSelector() {
  const t = useTexts()
  const active = useLanguage()
  const chooseLanguage = useAppState((e) => e.chooseLanguage)
  // The live region speaks only after a change (not on start-up), and in the language just chosen.
  const [changed, setChanged] = useState(false)
  const ts = t.app.languageSelector

  return (
    <div className="mt-0.5 flex min-w-0 items-center text-xs text-muted-foreground @max-[44rem]/app:mt-0 @max-[44rem]/app:justify-center">
      <select
        aria-label={ts.label}
        value={active}
        onChange={(ev) => {
          const v = ev.target.value
          if (isLanguageCode(v)) void chooseLanguage(v)
          setChanged(true)
        }}
        className="min-h-6 min-w-0 max-w-full cursor-pointer rounded-sm bg-transparent py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground @max-[44rem]/app:appearance-none @max-[44rem]/app:text-center [&>option]:text-foreground"
      >
        {LANGUAGES.map((i) => (
          <option key={i.code} value={i.code} lang={i.bcp47}>
            {i.short}
          </option>
        ))}
      </select>
      <span className="sr-only" aria-live="polite">
        {changed ? ts.changed(language(active).endonym) : ''}
      </span>
    </div>
  )
}
