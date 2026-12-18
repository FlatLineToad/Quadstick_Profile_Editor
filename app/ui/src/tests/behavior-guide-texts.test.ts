// The texts of the behaviour guide (the «?» next to the «Behavior» selector, and the README section generated from them):
// every function of the engine has its entry in every language, with one explanation per parameter.

import { describe, expect, it } from 'vitest'
import { LANGUAGES } from '@/i18n/languages'
import { FUNCTIONS } from '@/logic/behaviors'
import timelines from '@/data/behavior-timelines.json'

describe('the behaviour guide texts', () => {
  it.each(LANGUAGES.map((l) => [l.code, l.catalog] as const))('%s: one entry per function, with one text per parameter', (_code, catalog) => {
    const guide = catalog.functions.guide
    expect(Object.keys(guide).sort()).toEqual(FUNCTIONS.map((f) => f.name).sort())
    for (const def of FUNCTIONS) {
      const entry = guide[def.name]
      for (const key of ['what', 'when', 'example', 'drawing'] as const) expect(entry[key], `${def.name}.${key}`).not.toBe('')
      expect(entry.params, def.name).toHaveLength(def.params)
      for (const text of entry.params) expect(text, def.name).not.toBe('')
    }
  })

  it.each(LANGUAGES.map((l) => [l.code, l.catalog] as const))('%s: the text alternative of each drawing names the behaviour and says what it shows', (_code, catalog) => {
    for (const def of FUNCTIONS) {
      const name = catalog.functions.names[def.name as keyof typeof catalog.functions.names]
      const drawing = catalog.functions.guide[def.name].drawing
      const alt = catalog.functions.guideTimeline(name, drawing)
      expect(alt, def.name).toContain(name)
      expect(alt, def.name).toContain(drawing)
    }
  })

  it.each(LANGUAGES.map((l) => [l.code, l.catalog] as const))('%s: «Force off» says, in its text and in its drawing, that one more row keeps the output on', (_code, catalog) => {
    const entry = catalog.functions.guide.force_off
    expect(entry.what).toContain(catalog.functions.guideOthers)
    expect(entry.drawing).toContain(catalog.functions.guideOthers)
  })

  it.each(LANGUAGES.map((l) => [l.code, l.catalog] as const))('%s: every case of the drawings has its label', (_code, catalog) => {
    for (const fn of Object.values(timelines.behaviors))
      for (const scenario of fn.scenarios) expect(catalog.functions.guideScenarios[scenario.name], scenario.name).toBeTruthy()
  })

  it.each(LANGUAGES.map((l) => [l.code, l.catalog] as const))('%s: the value used when a box is left empty carries its unit', (_code, catalog) => {
    const unit = catalog.sensitivity.units.milliseconds ?? ''
    expect(catalog.functions.guideDefault('100', unit)).toContain(`100${unit}`)
  })
})
