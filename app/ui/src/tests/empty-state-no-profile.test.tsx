import '@testing-library/jest-dom/vitest'
// «No open profile» was said in three ways (with three pieces of advice and two title forms) in the
// header, the Editor and Advanced. Now it is one: the same title and the same advice in the three, written once in `es.ts`.
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

afterEach(cleanup)

const TITLE = 'Ningún perfil abierto'
const TIP = 'Elige un juego, crea un perfil sin juego o importa uno.'

describe('the «no profile open» state is said only once (G-16)', () => {
  it('in es.ts it is the same title and the same advice for the header, the Editor and Advanced', () => {
    expect(es.changesBar.noProfile).toBe(TITLE)
    expect(es.editor.noProfileTitle).toBe(TITLE)
    expect(es.advanced.noProfileTitle).toBe(TITLE)
    expect(es.changesBar.noProfileText).toBe(TIP)
    expect(es.editor.noProfileText).toBe(TIP)
    expect(es.advanced.noProfile).toBe(TIP)
  })

  it('the header says it with the shared title and advice', async () => {
    const { user } = await mountApp()
    // In «Mando» and «Juegos» the bar does not show up with no open profile; in the Editor it does.
    await goTo(user, es.nav.editor)
    const header = screen.getByRole('region', { name: es.changesBar.region })
    expect(within(header).getByText(TITLE)).toBeVisible()
    expect(within(header).getByText(TIP)).toBeVisible()
  })

  it('the Editor with no profile says the same as the header, with the shared title and advice', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.editor)
    const title = await screen.findByRole('heading', { level: 2, name: TITLE })
    expect(title).toBeVisible()
    expect(screen.getAllByText(TIP).length).toBeGreaterThanOrEqual(2)
  })

  it('Advanced with no profile says the same as the header, and keeps its own note', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.advanced)
    expect(await screen.findByRole('heading', { level: 2, name: TITLE })).toBeVisible()
    expect(screen.getAllByText(TIP).length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText(es.advanced.noProfileNote)).toBeVisible()
  })
})
