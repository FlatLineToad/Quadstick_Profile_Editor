// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createLoader } from './loader'

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const empty = () => new Promise((r) => setTimeout(r, 0))

describe('lazy loader of covers', () => {
  it('never has more than 2 requests at once', async () => {
    let active = 0
    let maximum = 0
    const pending = new Map<number, ReturnType<typeof deferred<string>>>()
    const loader = createLoader<number, string>((k) => {
      active++
      maximum = Math.max(maximum, active)
      const d = deferred<string>()
      pending.set(k, d)
      return d.promise.finally(() => active--)
    }, 2)

    const results = [1, 2, 3, 4, 5].map((k) => loader.load(k))
    await empty()
    expect(active).toBe(2)
    expect([...pending.keys()]).toEqual([1, 2])
    for (const k of [1, 2, 3, 4, 5]) {
      while (!pending.has(k)) await empty()
      pending.get(k)!.resolve(`c${k}`)
      await empty()
      expect(active).toBeLessThanOrEqual(2)
    }
    expect(await Promise.all(results)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5'])
    expect(maximum).toBe(2)
  })

  it('does not request the same thing twice and keeps what was loaded', async () => {
    let calls = 0
    const loader = createLoader<number, string>(async (k) => {
      calls++
      return `c${k}`
    }, 2)
    const [a, b] = await Promise.all([loader.load(7), loader.load(7)])
    expect(a).toBe('c7')
    expect(b).toBe('c7')
    expect(calls).toBe(1)
    expect(loader.inCache(7)).toEqual({ value: 'c7' })
    expect(loader.inCache(8)).toBeUndefined()
    await loader.load(7)
    expect(calls).toBe(1)
  })

  it('forget drops the cached value and the next load asks again', async () => {
    let calls = 0
    const loader = createLoader<string, string>(async (k) => `${k}${++calls}`, 2)
    expect(await loader.load('a')).toBe('a1')
    expect(await loader.load('b')).toBe('b2')
    loader.forget('a')
    expect(loader.inCache('a')).toBeUndefined()
    // Only that key: the other one stays.
    expect(loader.inCache('b')).toEqual({ value: 'b2' })
    expect(await loader.load('a')).toBe('a3')
    expect(loader.inCache('a')).toEqual({ value: 'a3' })
    // Forgetting a key that was never loaded does nothing.
    loader.forget('c')
    expect(calls).toBe(3)
  })

  it('a request in flight when its key is forgotten does not fill the cache with the old value', async () => {
    const pending: ReturnType<typeof deferred<string>>[] = []
    const loader = createLoader<string, string>(() => {
      const d = deferred<string>()
      pending.push(d)
      return d.promise
    }, 2)
    const old = loader.load('a')
    await empty()
    loader.forget('a')
    // A load after the forget asks again instead of waiting for the old request.
    const fresh = loader.load('a')
    await empty()
    expect(pending).toHaveLength(2)
    pending[0].resolve('old')
    expect(await old).toBe('old')
    expect(loader.inCache('a')).toBeUndefined()
    pending[1].resolve('new')
    expect(await fresh).toBe('new')
    expect(loader.inCache('a')).toEqual({ value: 'new' })
  })

  it('forget bumps the key version and tells whoever watches that key, and only that key', () => {
    const loader = createLoader<string, string>(async (k) => k, 2)
    expect(loader.version('a')).toBe(0)
    const seenA: number[] = []
    const seenB: number[] = []
    const stopA = loader.watch('a', () => seenA.push(loader.version('a')))
    loader.watch('b', () => seenB.push(loader.version('b')))
    loader.forget('a')
    loader.forget('a')
    expect(loader.version('a')).toBe(2)
    expect(loader.version('b')).toBe(0)
    expect(seenA).toEqual([1, 2])
    expect(seenB).toEqual([])
    // Once it stops watching, it is no longer told.
    stopA()
    loader.forget('a')
    expect(seenA).toEqual([1, 2])
    expect(loader.version('a')).toBe(3)
  })

  it('a failure frees the slot and does not stay in the cache', async () => {
    let n = 0
    const loader = createLoader<number, string>(async () => {
      n++
      if (n === 1) throw new Error('failed')
      return 'fine'
    }, 1)
    await expect(loader.load(1)).rejects.toThrow('failed')
    expect(loader.inCache(1)).toBeUndefined()
    expect(await loader.load(1)).toBe('fine')
  })
})
