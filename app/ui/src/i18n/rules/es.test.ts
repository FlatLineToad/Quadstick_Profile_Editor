// @vitest-environment node
//
// The rules of the Spanish catalog (`catalogs/es.ts`), as a test: plan `2026-11-11-app-traducciones.md` §6.3. They were
// three tests in `tests/` (glossary, neutral address and plain Spanish) and moved here unchanged in task F2.2, when `es`
// became a translation of the English source. Each part keeps its own explanation below.

import { describe, expect, it } from 'vitest'
import { walkTexts, withoutParentheses } from '@/tests/walk-texts'
import { es } from '../catalogs/es'

// ====================================================================================================
// GLOSSARY (was `tests/glossary.test.ts`)
//
// The texts glossary: one name per concept, the same on every screen. The table lives in the header of
// `catalogs/es.ts`. This test fails if any of the replaced words comes back, or if the two screens that show the
// same origin of a value (the Editor's sensitivity block and the Advanced rows) call it differently.

/** The words that are no longer used, with the name that replaces them (the failure message says so). */
const REPLACED: { regex: RegExp; use: string; allowed?: string[] }[] = [
  { regex: /por omisi[oó]n/i, use: '«del mando» (the value the controller stores) or «de fábrica» (the one it ships with)' },
  // The folder the app ships with is also «de fábrica» (the finding counts it among the names for «lo que trae el aparato»).
  { regex: /por defecto/i, use: '«de fábrica»' },
  {
    regex: /\bpropi[oa]s?\b/i,
    use: '«de este juego» (what the open profile sets)',
    // The line of the import report that the core wrote until phase 5 R2 («trae su propia sensibilidad»): it is the profile's
    // own, not the origin of a value. Kept word for word so that the screen says the same; pending the owner's review.
    allowed: ['problems.own_sensitivity'],
  },
  { regex: /valor(es)? general(es)?/i, use: '«del mando», or «de la sensibilidad» where the origin is that of Advanced' },
  { regex: /^General$/, use: '«De la sensibilidad»' },
  { regex: /usa el común/i, use: '«Común a sorbo y soplo» (it is not the scope of the controller)' },
]

describe('glossary of the texts (G-11)', () => {
  const all: [string, string][] = []
  walkTexts(es, '', all)

  it('walks the real texts (otherwise the test proves nothing)', () => {
    expect(all.length).toBeGreaterThan(1000)
  })

  it.each(REPLACED.map((s) => [String(s.regex), s] as const))('no text uses %s', (_name, s) => {
    const loose = [
      ...new Set(
        all
          .filter(([path, t]) => s.regex.test(t) && !(s.allowed ?? []).includes(withoutParentheses(path)))
          .map(([path, t]) => `${withoutParentheses(path)}: «${t}»`),
      ),
    ]
    expect(loose, `Say ${s.use}`).toEqual([])
  })

  it('the sensitivity block of the Editor and the rows of Advanced give the same origin the same name', () => {
    const block = es.sensitivity.block
    expect(es.advanced.origin.own).toBe(block.origin.game)
    expect(es.advanced.origin.factory).toBe(block.origin.factory)
    // The selector for what is being edited uses the same words as the origin label of each value.
  })

  it('«Del mando» is only said of the controller: the Advanced origin «general» (the sensitivity, whether of the game or of the controller) has its own name', () => {
    expect(es.advanced.origin.general).not.toBe(es.sensitivity.block.origin.controller)
    expect(es.advanced.origin.general).not.toBe(es.sensitivity.block.origin.game)
    expect(es.advanced.origin.general).toBe('De la sensibilidad')
  })

  it('what sip and puff share is named for what it is, not after the controller', () => {
    expect(es.sensitivity.block.shared).toBe('Común a sorbo y soplo')
    expect(es.sensitivity.block.sharedHelp).toContain('Común a sorbo y soplo')
  })
})

// The tube and its board sensor. The device has four tubes and the board calls them PS1 to PS4: PS1 the left one, PS2 the
// centre one, PS3 the right one and PS4 the side one. The person playing knows the tube; the PSn is only needed next to the board (the card for
// what the controller has mounted, the pressure bars, the header of each tube in the tables), and then it goes in parentheses after the
// tube: «Tubo izquierdo (PS1)». Never «Sensor 1» nor «PS1» alone to name a tube.
const TUBES: [number, string, 'left' | 'center' | 'right' | 'side'][] = [
  [1, 'izquierdo', 'left'],
  [2, 'central', 'center'],
  [3, 'derecho', 'right'],
  [4, 'lateral', 'side'],
]
/** The only texts that carry a PSn, all next to the board (the path without the functions' `()`). */
const WITH_PS = ['controller.sensor', 'live.board', 'live.sensorTube', 'advanced.group.tube']

