import { startBridge } from '@/lib/bridge'
import { clipUrl, findClips } from '@/lib/discord/voice'
import * as store from '@/lib/transcript-store'
import type { Request, TranscribeResult } from '@/types/messages'

/**
 * Puts a working Transcribe control under every voice message in a Discord
 * channel or DM. The clip's url is in the player's own `<audio>`, so nothing
 * here reaches into the page's world: see `lib/discord/voice.ts`.
 */

const STYLE_ID = 'svt-dc-styles'
const BLOCK_CLASS = 'svt-dc-block'
/**
 * The message and attachment a mounted block was built for. React can re-use a
 * node for another message, and without the stamp `scan` would leave one player
 * showing another's transcript. Both, since a forward plays the original's
 * attachment under its own message id.
 */
const ID_ATTR = 'data-svt-dc-id'

/** Discord's own theme variables, so light and dark both read as Discord's text. */
function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
    .svt-dc-block { max-width:520px; margin-top:4px; color:var(--text-default, inherit); }
    .svt-dc-row { font-size:12px; line-height:1.4; }
    .svt-dc-btn {
      border:0; background:none; padding:0; font:inherit; color:var(--text-muted, inherit);
      cursor:pointer; text-decoration:underline;
    }
    .svt-dc-btn:hover { color:var(--text-default, inherit); }
    .svt-dc-btn[disabled] { cursor:default; text-decoration:none; opacity:.7; }
    .svt-dc-text { margin-bottom:2px; font-size:15px; line-height:1.375; white-space:pre-wrap; }
    .svt-dc-err { margin-bottom:2px; font-size:13px; line-height:1.4; color:var(--text-muted, inherit); }
  `
  document.head.appendChild(style)
}

function showTranscript(output: HTMLElement, text: string): void {
  output.className = 'svt-dc-text'
  output.textContent = text
  const note = output.nextElementSibling
  if (note?.classList.contains('svt-dc-err')) note.remove()
}

/** Beside a transcript already shown, not over it: a failed re-run must not cost the text. */
function showError(output: HTMLElement, message: string): void {
  if (output.classList.contains('svt-dc-text')) {
    let note = output.nextElementSibling
    if (!note?.classList.contains('svt-dc-err')) {
      note = document.createElement('div')
      output.after(note)
    }
    note.className = 'svt-dc-err'
    note.textContent = message
    return
  }
  output.className = 'svt-dc-err'
  output.textContent = message
}

/**
 * How to put a finished transcript into a mounted block. A clip scrolled away
 * and back while it was transcribing has a new block, mounted before the text
 * was stored, which the old one's click handler has to reach.
 */
const showIn = new WeakMap<Element, (text: string) => void>()

async function mount(item: HTMLElement, messageId: string, attachmentId: string): Promise<void> {
  const output = document.createElement('div')
  const row = document.createElement('div')
  row.className = 'svt-dc-row'
  const block = document.createElement('div')
  block.className = BLOCK_CLASS
  const stamp = `${messageId}:${attachmentId}`
  // Stamped before the first await, so a concurrent scan sees a claimed player.
  block.setAttribute(ID_ATTR, stamp)
  block.append(output, row)
  item.after(block)

  let cached: string | null = null
  try {
    cached = await store.get('dc', messageId, attachmentId)
  } catch {
    // Offer the button.
  }

  const button = document.createElement('button')
  button.className = 'svt-dc-btn'
  row.appendChild(button)
  const idleLabel = () => {
    if (output.classList.contains('svt-dc-text')) return 'Retranscribe'
    return output.classList.contains('svt-dc-err') ? 'Retry' : 'Transcribe'
  }
  if (cached) showTranscript(output, cached)
  button.textContent = idleLabel()
  // The text always; the label only when idle, or a run of its own still under
  // way would read as finished. A failure of that run then sits beside the text.
  showIn.set(block, (text) => {
    showTranscript(output, text)
    if (!button.disabled) button.textContent = idleLabel()
  })

  button.addEventListener('click', async (event) => {
    // Only a real click: the worker behind this uploads the clip to a third party.
    if (!event.isTrusted) return
    event.stopPropagation()
    button.disabled = true
    button.textContent = 'Transcribing…'

    let result: TranscribeResult
    const url = clipUrl(item, attachmentId)
    if (!url) {
      result = { ok: false, error: 'Could not find this voice message’s audio. Reload the page and try again.' }
    } else {
      try {
        const message: Request = { type: 'TRANSCRIBE_URL', site: 'dc', url }
        result = (await chrome.runtime.sendMessage(message)) as TranscribeResult
      } catch (e) {
        result = { ok: false, error: (e as Error).message }
      }
    }

    if (result.ok) {
      showTranscript(output, result.text)
      await store.set('dc', messageId, attachmentId, result.text).catch((e: unknown) =>
        console.error('[SVT] failed to cache a transcript:', e),
      )
      for (const other of document.querySelectorAll(`.${BLOCK_CLASS}[${ID_ATTR}="${stamp}"]`)) {
        if (other !== block) showIn.get(other)?.(result.text)
      }
    } else {
      showError(output, result.error)
    }
    button.disabled = false
    button.textContent = idleLabel()
  })
}

function scan(): void {
  const clips = findClips()
  const stamps = new Map<Element, string>(clips.map((c) => [c.item, `${c.messageId}:${c.attachmentId}`]))
  // Every block whose player no longer plays the clip it was made for goes,
  // including one whose player stopped being a voice message's at all, which
  // `findClips` no longer returns: React re-used the node.
  for (const block of document.querySelectorAll(`.${BLOCK_CLASS}`)) {
    const prev = block.previousElementSibling
    if (!prev || stamps.get(prev) !== block.getAttribute(ID_ATTR)) block.remove()
  }
  for (const { messageId, attachmentId, item } of clips) {
    if (item.nextElementSibling?.classList.contains(BLOCK_CLASS)) continue
    mount(item, messageId, attachmentId).catch((e: unknown) => console.error('[SVT] failed to mount a clip:', e))
  }
}

export default defineContentScript({
  // Site-wide: Discord is a single-page app, and a DM and a server channel are
  // one navigation apart.
  matches: ['*://discord.com/*'],
  runAt: 'document_idle',
  main() {
    injectStyles()
    // Stored transcripts, for other code on the page that asks: see `lib/bridge.ts`.
    startBridge('dc')
    scan()
    // Throttled, not debounced: a busy page may never pause long enough for a
    // timer every mutation restarts.
    let queued = false
    new MutationObserver(() => {
      if (queued) return
      queued = true
      setTimeout(() => {
        queued = false
        scan()
      }, 250)
    }).observe(document.body, { childList: true, subtree: true })
  },
})
