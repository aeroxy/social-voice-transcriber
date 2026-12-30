/**
 * Message protocol, content scripts → background.
 *
 *   whatsapp     TRANSCRIBE       the clip's bytes, read from WhatsApp's own decrypted-media cache
 *   instagram    TRANSCRIBE_URL   the clip's CDN url, read from Instagram's Relay store
 *   xiaohongshu  TRANSCRIBE_URL   the clip's CDN url, read from RED's IM API
 *   discord      TRANSCRIBE_URL   the clip's CDN url, read off the player's own <audio>
 *
 * The content scripts hold the message identity and the transcript cache
 * (`chrome.storage` is theirs directly). What is left here is what the page may
 * not do: POST to QuillBot (WhatsApp's `connect-src` CSP blocks it), and fetch a
 * clip from a CDN that sends no CORS headers (Instagram's), both under
 * `host_permissions`.
 *
 * Each content script also talks to a main-world script of its own over DOM
 * events, for what only the page's world can reach: see `lib/red/voice.ts` and
 * `entrypoints/instagram-main.content.ts`.
 */

export type Request =
  | {
      type: 'TRANSCRIBE'
      /** The clip's bytes, base64. Already base64 because that is what QuillBot takes. */
      audioBase64: string
    }
  | { type: 'TRANSCRIBE_URL'; site: 'ig' | 'red' | 'dc'; url: string }

export type TranscribeResult = { ok: true; text: string } | { ok: false; error: string }
