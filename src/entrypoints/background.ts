import { toBase64 } from '@/lib/base64'
import { transcribe } from '@/lib/quillbot'
import { getTimeoutMs } from '@/lib/settings'
import type { Request, TranscribeResult } from '@/types/messages'

console.log(`[SVT] service worker init — v${__VERSION__}, built ${__BUILD_TIME__}`)

/**
 * Hosts each site serves voice clips from, and the only places this worker will
 * fetch. The url arrives from our own content script, so this is not a trust
 * boundary; it is a check that a changed record shape cannot send some other
 * resource's bytes off-machine.
 */
const CLIP_HOST: Record<'ig' | 'red' | 'dc', RegExp> = {
  ig: /(^|\.)(fbsbx\.com|fbcdn\.net|cdninstagram\.com)$/,
  red: /(^|\.)xhscdn\.com$/,
  dc: /^cdn\.discordapp\.com$/,
}

/**
 * Download, then transcribe, inside one budget: the deadline the user set is for
 * the whole wait, and either step can be the one that stalls.
 */
async function transcribeUrl(site: 'ig' | 'red' | 'dc', url: string, timeoutMs: number): Promise<string> {
  if (!CLIP_HOST[site].test(new URL(url).hostname)) {
    throw new Error('That does not look like a voice clip url.')
  }
  const started = Date.now()
  let audio: ArrayBuffer
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error(`Could not download the clip (HTTP ${res.status}).`)
    audio = await res.arrayBuffer()
  } catch (e) {
    // `TimeoutError` is what `AbortSignal.timeout` raises, and only it.
    if ((e as Error).name !== 'TimeoutError') throw e
    throw new Error(
      `Timed out after ${Math.round(timeoutMs / 1000)}s downloading the clip. Try again, or raise ` +
        'the timeout from the extension’s toolbar icon.',
    )
  }
  return transcribe(toBase64(new Uint8Array(audio)), navigator.language, Math.max(1, timeoutMs - (Date.now() - started)))
}

export default defineBackground(() => {
  chrome.runtime.onMessage.addListener((message: Request, _sender, sendResponse) => {
    if (message.type !== 'TRANSCRIBE' && message.type !== 'TRANSCRIBE_URL') return false

    // Read per request rather than cached: the worker outlives any one
    // transcription, and a value changed in the popup applies to the next click.
    getTimeoutMs()
      .then((timeoutMs) =>
        message.type === 'TRANSCRIBE'
          ? transcribe(message.audioBase64, navigator.language, timeoutMs)
          : transcribeUrl(message.site, message.url, timeoutMs),
      )
      .then(
        (text) => sendResponse({ ok: true, text } satisfies TranscribeResult),
        (e: unknown) => sendResponse({ ok: false, error: (e as Error).message } satisfies TranscribeResult),
      )
    return true
  })
})
