/**
 * Discord voice messages, found in the DOM. Unlike the other sites, everything a
 * transcription needs is already on the page: the player carries its own
 * `<audio>`, whose source is the clip on Discord’s CDN, and the row carries the
 * message id.
 *
 *   <li id="chat-messages-<channel>-<message>">
 *     … <div class="nonVisualMediaItem_…">
 *         … <audio preload="none">
 *             <source src="https://cdn.discordapp.com/attachments/<channel>/<attachment>/voice-message.ogg?ex=…&is=…&hm=…">
 *
 * The url sits on a `<source>`, with nothing on the `<audio>` itself until it
 * plays. It is signed and expires (`ex=`); Discord signs it afresh whenever it
 * renders the message, so it is read off the element at click time, never kept.
 * The attachment id in its path is the audio's identity, which the transcript
 * cache stamps entries with; it is the same `attachments[].id` the REST API
 * returns.
 */

export interface FoundClip {
  messageId: string
  attachmentId: string
  /** The player's media item — the transcript is mounted right after it. */
  item: HTMLElement
}

/**
 * The attachment id in a voice message's CDN url, or null when the url isn't
 * one. Discord names every voice message `voice-message.ogg`; an uploaded audio
 * file plays in the same kind of player but is not a voice message, and two of
 * them in one message would share one cache key.
 */
export function attachmentIdOf(src: string): string | null {
  try {
    const url = new URL(src)
    if (url.hostname !== 'cdn.discordapp.com') return null
    return url.pathname.match(/^\/attachments\/\d+\/(\d+)\/voice-message\.ogg$/)?.[1] ?? null
  } catch {
    return null
  }
}

/** The url an `<audio>` plays: its `<source>`, or its own src once one is set. */
function srcOf(audio: HTMLAudioElement): string {
  return audio.querySelector('source')?.src || audio.currentSrc || audio.src
}

/**
 * The clip's url as of now, or null when the player no longer plays that
 * attachment: React may have handed the node to another message since the block
 * was mounted, and its audio must not be cached under this one's stamp.
 */
export function clipUrl(item: HTMLElement, attachmentId: string): string | null {
  const audio = item.querySelector('audio')
  const src = audio && srcOf(audio)
  return src && attachmentIdOf(src) === attachmentId ? src : null
}

/** Every voice message currently rendered, in DOM order. */
export function findClips(root: ParentNode = document): FoundClip[] {
  const found: FoundClip[] = []
  for (const audio of root.querySelectorAll<HTMLAudioElement>('li[id^="chat-messages-"] audio')) {
    const messageId = audio.closest('li')?.id.match(/^chat-messages-\d+-(\d+)$/)?.[1]
    const attachmentId = attachmentIdOf(srcOf(audio))
    // `nonVisualMediaItem_`, not `…ItemContainer_`: the item is the player's own
    // box, the container is the message's column of attachments.
    const item = audio.closest<HTMLElement>('[class*="nonVisualMediaItem_"]')
    if (!messageId || !attachmentId || !item) continue
    found.push({ messageId, attachmentId, item })
  }
  return found
}
