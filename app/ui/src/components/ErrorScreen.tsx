// A whole screen for when something could not start or render.
import { CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { capitalize } from '@/logic/text'
import { useTexts } from '@/i18n/state'

export function ErrorScreen({ title, text, detail }: { title: string; text?: string; detail?: string }) {
  const t = useTexts()
  return (
    <main className="grid h-full place-items-center bg-background p-6">
      <div role="alert" className="grid max-w-lg justify-items-start gap-3">
        <CircleAlert aria-hidden="true" className="size-8 text-destructive" />
        <h1 className="text-xl font-semibold">{title}</h1>
        {text && <p>{text}</p>}
        {detail && <p className="text-sm text-muted-foreground">{t.errors.details(capitalize(detail))}</p>}
        <Button onClick={() => window.location.reload()}>{t.errors.reload}</Button>
      </div>
    </main>
  )
}
