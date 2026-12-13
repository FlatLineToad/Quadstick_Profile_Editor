// What the mock shows when the app «closes» (in the real one, Tauri closes the window).
import { Brand } from '@/components/Brand'
import { Button } from '@/components/ui/button'
import { useTexts } from '@/i18n/state'

export function WindowClosed() {
  const t = useTexts()
  return (
    <main className="grid h-full place-items-center bg-background">
      <div className="grid justify-items-center gap-3 text-center">
        <Brand className="size-10" />
        <h1 className="text-xl font-semibold">{t.demo.closedTitle}</h1>
        <p className="text-muted-foreground">{t.demo.closedText}</p>
        <Button onClick={() => window.location.reload()}>{t.demo.reopen}</Button>
      </div>
    </main>
  )
}
