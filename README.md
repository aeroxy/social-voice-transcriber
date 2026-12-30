<p align="center">
  <img src="public/assets/icon-128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Social Voice Transcriber</h1>

<p align="center">
  Transcribes voice messages in place on WhatsApp Web, Instagram, RED (小红书)
  and Discord,
  reading each clip from wherever the site already keeps it.
</p>

<p align="center">
  <em>No account, no API key, nothing to sign into.</em>
</p>

## Why

None of the four gives you a way out of listening on the web:

- **WhatsApp Web** shows a player, a duration and a speed control, and nothing
  else. WhatsApp's voice-message transcripts are a phone feature, run on-device,
  with nothing to switch on in the browser.
- **Instagram** has a transcription button, and for this account it is broken
  server-side: the mutation returns `xig_media_message_transcription: null` with
  a CRITICAL `field_exception`, `is_transient: false`, `allow_user_retry: false`.
  Its input is `{actor_id, media_id}`, so there is no client-side way to repair
  it. The audio itself is fine (standard MP4/HE-AAC).
- **RED**'s speech-to-text is app-only: every voice message read on the web
  carried `toTextState: -1`.
- **Discord** plays a voice message and offers no transcript.

So the extension adds a **Transcribe** link under every voice message, and when
it cannot transcribe a clip it says why.

## How it works

Each site keeps its audio somewhere different, so each has its own content
script. Everything after the audio is shared.

**WhatsApp: from its own decrypted-media cache.** Voice notes are served
encrypted, and their signed URLs expire about 30 days after the message (real
WhatsApp fails on them the same way). But WhatsApp auto-downloads incoming notes,
decrypts them in the page, and parks the plaintext Ogg/Opus in Cache Storage,
keyed by the message's `filehash`, the SHA-256 of the file. The content script is
same-origin with that cache and with WhatsApp's message database, so nothing is
downloaded and nothing is decrypted, and a clip from last year transcribes as
readily as one from this morning. The row's `data-id` is the message id.

**Instagram: from its Relay store.** The clip's URL is in no DOM node and none of
Instagram's IndexedDB stores, but it is in the page's Relay store as an
`XFBSlideAudioAttachment` record with an `attachment_cdn_url`. Instagram stamps
that record's `attachment_fbid` into the bubble's waveform SVG
(`<clipPath id="waveform-clip-path-<fbid>">`), so the bubble names its own audio
exactly. A main-world script reads the store; the background fetches the clip,
since Instagram's CDN fails CORS from the page.

**RED: from its own IM API.** A message row carries `data-message-id` and
`data-store-id`. A main-world script asks RED's history API for that one message
(the page signs the request itself, by patching `fetch`) and gets back the clip's
link, a plain MP4 on RED's CDN, and its `voiceFileId`.

**Discord: from its own player.** The player's `<audio>` carries the clip's
signed CDN url, and the row's id carries the message id. The url is read at
click time, since Discord re-signs it on every render.

**Keeping the transcript.** All four virtualise the thread, so scrolling a clip
out of view destroys everything injected into it. Transcripts are cached per site
and message id, and each is stamped with the identity of the audio it was made
from (`filehash`, fbid, `voiceFileId`, attachment id). An entry whose stamp no longer matches is
discarded and re-derived rather than served with full confidence forever.

**Transcribing it.** `POST` the bytes to
`https://quillbot.com/api/raven/stt/process-recording` and read `data.raw`. No
key, no account, and it takes Ogg/Opus and MP4/AAC as-is, so there is no
transcoding. The service worker makes that call (WhatsApp's CSP blocks it from
the page) and downloads Instagram's, RED's and Discord's clips.

WhatsApp, RED and Discord transcripts keep a **Retranscribe** control, which ignores the
cache and asks again. The toolbar icon opens a popup with the **transcription
timeout** (one deadline covering the download and the QuillBot call), how many
transcripts are cached per site, and a two-press **Clear all transcripts**.