describe('the tube and its board sensor (G-11)', () => {
  const all: [string, string][] = []
  walkTexts(es, '', all)

  it('no text says «sensor» or «sensores»: what is puffed or sipped is a tube', () => {
    const loose = [...new Set(all.filter(([, t]) => /sensor(es)?/i.test(t)).map(([r, t]) => `${withoutParentheses(r)}: «${t}»`))]
    expect(loose, 'Say «tubo» (and «(PSn)» only where the board is needed)').toEqual([])
  })

  it('a PSn only shows in the texts that go next to the board, and in parentheses or with its tube', () => {
    const loose = [
      ...new Set(
        all.filter(([r, t]) => /PS[1-4]/.test(t) && !WITH_PS.includes(withoutParentheses(r))).map(([r, t]) => `${withoutParentheses(r)}: «${t}»`),
      ),
    ]
    expect(loose).toEqual([])
  })

  it.each(TUBES)('tube %i (%s) has the same name in the pressure bar and in the rows of Advanced', (n, short, key) => {
    const full = `Tubo ${short} (PS${n})`
    expect(es.live.sensorTube(n, es.editor.groups[key])).toBe(full)
    // Advanced: the group title is the tube (given by the core) and the PSn goes after it, in its place.
    expect(es.advanced.group.tube(n)).toBe(`(PS${n})`)
    expect(es.advanced.fullName('Umbral suave', 'puff', n)).toBe(`Umbral suave del soplo del tubo ${short}`)
    expect(es.advanced.fullName('Presión máxima', null, n)).toBe(`Presión máxima del tubo ${short}`)
    expect(es.advanced.fullName('Zona muerta', null, null)).toBe('Zona muerta')
    // The map, the legend and the controller card.
    expect(es.live.tube(n).toLocaleLowerCase('es')).toBe(short)
    expect(es.live.board(n)).toBe(`(PS${n})`)
    expect(es.controller.sensor(n)).toBe(`PS${n}`)
  })

  it('the tube names of Advanced and of the Editor are the same', () => {
    for (const [n, short, key] of TUBES) {
      expect(es.editor.groups[key]).toBe(`Tubo ${short}`)
      expect(es.advanced.fullName('x', null, n)).toBe(`x del tubo ${short}`)
    }
  })

  it('the trigger preset and its notice speak of the left tube', () => {
    expect(es.advanced.preset.button).toBe('Tubo izquierdo como gatillo proporcional')
    expect(es.advanced.preset.text).toContain('pone el tubo izquierdo como gatillo proporcional')
    expect(es.advanced.preset.text).toContain('en los cuatro tubos')
    expect(es.dialogs.triggerPreset.title).toBe('¿Cambiar los umbrales del tubo izquierdo por el preajuste?')
    expect(es.dialogs.triggerPreset.text).toMatch(/^El tubo izquierdo ya tiene otros umbrales/)
  })

  it('the map legend says «Tubo:»', () => {
    expect(es.xboxController.legend.tube).toBe('Tubo:')
  })
})

