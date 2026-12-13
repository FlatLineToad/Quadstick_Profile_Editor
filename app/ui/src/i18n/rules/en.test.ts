// @vitest-environment node
//
// The rules of the English catalog (`catalogs/en.ts`), as a test: plan `2026-11-11-app-traducciones.md` §6.3 and the
// «Caracteres de `en`» row of §4.3. The glossary and the rules in prose are in `catalogs/README.md`.
//
// It walks every text of the catalog (the strings and what the functions return with sample arguments) and checks:
//   1. characters: nothing that only Spanish has (ñ, accented vowels, ¿, ¡, « »);
//   2. US English: no British spelling (`centre`, `colour`, `cancelled`, `-ise`);
//   3. direct and neutral address: no «please», no «you»;
//   4. buttons start with a verb in the imperative;
//   5. sentence case in titles, buttons and labels;
//   6. typography: “ ” quotes, ’ apostrophe, … ellipsis, − minus, and a no-break space between a number and its unit;
//   7. no jargon or internal identifiers (CSV names, Advanced keys, protocol commands, reserved file names);
//   8. the glossary: the replaced words do not come back, and one concept has one name on every screen;
//   9. what is data stays as it is (identifiers are not translated);
//  10. plurals agree with the number;
//  11. the error messages say what to do.
//
// THE RULES ARE CLOSED, like the Spanish ones: an exception is listed with its reason, and an exception nobody needs
// any more fails too.
//
// WHAT THE RULES DO NOT SEE: whether a sentence is faithful to the Spanish, natural, or clear to someone using a screen
// reader. That is the review's job (§6.3: the best available model, against the glossary and screenshots).

import { describe, expect, it } from 'vitest'
import { es } from '../catalogs/es'
import { walkTexts, withoutParentheses } from '@/tests/walk-texts'
import { en } from '../catalogs/en'

const NBSP = '\u00a0'

const all: [string, string][] = []
walkTexts(en, '', all)

/** The texts that match, as «path: “text”», without repeats. */
const findings = (filter: (path: string, text: string) => boolean): string[] => [
  ...new Set(all.filter(([r, t]) => filter(withoutParentheses(r), t)).map(([r, t]) => `${withoutParentheses(r)}: “${t}”`)),
]

/** The words of a text, without the punctuation around them. */
const words = (text: string): string[] =>
  text
    .split(/[\s\u00a0]+/)
    .map((p) => p.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((p) => p !== '')

/** A value at a dotted path of the catalog (`dialogs.noController.ok`). */
const inPath = (path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), en)

describe('the walk', () => {
  it('walks the real texts (otherwise the test proves nothing)', () => {
    expect(all.length).toBeGreaterThan(1000)
  })
})

// ------------------------------------------------------------------------------------------------ 1. characters

