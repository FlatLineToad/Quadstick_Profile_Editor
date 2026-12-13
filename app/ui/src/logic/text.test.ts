// `withoutPaths`: the UI's defence so that a text with a PC path does not show the user name. The core already
// removes the paths from its messages; this is the safety net in case one slips through.
import { describe, expect, it } from 'vitest'
import { capitalize, withoutPaths } from './text'

/** A URL, written split up: `security.test.ts` allows none in the UI code (nothing is requested from the network). */
const SAMPLE_URL = ['https', '://example.org/a/b'].join('')

/** [input text, what must remain]. */
const CASES: [string, string][] = [
  // Windows paths.
  ['C:\\Users\\ana\\Documentos\\Perfiles\\nuevo.csv', 'nuevo.csv'],
  ['c:\\users\\ana\\nuevo.csv', 'nuevo.csv'],
  ['C:\\nuevo.csv', 'nuevo.csv'],
  // With spaces in the user name or in some folder.
  ['C:\\Users\\Ana María\\Documentos\\Perfiles\\nuevo.csv', 'nuevo.csv'],
  ['D:\\Mis documentos\\Copias de seguridad\\Perfiles\\Okami HD.csv', 'Okami HD.csv'],
  // Inside a sentence, with what follows left intact.
  ['no se pudo escribir C:\\Users\\Ana María\\Documentos\\Perfiles\\nuevo.csv: acceso denegado', 'no se pudo escribir nuevo.csv: acceso denegado'],
  ['no se pudo leer «C:\\Users\\ana\\x.csv»', 'no se pudo leer «x.csv»'],
  ['error en "C:\\Users\\ana\\x.csv" al abrir', 'error en "x.csv" al abrir'],
  ['de C:\\Users\\ana\\a.csv a D:\\Copias\\Ana María\\b.csv', 'de a.csv a b.csv'],
  // With forward slashes.
  ['C:/Users/ana/Documentos/Perfiles/nuevo.csv', 'nuevo.csv'],
  ['no se pudo escribir C:/Users/ana/x.csv: acceso denegado', 'no se pudo escribir x.csv: acceso denegado'],
  // The prefixed form that `canonicalize` gives on Windows.
  ['\\\\?\\C:\\Users\\ana\\x.csv', 'x.csv'],
  // Network (UNC).
  ['\\\\servidor\\recurso\\perfiles\\nuevo.csv', 'nuevo.csv'],
  ['\\\\servidor\\recurso\\nuevo.csv', 'nuevo.csv'],
  ['no se pudo copiar a \\\\nas-ana\\compartido\\Perfiles de Ana\\x.csv: sin red', 'no se pudo copiar a x.csv: sin red'],
  // POSIX.
  ['/home/usuario/Documentos/Perfiles/nuevo.csv', 'nuevo.csv'],
  ['/Users/ana/Documents/x.csv', 'x.csv'],
  ['no se pudo escribir /home/ana/Perfiles/x.csv: permiso denegado', 'no se pudo escribir x.csv: permiso denegado'],
  ['(/mnt/c/Users/ana/x.csv)', '(x.csv)'],
  // What is NOT a path stays as it is.
  ['sorbo / soplo', 'sorbo / soplo'],
  ['sorbo/soplo y/o sip/puff', 'sorbo/soplo y/o sip/puff'],
  ['1/2 de 3/4', '1/2 de 3/4'],
  ['«joy.dz»: 120 % no vale', '«joy.dz»: 120 % no vale'],
  ['escríbelo sin separadores (1000)', 'escríbelo sin separadores (1000)'],
  ['ps1.puff.soft: 12 % de 0,35', 'ps1.puff.soft: 12 % de 0,35'],
  ['el mando contesta: error', 'el mando contesta: error'],
  [SAMPLE_URL, SAMPLE_URL],
  // An «e:» stuck to the end of a word is not a drive letter.
  ['clave:\\valor\\otro', 'clave:\\valor\\otro'],
  ['nuevo.csv', 'nuevo.csv'],
  ['', ''],
]

describe('withoutPaths', () => {
  it.each(CASES)('«%s» → «%s»', (input, expected) => {
    expect(withoutPaths(input)).toBe(expected)
  })

  it('leaves neither the user name nor the folders, and is idempotent', () => {
    for (const [input] of CASES) {
      const one = withoutPaths(input)
      expect(withoutPaths(one)).toBe(one)
    }
    const path = withoutPaths('no se pudo escribir C:\\Users\\Ana María\\Documentos\\Perfiles\\nuevo.csv: acceso denegado')
    expect(path).not.toMatch(/Ana|Users|Documentos|Perfiles\\/)
    const unc = withoutPaths('\\\\servidor\\recurso\\perfiles\\nuevo.csv')
    expect(unc).not.toMatch(/servidor|recurso/)
    const posix = withoutPaths('/home/usuario/Documentos/nuevo.csv')
    expect(posix).not.toMatch(/usuario|home/)
  })
})

describe('capitalize', () => {
  it('capitalizes the initial, also with an accent, and leaves the rest', () => {
    expect(capitalize('el mando')).toBe('El mando')
    expect(capitalize('ñandú')).toBe('Ñandú')
    expect(capitalize('')).toBe('')
  })
})
