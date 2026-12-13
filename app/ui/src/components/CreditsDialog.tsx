// «Créditos y licencias», from the sidebar: whose code the app carries and under which license. Licenses are legal texts,
// not ours to translate: they go as they are, in English, in every language.
//
// · First the app's own license: it is free software, GPL-3.0-or-later since 2026-12-11 (`app/LICENSE`). Its notice (the
//   copyright, that there is no warranty and that it can be shared on the license's terms) and the license itself, which
//   the GPL asks a program with a user interface to show.
// · The library that reads, checks and writes the profiles is a copy of the Quadstick Config Manager's (`vendor/qcm-config/`,
//   MIT, © 2025 Brizly): its `LICENSE` goes first, read from the copy itself when the interface is built.
// · The d-pad icons of «Mando» (`src/assets/dpad/`, drawn by `TestBench.tsx`) are “gamepad”, by Mustofa Bayu, from Noun
//   Project: their attribution, word for word as each SVG asks for it, and the icons' own pages (`../CREDITS.md`).
// · The controller firmware the .exe carries to install it (`app/firmware/`): a separate program, under the GPL. Its
//   notice, its versions as the images say them, the GPL, and the notices of the libraries linked into it.
// · Then the other libraries inside the .exe, Rust and JavaScript, each with the text of its license (MIT, BSD, Apache…
//   ask for their notice in every copy of the program). `tools/third-party-notices.mjs` writes them and the firmware
//   part, and `npm run build` runs it before every .exe: the lists are what that .exe carries.
import { useId } from 'react'
import { ChevronRight } from 'lucide-react'
import qcmLicense from '../../../vendor/qcm-config/LICENSE?raw'
import noticesJson from '@/generated/third-party-notices.json?raw'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTexts } from '@/i18n/state'
import { licenseParagraphs } from '@/logic/license-text'

/** The app's notice, the same in every language (like the firmware's in `firmware/README.md`). Its license, name, version
 *  and text are `NOTICES.app`, read when the interface is built. */
const APP_NOTICE = `Copyright (C) 2026 Kermit Henson

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public
License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later
version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied
warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.`
/** Where the original is. Data, the same in every language. Without the scheme: the interface carries no address it
 *  could fetch (`tests/security.test.ts`), and this one is only to be read and copied. */
const QCM_URL = 'github.com/Bbrizly/Quadstick-Config-Manager'

/** The attribution the d-pad icons ask for, in every language as it is written in them. The pages are written without
 *  the scheme, like `QCM_URL`: at rest, up, right, down and left. */
const NOUN_ATTRIBUTION = 'Created by Mustofa Bayu from Noun Project'
const NOUN_ICONS = ['7052567', '7052437', '7052427', '7052094', '7052082'].map((id) => `thenounproject.com/icon/gamepad-${id}/`)

/** One license text, with the libraries (or programs) that use it; `source`, where their source code is. */
export interface NoticeGroup {
  license: string
  packages: { name: string; version: string; source?: string }[]
  text: string
}

/** The notices of the other libraries: one entry per distinct license text, with the libraries that use it. */
export interface ThirdPartyNotices {
  /** The app itself: its license (`Cargo.toml`), its name and version as the .exe says them, and the text of `app/LICENSE`. */
  app: { license: string; name: string; version: string; text: string }
  /** How many libraries, counted once each. */
  libraries: number
  groups: NoticeGroup[]
  /** The controller firmware the .exe carries, or `null` if it carries none. */
  firmware: {
    license: string
    /** Its copyright and license notice (`firmware/README.md`, «License»). */
    notice: string
    /** The programs of the images (loader A and firmware B), with the version each one says it is. */
    programs: { name: string; version: string; source?: string }[]
    /** The text of its license (`firmware/LICENSE`). */
    text: string
    /** How many libraries are linked into it, and their notices. */
    libraries: number
    groups: NoticeGroup[]
  } | null
}
const NOTICES = JSON.parse(noticesJson) as ThirdPartyNotices

