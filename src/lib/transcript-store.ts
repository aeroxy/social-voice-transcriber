/**
 * Transcripts, kept so they survive scrolling.
 *
 * Every site virtualises its thread: scroll a voice message out of view and the
 * bubble is destroyed, taking our injected transcript with it. Without a cache
 * every clip would be transcribed — and re-uploaded — each time it scrolled past.
 *
 * Keyed by site and the message's own id on that site, and stamped with the
 * identity of the audio the text was made from:
 *
 *   wa   id: the row's `data-id`              audio: the message's `filehash`
 *   ig   id: the attachment fbid              audio: the same fbid
 *   red  id: the row's `data-message-id`      audio: the message's `voiceFileId`
 *   dc   id: the message id                  audio: the attachment id
 *
 * `get` refuses an entry whose stamp doesn't match the message's current audio.
 * Do not "simplify" that away. The id says *which bubble* a transcript belongs
 * to; the audio stamp says *which clip* it was derived from, and only the second
 * can be checked. A WhatsApp profile was once found showing one voice note's
 * text under its neighbour, persistently, with every other check passing; the
 * stamp is what makes such an entry detectable and self-healing (a mismatch
 * reads as a miss, and the next transcription overwrites it).
 *
 * `chrome.storage.local` rather than IndexedDB: the records are a few hundred
 * bytes each against a 10MB quota, there is no schema to migrate, and content
 * scripts reach it directly.
 */

export type Site = 'wa' | 'ig' | 'red' | 'dc'

const PREFIX = 'transcript:'
/** Above this many stored transcripts, the oldest are dropped. */
const MAX_ENTRIES = 3000
const PRUNE_TO = 2400
/**
 * Writes tolerated between sweeps. Finding the oldest entries means reading
 * every key, so doing it on each save would put an O(all-storage) read on the
 * path of every transcription. Amortised instead.
 */
const WRITES_PER_SWEEP = 200
const COUNTER_KEY = 'transcript_writes_since_sweep'

export interface Entry {
  text: string
  /** When we stored it, used only for pruning. */
  at: number
  /** The identity of the audio this text was transcribed from: see the table above. */
  audio: string
}

export const keyFor = (site: Site, id: string) => `${PREFIX}${site}:${id}`

/** The stored transcript, but only if it was made from the audio named. */
export async function get(site: Site, id: string, audio: string): Promise<string | null> {
  const key = keyFor(site, id)
  const entry = (await chrome.storage.local.get(key))[key] as Entry | undefined
  return entry && entry.audio === audio ? entry.text : null
}

/** `get` for many messages of one site in one storage read, keyed by id. */
export async function getMany(
  site: Site,
  items: { id: string; audio: string }[],
): Promise<Record<string, string>> {
  if (!items.length) return {}
  const stored = await chrome.storage.local.get(items.map((i) => keyFor(site, i.id)))
  const texts: Record<string, string> = {}
  for (const { id, audio } of items) {
    const entry = stored[keyFor(site, id)] as Entry | undefined
    if (entry && entry.audio === audio) texts[id] = entry.text
  }
  return texts
}

export async function set(site: Site, id: string, audio: string, text: string): Promise<void> {
  await chrome.storage.local.set({
    [keyFor(site, id)]: { text, at: Date.now(), audio } satisfies Entry,
  })

  const { [COUNTER_KEY]: written } = await chrome.storage.local.get(COUNTER_KEY)
  const count = (typeof written === 'number' ? written : 0) + 1
  if (count < WRITES_PER_SWEEP) {
    await chrome.storage.local.set({ [COUNTER_KEY]: count })
    return
  }
  await chrome.storage.local.set({ [COUNTER_KEY]: 0 })
  await sweep()
}

/** Keeps storage from growing without limit over years of use. */
async function sweep(): Promise<void> {
  const all = await chrome.storage.local.get(null)
  const entries = Object.entries(all).filter(([k]) => k.startsWith(PREFIX))
  if (entries.length <= MAX_ENTRIES) return
  const oldestFirst = entries.sort(([, a], [, b]) => ((a as Entry).at ?? 0) - ((b as Entry).at ?? 0))
  await chrome.storage.local.remove(oldestFirst.slice(0, entries.length - PRUNE_TO).map(([k]) => k))
}

/** How many transcripts are cached right now, per site. */
export async function count(): Promise<Record<Site, number>> {
  const all = await chrome.storage.local.get(null)
  const counts: Record<Site, number> = { wa: 0, ig: 0, red: 0, dc: 0 }
  for (const k of Object.keys(all)) {
    if (!k.startsWith(PREFIX)) continue
    const site = k.slice(PREFIX.length).split(':')[0] as Site
    if (site in counts) counts[site]++
  }
  return counts
}

/**
 * Forget every cached transcript, and report how many went. Only this
 * extension's own keys: everything removed is re-derivable by transcribing again.
 */
export async function clearAll(): Promise<number> {
  const all = await chrome.storage.local.get(null)
  const keys = Object.keys(all).filter((k) => k.startsWith(PREFIX))
  await chrome.storage.local.remove([...keys, COUNTER_KEY])
  return keys.length
}
