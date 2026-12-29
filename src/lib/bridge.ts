import * as store from './transcript-store'
import type { Site } from './transcript-store'

/**
 * Hands stored transcripts to other code on the page that asks for them.
 *
 * Written for Date Bro, whose chat imports run in the page's main world. A voice
 * note comes out of those as a bare "voice message 0:42"; the words are here, in
 * this extension's storage, which another extension cannot read. The page is
 * the one place both run, so the handoff goes through it: no extension ids, no
 * extra permission.
 *
 * Read-only, and it only hands back what was already transcribed. Nothing asked
 * through here reaches QuillBot: that still takes a click on the button.
 * Anything on the page can ask, which means the site itself, and it holds the
 * audio these were made from.
 *
 *   ask:    window.postMessage({ svt: 'transcripts?', nonce, items: [{ id, audio }] })
 *   answer: window.postMessage({ svt: 'transcripts', nonce, texts: { [id]: text } })
 *
 * `id` and `audio` are as `transcript-store.ts` tabulates them for the site the
 * page is on. An entry made from other audio is left out, as `get` leaves it out.
 */

/** Set on `<html>` once this is listening, to the site's code, so an asker knows whether to ask. */
export const BRIDGE_ATTR = 'data-svt-bridge'
/** A bound on one ask, so a malformed one can't turn into an unbounded storage read. */
const MAX_ITEMS = 20000

type Item = { id: string; audio: string }
export type Answer = { svt: 'transcripts'; nonce: string; texts: Record<string, string> }

/** The reply to a message, or null when the message is not an ask. */
export async function answer(site: Site, data: unknown): Promise<Answer | null> {
  if (typeof data !== 'object' || data === null) return null
  const { svt, nonce, items } = data as Record<string, unknown>
  if (svt !== 'transcripts?' || typeof nonce !== 'string' || !Array.isArray(items)) return null
  const asked = items
    .slice(0, MAX_ITEMS)
    .filter(
      (i): i is Item =>
        typeof i === 'object' &&
        i !== null &&
        typeof (i as Item).id === 'string' &&
        typeof (i as Item).audio === 'string',
    )
  let texts: Record<string, string> = {}
  try {
    texts = await store.getMany(site, asked)
  } catch {
    // The extension was reloaded under a live page. Answered all the same, empty,
    // so the asker isn't left waiting out its timeout.
  }
  return { svt: 'transcripts', nonce, texts }
}

export function startBridge(site: Site, win: Window = window): void {
  win.addEventListener('message', (event) => {
    // Only the page itself, not a frame inside it.
    if (event.source !== win) return
    void answer(site, event.data).then((reply) => {
      if (reply) win.postMessage(reply, win.location.origin)
    })
  })
  win.document.documentElement.setAttribute(BRIDGE_ATTR, site)
}