// ====================================================================================================
// NEUTRAL ADDRESS (was `tests/neutral-address.test.ts`)
//
// Neutral address in the texts (owner's rule): commands use the imperative without «tú» («Guarda…», «Elige…»), and the texts never
// address a «tú»: no pronouns (te, tu, ti, tuyo, usted), no second-person forms such as «puedes», «has puesto»,
// «podrás», «cierras», «cambies» or «pulses», no voseo («guardá», «elegí», «podés») and no imperative with «te»
// («asegúrate», «fíjate»). Write «se pueden», «parece que», «si se cierra», «los que no se cambien».
//
// It walks `catalogs/es.ts` (the texts and what the functions return, called with sample arguments) and, separately, the
// demo: the `demo` section of `es.ts` IMITATES what the core says (the core writes no Spanish now: `crates/core/tests/english_in_rust.rs`),
// and must say the same thing, in neutral address too.
//
// THE RULE IS CLOSED, NOT A BLACKLIST. A list of «bad forms» (puedes, cierras…) lets through every verb nobody
// thought of: «has puesto» and «podrás» were on screen with the test green. Here it is the other way round: every word
// that ends like a second person FAILS, except those catalogued in `EXCEPTIONS` with their reason (almost all of them
// plurals: «los ajustes», «las entradas»; or future third persons: «se guardará»). A word ends like a second person
// if it has one of these endings:
//   · tuteo: -as, -es, -ais/-áis, -eis/-éis, -ois, -ste («cierras», «pulses», «tenéis», «hiciste»);
//   · voseo: -ás, -és, -ís («podés», «tenés», «sentís») and the imperative with an accented final vowel: -á, -é, -í
//     («guardá», «poné», «elegí»);
//   · imperative with «te»: a proparoxytone word ending in -te («asegúrate», «fíjate», «cuídate», «pregúntate») and the
//     four common irregulars («ponte», «hazte», «vete», «date»);
//   · voseo with the pronoun attached: a word without an accent mark of at least six letters ending in a vowel (a, e, i) and -lo, -la,
//     -los, -las, -le, -les, -me or -nos, with three or more letters before that vowel («guardalo», «ponelo», «cambialo»,
//     «mostrame», «decime»). The neutral imperative with the pronoun attached carries an accent mark when it is proparoxytone («guárdalo»,
//     «muéstrame») or short («ponlo», «dime»), and so does not end like this. The nouns and adjectives that do end like this
//     («equivale», «modelos») are in `EXCEPTIONS`.
// And so:
//   · a new word with that ending forces a look at it: either the text is rewritten or it is catalogued deliberately;
//   · an exception that is no longer needed (the word vanished from the texts, or no longer ends that way) also fails;
//   · the only gap left is that of the «homographs» (a plural that is also a second person: «nombres», «pruebas»),
//     which are catalogued separately and, besides, cannot come right after a word that opens a verb (`BEFORE_A_VERB`:
//     «si», «no», «que», «entonces», «siempre», «después», «antes», «primero», «mejor», «pues», «así»…, nor an adverb in
//     -mente), unless there is a comma, a colon, a parenthesis… between the two.
//
// WHAT THE RULE DOES NOT SEE (and so does not protect; if it is ever needed, it is extended here and in its Rust twin):
//   · The «usted» form of the subjunctive and the imperative («elija», «guarde»): it is identical to the third person, and the
//     imperative without «tú» that is asked for is exactly that. Only «usted» and «ustedes» are seen, as words.
//   · Voseo with «te» attached and no accent mark («fijate», «quedate», «asegurate»): it ends like any noun in -ate, -ete
//     or -ite («tomate», «paquete»). Only the enclitics with an accent mark and the four irregulars above are seen. (With the other
//     pronouns it does work: «guardalo», «mostrame».)
//   · A homograph at the start of a sentence («Ajustes avanzados», «Pruebas de uso»): it is a legitimate noun and no word
//     before it reads it as a verb, so it is not flagged. Neither is one that follows a break (comma, colon, parenthesis…).
//   · The vosotros imperative («guardad», «guardaos», «elegid») and the pronoun «os» except when it stands alone.
//   · A homograph after a word that is not in `BEFORE_A_VERB` («Allí ajustes», «Hoy pruebas»): there the normal case
//     is a noun («Usa nombres de más de una letra», «Elige valores entre 0 y 1») and checking it would give false positives.
//   · A sentence split across two strings (`'Puedes ' + x`): each literal is checked separately, and the verb of one does not see the
//     word before the other. Neither does anything composed at run time from loose pieces.
//   · Texts that do not go through `catalogs/es.ts` or `api/demo*.ts`: hand-written JSX in a `.tsx` (the screen tests
//     see it in `used-texts.test.ts` and in each screen's own tests) and the core's messages (its Rust
//     twin checks them).
//   · Spelling without accent marks («estas» for «estás», «podras» for «podrás»): the rule works with the words as written.
// It is not a grammar analyzer.

const PRONOUNS = [
  'tú', 'tu', 'tus', 'te', 'ti', 'contigo', 'tuyo', 'tuya', 'tuyos', 'tuyas', 'usted', 'ustedes',
  'vos', 'sos', 'os', 'vosotros', 'vosotras', 'vuestro', 'vuestra', 'vuestros', 'vuestras',
]
/** The ending of a second person (tú, vos or vosotros) of a conjugated verb; words of fewer than 3 letters do not count. */
const ENDING = /(?:as|es|ás|és|ís|ais|áis|eis|éis|ois|ste|á|é|í)$/u
/** An imperative with «te» attached: an accented vowel, one to three consonants, a vowel and «te» («asegúrate», «pregúntate»). */
const ENCLITIC_WITH_TILDE = /[áéíóú][^aeiouáéíóúü]{1,3}[aeiou]te$/u
/** The irregular one-syllable imperatives with «te» attached: they carry no accent mark and cannot be told apart by form. */
const ENCLITICS_NO_TILDE = ['ponte', 'hazte', 'vete', 'date']
/**
 * A voseo imperative with the pronoun attached, without an accent mark: three or more letters, a vowel (a, e, i: «guardá», «poné»,
 * «decí») and -lo, -la, -los, -las, -le, -les, -me or -nos («guardalo», «ponelo», «mostrame», «decime»). No accent mark on any
 * vowel: the proparoxytone neutral imperative («guárdalo») carries one, and the short one («ponlo», «dime») does not reach three letters of stem.
 */
const ENCLITIC_VOSEO = /^[a-zñ]{3,}[aei](?:lo|la|los|las|le|les|me|nos)$/u

