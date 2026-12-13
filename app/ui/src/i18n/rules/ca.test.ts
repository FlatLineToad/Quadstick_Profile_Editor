// @vitest-environment node
//
// The rules of the Catalan catalog (`catalogs/ca.ts`), as a test: plan `2026-11-11-app-traducciones.md` §6.3 and §4 of
// `catalogs/README.md` («Adding a language»). The glossary and the style in prose are in `catalogs/README.md` (§2, the `ca`
// column, and §3.4).
//
// It walks every text of the catalog (the strings and what the functions return with sample arguments) and checks:
//   1. characters: nothing that Catalan does not write (ñ, á, ì, ù, ¿, ¡), and the geminate «l·l» with its middle dot;
//   2. neutral address: the bare imperative («Desa», «Tria»), never a «tu», a «vostè» or a «vosaltres» (closed rule);
//   3. typography: « » quotes, ’ apostrophe, … ellipsis, − minus, and a no-break space between a number and its unit;
//   4. no jargon or internal identifiers (CSV names, Advanced keys, protocol commands, reserved file names);
//   5. the glossary: the replaced words do not come back, and one concept has one name on every screen;
//   6. what is data stays as it is (identifiers are not translated);
//   7. plurals agree with the number, and go through `format.plural`;
//   8. the error messages say what to do, and the sentences that describe the controller read as a description.
//
// THE RULES ARE CLOSED, like the Spanish and English ones: an exception is listed with its reason, and an exception nobody
// needs any more fails too.
//
// WHAT THE RULES DO NOT SEE: whether a sentence is faithful to the English, natural Central Catalan, or clear to someone
// using a screen reader. That is the review's job (§3.3 of the README: a native speaker, against the glossary and screenshots).

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { walkTexts, withoutParentheses } from '@/tests/walk-texts'
import { ca } from '../catalogs/ca'
import { en } from '../catalogs/en'

const NBSP = '\u00a0'

const all: [string, string][] = []
walkTexts(ca, '', all)

/** The texts that match, as «path: «text»», without repeats. */
const findings = (filter: (path: string, text: string) => boolean): string[] => [
  ...new Set(all.filter(([r, t]) => filter(withoutParentheses(r), t)).map(([r, t]) => `${withoutParentheses(r)}: «${t}»`)),
]

/** A value at a dotted path of the catalog (`dialogs.noController.ok`). */
const inPath = (path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), ca)

describe('the walk', () => {
  it('walks the real texts (otherwise the test proves nothing)', () => {
    expect(all.length).toBeGreaterThan(1000)
  })
})

// ------------------------------------------------------------------------------------------------ 1. characters

