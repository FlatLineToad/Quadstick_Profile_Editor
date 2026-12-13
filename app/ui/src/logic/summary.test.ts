// The plain-text summary of the open profile: what the review panel copies to the clipboard.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Finding } from '@/api/generated/Finding'
import type { ModeSettingView } from '@/api/generated/ModeSettingView'
import type { ModeView } from '@/api/generated/ModeView'
import type { ProfileView } from '@/api/generated/ProfileView'
import type { RowView } from '@/api/generated/RowView'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { setLanguageForTests } from '@/i18n/state'
import { findingText } from './findings'
import { profileSummary } from './summary'

beforeEach(() => setLanguageForTests('en'))
afterEach(() => setLanguageForTests('en'))

const row = (over: Partial<RowView>): RowView => ({
  row: null,
  inputs: ['mp_left_sip'],
  output: null,
  action: null,
  note: null,
  function: 'normal',
  params: '',
  available: true,
  supported: true,
  reason: null,
  editable: true,
  ...over,
})
const mode = (n: number, name: string | null, rows: RowView[], settings: ModeSettingView[] = []): ModeView => ({
  n,
  name,
  state: { code: 'runs' },
  rows,
  settings,
})
const setting = (over: Partial<ModeSettingView>): ModeSettingView => ({
  row: 8,
  name: 'mouse_speed',
  value: '200',
  min: 0,
  max: 1000,
  reason: null,
  profile_value: 100,
  ...over,
})
const view = (modes: ModeView[], findings: Finding[] = []): ProfileView => ({ modes, findings }) as unknown as ProfileView
const finding = (severity: Finding['severity'], m: number | null): Finding => ({
  severity,
  mode: m,
  input: null,
  cell_row: null,
  code: 'mode_unreachable',
})

describe('profileSummary', () => {
  it('writes the name and the headers of two modes in order', () => {
    const v = view([
      mode(1, 'Walking', [row({ output: 'A' })]),
      mode(2, null, [row({ output: 'B' })]),
    ])
    const lines = profileSummary(en, 'Glass Tree', v).split('\n')
    expect(lines[0]).toBe('Glass Tree')
    expect(lines[1]).toBe('')
    const headers = lines.filter((l) => !l.startsWith(' ') && l.startsWith('Mode'))
    expect(headers).toEqual(['Mode 1 — Walking', 'Mode 2'])
  })

  it('writes a toggle row with its action and note in full', () => {
    const v = view([mode(1, null, [row({ output: 'A', action: 'jump', function: 'toggle', note: 'careful' })])])
    expect(profileSummary(en, 'P', v)).toContain(
      `  ${en.inputs.mp_left_sip} → ${en.outputs.A} (jump) · ${en.functions.names.toggle} — careful`,
    )
  })

  it('writes a normal row with no action or note as «gesture → output»', () => {
    const v = view([mode(1, null, [row({ output: 'A' })])])
    const lines = profileSummary(en, 'P', v).split('\n')
    expect(lines).toContain(`  ${en.inputs.mp_left_sip} → ${en.outputs.A}`)
  })

  it('leaves out the rows with no output', () => {
    const v = view([mode(1, null, [row({ output: 'A' }), row({ inputs: ['mp_left_puff'], output: null })])])
    const text = profileSummary(en, 'P', v)
    expect(text).toContain(en.inputs.mp_left_sip)
    expect(text).not.toContain(en.inputs.mp_left_puff)
  })

  it('puts the findings at the end, with their severity and mode', () => {
    const f = [finding('serious', 2), finding('warning', null)]
    const v = view([mode(1, null, [row({ output: 'A' })])], f)
    const lines = profileSummary(en, 'P', v).split('\n')
    const at = lines.indexOf('Review: 1 serious, 1 warning')
    expect(at).toBeGreaterThan(lines.indexOf('Mode 1'))
    expect(lines.slice(at + 1)).toEqual([
      `  [serious] Mode 2: ${findingText(en, f[0]).what}`,
      `  [warning] ${findingText(en, f[1]).what}`,
    ])
  })

  it('keeps each row on one line when an imported name or note has line breaks', () => {
    const v = view([mode(1, 'Walk\nand  run', [row({ output: 'A', note: 'first\r\nsecond\tthird' })])])
    const lines = profileSummary(en, 'Glass\nTree', v).split('\n')
    expect(lines[0]).toBe('Glass Tree')
    expect(lines).toContain('Mode 1 — Walk and run')
    expect(lines).toContain(`  ${en.inputs.mp_left_sip} → ${en.outputs.A} — first second third`)
  })

  it('writes the preferences a mode changes after its rows', () => {
    const v = view([mode(1, null, [row({ output: 'A' })], [setting({}), setting({ row: 9, name: 'joystick_D_Pad_inner', value: '30' })])])
    const lines = profileSummary(en, 'P', v).split('\n')
    const speed = `  ${en.modeSettingRow(en.sensitivity.prefs.mouse_speed.name, '200')}`
    const inner = `  ${en.modeSettingRow(en.sensitivity.prefs.joystick_D_Pad_inner.name, '30')}`
    expect(lines.slice(lines.indexOf('Mode 1'))).toEqual(['Mode 1', `  ${en.inputs.mp_left_sip} → ${en.outputs.A}`, speed, inner])
  })

  it('writes a setting once even if the rows still carry it', () => {
    // A mock-up profile that has not moved its setting rows out of `rows` yet.
    const v = view([mode(1, null, [row({ inputs: ['200'], output: 'mouse_speed', editable: false })], [setting({})])])
    const speed = `  ${en.modeSettingRow(en.sensitivity.prefs.mouse_speed.name, '200')}`
    expect(profileSummary(en, 'P', v).split('\n').filter((l) => l === speed)).toHaveLength(1)
  })

  it('has no review section with no findings', () => {
    expect(profileSummary(en, 'P', view([mode(1, null, [row({ output: 'A' })])]))).not.toContain(en.review.title)
  })

  it('comes out in Spanish when the language is Spanish', () => {
    setLanguageForTests('es')
    const v = view([mode(1, 'Andar', [row({ output: 'A', function: 'toggle' })])], [finding('serious', 1)])
    const text = profileSummary(es, 'P', v)
    expect(text).toContain(`${es.editor.mode(1)} — Andar`)
    expect(text).toContain(`${es.inputs.mp_left_sip} → ${es.outputs.A} · ${es.functions.names.toggle}`)
    expect(text).toContain('Revisión: 1 grave')
    expect(text).toContain(`[grave] ${es.review.inMode(1)}: ${findingText(es, finding('serious', 1)).what}`)
    expect(text).not.toContain('Review')
  })
})
