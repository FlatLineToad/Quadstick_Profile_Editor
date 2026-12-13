// The sidebar: the four sections, how the controller is doing, the diagnostics report and the credits.
import { useState } from 'react'
import { FileDown, Gamepad2, Info, LayoutGrid, Settings2, SlidersHorizontal, type LucideIcon } from 'lucide-react'
import { cn } from 'cn'
import { Brand } from '@/components/Brand'
import { ShortControllerStatus } from '@/components/ControllerStatusBrief'
import { CreditsDialog } from '@/components/CreditsDialog'
import { LanguageSelector } from '@/components/LanguageSelector'
import { Button } from '@/components/ui/button'
import { useAppState, type ScreenId } from '@/state'
import { useTexts, type Texts } from '@/i18n/state'

// The label is a function of the catalog, not the text: a text read here, at module level, would stay in the language
// the app started in.
const SECTIONS: { id: ScreenId; text: (t: Texts) => string; Icon: LucideIcon }[] = [
  { id: 'games', text: (t) => t.nav.games, Icon: LayoutGrid },
  { id: 'editor', text: (t) => t.nav.editor, Icon: SlidersHorizontal },
  { id: 'advanced', text: (t) => t.nav.advanced, Icon: Settings2 },
  { id: 'controller', text: (t) => t.nav.controller, Icon: Gamepad2 },
]

export function Sidebar() {
  const t = useTexts()
  const screen = useAppState((e) => e.screen)
  const goTo = useAppState((e) => e.goTo)
  const hasChanges = useAppState((e) => e.hasChanges)
  const unsavedAdvanced = useAppState((e) => e.advanced?.saved === false)
  const diagnostics = useAppState((e) => e.diagnostics)
  const [credits, setCredits] = useState(false)

  return (
    // `overflow-y-auto`: with large text the sidebar is taller than the window; what does not fit scrolls HERE (and the focus
    // scrolls it here), not in the whole application. It never scrolls sideways: `wrap-anywhere` breaks what does not fit (the
    // name of a board with no spaces) and `overflow-x-hidden` avoids a bottom bar. The vertical bar (~16 px) takes width from the one on
    // the left: that is why what is inside adapts (the report button wraps its text, the navigation ones grow in height) instead
    // of being clipped by `overflow-x-hidden`.
    <aside aria-label={t.app.name} className="flex min-h-0 flex-col overflow-x-hidden overflow-y-auto border-r bg-sidebar wrap-anywhere">
      {/* Under the name, the language selector (D-6), on every screen. Folded, the name goes and the selector stays as
          an icon, under the logo. */}
      <div className="flex items-center gap-2.5 px-4 pt-5 pb-6 @max-[44rem]/app:flex-col @max-[44rem]/app:gap-2 @max-[44rem]/app:px-0">
        <Brand className="size-8 shrink-0" />
        <div className="min-w-0 leading-tight @max-[44rem]/app:contents">
          <p className="font-display text-[0.9375rem] font-semibold @max-[44rem]/app:hidden">{t.app.name}</p>
          <LanguageSelector />
        </div>
      </div>

      <nav aria-label={t.nav.title} className="px-2 @max-[44rem]/app:px-1">
        <ul className="grid gap-0.5">
          {SECTIONS.map(({ id, text, Icon }) => {
            const active = screen === id
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => goTo(id)}
                  className={cn(
                    'relative flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-sm transition-colors @max-[44rem]/app:justify-center @max-[44rem]/app:px-0',
                    active
                      ? 'bg-card font-semibold text-foreground shadow-xs before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-primary'
                      : 'text-foreground/85 hover:bg-accent',
                  )}
                >
                  <Icon aria-hidden="true" className={cn('size-4', active ? 'text-primary' : 'text-muted-foreground')} />
                  <span className="flex-1 @max-[44rem]/app:sr-only">{text(t)}</span>
                  {/* Unsaved changes: in «Editor» those of the profile (also those of its advanced settings), in «Avanzado» those of the advanced ones. */}
                  {((id === 'editor' && hasChanges) || (id === 'advanced' && unsavedAdvanced)) && (
                    <span
                      aria-hidden="true"
                      className="pending-stripe size-2.5 rounded-full ring-1 ring-pending-border @max-[44rem]/app:absolute @max-[44rem]/app:top-1 @max-[44rem]/app:right-1.5"
                    />
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="mt-auto grid gap-3 border-t px-4 py-4 @max-[44rem]/app:justify-items-center @max-[44rem]/app:px-1">
        {/* Collapsed, of «how the controller is doing» only the icon remains (the text stays in the DOM for the screen reader). `contents`:
            no box of its own, and if the controller has not been searched for yet (it draws nothing) it takes no row either. */}
        <div className="contents @max-[44rem]/app:[&_p>span]:sr-only @max-[44rem]/app:[&_p]:justify-center">
          <ShortControllerStatus />
        </div>
        <div className="grid gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            className="h-auto min-h-8 justify-start py-1.5 text-left whitespace-normal @max-[44rem]/app:w-8 @max-[44rem]/app:justify-center @max-[44rem]/app:px-0"
            onClick={() => void diagnostics()}
          >
            <FileDown aria-hidden="true" />
            <span className="@max-[44rem]/app:sr-only">{t.diagnostics.button}</span>
          </Button>
          <p className="text-xs leading-snug text-muted-foreground @max-[44rem]/app:sr-only">{t.diagnostics.help}</p>
        </div>
        {/* The notice of the third-party code the app carries (MIT asks for it in every copy): quieter than the report,
            and like it, folded to its icon. */}
        <Button
          variant="ghost"
          size="sm"
          className="h-auto min-h-8 justify-start py-1.5 text-left whitespace-normal @max-[44rem]/app:w-8 @max-[44rem]/app:justify-center @max-[44rem]/app:px-0"
          onClick={() => setCredits(true)}
        >
          <Info aria-hidden="true" />
          <span className="@max-[44rem]/app:sr-only">{t.credits.button}</span>
        </Button>
        <CreditsDialog open={credits} onClose={() => setCredits(false)} />
      </div>
    </aside>
  )
}
