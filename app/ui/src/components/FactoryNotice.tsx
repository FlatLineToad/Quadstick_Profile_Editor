// «El mando está usando el perfil de fábrica»: a notice, not an error, and it covers nothing.
//
// It is stated by the controller's state (`at_factory`, the last `status`'s `factory`), not by an open profile: it looks the same
// in the editor, next to the «where the profile is» block, as on the «Mando» screen with no profile. It matters because
// with a game open the live test does not reflect what is edited: the controller is not running that profile.
//
// The live region (`status`) is always on the page, empty if there is nothing to say.
import { Info } from 'lucide-react'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

export function FactoryNotice({ hiddenIf = false }: { hiddenIf?: boolean }) {
  const t = useTexts()
  const atFactory = useAppState((e) => e.controller?.kind === 'connected' && e.controller.at_factory)
  return (
    <div role="status" data-region="factory">
      {atFactory && !hiddenIf && (
        <section
          data-status="factory"
          className="mt-2 flex items-start gap-3 rounded-lg border border-info-text/40 bg-info-surface px-4 py-2.5 text-info-text"
        >
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="grid min-w-0 gap-0.5">
            <p className="text-sm font-semibold wrap-anywhere">{t.factory.title}</p>
            <p className="text-sm wrap-anywhere">{t.factory.text}</p>
          </div>
        </section>
      )}
    </div>
  )
}