| File | Role |
| --- | --- |
| `src/entrypoints/whatsapp.content.ts` | WhatsApp: finds clips, injects the button, renders transcripts |
| `src/entrypoints/instagram.content.ts` | Instagram: the same |
| `src/entrypoints/instagram-main.content.ts` | Main world: the clip url out of Instagram's Relay store |
| `src/entrypoints/xiaohongshu.content.ts` | RED: finds clips, injects the button, renders transcripts |
| `src/entrypoints/xiaohongshu-main.content.ts` | Main world: the clip url out of RED's IM API |
| `src/entrypoints/discord.content.ts` | Discord: finds clips, injects the button, renders transcripts |
| `src/entrypoints/background.ts` | QuillBot, and the CDN downloads the pages can't make |
| `src/entrypoints/popup/` | Transcription timeout, cached counts, Clear all |
| `src/lib/whatsapp/` | Clip discovery; message id → decrypted clip, out of WhatsApp's own cache |
| `src/lib/instagram/` | Clip discovery; fbid → url, from the Relay store; bubble legibility |
| `src/lib/red/voice.ts` | Clip discovery; the IM API's voice payload |
| `src/lib/discord/voice.ts` | Clip discovery; the clip url off the player |
| `src/lib/transcript-store.ts` | Caches transcripts so scrolling doesn't lose them |
| `src/lib/bridge.ts` | Hands stored transcripts to other code on the page that asks |
| `src/lib/quillbot.ts` | Bytes → text |
| `src/lib/settings.ts` | The request deadline, clamped to something usable |

## Setup

```bash
bun install
bun run build
```

Load `.output/chrome-mv3` unpacked. There is nothing to configure and nothing to
sign into: Transcribe links appear under voice messages on `web.whatsapp.com`,
`instagram.com`, `xiaohongshu.com` and `discord.com`.

For development, `bun run dev` launches a browser with the extension loaded.
That browser has its own profile, so each site needs signing into once.

## Other extensions

Stored transcripts can be read by other code on the page, which is how Date
Bro's chat imports put a voice note's words in their transcripts. Each content
script marks `<html>` with `data-svt-bridge="<site>"` and answers a
`postMessage` asking for `{ id, audio }` pairs with the transcripts it holds for
exactly that audio. It is read-only: nothing asked this way is sent to QuillBot.
See `src/lib/bridge.ts` for the message shapes.

## The trade-off

Voice clips are uploaded to QuillBot. They are other people's private messages;
decide whether that's acceptable before using this.

## Limits

- **WhatsApp: a clip it never downloaded has no local audio**, and the extension
  says so rather than guessing. In practice this means your own recordings: they
  are uploaded, not downloaded, so they are never decrypted on this machine. On a
  real profile, 173 of 181 voice notes were available, and all eight misses were
  the user's own. Downloading or playing such a clip once in WhatsApp makes it
  available here too, provided its media hasn't aged out of WhatsApp's servers.
- WhatsApp's media cache is an LRU. A clip old enough to have been evicted is
  gone, and since its CDN URL has long expired there is no way back to it.
- Language follows the browser's locale (`en-GB` → language `en`, dialect `GB`),
  falling back to `en`/`US`. A clip in another language may transcribe poorly.
- No known size limit for the endpoint. Long voice notes are untested, which is
  why the deadline is a setting: 60 seconds by default, 10 to 600 in the popup.
- **Clear all** removes only this extension's cached transcripts. The sites' own
  storage is read-only to this extension and never cleared.
- Each site's lookup rests on its internals: WhatsApp's `data-icon="ptt-status"`
  player and its media cache's naming; Instagram's `PolarisRelayEnvironment`
  module and `XFBSlideAudioAttachment` fields; RED's row attributes and history
  API; Discord's `chat-messages-…` row ids and its player's markup. If one changes, that site says it cannot find the audio rather than
  guessing.