/** A license text, paragraph by paragraph (`lang="en"`: a screen reader reads it with the English voice). */
function LicenseText({ text, className }: { text: string; className?: string }) {
  return (
    <div lang="en" className={className}>
      {licenseParagraphs(text).map((paragraph, i) => (
        <p key={i}>{paragraph}</p>
      ))}
    </div>
  )
}

/** One disclosure per license text: closed, it says the license and who uses it; open, the versions and the text. */
function NoticeGroups({ groups }: { groups: NoticeGroup[] }) {
  const t = useTexts()
  return (
    <ul className="grid gap-2">
      {groups.map((group, i) => (
        <li key={i}>
          <details className="group rounded-md border">
            <summary className="flex list-none items-start gap-2 rounded-md px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 transition-transform group-open:rotate-90" />
              <span className="min-w-0 break-words">
                <span className="me-2 font-semibold">{group.license}</span>
                <span className="text-muted-foreground">{[...new Set(group.packages.map((p) => p.name))].join(', ')}</span>
              </span>
            </summary>
            <div className="grid gap-3 border-t px-3 py-3 text-sm select-text">
              <ul className="grid gap-1">
                {group.packages.map((p) => (
                  <li key={`${p.name}@${p.version}`} className="break-words">
                    <span className="font-mono text-xs">{`${p.name} ${p.version}`}</span>
                    {/* MPL-2.0 asks to say where the source code is, and so does the GPL of the firmware. */}
                    {p.source && <span className="block text-xs text-muted-foreground">{t.credits.source(p.source)}</span>}
                  </li>
                ))}
              </ul>
              {group.text && <LicenseText text={group.text} className="grid gap-2 text-xs" />}
            </div>
          </details>
        </li>
      ))}
    </ul>
  )
}

export function CreditsDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const t = useTexts()
  const iconsId = useId()
  const firmwareId = useId()
  const othersId = useId()
  const firmware = NOTICES.firmware
  const app = NOTICES.app
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.credits.title}</DialogTitle>
          <DialogDescription className="text-foreground">{t.credits.app}</DialogDescription>
        </DialogHeader>
        <LicenseText text={APP_NOTICE} className="grid gap-2 rounded-md border bg-muted p-3 text-sm select-text" />
        <NoticeGroups groups={[{ license: app.license, packages: [{ name: app.name, version: app.version }], text: app.text }]} />
        <p className="text-sm">{t.credits.qcm}</p>
        {/* Plain text, not a link: the app opens nothing on the network. It can be selected and copied. */}
        <p className="font-mono text-sm break-all select-text">{QCM_URL}</p>
        <LicenseText text={qcmLicense} className="grid gap-3 rounded-md border bg-muted p-3 text-sm select-text" />
        <section aria-labelledby={iconsId} className="grid gap-3">
          <h3 id={iconsId} className="text-base font-semibold">
            {t.credits.iconsTitle}
          </h3>
          <p className="text-sm">{t.credits.icons}</p>
          <p lang="en" className="rounded-md border bg-muted p-3 text-sm select-text">
            {NOUN_ATTRIBUTION}
          </p>
          <ul className="grid gap-1 font-mono text-xs break-all select-text">
            {NOUN_ICONS.map((page) => (
              <li key={page}>{page}</li>
            ))}
          </ul>
        </section>
        {firmware && (
          <section aria-labelledby={firmwareId} className="grid gap-3">
            <h3 id={firmwareId} className="text-base font-semibold">
              {t.credits.firmwareTitle}
            </h3>
            <p className="text-sm">{t.credits.firmware}</p>
            <LicenseText text={firmware.notice} className="grid gap-2 rounded-md border bg-muted p-3 text-sm select-text" />
            <NoticeGroups groups={[{ license: firmware.license, packages: firmware.programs, text: firmware.text }]} />
            <p className="text-sm">{t.credits.firmwareOthers(firmware.libraries)}</p>
            <NoticeGroups groups={firmware.groups} />
          </section>
        )}
        <section aria-labelledby={othersId} className="grid gap-3">
          <h3 id={othersId} className="text-base font-semibold">
            {t.credits.othersTitle}
          </h3>
          <p className="text-sm">{t.credits.others(NOTICES.libraries)}</p>
          <NoticeGroups groups={NOTICES.groups} />
        </section>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">{t.credits.close}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
