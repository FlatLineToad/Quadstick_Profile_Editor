// The «Carpeta de perfiles» section of «Importar y exportar»: the full path (so it can be copied), where
// it comes from, and the button that opens the system's folder dialog to change it. If that is not possible (it is
// fixed by `--profiles` or `CONFIGURATOR_PROFILES`, or there are unsaved changes), the button is disabled and the
// reason is written below, in view. If there is something to say about the saved choice (the settings could not
// be read, the saved path is not valid, or `--profiles` overrides it), a notice reports it in the section itself,
// where it is not lost like a notice that goes away by itself. After changing it, a note reminds that the
// profiles in the previous folder have not been moved.
import { FolderOpen, Info, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'
import { folderNoticeText } from '@/api/errors'

export function ProfilesFolder() {
  const t = useTexts()
  const folder = useAppState((e) => e.folder)
  const previous = useAppState((e) => e.previousFolder)
  const changing = useAppState((e) => e.changingFolder)
  const hasChanges = useAppState((e) => e.hasChanges)
  const change = useAppState((e) => e.changeFolder)

  const reason = folder && !folder.can_change ? t.profilesFolder.reasonLocked : hasChanges ? t.profilesFolder.reasonChanges : null

  return (
    <section aria-labelledby="profiles-folder" className="grid content-start gap-3 border-t pt-6">
      <h2 id="profiles-folder" className="text-lg font-semibold">
        {t.profilesFolder.title}
      </h2>
      <p className="text-sm">{t.profilesFolder.text}</p>
      {folder ? (
        <>
          {/* Plain text, not a field: it can be selected and copied whole, and it breaks wherever needed. */}
          <p className="rounded-md border bg-muted px-3 py-2 font-mono text-sm break-all select-text">{folder.path}</p>
          <p className="text-sm text-muted-foreground">{t.profilesFolder.origin[folder.origin]}</p>
          {folder.notice && (
            <p className="flex items-start gap-2 rounded-lg bg-pending-surface px-4 py-2.5 text-sm text-pending-text">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 wrap-anywhere">{folderNoticeText(folder.notice)}</span>
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t.profilesFolder.loading}</p>
      )}
      <Button
        className="w-fit"
        disabled={!folder || reason !== null || changing}
        aria-describedby={reason ? 'folder-reason' : undefined}
        onClick={() => void change()}
      >
        <FolderOpen aria-hidden="true" />
        {changing ? t.profilesFolder.changing : t.profilesFolder.change}
      </Button>
      {reason && (
        <p id="folder-reason" className="text-sm font-medium">
          {reason}
        </p>
      )}
      {previous && (
        <p className="flex items-start gap-2 rounded-lg bg-info-surface px-4 py-2.5 text-sm text-info-text">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="wrap-anywhere">{t.profilesFolder.stayBehind(previous)}</span>
        </p>
      )}
    </section>
  )
}
