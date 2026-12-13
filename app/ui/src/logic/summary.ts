// «What this profile does»: the open profile as plain text, to paste into a message or a forum. Only the rows with an
// output, named as the gesture table names them, and the review's findings at the end. Pure, but in two languages at
// once if `t` is not the active catalog: the texts come from `t`, and the names of gestures and outputs from
// `inputsLabel`/`outputLabel`, which read the active language. The editor passes the active catalog.
import type { ProfileView } from '@/api/generated/ProfileView'
import type { Severity } from '@/api/generated/Severity'
import type { Texts } from '@/i18n/state'
import { findingText } from './findings'
import type { ControllerKind } from './game-controller'
import { inputsLabel, modeSettingLabel, outputLabel } from './labels'

const SEVERITIES: readonly Severity[] = ['serious', 'warning', 'note']

/** A name or a note from the file on one line: an imported one may carry line breaks or tabs. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The function of a row as the table names it, with its parameters if it has any; `null` for a normal one. */
function functionText(t: Texts, name: string, params: string): string | null {
  if (name === 'normal') return null
  const label = (t.functions.names as Record<string, string>)[name] ?? name
  return params === '' ? label : `${label} ${params}`
}

/** The summary of `view`, with the buttons named as on the controller `kind` the game sees (the Xbox one if not given). */
export function profileSummary(t: Texts, name: string, view: ProfileView, kind: ControllerKind = 'xbox'): string {
  const lines: string[] = [oneLine(name), '']
  for (const mode of view.modes) {
    const modeName = oneLine(mode.name ?? '')
    lines.push(modeName === '' ? t.editor.mode(mode.n) : `${t.editor.mode(mode.n)} — ${modeName}`)
    // The preferences the mode changes come apart (`mode.settings`, one per preference); a setting row still among the
    // rows (a mock-up that has not moved them) is not written twice.
    const settingNames = new Set(mode.settings.map((s) => s.name.toLowerCase()))
    for (const r of mode.rows) {
      if (r.output === null) continue
      const setting = modeSettingLabel(r)
      if (setting && settingNames.has(r.output.toLowerCase())) continue
      let line = setting ? `  ${setting.text}` : `  ${inputsLabel(r.inputs).text} → ${outputLabel(r.output, kind).text}`
      if (r.action) line += ` (${oneLine(r.action)})`
      const fn = functionText(t, r.function, r.params)
      if (fn !== null) line += ` · ${fn}`
      if (r.note) line += ` — ${oneLine(r.note)}`
      lines.push(line)
    }
    for (const s of mode.settings) {
      const setting = modeSettingLabel({ output: s.name, inputs: [s.value], reason: s.reason })
      if (setting) lines.push(`  ${setting.text}`)
    }
  }
  if (view.findings.length > 0) {
    const count = {
      serious: t.review.summarySerious,
      warning: t.review.summaryWarning,
      note: t.review.summaryNote,
    }
    const parts = SEVERITIES.map((s) => [s, view.findings.filter((f) => f.severity === s).length] as const)
      .filter(([, n]) => n > 0)
      .map(([s, n]) => count[s](n))
    lines.push('', `${t.review.title}: ${parts.join(', ')}`)
    for (const f of view.findings) {
      const where = f.mode === null ? '' : `${t.review.inMode(f.mode)}: `
      lines.push(`  [${t.review[f.severity].toLowerCase()}] ${where}${findingText(t, f, kind).what}`)
    }
  }
  return lines.join('\n')
}
