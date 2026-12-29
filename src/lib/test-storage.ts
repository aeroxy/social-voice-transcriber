/** A stand-in for `chrome.storage.local`, installed on `globalThis.chrome`; only what the code touches. */
export function installFakeStorage(seed: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...seed }
  ;(globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string | string[] | null) => {
          if (key === null) return { ...data }
          const keys = Array.isArray(key) ? key : [key]
          return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]))
        },
        set: async (items: Record<string, unknown>) => void Object.assign(data, items),
        remove: async (keys: string[]) => void keys.forEach((k) => delete data[k]),
      },
    },
  }
  return data
}
