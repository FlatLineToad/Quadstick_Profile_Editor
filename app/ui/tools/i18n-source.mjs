// Writes `src/i18n/catalogs/<code>.source.json` for every translation: the English each entry was translated from.
// Run it AFTER reviewing the entries that `src/i18n/parity.test.ts` lists as «traducción desfasada» (translations
// plan §4.3). It runs that test with `I18N_SOURCE=write`, which makes it write the records instead of comparing.
//
//   npm run i18n:source

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ui = fileURLToPath(new URL('..', import.meta.url))
const r = spawnSync('npx', ['vitest', 'run', 'src/i18n/parity.test.ts'], {
  cwd: ui,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, I18N_SOURCE: 'write' },
})
process.exit(r.status ?? 1)
