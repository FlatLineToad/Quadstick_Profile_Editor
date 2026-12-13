// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { AdvancedView } from '@/api/generated/AdvancedView'
import type { GroupView } from '@/api/generated/GroupView'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { keysWithProblem, groupProblems, advancedReasonText, advancedReasonsText } from './advanced'

const view = (problems: AdvancedView['problems']): Pick<AdvancedView, 'problems'> => ({ problems })

describe('keysWithProblem', () => {
  it('takes the key from the field, not from the sentence: a reason with a colon or with another key inside does not change it', () => {
    const keys = keysWithProblem(
      view([
        { key: 'ps1.puff.soft', reasons: [{ code: 'out_of_range', value: '120', min: '0', max: '100' }] },
        { key: 'joy.dz', reasons: [{ code: 'not_a_number', text: 'ps1.fs: is not the key of this row' }] },
      ]),
    )
    expect([...keys].sort()).toEqual(['joy.dz', 'ps1.puff.soft'])
  })

  it('with no problems, no key', () => {
    expect(keysWithProblem(view([])).size).toBe(0)
  })

  it('a repeated key is not counted twice', () => {
    expect(keysWithProblem(view([{ key: 'az.n', reasons: [{ code: 'not_integer' }] }, { key: 'az.n', reasons: [{ code: 'repeated_key' }] }])).size).toBe(1)
  })
})

describe('groupProblems', () => {
  const group = { params: [{ key: 'az.n' }, { key: 'az.ms' }, { key: 'az.step' }] } as unknown as GroupView

  it('counts the parameters of the group with a row that is not valid', () => {
    expect(groupProblems(group, new Set(['az.n', 'az.step', 'joy.dz']))).toBe(2)
    expect(groupProblems(group, new Set())).toBe(0)
  })
})

describe('the reasons of an Advanced row, composed with the catalog (R4)', () => {
  // With `es`, the sentences the core wrote before R4 (taken from the Rust tests of `profiles/tests/advanced*.rs` and `core/tests/flow.rs`).
  it('each code says what it said before, with the full name and the unit of the setting', () => {
    expect(advancedReasonText(es, 'ps1.puff.soft', { code: 'out_of_range', value: '120', min: '0', max: '100' })).toBe(
      '120 % no vale para «Umbral suave del soplo del tubo izquierdo»: tiene que estar entre 0 % y 100 %',
    )
    expect(advancedReasonText(es, 'joy.dz', { code: 'not_a_number', text: 'abc' })).toBe('«abc» no es un número (en «Zona muerta»)')
    expect(advancedReasonText(es, 'az.maxdev', { code: 'ambiguous_thousands', text: '1,200', digits: '1200' })).toBe(
      '«1,200» es ambiguo en «Distancia máxima al cero guardado»: no se sabe si son mil o uno con tres decimales; escríbelo sin separadores (1200)',
    )
    expect(advancedReasonText(es, 'az.band', { code: 'not_integer' })).toBe('«Banda de lectura plana» tiene que ser un número entero')
    expect(advancedReasonText(es, 'ps1.puff.soft', { code: 'looks_like_fraction', value: '0.12', percent: '12' })).toBe(
      'parece una fracción (0,12) y no un porcentaje (12)',
    )
    expect(advancedReasonText(es, 'ps2.puff.hard', { code: 'value_saved_as', value: '12,500', saved: '12.5' })).toBe('el valor «12,500» se guarda como 12.5')
    expect(advancedReasonText(es, 'joy.dz', { code: 'value_edge_space', code_point: 0xa0, at_start: true })).toBe(
      'el valor de «Zona muerta» lleva un espacio de no separación (U+00A0) al principio, que el mando no quita y por eso no lo lee como un número; bórralo',
    )
    expect(advancedReasonText(es, 'sip_threshold', { code: 'sent_as', field: 'value', text: '40' })).toBe('el valor se manda y se guarda como «40»')
  })

  it('several go together with «; », and a key it does not know is named as it is', () => {
    expect(advancedReasonsText(es, 'joy.expo', [{ code: 'repeated_rows', count: 2 }, { code: 'name_had_spaces' }])).toBe(
      'la clave aparecía 2 veces: se queda solo la última fila; el nombre llevaba espacios de más',
    )
    expect(advancedReasonText(es, 'other.key', { code: 'not_finite' })).toBe('«other.key» tiene que ser un número')
  })

  it('in English, with its glossary', () => {
    expect(advancedReasonText(en, 'ps1.puff.soft', { code: 'out_of_range', value: '120', min: '0', max: '100' })).toBe(
      `120 % isn’t valid for “${en.advanced.fullName(en.params.soft_threshold.label, 'puff', 1)}”: it must be between 0 % and 100 %`,
    )
  })
})