describe('characters of `en` (§4.3)', () => {
  /** Proper names that carry a Spanish character, each with its reason. None today. */
  const PROPER_NOUNS: Record<string, string> = {}

  it('no text has ñ, accented vowels, ¿, ¡ or « »', () => {
    const allowed = Object.keys(PROPER_NOUNS)
    const without = (t: string) => allowed.reduce((s, n) => s.split(n).join(''), t)
    expect(findings((_r, t) => /[ñÑáéíóúÁÉÍÓÚüÜ¿¡«»]/u.test(without(t)))).toEqual([])
  })

  it('every proper name in the closed list is still needed', () => {
    const extra = Object.keys(PROPER_NOUNS).filter((n) => !all.some(([, t]) => t.includes(n)))
    expect(extra).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 2. US English

describe('US English (D-4)', () => {
  /** British spellings, with the US one the catalog uses. */
  const BRITISH: [RegExp, string][] = [
    [/\bcentr(e|es|ed|ing)\b/i, 'center'],
    [/\b\w*colour\w*\b/i, 'color'],
    [/\b\w*behaviour\w*\b/i, 'behavior'],
    [/\b\w*(favour|honour|labour|neighbour)\w*\b/i, 'favor, honor, labor, neighbor'],
    [/\bcancell(ed|ing)\b/i, 'canceled, canceling'],
    [/\b(labell|travell|modell|levell|signall)(ed|ing)\b/i, 'labeled, traveled, modeled, leveled, signaled'],
    [/\banalogue\b/i, 'analog'],
    [/\b(catalogue|dialogue)s?\b/i, 'catalog, dialog'],
    [/\bgrey\b/i, 'gray'],
    [/\blicence\b/i, 'license'],
    [/\b(whilst|amongst)\b/i, 'while, among'],
    [/\bfull stop\b/i, 'period'],
    [/\bmetres?\b/i, 'meter'],
  ]

  it.each(BRITISH.map(([regex, use]) => [String(regex), regex, use] as const))('no text uses %s', (_n, regex, use) => {
    expect(findings((_r, t) => regex.test(t)), `Say ${use}`).toEqual([])
  })

  /** Words that end in -ise (or -ised, -ises, -ising, -isation) and are spelled that way in US English too. */
  const END_IN_ISE = ['raise', 'raising']

  it('no verb ends in -ise: US English writes -ize (closed rule, with its exceptions)', () => {
    const found = new Set<string>()
    const bad = new Set<string>()
    for (const [, t] of all)
      for (const p of words(t)) {
        const w = p.toLowerCase()
        if (!/[a-z]{2,}is(e|es|ed|ing|ation|ations)$/.test(w)) continue
        if (END_IN_ISE.includes(w)) found.add(w)
        else bad.add(w)
      }
    expect([...bad], 'Write -ize, or list the word in END_IN_ISE').toEqual([])
    expect(END_IN_ISE.filter((w) => !found.has(w)), 'An exception nobody needs any more').toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 3. address

describe('direct and neutral address (§6.3)', () => {
  it('no text says «please»', () => {
    expect(findings((_r, t) => /\bplease\b/i.test(t))).toEqual([])
  })

  /** Paths where a sentence would sound unnatural without «you», each with its reason. None today. */
  const WITH_YOU: Record<string, string> = {}

  it('no text addresses a «you» (imperative or impersonal instead)', () => {
    const withIt = findings((_r, t) => /\byou(r|rs|rself)?\b|\byou’(re|ll|ve|d)\b/i.test(t))
    const paths = [...new Set(withIt.map((h) => h.slice(0, h.indexOf(':'))))]
    expect(paths.filter((r) => !(r in WITH_YOU)), withIt.join('\n')).toEqual([])
    expect(Object.keys(WITH_YOU).filter((r) => !paths.includes(r)), 'An exception nobody needs any more').toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 4. buttons

describe('buttons start with a verb in the imperative (§6.3)', () => {
  /** The catalog keys that name a button (the last segment of the path). */
  const IS_BUTTON =
    /^(save|discard|try|trySlot|retry|change|remove|close|convert|choose|chooseGesture|anotherGesture|anotherOutput|take|keep|export|exportCsv|exportXlsx|reset|resetAll|replace|goBack|apply|useHere|keepController|goToGames|goToEditor|reload|show|hide|button|cancel|discardAndClose|closeAnyway|saveAndContinue|discardAndContinue|useFactory|reopen|simulateClose|simulateExcel|cutSaveArrives|cutSaveLost|fixDisk|lockFolder|unlockFolder|damagedSettings|fixSettings|ok)$/

  /** The verbs a button may start with. A new button with another verb adds it here. */
  const VERBS = [
    'Add', 'Apply', 'Cancel', 'Change', 'Choose', 'Close', 'Convert', 'Cut', 'Discard', 'Do', 'Export', 'Fix',
    'Go', 'Hide', 'Keep', 'Leave', 'Lock', 'Open', 'Reload', 'Remove', 'Replace', 'Reset', 'Retry', 'Save', 'Set', 'Show',
    'Simulate', 'Try', 'Unlock', 'Use', 'View',
  ]

  /** Buttons that do not start with a verb, with the reason. */
  const NO_VERB: Record<string, string> = {
    'diagnostics.button': 'the sidebar button is the name of what it saves; its help text says what it does',
    'credits.button': 'the sidebar button is the name of the dialog it opens, like the report next to it',
    'demo.show': 'the name of the mock-up panel it opens (development only)',
    'dialogs.noController.ok': 'the usual acknowledgment of a dialog with nothing to choose',
  }

  const buttons = all.filter(([r]) => IS_BUTTON.test(withoutParentheses(r).split('.').pop() ?? ''))

  it('finds the buttons (otherwise the test proves nothing)', () => {
    expect(buttons.length).toBeGreaterThan(60)
  })

  it('each button starts with one of the verbs', () => {
    const bad = [
      ...new Set(
        buttons
          .filter(([r, t]) => !(withoutParentheses(r) in NO_VERB) && !VERBS.includes(words(t)[0] ?? ''))
          .map(([r, t]) => `${withoutParentheses(r)}: “${t}”`),
      ),
    ]
    expect(bad).toEqual([])
  })

  it('every verb and every exception is still needed', () => {
    const used = new Set(buttons.map(([, t]) => words(t)[0]))
    expect(VERBS.filter((v) => !used.has(v))).toEqual([])
    const withVerb = Object.keys(NO_VERB).filter((r) => {
      const v = inPath(r)
      return typeof v !== 'string' || VERBS.includes(words(v)[0] ?? '')
    })
    expect(withVerb).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 5. sentence case

describe('sentence case in titles, buttons and labels (§6.3)', () => {
  /** Words that keep their capital in the middle of a sentence: brands, section names and keyboard keys. */
  const WITH_UPPERCASE = [
    // Brands and programs.
    'Xbox', 'PlayStation', 'Switch', 'Steam', 'Excel', 'Windows', 'QuadStick',
    // The app's own name, «Quadstick Profile Editor» (`app.name`), the same in every language.
    'Quadstick', 'Profile', 'Editor',
    // The Games section, named in running text («go back to Games»).
    'Games',
    // Keyboard keys, as on the key cap («Caps Lock», «Left Ctrl key»).
    'End', 'Enter', 'Space', 'Lock', 'Screen', 'Down', 'Ctrl', 'Shift', 'Alt',
    // The second word of the QuadStick sheet keyword “Profile Name”, quoted as it has to be written in the file (`problems.*`).
    'Name',
    // The program whose code the app carries, “Quadstick Config Manager”, and its author, in the credits (`credits.qcm`).
    'Config', 'Manager', 'Brizly',
    // The author of the d-pad icons, Mustofa Bayu, and where they come from, Noun Project (`credits.icons`).
    'Mustofa', 'Bayu', 'Noun', 'Project',
    // The license of the app and of the firmware it carries, the “GNU General Public License” (`credits.app`, `credits.firmware`).
    'General', 'Public', 'License',
  ]

  /** The pieces of a text that start a sentence or a label: after . : ; ? ! …, a dash or a middle dot, a quote or a parenthesis. */
  const chunks = (t: string): string[] => t.split(/(?<=[.:;?!…])[\s\u00a0]+|\s[—·]\s|[“”()]|\n/)

  /** The capitalized words that are not the first word of their piece. */
  const loose = (t: string): string[] =>
    chunks(t).flatMap((chunk) =>
      words(chunk)
        .filter((p) => /\p{L}/u.test(p))
        .slice(1)
        // Two lower-case letters or more after the capital: «KiB» and «PCs» are not capitalized words.
        .filter((p) => /^\p{Lu}\p{Ll}{2,}/u.test(p)),
    )

  it('no word in the middle of a sentence is capitalized, except the listed names', () => {
    const bad = findings((_r, t) => loose(t).some((p) => !WITH_UPPERCASE.includes(p)))
    expect(bad, 'Write “Advanced settings”, not “Advanced Settings”').toEqual([])
  })

  it('every listed name is still needed', () => {
    const used = new Set(all.flatMap(([, t]) => loose(t)))
    expect(WITH_UPPERCASE.filter((p) => !used.has(p))).toEqual([])
  })

  it('no text is written all in capitals (acronyms and button names apart)', () => {
    const bad = findings((_r, t) => words(t).filter((p) => /^\p{Lu}{4,}$/u.test(p)).length > 1)
    expect(bad).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 6. typography

describe('typography (§6.3)', () => {
  it('quotes are “ ”: no « », no straight double quotes', () => {
    expect(findings((_r, t) => /["«»„‟]/.test(t))).toEqual([])
  })

  it('opening and closing quotes are balanced and in order', () => {
    const bad = findings((_r, t) => {
      let open = 0
      for (const c of t) {
        if (c === '“') open++
        if (c === '”') open--
        if (open < 0 || open > 1) return true
      }
      return open !== 0
    })
    expect(bad).toEqual([])
  })

  it('the apostrophe is ’: no straight single quote, no ‘', () => {
    expect(findings((_r, t) => /['‘`]/.test(t))).toEqual([])
  })

  it('the ellipsis is one character (…), not three periods', () => {
    expect(findings((_r, t) => /\.\.\./.test(t))).toEqual([])
  })

  it('a negative number carries the minus sign (−), not a hyphen', () => {
    expect(findings((_r, t) => /(^|[\s\u00a0(])-\d/.test(t))).toEqual([])
  })

  it('a number and its unit are separated by a no-break space: “12 %”, “0.62 kPa”, never “12%” or a plain space', () => {
    const UNIT = '(?:%|ms\\b|kPa\\b|KiB\\b)'
    const stuck = new RegExp(`\\d${UNIT}`)
    const withSpace = new RegExp(`\\d[ \\t\\n]+${UNIT}`)
    expect(findings((_r, t) => stuck.test(t) || withSpace.test(t))).toEqual([])
  })

  it('the unit suffixes and the catalog’s own examples do carry the no-break space', () => {
    expect(en.sensitivity.units.percent).toBe(`${NBSP}%`)
    expect(en.sensitivity.units.milliseconds).toBe(`${NBSP}ms`)
    expect(en.pressure.kpa('0.62')).toBe(`0.62${NBSP}kPa`)
    expect(en.advanced.kpa('0.62')).toBe(`≈ 0.62${NBSP}kPa`)
    expect(en.controller.testBench.ofTravel(12)).toBe(`12${NBSP}% of travel`)
    expect(en.field.range('0', '100', '%')).toBe(`From 0 to 100${NBSP}%`)
    expect(en.field.range('0', '100', '')).toBe('From 0 to 100')
    expect(en.slots.gesture.tooShort(300)).toBe(`300${NBSP}ms is too short: the minimum is 500${NBSP}ms.`)
    expect(en.live.sipScale).toBe(`sip −100${NBSP}%`)
    expect(en.live.puffScale).toBe(`puff +100${NBSP}%`)
  })

  it('units are metric in every language (D-5): no psi, inH₂O or mmHg', () => {
    expect(findings((_r, t) => /\b(psi|inH2O|inH₂O|mmHg|inches?)\b/i.test(t))).toEqual([])
  })

  /** Texts that are a piece of a larger one and carry their own space, with the reason. */
  const WITH_SPACE: Record<string, string> = {
    thenSeparator: 'joins the steps of a sequence: “a, then b”',
    'sensitivity.units.percent': 'a unit suffix: it carries its no-break space',
    'sensitivity.units.milliseconds': 'a unit suffix: it carries its no-break space',
  }

  it('no text starts or ends with a space, or has two in a row', () => {
    const bad = findings((r, t) => !(r in WITH_SPACE) && (/^[\s\u00a0]|[\s\u00a0]$/.test(t) || /[ \u00a0]{2,}/.test(t)))
    expect(bad).toEqual([])
    expect(Object.keys(WITH_SPACE).filter((r) => typeof inPath(r) !== 'string' || !/^[\s\u00a0]|[\s\u00a0]$/.test(inPath(r) as string))).toEqual([])
  })

  it('no space before a comma, a period, a colon or a semicolon (that is French, not English)', () => {
    expect(findings((r, t) => !(r in WITH_SPACE) && /[ \u00a0][,.;:!?](\s|$)/.test(t))).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 7. jargon

describe('no jargon or internal identifiers on screen (§6.3, Global Constraints)', () => {
  /** What is data and never reaches a sentence: CSV names, Advanced keys, protocol commands and reserved files. */
  const INTERNAL: [RegExp, string][] = [
    [/\b[a-z]+(_[a-zA-Z0-9]+)+\b/, 'a CSV name (snake_case)'],
    [/\b(ps[1-4]|joy|az|lip)\.[a-z]/, 'an Advanced key'],
    [/\b(prefs|slots)\.csv\b|\bindice\.json\b/i, 'a reserved file name'],
    [/\b(commit|revert|hello|stage_begin|stage_data|stage_end)\b/, 'a protocol command'],
    [/\b[0-9a-f]{4}:[0-9a-f]{4}\b/i, 'a USB id'],
    // (`null` and `undefined` are not listed: the sample arguments of the walk put them in some outputs.)
    [/\b(stderr|stdout|JSON|CDC|HID|DTR)\b/, 'a programmer’s word'],
  ]

  it.each(INTERNAL.map(([regex, what]) => [what, regex] as const))('no text carries %s', (_what, regex) => {
    expect(findings((_r, t) => regex.test(t))).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 8. glossary

describe('glossary: the replaced words do not come back (README §2.5)', () => {
  const REPLACED: { regex: RegExp; use: string }[] = [
    { regex: /\bdefaults?\b/i, use: '“From the controller” (what the controller stores) or “Factory” (what it ships with)' },
    { regex: /\bown\b/i, use: '“From this game” (label) or “this game’s” (running text)' },
    { regex: /\bthis game’s$/i, use: 'the label “From this game”' },
    { regex: /general values?|^General$/i, use: '“From the controller”, or “From the sensitivity” in Advanced' },
    { regex: /uses the shared/i, use: '“Shared by sip and puff”' },
    { regex: /\bsensor [1-4]\b/i, use: '“Left tube (PS1)”' },
    { regex: /\b(blow|blows|blowing|blown|inhal\w+|exhal\w+|suck\w*|breath\w*)\b/i, use: 'sip / puff' },
    { regex: /\bpuff(s|ing)? (and|or) sip/i, use: 'the usual order: “sip and puff”, “sip or puff”' },
    { regex: /\bsip-(and|n)-puff\b|\bsip ?n ?puff\b|\bsip\/puff\b/i, use: '“sip and puff”, written out' },
    { regex: /\bmiddle\b/i, use: 'center (the center tube)' },
    { regex: /\bmouth[- ]piece\b/i, use: 'mouthpiece' },
    { regex: /\b(gamepad|game pad|joypad)\b/i, use: '“the Xbox controller” (the drawing) or “the controller” (the device)' },
    { regex: /\bdevices?\b/i, use: 'controller' },
    { regex: /\bbench firmware\b/i, use: 'test firmware' },
    { regex: /\b(testing|tested|preview\w*)\b/i, use: 'try (on the controller)' },
    { regex: /\bjoystick button\b|\bpress (the )?(left|right|l|r) stick\b/i, use: '“Left stick click”' },
    { regex: /\bthumbsticks?\b/i, use: 'stick' },
    { regex: /\b(shoulder button|directional pad|cross pad)\b/i, use: 'bumper; D-pad' },
    { regex: /\bmini[- ]?jack\b/i, use: '“Output jack” (the group), “the OUT 1 jack”' },
    // Not inside the name of the program whose code the app carries, “Quadstick Config Manager” (`credits.qcm`).
    { regex: /(?<!Quadstick )\b(config|configs|configuration)\b/i, use: 'profile; settings' },
    { regex: /\b(deadzone|dead-zone)\b/i, use: 'dead zone' },
    { regex: /\b(tresh|threshh)old/i, use: 'threshold' },
    { regex: /\b(can ?not be met|can’t be met|honou?r)\b/i, use: '“Can’t be used”' },
    { regex: /\b(mock ?up|mockup)\b/i, use: 'mock-up' },
    { regex: /\b(folder|directory) of profiles\b|\bprofile folder\b|\bdirectory\b/i, use: 'profiles folder' },
    { regex: /\bworkbook\b(?! \(\.xlsx\))(?!“| “)/i, use: '“Excel workbook” only for the .xlsx file type' },
  ]

  it.each(REPLACED.map((s) => [String(s.regex), s] as const))('no text uses %s', (_n, s) => {
    expect(findings((_r, t) => s.regex.test(t)), `Say ${s.use}`).toEqual([])
  })

  it('the D-pad is always written “D-pad”', () => {
    expect(findings((_r, t) => (t.match(/\bd-?pad\b/gi) ?? []).some((m) => m !== 'D-pad'))).toEqual([])
  })

  it('“sensor” is only said of the lip sensor and of the pressure sensors that are zeroed: what is sipped or puffed is a tube', () => {
    const bad = findings((r, t) => r !== 'controller.zero' && /\bsensors?\b/i.test(t.replace(/\blip sensor\b/gi, '')))
    expect(bad, 'Say “tube” (and “(PSn)” only where the board matters)').toEqual([])
    expect(en.controller.zero).toBe('Pressure sensors')
  })

  /** The only texts that carry a PSn, all next to the board or naming the side tube of the profile switch. */
  const WITH_PS = ['controller.sensor', 'live.board', 'live.sensorTube', 'advanced.group.tube', 'slots.gesture.explanation', 'rowReasons.sensor_not_fitted']

  it('a PSn only appears next to the board, in parentheses or after its tube', () => {
    expect(findings((r, t) => /PS[1-4]/.test(t) && !WITH_PS.includes(r))).toEqual([])
    expect(en.slots.gesture.explanation('puff')).toContain('the side tube (PS4)')
  })
})

describe('glossary: one concept, one name on every screen (README §2)', () => {
  it('the origin of a value is called the same in the Editor’s sensitivity block and in the Advanced rows', () => {
    const block = en.sensitivity.block
    expect(block.origin.game).toBe('From this game')
    expect(block.origin.controller).toBe('From the controller')
    expect(block.origin.factory).toBe('Factory')
    expect(en.advanced.origin.own).toBe(block.origin.game)
    expect(en.advanced.origin.factory).toBe(block.origin.factory)
  })

  it('“From the controller” is only said of the controller: the Advanced origin «general» has its own name', () => {
    expect(en.advanced.origin.general).toBe('From the sensitivity')
    expect(en.advanced.origin.general).not.toBe(en.sensitivity.block.origin.controller)
  })

  it('what sip and puff share is named for what it is', () => {
    expect(en.sensitivity.block.shared).toBe('Shared by sip and puff')
    expect(en.sensitivity.block.sharedHelp).toContain('“Shared by sip and puff”')
  })

  it('the messages that point to the controller’s scope quote its label', () => {
    expect(en.sensitivity.block.noGameRow('x')).toContain('“From the controller”')
    expect(en.sensitivity.block.noRowToRemove('x')).toContain('“From the controller”')
  })

  const TUBES: [number, 'left' | 'center' | 'right' | 'side', string][] = [
    [1, 'left', 'left'],
    [2, 'center', 'center'],
    [3, 'right', 'right'],
    [4, 'side', 'side'],
  ]

  it.each(TUBES)('tube %i (%s) is called the same in the pressure bar, the map and Advanced', (n, key, short) => {
    const withUppercase = short.charAt(0).toUpperCase() + short.slice(1)
    const full = `${withUppercase} tube (PS${n})`
    expect(en.editor.groups[key]).toBe(`${withUppercase} tube`)
    expect(en.live.sensorTube(n, en.editor.groups[key])).toBe(full)
    expect(en.live.tube(n)).toBe(withUppercase)
    expect(en.live.barName(n)).toBe(withUppercase)
    expect(en.live.board(n)).toBe(`(PS${n})`)
    expect(en.advanced.group.tube(n)).toBe(`(PS${n})`)
    expect(en.controller.sensor(n)).toBe(`PS${n}`)
    // Advanced: the label first and, in parentheses, the tube and the direction. It does not depend on word order.
    expect(en.advanced.fullName('Soft threshold', 'puff', n)).toBe(`Soft threshold (${short} tube, puff)`)
    expect(en.advanced.fullName(en.params.soft_threshold.label, 'sip', n)).toBe(`Soft threshold (${short} tube, sip)`)
    // The title of an Advanced pressure group is its tube (the screen adds «(PSn)» after it).
    expect(en.groups.sensor(n)).toBe(`${withUppercase} tube`)
    expect(en.advanced.fullName('Maximum pressure', null, n)).toBe(`Maximum pressure (${short} tube)`)
    expect(en.advanced.fullName('Dead zone', null, null)).toBe('Dead zone')
  })

  it('a gesture is “soft sip”, “hard puff”: the level first, then the direction, then the tube', () => {
    // A single tube, or a tube combination, its tubes from left to right: «center and right tubes», «all three tubes», and
    // short «center + right».
    const GESTURE =
      /^(Soft|Hard) (sip|puff) · ((left|center|right|side)( tube)?|(left and center|center and right|left and right|all three) tubes|all three|(left \+ center|center \+ right|left \+ right))$/
    for (const map of [en.inputs, en.shortInputs])
      for (const [key, value] of Object.entries(map)) {
        if (!/(sip|puff)/.test(key)) continue
        // The maps are typed `Record<string, string | undefined>` (looked up by a CSV name); every key here has its text.
        const text = String(value)
        expect(text, key).toMatch(GESTURE)
        // The text says what the CSV name says.
        expect(text.startsWith(key.endsWith('_soft') ? 'Soft' : 'Hard'), key).toBe(true)
        expect(text.includes(key.includes('sip') ? ' sip ' : ' puff '), key).toBe(true)
        // In the CSV, `mp_right_*` is the right tube and a bare `right_*` is the side tube.
        // The long name of a combination says «left and center tubes», the short one «left + center».
        const tubes = key.startsWith('mp_left_center')
          ? ['left and center', 'left + center']
          : key.startsWith('mp_right_center')
            ? ['center and right', 'center + right']
            : key.startsWith('mp_left_right')
              ? ['left and right', 'left + right']
              : key.startsWith('mp_triple')
                ? ['all three']
                : key.startsWith('mp_left')
                  ? ['left']
                  : key.startsWith('mp_center')
                    ? ['center']
                    : key.startsWith('mp_right')
                      ? ['right']
                      : ['side']
        expect(tubes.some((tube) => text.includes(`· ${tube}`)), key).toBe(true)
      }
    expect(en.pressure.softSip).toBe('soft sip')
    expect(en.pressure.hardPuff).toBe('hard puff')
    expect(en.slots.gesture.puff).toBe('Hard puff')
    expect(en.slots.gesture.sip).toBe('Hard sip')
  })

  it('the name of a threshold slider reads in English order, whatever the level', () => {
    expect(en.sensitivity.controlAria(en.sensitivity.sip, en.sensitivity.levels.soft)).toBe('soft sip threshold')
    expect(en.sensitivity.controlAria(en.sensitivity.puff, en.sensitivity.levels.maximum)).toBe('maximum puff threshold')
    expect(en.sensitivity.lower('soft sip threshold')).toBe('Lower soft sip threshold')
    expect(en.sensitivity.raise('soft sip threshold')).toBe('Raise soft sip threshold')
  })

  it('the stick click is a name, so it fits the sentences that carry an output', () => {
    expect(en.outputs.left_stick).toBe('Left stick click')
    expect(en.outputs.right_stick).toBe('Right stick click')
    expect(en.briefOutputs.left_stick).toBe('Left stick click')
    expect(en.xboxController.parts.left_stick).toBe('Click')
    expect(en.gestureSelector.title(String(en.outputs.left_stick))).toBe('Which gesture triggers Left stick click?')
    expect(en.xboxController.leftStick).toBe('Left stick')
    expect(en.xboxController.rightStick).toBe('Right stick')
  })

  it('“try” is what sends changes to the controller without saving, and “run” is what the controller does with a row', () => {
    expect(en.onController.try).toBe('Try this profile on the controller')
    expect(en.onController.tryInProgress).toBe('Trying…')
    expect(en.slots.controller.try).toBe('Try on the controller')
    expect(en.xboxController.doesNotRun).toBe('doesn’t run')
    expect(findings((_r, t) => /\bonly does mode\b|\bcontroller does\b|\bdoesn’t do\b/i.test(t))).toEqual([])
  })

  it('the firmware of the old bench protocol is the “test firmware”', () => {
    expect(en.controllerNotice.bench_firmware.title).toContain('test firmware')
    expect(en.demo.statuses.bench_firmware).toBe('Test firmware')
  })

  it('the row behaviors are named after the CSV functions they stand for', () => {
    const n = en.functions.names
    expect(n.toggle).toMatch(/^Toggle\b/)
    expect(n.pulse).toMatch(/^Pulse\b/)
    expect(n.repeat).toMatch(/^Repeat\b/)
    expect(n.delayed_latch).toMatch(/^Latch\b/)
    expect(n.delay_on).toBe('Delay before turning on')
    expect(n.delay_off).toBe('Delay before turning off')
    expect(n.tap).toMatch(/\btap\b/)
    expect(n.duty).toMatch(/^Duty cycle\b/)
  })

  it('leaving a dialog without acting is “Go back” or “Cancel”, and acknowledging it is “OK”', () => {
    const d = en.dialogs
    for (const goBack of [d.discard.goBack, d.close.goBack, d.controllerPrefs.goBack, d.unreadablePrefs.goBack, d.switchProfile.goBack, en.slots.changedOnController.goBack])
      expect(goBack).toBe('Go back')
    for (const cancel of [d.reset.cancel, d.triggerPreset.cancel, d.replace.cancel, d.otherVersion.cancel, en.outputSelector.cancel, en.gestureSelector.cancel])
      expect(cancel).toBe('Cancel')
    expect(d.noController.ok).toBe('OK')
  })

  it('the same state reads the same wherever it is shown', () => {
    expect(en.changesBar.noProfile).toBe(en.editor.noProfileTitle)
    expect(en.advanced.noProfileTitle).toBe(en.editor.noProfileTitle)
    expect(en.changesBar.pcCopy).toBe(en.pcCopy.title)
    expect(en.importExport.title).toBe('Import and export')
    expect(en.errors.cause.ioNotFound(null)).toContain('“Import and export”')
    expect(en.slots.controller.unsaved).toBe(en.advanced.unsavedField)
  })
})

// ------------------------------------------------------------------------------------------------ 9. data stays as it is

describe('identifiers are not translated (Global Constraints)', () => {
  const keys = (o: object): string[] => Object.keys(o).sort()

  it('the dictionaries keyed by a CSV name have the same keys as the Spanish catalog', () => {
    expect(keys(en.inputs)).toEqual(keys(es.inputs))
    expect(keys(en.shortInputs)).toEqual(keys(es.shortInputs))
    expect(keys(en.outputs)).toEqual(keys(es.outputs))
    expect(keys(en.briefOutputs)).toEqual(keys(es.briefOutputs))
    expect(keys(en.shortOutputs)).toEqual(keys(es.shortOutputs))
    expect(keys(en.xboxController.parts)).toEqual(keys(es.xboxController.parts))
    expect(keys(en.functions.names)).toEqual(keys(es.functions.names))
    expect(keys(en.functions.help)).toEqual(keys(es.functions.help))
    expect(keys(en.functions.params)).toEqual(keys(es.functions.params))
    expect(keys(en.sensitivity.prefs)).toEqual(keys(es.sensitivity.prefs))
    expect(keys(en.sensitivity.block.options)).toEqual(keys(es.sensitivity.block.options))
    expect(keys(en.sensitivity.units)).toEqual(keys(es.sensitivity.units))
  })

  it('each behavior has as many parameters and each choice as many options as in Spanish', () => {
    for (const [f, p] of Object.entries(es.functions.params)) expect(en.functions.params[f as keyof typeof en.functions.params], f).toHaveLength(p.length)
    for (const [o, v] of Object.entries(es.sensitivity.block.options)) expect(en.sensitivity.block.options[o as keyof typeof en.sensitivity.block.options], o).toHaveLength(v?.length ?? 0)
  })

  it('the button names of the Xbox controller and the PlayStation one are the ones printed on them', () => {
    for (const b of ['A', 'B', 'X', 'Y'] as const) expect(en.outputs[b]).toBe(b)
    expect(en.outputs.left_bumper).toMatch(/^LB \(/)
    expect(en.outputs.right_bumper).toMatch(/^RB \(/)
    expect(en.outputs.left_trigger).toMatch(/^LT \(/)
    expect(en.outputs.right_trigger).toMatch(/^RT \(/)
    expect(en.briefOutputs).toMatchObject({ left_bumper: 'LB', right_bumper: 'RB', left_trigger: 'LT', right_trigger: 'RT', guide: 'Xbox' })
    for (const [key, button] of [['left_1', 'L1'], ['left_2', 'L2'], ['left_3', 'L3'], ['right_1', 'R1'], ['right_2', 'R2'], ['right_3', 'R3'], ['select', 'Select']] as const)
      expect(en.outputs[key]).toBe(button)
    // No output name carries the platform after it (owner, 2026-12-03): the app works with Xbox names.
    for (const names of [en.outputs, es.outputs, en.briefOutputs, es.briefOutputs])
      for (const [key, name] of Object.entries(names)) expect(name, key).not.toMatch(/PlayStation/)
    expect(en.outputs.back).toBe('Back')
    expect(en.outputs.start).toBe('Start')
  })

  it('arrows, units and the texts that are only symbols are the same in both languages', () => {
    expect(en.editor.arrow).toBe(es.editor.arrow)
    expect(en.slots.emptyChip).toBe(es.slots.emptyChip)
    expect(en.slots.gesture.unit).toBe('ms')
    for (const [key, text] of Object.entries(es.xboxController.parts))
      if (text !== undefined && /^[↑↓←→]$/.test(text)) expect(en.xboxController.parts[key as keyof typeof en.xboxController.parts], key).toBe(text)
    for (const key of ['left', 'right', 'up', 'down'] as const) expect(en.shortInputs[key]).toBe(es.shortInputs[key])
  })

  it('what a function receives comes out as it went in: names, files and paths are not touched', () => {
    const FILE = 'Disco Elysium (2).csv'
    const PATH = 'C:\\Users\\Ana\\Perfiles Quad'
    expect(en.slots.optionWithFile('Disco Elysium', FILE)).toContain(`“Disco Elysium” (${FILE})`)
    expect(en.errors.cause.notAProfile(FILE)).toContain(`“${FILE}”`)
    expect(en.editor.file(FILE)).toBe(`File: ${FILE}`)
    expect(en.profilesFolder.changed(PATH)).toBe(`Profiles will be saved in ${PATH}`)
    expect(en.importExport.exported(PATH)).toBe(`Profile exported to ${PATH}`)
    expect(en.editor.inputDetail('mp_left_sip')).toBe('Input: mp_left_sip')
  })
})

// ------------------------------------------------------------------------------------------------ 10. plurals

describe('plurals agree with the number', () => {
  const NUMBERS = [0, 1, 2, 5, 21]
  const WITH_NUMBER: [string, (n: number) => string][] = [
    ['advanced.problemsTitle', en.advanced.problemsTitle],
    ['advanced.group.fromThisGame', en.advanced.group.fromThisGame],
    ['importExport.advancedRead', en.importExport.advancedRead],
    ['importExport.advancedDiscarded', en.importExport.advancedDiscarded],
    ['dialogs.reset.groupText', en.dialogs.reset.groupText],
    ['dialogs.reset.allText', en.dialogs.reset.allText],
    ['editor.modes.removeText', en.editor.modes.removeText],
    ['xboxController.moreGestures', en.xboxController.moreGestures],
  ]
  const NAME = '(setting|value|row|gesture|mode|profile|slot)'

  it.each(WITH_NUMBER)('%s gives a text for 0, 1, 2, 5 and 21, with the noun in the right number', (_path, f) => {
    for (const n of NUMBERS) {
      const t = f(n)
      expect(t.trim()).not.toBe('')
      if (n === 1) {
        expect(t, `n = ${n}`).not.toMatch(new RegExp(`\\b1 (\\w+ )?${NAME}s\\b`))
        expect(t, `n = ${n}`).not.toMatch(/\b(are|aren’t|were|them|they)\b/)
      } else {
        expect(t, `n = ${n}`).not.toMatch(new RegExp(`\\b${n} (\\w+ )?${NAME}\\b(?!s)`))
        expect(t, `n = ${n}`).not.toMatch(/\b(setting|value|row) (is|isn’t|was)\b/)
      }
    }
  })

  it('the singular and the plural are the expected ones', () => {
    expect(en.advanced.problemsTitle(1)).toBe('1 setting in this profile isn’t valid')
    expect(en.advanced.problemsTitle(3)).toBe('3 settings in this profile aren’t valid')
    expect(en.advanced.group.fromThisGame(0)).toBe('All factory')
    expect(en.advanced.group.fromThisGame(1)).toBe('1 value from this game')
    expect(en.advanced.group.fromThisGame(4)).toBe('4 values from this game')
    expect(en.importExport.advancedRead(0)).toBe('The file has no advanced settings.')
    expect(en.importExport.advancedRead(1)).toMatch(/^1 advanced setting was read/)
    expect(en.importExport.advancedRead(2)).toMatch(/^2 advanced settings were read/)
  })

  it('a list of what has unsaved changes reads well with one part and with two', () => {
    expect(en.dialogs.discard.text('Hades', true, false, false)).toBe('The unsaved changes to “Hades” will be lost.')
    expect(en.dialogs.discard.text('Hades', true, true, true)).toBe(
      'The unsaved changes to “Hades” (with its advanced settings) and to the controller values will be lost.',
    )
    expect(en.dialogs.discard.text('Hades', false, false, true)).toBe('The unsaved changes to the controller values will be lost.')
    expect(en.dialogs.switchProfile.text('Hades', true, true)).toBe('Before continuing, save or discard the changes to “Hades” and to the controller values.')
  })
})

// ------------------------------------------------------------------------------------------------ 11. errors

describe('errors say what happened and what to do (§6.3)', () => {
  const WHAT_TO_DO = /\b(choose|check|import|open|go back|must be|change)\b/i
  const c = en.errors.cause
  const MESSAGES: [string, string][] = [
    ['ioAlreadyExists', c.ioAlreadyExists(null)],
    ['ioAlreadyExists (file)', c.ioAlreadyExists('a.csv')],
    ['ioNotFound', c.ioNotFound(null)],
    ['ioNotFound (file)', c.ioNotFound('a.csv')],
    ['ioNoPermission', c.ioNoPermission(null)],
    ['ioNoPermission (file)', c.ioNoPermission('a.csv')],
    ['ioOther', c.ioOther(null)],
    ['ioOther (file)', c.ioOther('a.csv')],
    ['notAProfile', c.notAProfile('a.csv')],
    ['notText', c.notText(null)],
    ['tooLarge', c.tooLarge('a.csv', 256)],
    ['xlsx', c.xlsx('a.xlsx')],
    ['outOfRange', c.outOfRange(120, 'x', 0, 100, `${NBSP}%`)],
  ]

  it.each(MESSAGES)('errors.cause.%s says what to do', (_name, text) => {
    expect(text).toMatch(WHAT_TO_DO)
    expect(text).toMatch(/[.]$/)
  })

  it('the general error messages say what to do too', () => {
    expect(en.errors.unknown).toMatch(/Try again/)
    expect(en.errors.listenFailed).toMatch(/Close the app and open it again/)
    expect(en.controllerNotice.error.text).toMatch(/unplug the controller and plug it back in/)
    expect(en.notices.saveRefused('X')).toBe('Nothing was saved. X. Change one of the conflicting values and save again.')
  })
})