describe('characters of `ca`', () => {
  it('no text has a letter or a sign Catalan does not write: ñ, á, ì, ù, ¿, ¡', () => {
    expect(findings((_r, t) => /[ñÑáÁìÌùÙ¿¡]/u.test(t))).toEqual([])
  })

  it('the geminate «l·l» carries the middle dot (·), not a period, a bullet or the single character ŀ', () => {
    expect(findings((_r, t) => /l[.•∙・]l|[ŀĿ]/iu.test(t))).toEqual([])
    // A middle dot next to a letter is always the one of «l·l»; on its own, with spaces, it separates («Xuclada forta · tub esquerre»).
    expect(findings((_r, t) => /(?<![lL])·(?=\p{L})|(?<=\p{L})·(?![lL])/u.test(t))).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 2. neutral address

// Neutral address (owner's rule, the same as in Spanish): commands use the bare imperative without a pronoun («Desa…»,
// «Tria…», «Connecta el comandament»), and the texts never address a «tu», a «vostè» or a «vosaltres»: no pronouns (et, t’,
// -te, ’t, el teu, vostè, us, -vos), no conjugated second persons («pots», «vols», «si canvies», «desaràs», «podries»,
// «que vulguis»). Write «es pot», «cal», «si es canvia», «els que no es canviïn».
//
// THE RULE IS CLOSED WHERE THE ENDING ALLOWS IT. Catalan's second person singular ends in -s, like every plural, so a closed
// rule over every -s would catalogue half the language. It is closed over the endings that are rare outside a verb, and
// watches the rest where a verb is expected:
//   · pronouns, as words: tu, teu, teva, teus, teves, et, te, vostè, vostès, vós, vosaltres, vostre, vostra, vostres, us;
//   · pronouns attached: elided before a verb («t’ajuda», «t’ho»), enclitic after one («assegura’t», «fixar-te», «fixa-t’hi»,
//     «desar-vos», «deixa’us»). The enclitics of the third person («desa’l», «torna-ho», «importa’n») are not second person;
//   · irregular presents that are only second person: pots, vols, tens, has, ets, fas, saps, vas, véns, vens, veus, dius,
//     prems, esculls, surts;
//   · CLOSED ENDINGS, every word with one must be catalogued in `EXCEPTIONS` with its reason: the future (-ràs: «desaràs»,
//     «podràs»), the conditional and the imperfect (-ies, -aves: «podries», «desaves», «tenies»), and the present
//     subjunctive (-is, -ïs, -gues: «puguis», «vulguis», «desis», «canviïs», «sàpigues»). Almost every catalogued word is a
//     plural noun («canvis», «còpies», «preferències»);
//   · AFTER A WORD THAT OPENS A VERB (`OPENS_A_VERB`: «si», «quan», «no», «que», «ja», «també», «només», «mai», «encara»…,
//     and the weak pronouns that only go before a verb: «ho», «hi», «li», «ens», «es»), a word ending in -s must be
//     catalogued too: «si canvies», «quan connectes», «no ho proves» fail; «no els», «però res», «només lletres» are
//     catalogued. A comma, a colon or a parenthesis between the two breaks the link.
// And so a new word with one of those endings, or a new -s after «si», forces a look at it: either the text is rewritten or
// the word is catalogued deliberately; and an exception that is no longer needed fails too.
//
// WHAT THE RULE DOES NOT SEE (extend it here if it is ever needed):
//   · A regular present of the second person that does not follow an opener («El comandament canvies…» would pass): it
//     ends like any plural, and checking every -es and -s would give a false positive per noun.
//   · A verb after an adverb in -ment («normalment canvies»): unlike the Spanish -mente, the Catalan -ment also ends nouns
//     («comandament», «moment»), so the ending cannot open a verb.
//   · The imperative itself: the neutral imperative IS the second person singular imperative («Desa», «Tria», «Fes»),
//     without a pronoun; it is what is asked for.
//   · A sentence split across two strings, or composed at run time from loose pieces: each text is checked as it comes out.
//   · Texts that do not go through `catalogs/ca.ts`.
// It is not a grammar analyzer.

const PRONOUNS = ['tu', 'teu', 'teva', 'teus', 'teves', 'et', 'te', 'vostè', 'vostès', 'vós', 'vosaltres', 'vostre', 'vostra', 'vostres', 'us']
/** An elided «te» before a verb («t’ajuda», «t’ho»): «t’» at the start of a word. */
const ELIDED = /(?:^|[^\p{L}·])t’\p{L}/u
/** An enclitic pronoun of the second person after a verb: «’t», «-te», «-t’», «-vos», «’us». */
const ENCLITIC = /\p{L}(?:’t(?![\p{L}·])|-te(?![\p{L}·])|-t’|-vos(?![\p{L}·])|’us(?![\p{L}·]))/u
/** Irregular presents that are only a second person. */
const FORMS = ['pots', 'vols', 'tens', 'has', 'ets', 'fas', 'saps', 'vas', 'véns', 'vens', 'veus', 'dius', 'prems', 'esculls', 'surts']
/** The closed endings: future (-ràs), conditional and imperfect (-ies, -aves), present subjunctive (-is, -ïs, -gues). */
const ENDING = /(?:ràs|ies|aves|is|ïs|gues)$/u
/** Words that open a verb: a word in -s right after one reads as a second person («si canvies», «quan connectes»). */
const OPENS_A_VERB = new Set([
  'si', 'quan', 'no', 'que', 'ja', 'també', 'només', 'mai', 'encara', 'tampoc', 'sempre', 'després', 'abans', 'primer',
  'millor', 'doncs', 'així', 'mentre', 'potser', 'on', 'com', 'qui', 'perquè', 'però', 'ara', 'aleshores', 'llavors',
  // Weak pronouns that only go before a verb («no ho proves», «s’hi desa»); «el», «la», «els», «les» are articles too and are left out.
  'ho', 'hi', 'li', 'ens', 'es', 'se',
])
const opensVerb = (word: string) => OPENS_A_VERB.has(word)

/** The words that end like a second person, or follow an opener with an -s, and are not one, with the reason. Each one must be needed. */
const EXCEPTIONS: Record<string, string[]> = {
  'plural noun or adjective': [
    'advertències', 'antigues', 'canvis', 'còpies', 'espais', 'involuntaris', 'involuntàries', 'lletres', 'llicències', 'preferències',
    'seqüències', 'zones',
  ],
  'article, pronoun or adverb after an opener («no els», «que els», «però res», «com més», «arreglar-ho abans»)': ['abans', 'els', 'les', 'més', 'res'],
  'participle after «no» («no admès»)': ['admès'],
  'imperfect subjunctive of the first or third person («que llegís», «que es quedés»)': ['canviés', 'llegís', 'quedés'],
}
const CATALOGED = new Set(Object.values(EXCEPTIONS).flat())

/** A word of a text, and whether something that is not a space (punctuation, a digit, an apostrophe) separates it from the previous one. */
interface Word {
  p: string
  cut: boolean
}
function wordsOf(text: string): Word[] {
  const output: Word[] = []
  let cut = true
  for (const m of text.toLowerCase().matchAll(/([\p{L}·_]+)|([^\p{L}·_]+)/gu)) {
    if (m[1] !== undefined) {
      if (m[1].includes('_')) cut = true
      else {
        output.push({ p: m[1], cut })
        cut = false
      }
    } else if (/[^ \t]/u.test(m[2])) cut = true
  }
  return output
}

/** Whether a word ends in one of the closed endings (three letters or more). */
const closedEnding = (p: string) => p.length >= 4 && ENDING.test(p)

/** The problems of a text: pronouns, second-person forms, uncatalogued closed endings and uncatalogued -s after an opener. */
function problemsOf(text: string): string[] {
  const problems: string[] = []
  const lower = text.toLowerCase()
  if (ELIDED.test(lower)) problems.push('elided pronoun «t’»')
  if (ENCLITIC.test(lower)) problems.push('enclitic pronoun of the second person')
  const words = wordsOf(text)
  words.forEach(({ p, cut }, i) => {
    if (PRONOUNS.includes(p)) problems.push(`pronoun «${p}»`)
    else if (FORMS.includes(p)) problems.push(`«${p}» is a second person`)
    else if (closedEnding(p) && !CATALOGED.has(p)) problems.push(`«${p}» ends like a second person and is not catalogued`)
    else if (i > 0 && !cut && opensVerb(words[i - 1].p) && p.length >= 3 && p.endsWith('s') && !CATALOGED.has(p))
      problems.push(`«${words[i - 1].p} ${p}» looks like a verb and is not catalogued`)
  })
  return problems
}

/** The words of a text that need a place in the catalogue: closed endings, and -s words right after an opener. */
function doubtfulOf(text: string): string[] {
  const words = wordsOf(text)
  return words
    .filter(({ p, cut }, i) => closedEnding(p) || (i > 0 && !cut && opensVerb(words[i - 1].p) && p.length >= 3 && p.endsWith('s')))
    .map((w) => w.p)
}

describe('the address of the texts is neutral', () => {
  it('no text addresses a «tu», a «vostè» or a «vosaltres»: no pronouns and no second-person forms', () => {
    const bad = all.flatMap(([path, text]) => problemsOf(text).map((p) => `${withoutParentheses(path)}: ${p} in «${text.slice(0, 90)}»`))
    expect([...new Set(bad)]).toEqual([])
  })

  it('the rule itself works: it catches the usual forms and the verbs nobody put on a list', () => {
    for (const bad of [
      'Pots desar el perfil.',
      'Si canvies el perfil, es perd.',
      'Quan connectes el comandament, s’encén.',
      'El desaràs més tard.',
      'Ho podries provar.',
      'Tria el que vulguis.',
      'Assegura’t que està connectat.',
      'Això t’ajuda a jugar.',
      'Per fixar-te en el llum.',
      'Fixa-t’hi bé.',
      'Vostè pot desar.',
      'Us cal el comandament.',
      'El teu perfil.',
      'Abans de desar-vos res.',
      'Si no ho proves, no es desa.',
    ])
      expect(problemsOf(bad), bad).not.toEqual([])
  })

  it('the neutral imperative and the third-person enclitics pass', () => {
    for (const good of [
      'Desa o descarta; tria un joc.',
      'Connecta el comandament i prem «Desar».',
      'Torna-ho a provar; si continua passant, desa un informe de diagnòstic.',
      'Desconnecta el comandament i torna’l a connectar.',
      'Importa’n un.',
      'Fes una prova.',
      'S’han llegit 2 ajustos avançats del fitxer.',
    ])
      expect(problemsOf(good), good).toEqual([])
  })
})

describe('the exceptions are exactly the ones needed', () => {
  const doubtful = new Set(all.flatMap(([, t]) => doubtfulOf(t)))

  it('every exception is still needed: it appears in the texts with a closed ending or after an opener', () => {
    expect([...CATALOGED].filter((p) => !doubtful.has(p)).sort()).toEqual([])
  })

  it('no exception is under two reasons', () => {
    expect(Object.values(EXCEPTIONS).flat().length).toBe(CATALOGED.size)
  })

  it('the catalogue works: a new word with a closed ending comes out as doubtful, and the neutral imperative does not', () => {
    expect(doubtfulOf('les memòries i els xassís')).toEqual(['memòries'])
    expect(doubtfulOf('Desa o descarta; tria un joc')).toEqual([])
    expect(doubtfulOf('si canvies, quan connectes; es desaràs')).toEqual(['canvies', 'connectes', 'desaràs'])
  })
})

// ------------------------------------------------------------------------------------------------ 3. typography

describe('typography (§3.4 of the README)', () => {
  it('quotes are « »: no straight double quotes, no “ ”, no „ ‟', () => {
    expect(findings((_r, t) => /["“”„‟]/.test(t))).toEqual([])
  })

  it('opening and closing quotes are balanced and in order', () => {
    const bad = findings((_r, t) => {
      let open = 0
      for (const c of t) {
        if (c === '«') open++
        if (c === '»') open--
        if (open < 0 || open > 1) return true
      }
      return open !== 0
    })
    expect(bad).toEqual([])
  })

  it('the apostrophe is ’: no straight single quote, no ‘, no backtick', () => {
    expect(findings((_r, t) => /['‘`]/.test(t))).toEqual([])
  })

  it('the ellipsis is one character (…), not three periods', () => {
    expect(findings((_r, t) => /\.\.\./.test(t))).toEqual([])
  })

  it('a negative number carries the minus sign (−), not a hyphen', () => {
    expect(findings((_r, t) => /(^|[\s\u00a0(])-\d/.test(t))).toEqual([])
  })

  it('a number and its unit are separated by a no-break space: «12 %», «0,62 kPa», never «12%» or a plain space', () => {
    const UNIT = '(?:%|ms\\b|kPa\\b|KiB\\b)'
    const stuck = new RegExp(`\\d${UNIT}`)
    const withSpace = new RegExp(`\\d[ \\t\\n]+${UNIT}`)
    expect(findings((_r, t) => stuck.test(t) || withSpace.test(t))).toEqual([])
  })

  it('the unit suffixes and the catalog’s own examples do carry the no-break space', () => {
    expect(ca.sensitivity.units.percent).toBe(`${NBSP}%`)
    expect(ca.sensitivity.units.milliseconds).toBe(`${NBSP}ms`)
    expect(ca.pressure.kpa('0,62')).toBe(`0,62${NBSP}kPa`)
    expect(ca.advanced.kpa('0,62')).toBe(`≈ 0,62${NBSP}kPa`)
    expect(ca.controller.testBench.ofTravel(12)).toBe(`12${NBSP}% del recorregut`)
    expect(ca.field.range('0', '100', '%')).toBe(`De 0 a 100${NBSP}%`)
    expect(ca.field.range('0', '100', '')).toBe('De 0 a 100')
    expect(ca.slots.gesture.tooShort(300)).toBe(`300${NBSP}ms és massa poc: el mínim són 500${NBSP}ms.`)
    expect(ca.live.sipScale).toBe(`xuclada −100${NBSP}%`)
    expect(ca.live.puffScale).toBe(`bufada +100${NBSP}%`)
  })

  it('units are metric (D-5): no psi, inH₂O, mmHg or polzades', () => {
    expect(findings((_r, t) => /\b(psi|inH2O|inH₂O|mmHg|polzades?)\b/i.test(t))).toEqual([])
  })

  /** Texts that are a piece of a larger one and carry their own space, with the reason. */
  const WITH_SPACE: Record<string, string> = {
    thenSeparator: 'joins the steps of a sequence: «a, després b»',
    'sensitivity.units.percent': 'a unit suffix: it carries its no-break space',
    'sensitivity.units.milliseconds': 'a unit suffix: it carries its no-break space',
  }

  it('no text starts or ends with a space, or has two in a row', () => {
    const bad = findings((r, t) => !(r in WITH_SPACE) && (/^[\s\u00a0]|[\s\u00a0]$/.test(t) || /[ \u00a0]{2,}/.test(t)))
    expect(bad).toEqual([])
    expect(Object.keys(WITH_SPACE).filter((r) => typeof inPath(r) !== 'string' || !/^[\s\u00a0]|[\s\u00a0]$/.test(inPath(r) as string))).toEqual([])
  })

  it('no space before a comma, a period, a colon, a semicolon or a question mark (that is French, not Catalan)', () => {
    expect(findings((r, t) => !(r in WITH_SPACE) && /[ \u00a0][,.;:!?](\s|$)/.test(t))).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 4. jargon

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

  it('the interface shows no command-line arguments or environment variables', () => {
    expect(findings((_r, t) => /(^|\s|\()--[a-z]+|\b[A-Z]{4,}_[A-Z_]{3,}\b/.test(t))).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 5. glossary

describe('glossary: the replaced words do not come back (README §2)', () => {
  const REPLACED: { regex: RegExp; use: string }[] = [
    { regex: /per (defecte|omissió)/i, use: '«Del comandament» (what the controller stores) or «De fàbrica» (what it ships with)' },
    { regex: /\bpr[oò]pi(a|s|es)?\b/i, use: '«D’aquest joc» (label) or «d’aquest joc» (running text)' },
    { regex: /valors? generals?|^General$/i, use: '«Del comandament», or «De la sensibilitat» in Advanced' },
    { regex: /\bsensors? [1-4]\b/i, use: '«Tub esquerre (PS1)»' },
    { regex: /\bboquill/i, use: '«broquet» (TERMCAT; «boquilla» is a Spanish loan)' },
    { regex: /\b(sorb|sopl|xup|xarrup|bufit)/i, use: '«xuclada» and «bufada»' },
    { regex: /\bbufades? (i|o) xuclad/i, use: 'the usual order: «xuclada i bufada», «xuclada o bufada»' },
    { regex: /\bmandos?\b/i, use: '«comandament»' },
    { regex: /\bumbral/i, use: '«llindar»' },
    { regex: /\bgatill/i, use: '«gallet»' },
    { regex: /\bcru[ec]eta|\bcruceta/i, use: '«creueta»' },
    { regex: /\bpulsa|\bpulsador/i, use: '«prémer», «polsador»' },
    { regex: /\bguard(ar|a|at|ada|ats|ades|en|i|in)\b/i, use: '«desar» (to save)' },
    { regex: /\bborra(r|t|da|ts|des)?\b/i, use: '«esborrar»' },
    { regex: /\barxius?\b|\bficher/i, use: '«fitxer»' },
    { regex: /\bapps?\b/i, use: '«aplicació»' },
    { regex: /\bvale\b/i, use: '«D’acord»' },
    { regex: /\b(gamepad|joypad)\b/i, use: '«el comandament de l’Xbox» (the drawing) or «el comandament» (the device)' },
    { regex: /\bdispositius?\b/i, use: '«comandament»' },
    { regex: /\bmini-?jack\b/i, use: '«jack de sortida» (the group), «el jack OUT 1»' },
    { regex: /\bstick\b|\bthumbstick/i, use: '«palanca» (the Xbox sticks); «joystick» is the device’s own' },
    { regex: /\bbumper\b|\bgatell/i, use: '«botó superior»; «gallet»' },
  ]

  it.each(REPLACED.map((s) => [String(s.regex), s] as const))('no text uses %s', (_n, s) => {
    expect(findings((_r, t) => s.regex.test(t)), `Say ${s.use}`).toEqual([])
  })

  it('«sensor» is only said of the lip sensor and of the pressure sensors that are zeroed: what is sipped or puffed is a tube', () => {
    const bad = findings((r, t) => r !== 'controller.zero' && /\bsensors?\b/i.test(t.replace(/\bsensor de llavi\b/gi, '')))
    expect(bad, 'Say «tub» (and «(PSn)» only where the board matters)').toEqual([])
    expect(ca.controller.zero).toBe('Sensors de pressió')
  })

  /** The only texts that carry a PSn, all next to the board or naming the side tube of the profile switch. */
  const WITH_PS = ['controller.sensor', 'live.board', 'live.sensorTube', 'advanced.group.tube', 'slots.gesture.explanation', 'rowReasons.sensor_not_fitted']

  it('a PSn only appears next to the board, in parentheses or after its tube', () => {
    expect(findings((r, t) => /PS[1-4]/.test(t) && !WITH_PS.includes(r))).toEqual([])
    expect(ca.slots.gesture.explanation('puff')).toContain('el tub lateral (PS4)')
  })
})

describe('glossary: one concept, one name on every screen (README §2)', () => {
  it('the origin of a value is called the same in the Editor’s sensitivity block and in the Advanced rows', () => {
    const block = ca.sensitivity.block
    expect(block.origin.game).toBe('D’aquest joc')
    expect(block.origin.controller).toBe('Del comandament')
    expect(block.origin.factory).toBe('De fàbrica')
    expect(ca.advanced.origin.own).toBe(block.origin.game)
    expect(ca.advanced.origin.factory).toBe(block.origin.factory)
  })

  it('«Del comandament» is only said of the controller: the Advanced origin «general» has its own name', () => {
    expect(ca.advanced.origin.general).toBe('De la sensibilitat')
    expect(ca.advanced.origin.general).not.toBe(ca.sensitivity.block.origin.controller)
    expect(ca.advanced.origin.general).not.toBe(ca.sensitivity.block.origin.game)
  })

  it('what sip and puff share is named for what it is', () => {
    expect(ca.sensitivity.block.shared).toBe('Comú a xuclada i bufada')
    expect(ca.sensitivity.block.sharedHelp).toContain('«Comú a xuclada i bufada»')
  })

  it('the messages that point to the controller’s scope quote its label', () => {
    expect(ca.sensitivity.block.noGameRow('x')).toContain('«Del comandament»')
    expect(ca.sensitivity.block.noRowToRemove('x')).toContain('«Del comandament»')
  })

  const TUBES: [number, 'left' | 'center' | 'right' | 'side', string][] = [
    [1, 'left', 'esquerre'],
    [2, 'center', 'central'],
    [3, 'right', 'dret'],
    [4, 'side', 'lateral'],
  ]

  it.each(TUBES)('tube %i (%s) is called the same in the pressure bar, the map and Advanced', (n, key, short) => {
    const withUppercase = short.charAt(0).toUpperCase() + short.slice(1)
    expect(ca.editor.groups[key]).toBe(`Tub ${short}`)
    expect(ca.live.sensorTube(n, ca.editor.groups[key])).toBe(`Tub ${short} (PS${n})`)
    expect(ca.live.tube(n)).toBe(withUppercase)
    expect(ca.live.board(n)).toBe(`(PS${n})`)
    expect(ca.advanced.group.tube(n)).toBe(`(PS${n})`)
    expect(ca.controller.sensor(n)).toBe(`PS${n}`)
    // Advanced: the label, then the direction and the tube, in Catalan order.
    expect(ca.advanced.fullName('Llindar suau', 'puff', n)).toBe(`Llindar suau de la bufada del tub ${short}`)
    expect(ca.advanced.fullName(ca.params.soft_threshold.label, 'sip', n)).toBe(`Llindar suau de la xuclada del tub ${short}`)
    expect(ca.advanced.fullName('Pressió màxima', null, n)).toBe(`Pressió màxima del tub ${short}`)
    expect(ca.advanced.fullName('Zona morta', null, null)).toBe('Zona morta')
    // The title of an Advanced pressure group is its tube (the screen adds «(PSn)» after it).
    expect(ca.groups.sensor(n)).toBe(`Tub ${short}`)
  })

  it('the pressure bars agree with «barra», which is feminine: «Esquerra», «Dreta»', () => {
    expect([1, 2, 3, 4].map((n) => ca.live.barName(n))).toEqual(['Esquerra', 'Central', 'Dreta', 'Lateral'])
  })

  it('a gesture is «Xuclada suau», «Bufada forta»: the direction, then the level (it agrees with the feminine noun), then the tube', () => {
    const GESTURE =
      /^(Xuclada|Bufada) (suau|forta) · (tub (esquerre|central|dret|lateral)|(esquerre|central|dret|lateral)|tubs (esquerre i central|central i dret|esquerre i dret)|els tres tubs|els tres|esquerre \+ central|central \+ dret|esquerre \+ dret)$/
    for (const map of [ca.inputs, ca.shortInputs])
      for (const [key, value] of Object.entries(map)) {
        if (!/(sip|puff)/.test(key)) continue
        const text = String(value)
        expect(text, key).toMatch(GESTURE)
        expect(text.includes(key.endsWith('_soft') ? ' suau ' : ' forta '), key).toBe(true)
        expect(text.startsWith(key.includes('sip') ? 'Xuclada' : 'Bufada'), key).toBe(true)
        // In the CSV, `mp_right_*` is the right tube and a bare `right_*` is the side tube.
        const tubes = key.startsWith('mp_left_center')
          ? ['esquerre i central', 'esquerre + central']
          : key.startsWith('mp_right_center')
            ? ['central i dret', 'central + dret']
            : key.startsWith('mp_left_right')
              ? ['esquerre i dret', 'esquerre + dret']
              : key.startsWith('mp_triple')
                ? ['els tres']
                : key.startsWith('mp_left')
                  ? ['esquerre']
                  : key.startsWith('mp_center')
                    ? ['central']
                    : key.startsWith('mp_right')
                      ? ['dret']
                      : ['lateral']
        expect(tubes.some((tube) => text.includes(tube)), key).toBe(true)
      }
    expect(ca.pressure.softSip).toBe('xuclada suau')
    expect(ca.pressure.hardPuff).toBe('bufada forta')
    expect(ca.slots.gesture.puff).toBe('Bufada forta')
    expect(ca.slots.gesture.sip).toBe('Xuclada forta')
  })

  it('the name of a threshold slider agrees with the feminine noun, whatever the level', () => {
    expect(ca.sensitivity.controlAria(ca.sensitivity.sip, ca.sensitivity.levels.soft)).toBe('llindar de la xuclada suau')
    expect(ca.sensitivity.controlAria(ca.sensitivity.puff, ca.sensitivity.levels.hard)).toBe('llindar de la bufada forta')
    expect(ca.sensitivity.controlAria(ca.sensitivity.puff, ca.sensitivity.levels.maximum)).toBe('llindar de la bufada màxima')
  })

  it('the stick click is a name, so it fits the sentences that carry an output', () => {
    expect(ca.outputs.left_stick).toBe('Clic de la palanca esquerra')
    expect(ca.outputs.right_stick).toBe('Clic de la palanca dreta')
    expect(ca.briefOutputs.left_stick).toBe('Clic de la palanca esquerra')
    expect(ca.xboxController.parts.left_stick).toBe('Clic')
    expect(ca.xboxController.leftStick).toBe('Palanca esquerra')
    expect(ca.xboxController.rightStick).toBe('Palanca dreta')
  })

  it('«provar» is what sends changes to the controller without saving, and «executar» is what the controller does with a row', () => {
    expect(ca.onController.try).toBe('Provar aquest perfil al comandament')
    expect(ca.onController.tryInProgress).toBe('Provant…')
    expect(ca.slots.controller.try).toBe('Provar al comandament')
    expect(ca.xboxController.doesNotRun).toBe('no s’executa')
  })

  it('the firmware of the old bench protocol is the «firmware de proves»', () => {
    expect(ca.controllerNotice.bench_firmware.title).toContain('firmware de proves')
    expect(ca.demo.statuses.bench_firmware).toBe('Firmware de proves')
  })

  it('leaving a dialog without acting is «Tornar» or «Cancel·lar», and acknowledging it is «D’acord»', () => {
    const d = ca.dialogs
    for (const goBack of [d.discard.goBack, d.close.goBack, d.controllerPrefs.goBack, d.unreadablePrefs.goBack, d.switchProfile.goBack, ca.slots.changedOnController.goBack])
      expect(goBack).toBe('Tornar')
    for (const cancel of [d.reset.cancel, d.triggerPreset.cancel, d.replace.cancel, d.otherVersion.cancel, ca.outputSelector.cancel, ca.gestureSelector.cancel])
      expect(cancel).toBe('Cancel·lar')
    expect(d.noController.ok).toBe('D’acord')
  })

  it('the same state reads the same wherever it is shown', () => {
    expect(ca.changesBar.noProfile).toBe(ca.editor.noProfileTitle)
    expect(ca.advanced.noProfileTitle).toBe(ca.editor.noProfileTitle)
    expect(ca.changesBar.pcCopy).toBe(ca.pcCopy.title)
    expect(ca.importExport.title).toBe('Importar i exportar')
    expect(ca.errors.cause.ioNotFound(null)).toContain('«Importar i exportar»')
    expect(ca.slots.controller.unsaved).toBe(ca.advanced.unsavedField)
  })

  it('the trigger preset and its notice speak of the left tube', () => {
    expect(ca.advanced.preset.button).toBe('Tub esquerre com a gallet proporcional')
    expect(ca.advanced.preset.text).toContain('posa el tub esquerre com a gallet proporcional')
    expect(ca.advanced.preset.text).toContain(`alliberament 3, suau 6, fort 12 i màxim 60${NBSP}%`)
    expect(ca.advanced.preset.text).toContain('als quatre tubs')
    expect(ca.dialogs.triggerPreset.title).toBe('Canviar els llindars del tub esquerre pel preajust?')
    expect(ca.dialogs.triggerPreset.text).toMatch(/^El tub esquerre ja té altres llindars/)
  })

  it('the map legend says «Tub:»', () => {
    expect(ca.xboxController.legend.tube).toBe('Tub:')
  })
})

// ------------------------------------------------------------------------------------------------ 6. data stays as it is

describe('identifiers are not translated (Global Constraints)', () => {
  const keys = (o: object): string[] => Object.keys(o).sort()

  it('the dictionaries keyed by a CSV name have the same keys as the English catalog', () => {
    // These are typed `Record<string, …>` (looked up by a CSV name), so the compiler does not check their keys.
    expect(keys(ca.inputs)).toEqual(keys(en.inputs))
    expect(keys(ca.shortInputs)).toEqual(keys(en.shortInputs))
    expect(keys(ca.outputs)).toEqual(keys(en.outputs))
    expect(keys(ca.briefOutputs)).toEqual(keys(en.briefOutputs))
    expect(keys(ca.shortOutputs)).toEqual(keys(en.shortOutputs))
    expect(keys(ca.xboxController.parts)).toEqual(keys(en.xboxController.parts))
    expect(keys(ca.functions.names)).toEqual(keys(en.functions.names))
    expect(keys(ca.functions.help)).toEqual(keys(en.functions.help))
    expect(keys(ca.functions.params)).toEqual(keys(en.functions.params))
    expect(keys(ca.sensitivity.prefs)).toEqual(keys(en.sensitivity.prefs))
    expect(keys(ca.sensitivity.block.options)).toEqual(keys(en.sensitivity.block.options))
    expect(keys(ca.sensitivity.block.missingPart)).toEqual(keys(en.sensitivity.block.missingPart))
    expect(keys(ca.sensitivity.units)).toEqual(keys(en.sensitivity.units))
    expect(keys(ca.log.level)).toEqual(keys(en.log.level))
  })

  it('each behavior has as many parameters and each choice as many options as in English', () => {
    for (const [f, p] of Object.entries(en.functions.params)) expect(ca.functions.params[f as keyof typeof ca.functions.params], f).toHaveLength(p.length)
    for (const [o, v] of Object.entries(en.sensitivity.block.options))
      expect(ca.sensitivity.block.options[o as keyof typeof ca.sensitivity.block.options], o).toHaveLength(v?.length ?? 0)
  })

  it('the button names of the Xbox controller and the PlayStation one are the ones printed on them', () => {
    for (const b of ['A', 'B', 'X', 'Y'] as const) expect(ca.outputs[b]).toBe(b)
    expect(ca.outputs.left_bumper).toMatch(/^LB \(/)
    expect(ca.outputs.right_bumper).toMatch(/^RB \(/)
    expect(ca.outputs.left_trigger).toMatch(/^LT \(/)
    expect(ca.outputs.right_trigger).toMatch(/^RT \(/)
    expect(ca.briefOutputs).toMatchObject({ left_bumper: 'LB', right_bumper: 'RB', left_trigger: 'LT', right_trigger: 'RT', guide: 'Xbox' })
    for (const [key, button] of [['left_1', 'L1'], ['left_2', 'L2'], ['left_3', 'L3'], ['right_1', 'R1'], ['right_2', 'R2'], ['right_3', 'R3'], ['select', 'Select']] as const)
      expect(ca.outputs[key]).toBe(button)
    // No output name carries the platform after it (owner, 2026-12-03): the app works with Xbox names.
    for (const names of [ca.outputs, ca.briefOutputs]) for (const [key, name] of Object.entries(names)) expect(name, key).not.toMatch(/PlayStation/)
  })

  it('arrows, units and the texts that are only symbols are the same as in English', () => {
    expect(ca.editor.arrow).toBe(en.editor.arrow)
    expect(ca.slots.emptyChip).toBe(en.slots.emptyChip)
    expect(ca.slots.gesture.unit).toBe('ms')
    for (const [key, text] of Object.entries(en.xboxController.parts))
      if (text !== undefined && /^[↑↓←→]$/.test(text)) expect(ca.xboxController.parts[key as keyof typeof ca.xboxController.parts], key).toBe(text)
    for (const key of ['left', 'right', 'up', 'down'] as const) expect(ca.shortInputs[key]).toBe(en.shortInputs[key])
  })

  it('what a function receives comes out as it went in: names, files and paths are not touched', () => {
    const FILE = 'Disco Elysium (2).csv'
    const PATH = 'C:\\Users\\Ana\\Perfils Quad'
    expect(ca.slots.optionWithFile('Disco Elysium', FILE)).toContain(`«Disco Elysium» (${FILE})`)
    expect(ca.errors.cause.notAProfile(FILE)).toContain(`«${FILE}»`)
    expect(ca.editor.file(FILE)).toBe(`Fitxer: ${FILE}`)
    expect(ca.profilesFolder.changed(PATH)).toBe(`Els perfils es desaran a ${PATH}`)
    expect(ca.importExport.exported(PATH)).toBe(`Perfil exportat a ${PATH}`)
    expect(ca.editor.inputDetail('mp_left_sip')).toBe('Entrada: mp_left_sip')
  })
})

// ------------------------------------------------------------------------------------------------ 7. plurals

describe('plurals agree with the number', () => {
  const NUMBERS = [0, 1, 2, 5, 21]
  const WITH_NUMBER: [string, (n: number) => string][] = [
    ['advanced.problemsTitle', ca.advanced.problemsTitle],
    ['advanced.group.fromThisGame', ca.advanced.group.fromThisGame],
    ['importExport.advancedRead', ca.importExport.advancedRead],
    ['importExport.advancedDiscarded', ca.importExport.advancedDiscarded],
    ['dialogs.reset.groupText', ca.dialogs.reset.groupText],
    ['dialogs.reset.allText', ca.dialogs.reset.allText],
    ['editor.modes.removeText', ca.editor.modes.removeText],
    ['xboxController.moreGestures', ca.xboxController.moreGestures],
  ]
  const SINGULAR = '(ajust|valor|fila|gest|mode|perfil|ranura)'
  const PLURAL = '(ajustos|valors|files|gestos|modes|perfils|ranures)'

  it.each(WITH_NUMBER)('%s gives a text for 0, 1, 2, 5 and 21, with the noun in the right number', (_path, f) => {
    for (const n of NUMBERS) {
      const t = f(n)
      expect(t.trim()).not.toBe('')
      if (n === 1) {
        expect(t, `n = ${n}`).not.toMatch(new RegExp(`\\b1 (\\p{L}+ )?${PLURAL}(?!\\p{L})`, 'u'))
        expect(t, `n = ${n}`).not.toMatch(/\b(són|eren|estan|surten|es perden|s’han)\b/u)
      } else {
        expect(t, `n = ${n}`).not.toMatch(new RegExp(`\\b${n} (\\p{L}+ )?${SINGULAR}(?!\\p{L})`, 'u'))
      }
    }
  })

  it('the singular and the plural are the expected ones', () => {
    expect(ca.advanced.problemsTitle(1)).toBe('1 ajust d’aquest perfil no és vàlid')
    expect(ca.advanced.problemsTitle(3)).toBe('3 ajustos d’aquest perfil no són vàlids')
    expect(ca.advanced.group.fromThisGame(0)).toBe('Tot de fàbrica')
    expect(ca.advanced.group.fromThisGame(1)).toBe('1 valor d’aquest joc')
    expect(ca.advanced.group.fromThisGame(4)).toBe('4 valors d’aquest joc')
    expect(ca.importExport.advancedRead(0)).toBe('El fitxer no porta ajustos avançats.')
    expect(ca.importExport.advancedRead(1)).toMatch(/^S’ha llegit 1 ajust avançat/)
    expect(ca.importExport.advancedRead(2)).toMatch(/^S’han llegit 2 ajustos avançats/)
  })

  /** The comparisons with 1 that are not a plural, by the key of their line, with the reason. */
  const COMPARES_WITH_ONE: Record<string, string> = {
    inJackContact: 'the contact of the IN jack: 1 is the tip, 2 the ring',
  }

  it('the plural forms come from `format.plural` (the CLDR rules of `ca`), never from comparing with 1', () => {
    const source = readFileSync(fileURLToPath(new URL('../catalogs/ca.ts', import.meta.url)), 'utf8')
    const keyOf = (line: string) => /^\s*([A-Za-z_]+):/.exec(line)?.[1] ?? line.trim()
    const keys = source
      .split('\n')
      .filter((l) => /[!=]==?\s*1\b|\b1\s*[!=]==?/.test(l))
      .map(keyOf)
    expect(keys.filter((k) => !(k in COMPARES_WITH_ONE))).toEqual([])
    expect(Object.keys(COMPARES_WITH_ONE).filter((k) => !keys.includes(k)), 'Exceptions nobody needs any more').toEqual([])
  })

  it('a list of what has unsaved changes reads well with one part and with two («de» + «els» is «dels»)', () => {
    expect(ca.dialogs.discard.text('Hades', true, false, false)).toBe('Es perden els canvis sense desar de «Hades».')
    expect(ca.dialogs.discard.text('Hades', true, true, true)).toBe(
      'Es perden els canvis sense desar de «Hades» (amb els seus ajustos avançats) i dels valors del comandament.',
    )
    expect(ca.dialogs.discard.text('Hades', false, false, true)).toBe('Es perden els canvis sense desar dels valors del comandament.')
    expect(ca.dialogs.switchProfile.text('Hades', true, true)).toBe('Abans de continuar, desa o descarta els canvis de «Hades» i dels valors del comandament.')
  })
})

// ------------------------------------------------------------------------------------------------ 8. errors and plain Catalan

describe('errors say what happened and what to do (§6.3)', () => {
  const WHAT_TO_DO = /\b(tria|comprova|importa|obre|torna|ha de ser|ha d’estar|canvia|revisa|tanca|connecta|desa)\b/iu
  const c = ca.errors.cause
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
    expect(ca.errors.unknown).toMatch(/Torna-ho a provar/)
    expect(ca.errors.listenFailed).toMatch(/Tanca l’aplicació i torna-la a obrir/)
    expect(ca.controllerNotice.error.text).toMatch(/desconnecta el comandament i torna’l a connectar/)
    expect(ca.notices.saveRefused('X')).toBe('No s’ha desat res. X. Canvia algun dels valors que xoquen i torna a desar.')
  })
})

describe('plain Catalan in the texts (G-12)', () => {
  it('the notice of «Posar a zero» and that of «Calibrar el joystick» say what the controller has done', () => {
    expect(ca.notices.zeroDone).toBe('Fet: el comandament pren la pressió d’ara com a zero.')
    expect(ca.notices.calibrateDone).toBe('Fet: el comandament pren la posició d’ara com a centre del joystick.')
  })

  it('the factory profile notice describes what the controller does instead of telling the person to «deixar de fer servir»', () => {
    expect(ca.factory.text).toContain('El comandament deixa el perfil de fàbrica tan bon punt s’hi prova o s’hi desa un perfil.')
    expect(ca.factory.text).not.toMatch(/Deixa de fer servir/)
  })

  it('no text is a «Petició al comandament»: that is a log of commands, not a sentence', () => {
    expect(findings((_r, t) => /Petició al comandament/.test(t))).toEqual([])
  })

  it('no button or caption shows a list of numbers separated by slashes without saying what they are', () => {
    expect(findings((_r, t) => /\(\d+(\/\d+){2,}\)/.test(t))).toEqual([])
  })

  it('the folder set when opening the app, by the argument or by the variable, is described the same way: by whoever installed the app', () => {
    expect(ca.profilesFolder.origin.argument).toBe('Fixada en obrir l’aplicació per qui la va instal·lar')
    expect(ca.profilesFolder.origin.environment).toBe('Fixada en obrir l’aplicació per qui la va instal·lar')
  })

  it('the app is «l’aplicació», always', () => {
    // The app's name is its brand, «Quadstick Profile Editor», not translated; the rule is about the word in running text.
    expect(ca.app.name).toBe('Quadstick Profile Editor')
    expect(findings((_r, t) => /\baplicaci[oó]n\b/i.test(t))).toEqual([])
  })
})
