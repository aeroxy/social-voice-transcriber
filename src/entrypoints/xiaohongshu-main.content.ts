import {
  peerFrom,
  VOICE_REPLY_EVENT,
  VOICE_REQUEST_EVENT,
  voiceOf,
  type Voice,
  type VoiceReply,
  type VoiceRequest,
} from '@/lib/red/voice'

/**
 * The one piece that has to run in RED's own world: calling its IM API. The page
 * patches `window.fetch` to sign every request on the way out and the API
 * refuses unsigned ones, so a fetch made here is signed for free where a
 * reimplementation of the obfuscated signer would break on RED's next deploy.
 * `window.fetch` is read at call time, after the page has patched it.
 *
 * It answers the isolated content script over DOM events, asynchronously (unlike
 * Instagram's, this needs the network), matched by a request id.
 */

const API = 'https://edith.xiaohongshu.com'

/**
 * Per page load, so a bubble scrolled out and back costs nothing the second time.
 * The promise is kept, not the result, so two scans asking at once share a call.
 */
const known = new Map<string, Promise<Voice>>()

async function lookup(messageId: string, storeId: string): Promise<Voice> {
  const peer = peerFrom(location)
  if (!peer) throw new Error('Could not tell which conversation this is.')
  const res = await window.fetch(
    `${API}/api/im/web/messages/history?chat_user_id=${encodeURIComponent(peer)}&last_id=${storeId}&start_id=${storeId}&limit=1`,
    { credentials: 'include' },
  )
  const body = (await res.json()) as { code?: number; msg?: string; data?: { out_message_list?: unknown[] } }
  if (body.code !== 0) throw new Error(`RED refused the lookup (${body.code} ${body.msg ?? ''}).`.trim())
  const row = (body.data?.out_message_list ?? []).find(
    (r) => (r as { id?: unknown }).id === messageId,
  ) as { content?: unknown } | undefined
  const voice = row && voiceOf(row)
  if (!voice) throw new Error('RED did not hand back this voice message’s audio.')
  return voice
}

export default defineContentScript({
  // The whole site: RED is a single-page app, and a tab opened at the home page
  // that then routes to /chat would never get a script matched on /chat only.
  matches: ['*://www.xiaohongshu.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    window.addEventListener(VOICE_REQUEST_EVENT, (e) => {
      const { req, messageId, storeId } = JSON.parse((e as CustomEvent<string>).detail) as VoiceRequest
      let pending = known.get(messageId)
      if (!pending) {
        pending = lookup(messageId, storeId)
        known.set(messageId, pending)
        // A failure is not remembered: the next ask tries again.
        pending.catch(() => known.delete(messageId))
      }
      pending.then(
        (voice) => reply({ req, ok: true, voice }),
        (err: unknown) => reply({ req, ok: false, error: (err as Error).message }),
      )
    })
  },
})

function reply(r: VoiceReply): void {
  window.dispatchEvent(new CustomEvent(VOICE_REPLY_EVENT, { detail: JSON.stringify(r) }))
}
