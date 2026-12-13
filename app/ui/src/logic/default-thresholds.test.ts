// The thresholds the UI draws when there is no profile open must be the controller's factory ones (the QuadStick's):
// they are read here from the catalogue the app uses, so that the two copies cannot drift apart.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FACTORY_THRESHOLDS } from './prefs'

const CATALOG = resolve(__dirname, '../../../vendor/qcm-config/data/preferences.json')

describe('factory thresholds of the UI', () => {
  it('match the default values of the preferences catalog', () => {
    const prefs = JSON.parse(readFileSync(CATALOG, 'utf8')) as { name: string; default: string }[]
    const of = (n: string) => Number(prefs.find((p) => p.name === n)?.default)
    expect(FACTORY_THRESHOLDS).toEqual([of('sip_puff_threshold_soft'), of('sip_puff_threshold'), of('sip_puff_maximum')])
  })
})