/** The words that end like a second person and are not one, with the reason. Each one must be needed (see below). */
const EXCEPTIONS: Record<string, string[]> = {
  'plural noun or adjective': [
    'advertencias', 'antiguas', 'asignaciones', 'bibliotecas', 'botones', 'bytes', 'caracteres', 'carpetas', 'combinaciones', 'comillas', 'cosas',
    'decimales', 'distintas', 'entradas', 'equivalentes', 'errores', 'filas', 'graves', 'guardadas', 'hexadecimales', 'hojas', 'imágenes', 'letras',
    'licencias', 'medias', 'minúsculas', 'notas', 'nuevas', 'ocupadas', 'opciones', 'otras', 'parachoques', 'pestañas', 'portapapeles', 'preferencias', 'primeras', 'ranuras',
    'salidas', 'secciones', 'secuencias', 'seleccionadas', 'sensores', 'separadores', 'sugerencias', 'teclas', 'tildes', 'umbrales', 'vacías', 'veces',
    'versiones', 'zonas',
  ],
  'homograph of a second person: here it is a noun': [
    'ajustes', 'cifras', 'comas', 'copias', 'cuentas', 'detalles', 'flechas', 'luces', 'muestras', 'nombres', 'perfiles', 'pruebas', 'valores',
  ],
  'adverb, preposition, article or determiner': ['además', 'algunas', 'antes', 'atrás', 'demás', 'después', 'entonces', 'esas', 'las', 'mientras', 'más', 'todas', 'tres'],
  'first or third person, or singular noun': ['ajuste', 'este', 'esté', 'existe', 'inglés', 'límite', 'preajuste'],
  'adverb or interrogative with an accented final vowel (it is not voseo)': ['ahí', 'aquí', 'así', 'qué'],
  'noun or third person that ends like a voseo with the pronoun attached («guardalo»), without being one': ['equivale'],
  // The problems of a profile name the QuadStick sheets as they have to be written in the file (phase 5 R2).
  'English: keyword of a QuadStick sheet («Profile Name», «Preferences»)': ['preferences', 'profile'],
  'third person of the present or of the future (it is not voseo): «está», «se guardará»': [
    'actualizará', 'cargará', 'creará', 'encontrará', 'está', 'hará', 'reintentará', 'seguirá', 'sustituirá',
  ],
  // The mock-up copies the core's parameter table, whose `Units` column is English (D-5, phase 5 R1): a code, not Spanish.
}
/**
 * Words that open a verb: a homograph right after one reads as a second person («si nombres», «entonces ajustes»).
 * An adverb in -mente («luego», «normalmente») cannot go before one either.
 */
const BEFORE_A_VERB = new Set([
  'si', 'no', 'que', 'cuando', 'nunca', 'ya', 'también', 'solo', 'sólo', 'quien', 'quienes', 'te', 'se', 'lo', 'le', 'me', 'nos',
  'entonces', 'siempre', 'luego', 'aún', 'aun', 'todavía', 'tampoco', 'jamás', 'ahora', 'pero', 'porque', 'aunque', 'donde',
  'mientras', 'quizá', 'quizás', 'cómo', 'dónde', 'cuándo', 'qué', 'quién', 'cuánto',
  'después', 'antes', 'primero', 'mejor', 'peor', 'pues', 'así', 'además', 'apenas', 'casi', 'acaso', 'ojalá',
])
const opensVerb = (word: string) => BEFORE_A_VERB.has(word) || word.endsWith('mente')

/** A catalogue of exceptions: all the words, and among them the homographs (groups whose reason starts with «homograph»). */
interface Catalog {
  all: Set<string>
  homographs: Set<string>
}
const catalogOf = (groups: Record<string, string[]>): Catalog => ({
  all: new Set(Object.values(groups).flat()),
  homographs: new Set(Object.entries(groups).filter(([reason]) => reason.startsWith('homograph')).flatMap(([, words]) => words)),
})
const CATALOG = catalogOf(EXCEPTIONS)
const CATALOGED = CATALOG.all

