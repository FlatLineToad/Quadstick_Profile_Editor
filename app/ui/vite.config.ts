/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, searchForWorkspaceRoot } from 'vite'

// The configurator's interface. Nothing from the network at run time: no fonts and no
// outside scripts (Tauri's CSP: default-src 'self').
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // Tauri loads `dist/` from its own protocol: relative paths.
  base: './',
  server: {
    port: 5173,
    strictPort: true,
    // «Créditos y licencias» shows the license of the copied library, outside this folder: the development server (and
    // Vitest) have to be allowed to serve it; the build reads it either way. Its folder, not the file: Vite also checks
    // the id with its query (`LICENSE?raw`), which only a folder contains.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), fileURLToPath(new URL('../vendor/qcm-config', import.meta.url))] },
  },
  build: { target: 'es2022' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
    css: false,
    restoreMocks: true,
    // With the machine loaded, the longest interface tests (axe, «the four screens») exhaust the default 5 s, and with one
    // process per core they get in each other's way: plain `npm test` has to pass as in the review, without flags.
    testTimeout: 60_000,
    maxWorkers: 3,
  },
})
