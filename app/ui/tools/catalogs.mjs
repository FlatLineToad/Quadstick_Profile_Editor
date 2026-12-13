// Loads the interface catalogs (`src/i18n/catalogs/<code>.ts`) from Node, for the walkthroughs of the real window.
//
// Node 24 strips types but cannot resolve the extension-less imports of `en.ts` (`../format`), so the catalogs are
// bundled first with `rolldown` (it comes with Vite) into a temporary folder and imported from there. Nothing is written
// inside the repo. The smoke test uses it for its English pass (translations plan §4.6 and §9: «that Node imports
// the catalogs»: it does not, and this is the way).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const CATALOGS = fileURLToPath(new URL('../src/i18n/catalogs/', import.meta.url))

/** `{ en, es, … }`: the catalog object of each requested language. */
export async function loadCatalogs(codes = ['en', 'es']) {
  const out = mkdtempSync(join(tmpdir(), 'catalogs-smoke-'))
  try {
    const result = {}
    for (const code of codes) {
      const bundle = await rolldown({ input: join(CATALOGS, `${code}.ts`), logLevel: 'silent' })
      await bundle.write({ dir: join(out, code), format: 'esm', entryFileNames: 'catalog.mjs' })
      await bundle.close()
      const module = await import(pathToFileURL(join(out, code, 'catalog.mjs')).href)
      result[code] = module[code]
    }
    return result
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}