/** A word of a text, and whether something that is not a space (punctuation, a digit, a `${…}`, an identifier) separates it from the previous one. */
interface Word {
  p: string
  cut: boolean
}
function wordsOf(text: string): Word[] {
  const output: Word[] = []
  let cut = true
  for (const m of text.toLowerCase().matchAll(/([\p{L}_]+)|([^\p{L}_]+)/gu)) {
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
const looksLikeSecondPerson = (p: string) =>
  p.length >= 3 && (ENDING.test(p) || ENCLITIC_WITH_TILDE.test(p) || ENCLITICS_NO_TILDE.includes(p) || ENCLITIC_VOSEO.test(p))

/** The problems of a text: pronouns, uncatalogued words ending like a second person, and misplaced homographs. */
function problemsOf(text: string, catalog: Catalog = CATALOG): string[] {
  // (The catalogue can be swapped to test the rule with examples; the tests below use the real one.)
  const words = wordsOf(text)
  const problems: string[] = []
  words.forEach(({ p, cut }, i) => {
    if (PRONOUNS.includes(p)) problems.push(`pronoun «${p}»`)
    else if (looksLikeSecondPerson(p)) {
      if (!catalog.all.has(p)) problems.push(`«${p}» ends like a second person and is not catalogued`)
      else if (catalog.homographs.has(p) && !cut && opensVerb(words[i - 1].p)) problems.push(`«${words[i - 1].p} ${p}» looks like a verb`)
    }
  })
  return problems
}

/** The words of a text that end like a second person (the ones that must be catalogued). */
const doubtfulOf = (text: string) => wordsOf(text).map((w) => w.p).filter(looksLikeSecondPerson)

/** All the texts of a value of `es`: strings, and what the functions return with a few sample arguments. */
function texts(value: unknown, path: string, output: [string, string][]) {
  if (typeof value === 'string') {
    output.push([path, value])
  } else if (typeof value === 'function') {
    for (const args of [[2, 'x', 'y'], ['x', 'y', 'z'], [1, 2, 3], ['x', 2, null]]) {
      try {
        const r = (value as (...a: unknown[]) => unknown)(...args)
        if (typeof r === 'string') output.push([`${path}()`, r])
      } catch {
        // A function that does not accept those sample arguments: the others are enough.
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => texts(v, `${path}[${i}]`, output))
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) texts(v, path === '' ? k : `${path}.${k}`, output)
  }
}

/**
 * The string literals of a TypeScript source: strings in single or double quotes and templates, including multi-line
 * ones and those nested inside another's `${…}`. Without comments or regular expressions (which can contain
 * quotes), and with each `${…}` replaced by a gap (« ¤ ») that counts as a break between words. `clean` is false if
 * the reader got lost (an unclosed string): the test requires it to be true in every file it walks.
 */
function literals(source: string): { texts: string[]; clean: boolean } {
  const n = source.length
  const output: string[] = []
  let clean = true
  let i = 0

  /** A string escape (`\n`, `\'`, `á`…): what it represents, or a space if it is a control character. Leaves `i` after it. */
  function escape(): string {
    const c = source[i + 1] ?? ''
    const hex = c === 'u' ? /^[0-9a-fA-F]{4}/.exec(source.slice(i + 2, i + 6)) : c === 'x' ? /^[0-9a-fA-F]{2}/.exec(source.slice(i + 2, i + 4)) : null
    if (hex) {
      i += 2 + hex[0].length
      return String.fromCharCode(parseInt(hex[0], 16))
    }
    i += 2
    return "'\"\\`".includes(c) && c !== '' ? c : ' '
  }
  function quoted(quote: string) {
    i += 1
    let t = ''
    while (i < n && source[i] !== quote) {
      if (source[i] === '\n') {
        clean = false
        break
      }
      t += source[i] === '\\' ? escape() : source[i++]
    }
    i += 1
    output.push(t)
  }
  function template() {
    i += 1
    let t = ''
    while (i < n && source[i] !== '`') {
      if (source[i] === '\\') t += escape()
      else if (source[i] === '$' && source[i + 1] === '{') {
        i += 2
        t += ' ¤ '
        code(true)
      } else t += source[i++]
    }
    if (i >= n) clean = false
    i += 1
    output.push(t)
  }
  function regex() {
    i += 1
    let inClass = false
    while (i < n && source[i] !== '\n' && (inClass || source[i] !== '/')) {
      if (source[i] === '\\') i += 1
      else if (source[i] === '[') inClass = true
      else if (source[i] === ']') inClass = false
      i += 1
    }
    i += 1
    while (i < n && /[a-z]/.test(source[i])) i += 1
  }
  /** Reads code; if `betweenBraces`, ends on the closing brace of the `${` that opened it. */
  function code(betweenBraces: boolean) {
    let braces = 0
    let last = ''
    while (i < n) {
      const c = source[i]
      if (c === '/' && source[i + 1] === '/') {
        while (i < n && source[i] !== '\n') i += 1
      } else if (c === '/' && source[i + 1] === '*') {
        const f = source.indexOf('*/', i + 2)
        i = f < 0 ? n : f + 2
      } else if (c === '"' || c === "'") {
        quoted(c)
        last = c
      } else if (c === '`') {
        template()
        last = c
      } else if (c === '/' && (last === '' || '(,=:[!&|?{};'.includes(last) || /(?:^|[^\w$])(?:return|typeof|case)\s*$/.test(source.slice(Math.max(0, i - 12), i)))) {
        regex()
        last = c
      } else {
        if (betweenBraces && c === '{') braces += 1
        else if (betweenBraces && c === '}') {
          if (braces === 0) {
            i += 1
            return
          }
          braces -= 1
        }
        if (!/\s/.test(c)) last = c
        i += 1
      }
    }
    if (betweenBraces) clean = false
  }
  code(false)
  return { texts: output, clean }
}

/**
 * The demo texts with their origin: only `es.demo` now. The literals of `api/demo*.ts` stopped being Spanish with phase 6 of the
 * translations plan (the log and the errors' raw text are English, D-3 and D-10): `api/demo*.test.ts` compares them with the
 * core's English texts.
 */
function mockupTexts(): { texts: [string, string][]; dirty: string[] } {
  const output: [string, string][] = []
  texts(es.demo, 'es.demo', output)
  return { texts: output, dirty: [] }
}

const { demo: _mimicsCore, ...own } = es
const ownTexts: [string, string][] = []
texts(own, '', ownTexts)
const mockup = mockupTexts()
const mockupTextList = mockup.texts

describe('the address of the texts is neutral', () => {
  it('really walks the texts (hundreds of strings)', () => {
    expect(ownTexts.length).toBeGreaterThan(300)
  })

  it('no text addresses a «tú»: no pronouns and no second-person forms', () => {
    const bad = ownTexts.flatMap(([path, text]) => problemsOf(text).map((p) => `${path}: ${p} in «${text.slice(0, 90)}»`))
    expect(bad).toEqual([])
  })

  it('the rule itself works: it catches the usual forms and also the verbs nobody put on a list', () => {
    for (const bad of [
      'la app te avisa antes', 'Puedes exportarlos', 'si cierras sin guardar', 'Los que no cambies', 'Elegida por ti', 'si querías 1200',
      // The ones that slipped through: they were not on the blacklist of forms.
      '¿has puesto una fracción?', 'luego podrás editar', 'verás el aviso', 'si hayas cambiado algo', 'no debes hacerlo', 'cuando estés listo',
      'ya hiciste el cambio', 'vosotros sentís', 'tenéis que elegir', 'sois los dueños', 'vais a perder', 'no te vayas', 'sabrías qué hacer',
    ]) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of [
      'la app avisa antes', 'Se pueden exportar', 'si se cierra sin guardar', 'Guarda o descarta los cambios', 'Elige un juego',
      'parece una fracción (0,12) y no un porcentaje (12)', 'se creará un perfil', 'los ajustes avanzados', 'las entradas y las salidas',
    ]) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  it('a homograph («nombres», «pruebas») after «si», «no», «que»… reads as a verb and fails', () => {
    for (const bad of ['si nombres el perfil', 'no pruebas el cambio', 'que ajustes el umbral', 'cuando valores el cambio']) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of ['los nombres de los perfiles', 'usa nombres de más de una letra', 'las pruebas de uso', 'sin nombres repetidos']) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  // What the rule did not see.
  it('the imperative with «te» attached is seen: «asegúrate», «fíjate», «cuídate», «pregúntate» and the irregular ones', () => {
    for (const bad of [
      'asegúrate de guardar', 'Fíjate en el aviso', 'Cuídate de no cerrar', 'pregúntate si hace falta', 'Escúchate con calma', 'Tómate un momento',
      'ponte en contacto', 'Hazte con el perfil', 'vete a Juegos', 'date prisa', 'Vuélvete a la lista',
    ]) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of [
      'Asegura que el mando está conectado', 'Fija el valor', 'una parte del recorrido', 'el siguiente paso', 'durante el arranque', 'el ajuste y el preajuste',
      'del frente al norte', 'con más fuerte presión', 'el cliente y la fuente',
      // Nouns in -ate, -ete…: without an accent mark on the previous vowel they are not an imperative with «te».
      'el tomate y el paquete', 'un empate', 'el combate',
    ]) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  it('voseo is seen: «guardá», «elegí», «poné», «podés», «tenés», «sos»', () => {
    for (const bad of ['guardá el perfil', 'Elegí un juego', 'poné el valor en 12', 'mirá el aviso', 'podés cambiarlo', 'si tenés dudas', 'vos sos el dueño', 'si sos el dueño', 'Cerrá la ventana', 'sentí la diferencia']) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of ['Guarda el perfil', 'Elige un juego', 'Pon el valor en 12', 'Mira el aviso', 'se puede cambiar']) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  it('«tuyo», «tuya», «tuyos», «tuyas», «usted», «ustedes» and «os» are seen as pronouns', () => {
    for (const bad of ['el perfil es tuyo', 'la copia tuya', 'los ajustes tuyos', 'las filas tuyas', 'si usted quiere', 'a ustedes les toca', 'os avisa antes']) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of ['el perfil es propio', 'los ajustes de este perfil', 'sin la copia', 'se avisa antes']) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  it('a homograph after an adverb or a conjunction that opens a verb fails: «Entonces ajustes», «siempre pruebas»', () => {
    for (const bad of [
      'Entonces ajustes el umbral', 'siempre pruebas el cambio', 'luego valores el resultado', 'ya no nombres el perfil', 'pero ajustes el valor',
      'porque cuentas con ello', 'normalmente nombres el perfil', 'aunque ajustes poco', 'todavía pruebas', 'tampoco valores', 'nunca nombres', 'Quizá valores el cambio',
      'lo ajustes', 'te ajustes',
    ]) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of [
      // With a comma, a colon or a parenthesis in between they are two different things.
      'Entonces, ajustes avanzados', 'Siempre: pruebas de uso', 'luego (valores del mando)',
      // An imperative with its object, or an article, a preposition or a number before it.
      'Elige valores entre 0 y 1', 'Escribe nombres cortos', 'con 3 pruebas', 'de ajustes', 'los ajustes', 'sus valores', 'otros perfiles', 'dos pruebas',
      // A list, or an identifier (`fijar_umbral`) in between, which is not prose and breaks the sentence.
      'carpeta, perfiles y juegos', 'umbrales y ajustes', 'si fijar_umbral ajustes',
    ]) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  // Voseo with the pronoun attached, and the adverbs that open a verb.
  it('voseo with the pronoun attached is seen: «guardalo», «ponelo», «cambialo», «mostrame», «decime»', () => {
    for (const bad of [
      'guardalo ahora', 'Ponelo en 12', 'cambialo si hace falta', 'mostrame el aviso', 'decime cuál', 'guardala antes de salir',
      'dejalos como están', 'avisanos del cambio', 'fijale un valor', 'elegilas de la lista', 'dejales el valor', 'Hacelo de nuevo', 'pasame el valor', 'enseñale el aviso',
    ]) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of [
      // The neutral imperative with the pronoun attached carries an accent mark when it is proparoxytone, or is short: it is not voseo.
      'Guárdalo antes de salir', 'Cámbialo si hace falta', 'Muéstrame el aviso', 'Pásame el valor', 'enchúfalo', 'Escríbelo aquí', 'ponlo en 12', 'hazlo de nuevo',
      'Dime cuál', 'dale un valor', 'Guarda el perfil',
      // A stem of fewer than three letters («bu-e-nos»), a vowel that is not a, e, i («consola») or a pronoun that does not close the word
      // («implementación»): it is not voseo.
      'los buenos valores', 'la consola', 'la implementación',
    ]) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  it('«después», «antes», «primero», «mejor», «pues», «así» and «mientras» open a verb: a homograph right after them fails', () => {
    for (const bad of [
      'después ajustes el umbral', 'antes pruebas el cambio', 'Primero nombres el perfil', 'mejor valores el cambio', 'así pruebas el cambio',
      'mientras nombres el perfil', 'cuando ajustes el valor', 'si cuentas con ello', 'casi valores el cambio', 'peor nombres el perfil', 'acaso ajustes algo',
    ]) {
      expect(problemsOf(bad), bad).not.toEqual([])
    }
    for (const good of [
      // With a comma, a colon or a parenthesis in between, or an article after it, a noun is read.
      'Después, ajustes avanzados', 'Primero: pruebas de uso', 'Así (valores del mando)', 'antes de los ajustes', 'después de las pruebas', 'mejor con los valores',
      // At the start of a sentence, a homograph is a noun («Ajustes avanzados»): the rule does not see it and does not flag it.
      'Ajustes avanzados', 'Pruebas de uso', 'Valores del mando',
    ]) {
      expect(problemsOf(good), good).toEqual([])
    }
  })

  // «pues», «además», «apenas» and «ojalá» end like a second person: today they fail on their own if they appear. If they are ever
  // catalogued (they are common words), the homograph after them must keep failing; that is why it is tested with a catalogue of its own.
  it('«pues», «además», «apenas» and «ojalá» also open a verb once they are catalogued', () => {
    const withIt = catalogOf({ ...EXCEPTIONS, 'adverb or conjunction': ['pues', 'además', 'apenas', 'ojalá'] })
    for (const bad of ['pues ajustes poco', 'además pruebas el cambio', 'apenas ajustes nada', 'ojalá valores el cambio']) {
      expect(problemsOf(bad, withIt), bad).not.toEqual([])
    }
    for (const good of ['pues, ajustes avanzados', 'además (valores del mando)', 'pues bien, elige un juego', 'ojalá: pruebas de uso']) {
      expect(problemsOf(good, withIt), good).toEqual([])
    }
  })
})

describe('the literal reader of the mock-up', () => {
  it('reads strings in single and double quotes and templates, with their escapes', () => {
    const { texts: t, clean } = literals('const a = "Hola"; const b = \'x\\\'y\'; const c = `uno ${a} dos`; const d = "\\u00e1\\n"')
    expect(t).toEqual(['Hola', "x'y", 'uno  ¤  dos', 'á '])
    expect(clean).toBe(true)
  })

  it('reads multi-line templates and nested ones', () => {
    const source = ['const a = `Primera línea', 'segunda línea ${cond ? `con ${x} dentro` : "o no"}', 'tercera`', 'const b = 1'].join('\n')
    const { texts: t, clean } = literals(source)
    expect(clean).toBe(true)
    expect(t).toContain('Primera línea\nsegunda línea  ¤ \ntercera')
    expect(t).toContain('con  ¤  dentro')
    expect(t).toContain('o no')
  })

  it('skips comments and regular expressions with quotes', () => {
    const source = ['// "no es un texto"', '/* `ni este` */', "const r = /['`]/g", "const s = x.replace(/[\"]/g, '').split(/[\\\\/]/)", 'const t = "sí"'].join('\n')
    const { texts: t, clean } = literals(source)
    expect(clean).toBe(true)
    expect(t).toEqual(['', 'sí'])
  })

  it('says it got lost if a string is left unclosed', () => {
    expect(literals('const a = "sin cerrar\nconst b = 1').clean).toBe(false)
    expect(literals('const a = `sin cerrar').clean).toBe(false)
    expect(literals('const a = `${sin cerrar`').clean).toBe(false)
  })
})

describe('the mock-up, which imitates what the core says, is neutral too', () => {
  it('really walks `es.demo`', () => {
    expect(mockupTextList.filter(([o]) => o.startsWith('es.demo')).length).toBeGreaterThan(30)
  })

  it('the reader does not get lost in any file of the mock-up', () => {
    expect(mockup.dirty).toEqual([])
  })

  it('`es.demo` does not address a «tú»', () => {
    const bad = mockupTextList.flatMap(([origin, text]) => problemsOf(text).map((p) => `${origin}: ${p} in «${text.slice(0, 90)}»`))
    expect(bad).toEqual([])
  })

  // Today there is no multi-line template in `demo*.ts`, but if one appears with a
  // second person it must fail (before, the reader, which did not cross line breaks, did not even see it).
  it('a multi-line template with a second person in the mock-up fails', () => {
    const source = ['export const aviso = `El perfil se guarda', 'en el mando. Si quieres, puedes ${accion}', 'o cancelar.`'].join('\n')
    const { texts: t, clean } = literals(source)
    expect(clean).toBe(true)
    expect(t.flatMap((x) => problemsOf(x)).length).toBeGreaterThan(0)
    const good = ['export const aviso = `El perfil se guarda', 'en el mando. Si se quiere, se puede ${accion}', 'o cancelar.`'].join('\n')
    expect(literals(good).texts.flatMap((x) => problemsOf(x))).toEqual([])
  })
})

describe('the exceptions are exactly the ones needed', () => {
  const views = new Set([...ownTexts, ...mockupTextList].flatMap(([, t]) => doubtfulOf(t)))

  it('every word of the texts with a second-person ending is catalogued', () => {
    expect([...views].filter((p) => !CATALOGED.has(p)).sort()).toEqual([])
  })

  it('every exception is still needed: it appears in the texts and ends like a second person', () => {
    expect([...CATALOGED].filter((p) => !views.has(p)).sort()).toEqual([])
    expect([...CATALOGED].filter((p) => !looksLikeSecondPerson(p)).sort()).toEqual([])
  })

  it('no exception is under two reasons', () => {
    expect(Object.values(EXCEPTIONS).flat().length).toBe(CATALOGED.size)
  })

  it('the catalogue works: a new word with that ending comes out as doubtful, and the neutral imperative does not', () => {
    expect(doubtfulOf('las tuercas y los tornillos')).toEqual(['las', 'tuercas'])
    expect(doubtfulOf('Guarda o descarta; elige un juego')).toEqual([])
    expect(doubtfulOf('se guardará, asegúrate y guardá')).toEqual(['guardará', 'asegúrate', 'guardá'])
  })
})

// ====================================================================================================
// PLAIN SPANISH (was `tests/plain-texts.test.ts`)
//
// Plain Spanish in the texts: the sentences that describe what the controller does read as a description, not as a log
// of commands nor as an order addressed to the person, and the interface shows no command-line arguments or environment variables.
//
// The two folder-origin rows that used to name `--profiles` and `CONFIGURATOR_PROFILES` now say the same without arguments or variables
// (the argument stays in the diagnostics report); `app/README.md` cites them and `used-texts.test.ts` checks it. The texts of the advanced
// settings come from `crates/profiles/src/advanced.rs` (watched by `profiles/tests/advanced.rs`; here, their demo mirror, which
// `api/demo-advanced.test.ts` compares with the core's catalogue). No setting has «fracción» or «exponente» as a unit any more.

describe('plain Spanish in the texts (G-12)', () => {
  it('the notice of «Poner a cero» and that of «Calibrar joystick» say what the controller has done', () => {
    expect(es.notices.zeroDone).toBe('Hecho: el mando toma la presión de ahora como cero.')
    expect(es.notices.calibrateDone).toBe('Hecho: el mando toma la posición de ahora como centro del joystick.')
  })

  it('the factory profile notice describes what the controller does instead of telling the person to «dejar de usar»', () => {
    expect(es.factory.text).toContain('El mando deja el perfil de fábrica en cuanto se prueba o se guarda un perfil en él.')
    expect(es.factory.text).not.toMatch(/Deja de usar/)
  })

  it('the trigger preset button says what it does; the numbers go in the help below', () => {
    expect(es.advanced.preset.button).toBe('Tubo izquierdo como gatillo proporcional')
    expect(es.advanced.preset.text).toContain('suelta 3, suave 6, fuerte 12 y máximo 60 %')
  })

  const all: [string, string][] = []
  walkTexts(es, '', all)

  const outside = (regex: RegExp, allowed: string[] = []) =>
    [...new Set(all.filter(([path, t]) => regex.test(t) && !allowed.includes(withoutParentheses(path))).map(([path, t]) => `${withoutParentheses(path)}: «${t}»`))]

  it('no text is a «Pedido al mando»: that is a log of commands, not a sentence', () => {
    expect(outside(/Pedido al mando/)).toEqual([])
  })

  it('no button or caption shows a list of numbers separated by slashes without saying what they are', () => {
    expect(outside(/\(\d+(\/\d+){2,}\)/)).toEqual([])
  })

  it('the interface shows no command-line arguments or environment variables', () => {
    expect(outside(/(^|\s|\()--[a-z]+|\b[A-Z]{4,}_[A-Z_]{3,}\b/)).toEqual([])
  })

  it('the folder set when opening the app, by the argument or by the variable, is described the same way: by whoever installed the app', () => {
    expect(es.profilesFolder.origin.argument).toBe('Fijada al abrir la app por quien la instaló')
    expect(es.profilesFolder.origin.environment).toBe('Fijada al abrir la app por quien la instaló')
  })
})
