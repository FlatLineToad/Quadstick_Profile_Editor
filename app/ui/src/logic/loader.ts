// A loader with a cache and a cap on simultaneous requests.
//
// For the cover art: the core looks at the Steam libraries with the lock held on each
// `cover`, so launching fifty at once is not advisable. Only the visible ones are requested, and at
// most `limit` (2) at the same time; the rest wait their turn in arrival order.

export interface Loader<K, V> {
  /** The value of `key`: from the cache, from a request in flight or from a new one. */
  load(key: K): Promise<V>
  /** The value already loaded, wrapped (to tell a loaded `null` from «not there»). */
  inCache(key: K): { value: V } | undefined
  /**
   * Drops what is known of `key` (a profile's cover that has just changed): the next `load` asks again. A request for it
   * still in flight keeps answering whoever asked, but no longer fills the cache nor answers a later `load`. Bumps the
   * key's `version` and tells whoever `watch`es it, so that what is on screen of it asks again.
   */
  forget(key: K): void
  /** How many times `key` has been forgotten (0 if never): what was loaded under an older version is stale. */
  version(key: K): number
  /** Calls `listener` each time `key` is forgotten. Gives back the function that stops it. */
  watch(key: K, listener: () => void): () => void
}

export function createLoader<K, V>(source: (key: K) => Promise<V>, limit = 2): Loader<K, V> {
  const cache = new Map<K, { value: V }>()
  const inProgress = new Map<K, Promise<V>>()
  const queue: (() => void)[] = []
  let active = 0
  const versions = new Map<K, number>()
  const watchers = new Map<K, Set<() => void>>()

  const next = () => {
    while (active < limit && queue.length > 0) {
      const start = queue.shift()!
      start()
    }
  }

  return {
    inCache: (key) => cache.get(key),
    forget(key) {
      cache.delete(key)
      inProgress.delete(key)
      versions.set(key, (versions.get(key) ?? 0) + 1)
      for (const listener of [...(watchers.get(key) ?? [])]) listener()
    },
    version: (key) => versions.get(key) ?? 0,
    watch(key, listener) {
      let those = watchers.get(key)
      if (!those) watchers.set(key, (those = new Set()))
      those.add(listener)
      return () => {
        those.delete(listener)
        if (those.size === 0 && watchers.get(key) === those) watchers.delete(key)
      }
    },
    load(key) {
      const saved = cache.get(key)
      if (saved) return Promise.resolve(saved.value)
      const pending = inProgress.get(key)
      if (pending) return pending

      // Only a request that is still the key's own (not forgotten meanwhile) fills the cache.
      const current = () => inProgress.get(key) === promise
      const promise: Promise<V> = new Promise<V>((resolve, reject) => {
        queue.push(() => {
          active++
          source(key)
            .then((value) => {
              if (current()) cache.set(key, { value })
              resolve(value)
            }, reject)
            .finally(() => {
              active--
              if (current()) inProgress.delete(key)
              next()
            })
        })
      })
      inProgress.set(key, promise)
      next()
      return promise
    },
  }
}
