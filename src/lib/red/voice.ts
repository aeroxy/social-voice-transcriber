/**
 * RED (小红书 / Xiaohongshu) voice messages: finding them in the DOM, and reading
 * their audio out of the IM API.
 *
 * A message row carries its own identity as attributes, so a bubble is joined to
 * its message exactly, nothing inferred:
 *
 *   <div class="chat-item" data-store-id="105" data-message-id="…" data-content-type="9">
 *     … <div class="chat-item__bubble chat-item__bubble--voice"> …
 *
 * Content type 9 is a voice message. Its audio is not in the DOM until played;
 * the IM history API hands it back, one message at a time when asked with
 * `last_id = start_id = <store id>`. The message's `content` is a JSON string
 * whose own `content` is another JSON string:
 *
 *   { link: 'https://msg-video.xhscdn.com/audio/…', voiceFileId, duration, … }
 *
 * `link` is a plain MP4/AAC file on RED's CDN, no signing. `voiceFileId` is the
 * audio's identity, which the transcript cache stamps entries with.
 */

export const VOICE_CONTENT_TYPE = '9'

export interface FoundClip {
  messageId: string
  storeId: string
  /** The voice bubble — where the transcript gets mounted. */
  bubble: HTMLElement
}

/** Every voice message currently rendered in the thread, in DOM order. */
export function findClips(root: ParentNode = document): FoundClip[] {
  const found: FoundClip[] = []
  for (const row of root.querySelectorAll<HTMLElement>(
    `.chat-item[data-content-type="${VOICE_CONTENT_TYPE}"]`,
  )) {
    const messageId = row.getAttribute('data-message-id')
    const storeId = row.getAttribute('data-store-id')
    const bubble = row.querySelector<HTMLElement>('.chat-item__bubble--voice')
    if (!messageId || !storeId || !/^\d+$/.test(storeId) || !bubble) continue
    found.push({ messageId, storeId, bubble })
  }
  return found
}

/**
 * The other person's id, from either url that opens a thread: `/chat/<id>` from
 * the chat list, `/chat?openUid=<id>` from the message page.
 */
export function peerFrom(loc: { pathname: string; search: string }): string | null {
  return (
    loc.pathname.match(/\/chat\/([^/?#]+)/)?.[1] ||
    new URLSearchParams(loc.search).get('openUid') ||
    null
  )
}

export interface Voice {
  link: string
  voiceFileId: string
}

/** A history row's audio, or null when it isn't a voice message or lacks either field. */
export function voiceOf(row: { content?: unknown }): Voice | null {
  try {
    const outer = JSON.parse(String(row.content ?? '')) as { content_type?: unknown; content?: unknown }
    if (String(outer.content_type) !== VOICE_CONTENT_TYPE) return null
    const inner = JSON.parse(String(outer.content ?? '')) as { link?: unknown; voiceFileId?: unknown }
    if (typeof inner.link !== 'string' || typeof inner.voiceFileId !== 'string' || !inner.voiceFileId) {
      return null
    }
    return { link: inner.link, voiceFileId: inner.voiceFileId }
  } catch {
    return null
  }
}

/**
 * DOM events between the isolated content script and the main-world one, which
 * is the only place the IM API can be called from: the page patches
 * `window.fetch` to sign every request, and unsigned calls are refused. Details
 * are JSON strings, since a primitive crosses the world boundary intact and an
 * object does not.
 */
export const VOICE_REQUEST_EVENT = 'svt:red-voice-request'
export const VOICE_REPLY_EVENT = 'svt:red-voice-reply'

export interface VoiceRequest {
  req: string
  messageId: string
  storeId: string
}

export type VoiceReply = { req: string } & ({ ok: true; voice: Voice } | { ok: false; error: string })
