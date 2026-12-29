import { startBridge } from '@/lib/bridge'
import {
  findClips,
  VOICE_REPLY_EVENT,
  VOICE_REQUEST_EVENT,
  type Voice,
  type VoiceReply,
  type VoiceRequest,
} from '@/lib/red/voice'
import * as store from '@/lib/transcript-store'
import type { Request, TranscribeResult } from '@/types/messages'

/**
 * Puts a working Transcribe control on every voice message in a RED (小红书) DM
 * thread. RED's own speech-to-text is app-only: every voice message read on the
 * web carried `toTextState: -1`, nothing converted.
 *
 * The audio link comes from the IM API, which only the main-world script can
 * call (`xiaohongshu-main.content.ts`); this asks it over DOM events.
 */

const STYLE_ID = 'svt-red-styles'
const BLOCK_CLASS = 'svt-red-block'
/**
 * The message id a mounted block was built for. Vue can re-use a row's node for
 * another message, and without the stamp `scan` would leave one bubble showing
 * another's transcript.
 */
const ID_ATTR = 'data-svt-red-id'

/**
 * Inherits the bubble's own colour: white on the blue outgoing bubble, dark on
 * the grey incoming one. The bubble has no padding of its own (the voice row
 * inside it carries 10px 12px) and clips what overflows, so the block brings the
 * same side padding: without it the link sat flush on the bubble's edge and the
 * bubble never widened past the voice row's 68px.
 */
function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
    .svt-red-block { display:block; max-width:280px; box-sizing:border-box; padding:0 12px 10px; margin-top:-4px; color:inherit; }
    .svt-red-row { display:block; font-size:12px; line-height:1.4; color:inherit; }
    .svt-red-btn {
      border:0; background:none; padding:0; font:inherit; color:inherit;
      cursor:pointer; opacity:.8; text-decoration:underline;
    }
    .svt-red-btn:hover { opacity:1; }
    .svt-red-btn[disabled] { cursor:default; text-decoration:none; opacity:.6; }
    .svt-red-text { margin-top:2px; font-size:13.5px; line-height:1.45; color:inherit; white-space:pre-wrap; }
    .svt-red-err { margin-top:2px; font-size:12px; line-height:1.4; color:inherit; opacity:.75; }
  `
  document.head.appendChild(style)
}

let nextReq = 0

/** The message's audio, from the main-world script. Rejects with a sentence fit to show. */
function voiceFor(messageId: string, storeId: string): Promise<Voice> {
  const req = `r${++nextReq}`
  return new Promise((resolve, reject) => {
    const onReply = (e: Event) => {
      const r = JSON.parse((e as CustomEvent<string>).detail) as VoiceReply
      if (r.req !== req) return
      window.removeEventListener(VOICE_REPLY_EVENT, onReply)
      clearTimeout(timer)
      if (r.ok) resolve(r.voice)
      else reject(new Error(r.error))
    }
    // The main-world script not answering at all means it isn't running.
    const timer = setTimeout(() => {
      window.removeEventListener(VOICE_REPLY_EVENT, onReply)
      reject(new Error('Could not reach RED’s message API from this page. Reload it and try again.'))
    }, 20_000)
    window.addEventListener(VOICE_REPLY_EVENT, onReply)
    window.dispatchEvent(
      new CustomEvent(VOICE_REQUEST_EVENT, {
        detail: JSON.stringify({ req, messageId, storeId } satisfies VoiceRequest),
      }),
    )
  })
}

function showTranscript(output: HTMLElement, text: string): void {
  output.className = 'svt-red-text'
  output.textContent = text
  const note = output.nextElementSibling
  if (note?.classList.contains('svt-red-err')) note.remove()
}

/** Beside a transcript already shown, not over it: a failed re-run must not cost the text. */
function showError(output: HTMLElement, message: string): void {
  if (output.classList.contains('svt-red-text')) {
    let note = output.nextElementSibling
    if (!note?.classList.contains('svt-red-err')) {
      note = document.createElement('div')
      output.after(note)
    }
    note.className = 'svt-red-err'
    note.textContent = message
    return
  }
  output.className = 'svt-red-err'
  output.textContent = message
}

async function mount(bubble: HTMLElement, messageId: string, storeId: string): Promise<void> {
  const output = document.createElement('div')
  const row = document.createElement('div')
  row.className = 'svt-red-row'
  const block = document.createElement('div')
  block.className = BLOCK_CLASS
  // Stamped before the first await, so a concurrent scan sees a claimed bubble.
  block.setAttribute(ID_ATTR, messageId)
  block.append(output, row)
  bubble.append(block)

  // The stored transcript is only trusted if it was made from this message's
  // audio, so the audio's identity comes first. A failure here isn't shown yet:
  // nothing was asked for, and the click re-resolves and reports it.
  let voice: Voice | null = null
  let cached: string | null = null
  try {
    voice = await voiceFor(messageId, storeId)
    cached = await store.get('red', messageId, voice.voiceFileId)
  } catch {
    // Offer the button.
  }

  const button = document.createElement('button')
  button.className = 'svt-red-btn'
  row.appendChild(button)
  const idleLabel = () => {
    if (output.classList.contains('svt-red-text')) return 'Retranscribe'
    return output.classList.contains('svt-red-err') ? 'Retry' : 'Transcribe'
  }
  if (cached) showTranscript(output, cached)
  button.textContent = idleLabel()

  button.addEventListener('click', async (event) => {
    // Only a real click: the worker behind this uploads the clip to a third party.
    if (!event.isTrusted) return
    // Inside RED's bubble, which opens the player on click.
    event.stopPropagation()
    button.disabled = true
    button.textContent = 'Transcribing…'

    let result: TranscribeResult
    try {
      voice ??= await voiceFor(messageId, storeId)
      const message: Request = { type: 'TRANSCRIBE_URL', site: 'red', url: voice.link }
      result = (await chrome.runtime.sendMessage(message)) as TranscribeResult
    } catch (e) {
      result = { ok: false, error: (e as Error).message }
    }

    if (result.ok) {
      showTranscript(output, result.text)
      if (voice) {
        await store.set('red', messageId, voice.voiceFileId, result.text).catch((e: unknown) =>
          console.error('[SVT] failed to cache a transcript:', e),
        )
      }
    } else {
      showError(output, result.error)
    }
    button.disabled = false
    button.textContent = idleLabel()
  })
}

function scan(): void {
  for (const { messageId, storeId, bubble } of findClips()) {
    const existing = bubble.querySelector<HTMLElement>(`.${BLOCK_CLASS}`)
    if (existing) {
      if (existing.getAttribute(ID_ATTR) === messageId) continue
      // Same node, different message: Vue re-used it.
      existing.remove()
    }
    mount(bubble, messageId, storeId).catch((e: unknown) => console.error('[SVT] failed to mount a clip:', e))
  }
}

export default defineContentScript({
  // Site-wide, in step with the main-world script: RED is a single-page app.
  matches: ['*://www.xiaohongshu.com/*'],
  runAt: 'document_idle',
  main() {
    injectStyles()
    // Stored transcripts, for other code on the page that asks: see `lib/bridge.ts`.
    startBridge('red')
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
