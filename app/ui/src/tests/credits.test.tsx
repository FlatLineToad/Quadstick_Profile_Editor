// «Créditos y licencias»: the app is free software, GPL-3.0-or-later (`app/LICENSE`, since 2026-12-11), and carries code of
// the Quadstick Config Manager (`vendor/qcm-config/`, MIT, © 2025 Brizly) and some two hundred other libraries, Rust and
// JavaScript, whose licenses ask for their notice in every copy, the .exe included. The sidebar opens a dialog with all of
// them: first the app's own notice and license, then the original's `LICENSE` file, read whole when the interface is built, then the attribution of the d-pad icons of «Mando» (Mustofa Bayu, Noun Project), then the controller
// firmware the .exe carries (GPL, with the notices of what it links) and then the notices of the other libraries. The
// firmware part and the notices are what `tools/third-party-notices.mjs` writes into `src/generated/`.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ThirdPartyNotices } from '@/components/CreditsDialog'
import { es } from '@/i18n/catalogs/es'
import { licenseParagraphs } from '@/logic/license-text'
import { mountApp } from './helpers'

afterEach(() => cleanup())

// With file paths: in the jsdom environment, `URL` is jsdom's and `readFileSync` does not accept it.
const HERE = dirname(fileURLToPath(import.meta.url))
const LICENSE = readFileSync(join(HERE, '..', '..', '..', 'vendor', 'qcm-config', 'LICENSE'), 'utf8')
const APP_LICENSE = readFileSync(join(HERE, '..', '..', '..', 'LICENSE'), 'utf8').replaceAll('\r\n', '\n')
const TAURI = JSON.parse(readFileSync(join(HERE, '..', '..', '..', 'src-tauri', 'tauri.conf.json'), 'utf8')) as { productName: string; version: string }
const NOTICES = JSON.parse(readFileSync(join(HERE, '..', 'generated', 'third-party-notices.json'), 'utf8')) as ThirdPartyNotices
const REPO = join(HERE, '..', '..', '..', '..')
/**
 * The repository's own license, at its root: the same GPL as `app/LICENSE`. On Windows a checkout with `core.autocrlf` may leave
 * one of the two in CRLF, so both are compared without it.
 */
const GPL = readFileSync(join(REPO, 'LICENSE'), 'utf8').replaceAll('\r\n', '\n')
/** The images `build.rs` puts into the .exe: `app/firmware/`, with a table, an A and a B per board. This copy of `app/`
 *  carries none (the controller firmware lives in the project's own repository), and then the dialog has no firmware part. */
const FIRMWARE_DIR = join(REPO, 'app', 'firmware')
const IMAGES = existsSync(FIRMWARE_DIR) ? readdirSync(FIRMWARE_DIR).filter((n) => /^quad_(pt|a|b)_[A-Za-z0-9]+\.uf2$/.test(n)) : []
const WITH_FIRMWARE = IMAGES.length > 0
const FIRMWARE_README = WITH_FIRMWARE ? readFileSync(join(REPO, 'firmware', 'README.md'), 'utf8') : ''
/** The d-pad icons of `assets/dpad/` and their number at Noun Project (`App/CREDITS.md`). */
const ICONS = { rest: '7052567', up: '7052437', right: '7052427', down: '7052094', left: '7052082' }
const ALL = NOTICES.groups.flatMap((g) => g.packages.map((p) => `${p.name}@${p.version}`))

async function openCredits() {
  const { user } = await mountApp()
  const bar = screen.getByRole('complementary', { name: es.app.name })
  await user.click(within(bar).getByRole('button', { name: es.credits.button }))
  return { user, dialog: await screen.findByRole('dialog', { name: es.credits.title }) }
}

