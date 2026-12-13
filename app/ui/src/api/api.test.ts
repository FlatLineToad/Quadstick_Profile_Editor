// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EVENTS, COMMANDS } from './api'

/** `controller_state` → `controllerState`, `convert_to_xbox` → `convertToXbox`. */
function toCamel(name: string): string {
  return name.replace(/_([a-z])/g, (_, l: string) => l.toUpperCase())
}

const PATH_COMMANDS = new URL('../../../src-tauri/src/commands.rs', import.meta.url)
const PATH_EVENTS = new URL('../../../src-tauri/src/events.rs', import.meta.url)

/** The commands of `handler()` and each one's arguments, read from the Rust. */
function rustCommands(): Map<string, string[]> {
  const rust = readFileSync(PATH_COMMANDS, 'utf8')
  const list = /generate_handler!\[([^\]]*)\]/.exec(rust)
  if (!list) throw new Error('generate_handler! not found in commands.rs')
  const names = list[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const argsByName = new Map<string, string[]>()
  for (const name of names) {
    const signature = new RegExp(`pub async fn ${name}(?:<[^>]*>)?\\(([\\s\\S]*?)\\)\\s*->`).exec(rust)
    if (!signature) throw new Error(`command ${name} not found`)
    const args = signature[1]
      .replace(/State<'_, AppState>/g, 'X')
      .replace(/AppHandle<R>/g, 'X')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => p.split(':')[0].trim())
      .filter((p) => p !== 'state' && p !== 'app')
      .map(toCamel)
    argsByName.set(name, args)
  }
  return argsByName
}

describe('contract with the Tauri layer', () => {
  it('there is one method per command of handler(), with the same name in camelCase', () => {
    const rust = rustCommands()
    expect(rust.size).toBe(75)
    const methods = Object.keys(COMMANDS).sort()
    expect(methods).toEqual([...rust.keys()].map(toCamel).sort())
    for (const [command, args] of rust) {
      const input = COMMANDS[toCamel(command) as keyof typeof COMMANDS]
      expect(input.command).toBe(command)
      expect([...input.args]).toEqual(args)
    }
  })

  it('listens to the six events the Tauri layer emits', () => {
    const rust = readFileSync(PATH_EVENTS, 'utf8')
    const names = [...rust.matchAll(/pub const EVENT_\w+: &str = "(\w+)";/g)].map((m) => m[1])
    expect(names).toHaveLength(6)
    expect([...EVENTS].sort()).toEqual(names.sort())
  })
})