describe('credits and licenses', () => {
  it('the app is GPL-3.0-or-later: its LICENSE is the GPL, version 3, the same text as the repository’s', () => {
    expect(APP_LICENSE).toMatch(/^\s*GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/)
    expect(APP_LICENSE).toBe(GPL)
    const cargo = readFileSync(join(HERE, '..', '..', '..', 'Cargo.toml'), 'utf8')
    expect(cargo).toMatch(/^license = "GPL-3\.0-or-later"$/m)
    expect(JSON.parse(readFileSync(join(HERE, '..', '..', 'package.json'), 'utf8')).license).toBe('GPL-3.0-or-later')
    // What the dialog shows, as the generator read it: that license, the .exe's name and version, and the file.
    expect(NOTICES.app).toEqual({ license: 'GPL-3.0-or-later', name: TAURI.productName, version: TAURI.version, text: expect.any(String) })
    expect(NOTICES.app.name).toBe(es.app.name)
    expect(licenseParagraphs(NOTICES.app.text)).toEqual(licenseParagraphs(APP_LICENSE))
  })

  it('the dialog opens with the app’s own notice and license, in English: copyright, no warranty, and the GPL whole', async () => {
    const { dialog } = await openCredits()
    // What the dialog is about, for a screen reader: the app's license.
    expect(dialog).toHaveAccessibleDescription(es.credits.app)
    // The notice is the first text in English of the dialog: the copyright, the freedom to share it under the GPL and the
    // lack of warranty, what the GPL calls the appropriate legal notices.
    const notice = dialog.querySelector('[lang="en"]')!.textContent!
    expect(notice).toContain('Copyright (C) 2026 Kermit Henson')
    expect(notice).toContain('either version 3 of the License, or (at your option) any later version')
    expect(notice).toContain('WITHOUT ANY WARRANTY')
    // The first disclosure: the license, the app with its version, and the text, paragraph by paragraph.
    const details = dialog.querySelector('details')!
    expect(details.querySelector('summary')!.textContent).toBe(`GPL-3.0-or-later${es.app.name}`)
    expect(details.textContent).toContain(`${es.app.name} ${TAURI.version}`)
    expect([...details.querySelector('[lang="en"]')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(licenseParagraphs(APP_LICENSE))
  })

  it('the copied license is the MIT one of Brizly (otherwise the test proves nothing)', () => {
    expect(LICENSE).toMatch(/^MIT License/)
    expect(LICENSE).toContain('Copyright (c) 2025 Brizly')
  })

  it('the sidebar button opens a dialog with the whole license of the Quadstick Config Manager, in English', async () => {
    const { dialog } = await openCredits()
    expect(within(dialog).getByText(es.credits.qcm)).toBeInTheDocument()
    expect(within(dialog).getByText('github.com/Bbrizly/Quadstick-Config-Manager')).toBeInTheDocument()
    // The license goes whole and in English, whatever the language of the interface: it is a legal text. It is the first
    // text in English after the app's license, a paragraph per paragraph of the file, which only loses the line breaks inside
    // each one.
    const license = [...dialog.querySelectorAll('[lang="en"]')].find((e) => e.textContent!.startsWith('MIT License'))!
    const shown = [...license.querySelectorAll('p')].map((p) => p.textContent)
    const paragraphs = LICENSE.trim().split(/\r?\n\s*\r?\n/).map((p) => p.replace(/\s+/g, ' ').trim())
    expect(shown).toEqual(paragraphs)
    // «MIT License», the copyright, the permission, its condition and the disclaimer.
    expect(paragraphs).toHaveLength(5)
    expect(shown.join(' ')).toBe(LICENSE.replace(/\s+/g, ' ').trim())
  })

  it('the d-pad icons say whose they are, with the attribution they ask for, in English, and their pages', async () => {
    const { dialog } = await openCredits()
    const section = within(dialog).getByRole('region', { name: es.credits.iconsTitle })
    expect(within(section).getByText(es.credits.icons)).toBeInTheDocument()
    expect(within(section).getByText('Created by Mustofa Bayu from Noun Project')).toHaveAttribute('lang', 'en')
    for (const id of Object.values(ICONS)) expect(within(section).getByText(`thenounproject.com/icon/gamepad-${id}/`)).toBeInTheDocument()
  })

  it('those pages are the icons the app draws: each SVG of `assets/dpad/` names its own', () => {
    for (const [file, id] of Object.entries(ICONS)) {
      expect(readFileSync(join(HERE, '..', 'assets', 'dpad', `${file}.svg`), 'utf8'), file).toContain(`Mustofa Bayu (The Noun Project, ${id})`)
    }
  })

  it('without firmware images there is no firmware part, and the dialog has no firmware section', async () => {
    if (WITH_FIRMWARE) return
    expect(NOTICES.firmware).toBeNull()
    const { dialog } = await openCredits()
    expect(within(dialog).queryByRole('region', { name: es.credits.firmwareTitle })).toBeNull()
  })

  it.skipIf(!WITH_FIRMWARE)('then the firmware the app installs: its notice, the GPL with its programs and versions, and what it links', async () => {
    const { dialog } = await openCredits()
    const firmware = NOTICES.firmware!
    const section = within(dialog).getByRole('region', { name: es.credits.firmwareTitle })
    expect(within(section).getByText(es.credits.firmware)).toBeInTheDocument()
    // The notice, in English and whole: its paragraphs, then the GPL as the first disclosure, with the programs.
    const notice = section.querySelector('[lang="en"]')!
    expect([...notice.querySelectorAll('p')].map((p) => p.textContent)).toEqual(licenseParagraphs(firmware.notice))
    const details = section.querySelectorAll('details')
    expect(details).toHaveLength(1 + firmware.groups.length)
    expect(details[0].querySelector('summary')!.textContent).toContain('GPL-3.0-or-later')
    for (const p of firmware.programs) expect(details[0].textContent).toContain(`${p.name} ${p.version}`)
    expect([...details[0].querySelector('[lang="en"]')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(licenseParagraphs(firmware.text))
    // Then how many libraries it links, and their notices.
    expect(within(section).getByText(es.credits.firmwareOthers(firmware.libraries))).toBeInTheDocument()
    firmware.groups.forEach((group, i) => {
      for (const p of group.packages) expect(details[i + 1].textContent).toContain(`${p.name} ${p.version}`)
      const text = details[i + 1].querySelector('[lang="en"]')!
      expect([...text.querySelectorAll('p')].map((p) => p.textContent)).toEqual(licenseParagraphs(group.text))
    })
  })

  it('below it, the other libraries: how many, and one disclosure per license text with who uses it', async () => {
    const { dialog } = await openCredits()
    const section = within(dialog).getByRole('region', { name: es.credits.othersTitle })
    expect(within(section).getByText(es.credits.others(NOTICES.libraries))).toBeInTheDocument()
    const details = section.querySelectorAll('details')
    expect(details).toHaveLength(NOTICES.groups.length)
    NOTICES.groups.forEach((group, i) => {
      const summary = details[i].querySelector('summary')!
      expect(summary.textContent).toContain(group.license)
      for (const p of group.packages) expect(summary.textContent).toContain(p.name)
      // Inside: every library with its version, and the text, in English and with all its words.
      for (const p of group.packages) expect(details[i].textContent).toContain(`${p.name} ${p.version}`)
      const text = details[i].querySelector('[lang="en"]')
      if (group.text) expect([...text!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(licenseParagraphs(group.text))
    })
  })

  it('the libraries that ask for it say where their source code is (MPL-2.0)', async () => {
    const { dialog } = await openCredits()
    const mpl = NOTICES.groups.filter((g) => g.license === 'MPL-2.0').flatMap((g) => g.packages)
    expect(mpl.length).toBeGreaterThan(0)
    for (const p of mpl) expect(within(dialog).getByText(es.credits.source(p.source!))).toBeInTheDocument()
  })

  it('«Cerrar» closes it and the focus goes back to the button that opened it', async () => {
    const { user } = await mountApp()
    const button = screen.getByRole('button', { name: es.credits.button })
    await user.click(button)
    const dialog = await screen.findByRole('dialog', { name: es.credits.title })
    await user.click(within(dialog).getByRole('button', { name: es.credits.close }))
    expect(screen.queryByRole('dialog', { name: es.credits.title })).not.toBeInTheDocument()
    expect(button).toHaveFocus()
  })

  it('folded to icons, the button keeps only its icon in view and its name for the screen reader', async () => {
    await mountApp()
    const button = screen.getByRole('button', { name: es.credits.button })
    expect(button.className.split(/\s+/)).toEqual(expect.arrayContaining(['whitespace-normal', 'h-auto', 'min-h-8', '@max-[44rem]/app:w-8']))
    expect(within(button).getByText(es.credits.button)).toHaveClass('@max-[44rem]/app:sr-only')
  })
})

// The file is written by the generator, but it goes in git: if someone edits it by hand or the generator goes wrong, this
// says so before an .exe carries it.
describe('the generated notices', () => {
  it('count every library once, and none twice in the same text', () => {
    expect(NOTICES.libraries).toBe(new Set(ALL).size)
    for (const g of NOTICES.groups) expect(new Set(g.packages.map((p) => `${p.name}@${p.version}`)).size).toBe(g.packages.length)
  })

  it('carry what the .exe certainly carries: Tauri, React, the WebView2 loader of Microsoft', () => {
    const names = new Set(ALL.map((p) => p.split('@').slice(0, -1).join('@')))
    for (const name of ['tauri', 'wry', 'react', 'react-dom', 'zustand', 'serialport', 'Microsoft WebView2 SDK (WebView2LoaderStatic)']) {
      expect(names, name).toContain(name)
    }
  })

  it('leave out this workspace and the original, which has its own notice above', () => {
    const names = new Set(ALL.map((p) => p.split('@').slice(0, -1).join('@')))
    for (const ours of ['configurator', 'app-core', 'games', 'link', 'profiles', 'protocol', 'simulator', 'qcm-config', 'configurator-ui']) {
      expect(names, ours).not.toContain(ours)
    }
  })

  it.skipIf(!WITH_FIRMWARE)('carry the firmware the .exe carries: under the GPL of firmware/LICENSE, with the notice of its README', () => {
    // The app carries images (otherwise there is no firmware part, and this test would prove nothing).
    expect(IMAGES.length).toBeGreaterThan(0)
    const firmware = NOTICES.firmware!
    expect(firmware.license).toBe('GPL-3.0-or-later')
    expect(firmware.text.replace(/\s+/g, ' ')).toBe(GPL.replace(/\s+/g, ' ').trim())
    expect(firmware.text).toMatch(/^GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/)
    // The notice is the README's, word for word, and says «version 3 … or any later version».
    const readme = FIRMWARE_README.replace(/\s+/g, ' ')
    expect(readme).toContain(firmware.notice.replace(/\s+/g, ' '))
    expect(firmware.notice).toMatch(/^Copyright \(C\) \d{4} /)
    expect(firmware.notice.replace(/\s+/g, ' ')).toContain('either version 3 of the License, or (at your option) any later version')
  })

  it.skipIf(!WITH_FIRMWARE)('the firmware: its loader and its firmware with their versions, and the libraries linked into it', () => {
    const firmware = NOTICES.firmware!
    expect(firmware.programs.map((p) => p.name)).toEqual(['quad_loader', 'quad_v1'])
    for (const p of firmware.programs) expect(p.version).toMatch(/^\d+\.\d+\.\d+$/)
    const linked = firmware.groups.flatMap((g) => g.packages.map((p) => p.name))
    expect(firmware.libraries).toBe(linked.length)
    for (const name of ['pico-sdk', 'TinyUSB', 'printf by Marco Paland, in pico-sdk', 'newlib']) expect(linked, name).toContain(name)
    expect(firmware.groups.find((g) => g.packages.some((p) => p.name === 'newlib'))!.text).toMatch(/^The newlib subdirectory is a collection of software/)
  })

  it('every text says its license, and only the licenses that ask for nothing may go without one', () => {
    for (const g of [...NOTICES.groups, ...(NOTICES.firmware?.groups ?? [])]) {
      expect(g.license).toMatch(/^[A-Za-z0-9.+-]+$/)
      if (!['0BSD', 'MIT-0', 'CC0-1.0', 'Unlicense'].includes(g.license)) expect(g.text.length, g.license).toBeGreaterThan(200)
    }
  })
})
