use bun for package management

use bun typecheck

be concise

One extension for four sites' voice messages: WhatsApp Web, Instagram, RED
(小红书) and Discord. Each site gets its own content script, because each keeps its audio
somewhere different; the transcript cache, the QuillBot call, the timeout
setting, the popup and the handoff to other code on the page are shared. It
replaced `wa-voice-transcriber` and `ig-voice-transcriber`, whose sections below
were carried over with their paths updated.

### Threat model

This is a **personal tool**. It runs in the user's browser, with the user's own
session and cookies, against data the user can already read. There is no
untrusted-model boundary and no multi-tenant server.

Do not flag as security issues: reading WhatsApp's own IndexedDB and Cache
Storage from a content script on `web.whatsapp.com`; a main-world content script
reading Instagram's in-page Relay store, or calling RED's IM API through the
page's own signed `fetch`; fetching CDN media with the user's session; broad host
permissions; the `storage` permission. Those are the mechanism, not a lapse.

Do flag the one real trade-off: voice clips leave the machine. They go to
QuillBot. That is other people's private messages, and it should stay stated in
the README.

## WhatsApp

### How the audio is obtained

**From WhatsApp's own decrypted-media cache. Nothing is downloaded and nothing
is decrypted.** See `src/lib/whatsapp/voice-media.ts`.

WhatsApp auto-downloads incoming voice notes, decrypts them in the page, and
parks the plaintext Ogg/Opus in Cache Storage under
`lru-media-array-buffer-cache`, keyed by the message's `filehash` field
(URL-encoded). `filehash` is the SHA-256 of the decrypted file, so a read-back
verifies itself — checked against every cached clip in a real profile.

Measured on a real profile: 173 of 181 voice notes were present. All eight
misses were the user's own recordings, which are uploaded rather than
downloaded and so are never decrypted on this machine. Every incoming note was
there.

Two approaches were tried and rejected, so don't re-propose them:

- **Fetch `directPath` from `mmg.whatsapp.net` and decrypt it** (HKDF-SHA256
  over `mediaKey` with info `WhatsApp Audio Keys`, then AES-256-CBC). The
  scheme is right, but the signed URL expires roughly 30 days after the
  message — `oe=` in the query string — and every stored URL past that answers
  `403 URL signature expired`. This is not something we can work around: real
  WhatsApp fails identically. Playing a four-month-old note in the actual client
  re-requests the byte-identical expired URL and gets the same 403. Adding the
  crypto would buy only clips that are both recent *and* uncached, which is
  close to the empty set, at the cost of a decryption path we would have to get
  right.
- **`webRequest` observation of the media fetch**, the way the Instagram sibling
  learns its URLs. Pointless here twice over: the bytes on the wire are
  ciphertext, and WhatsApp only requests a clip it has not already cached — so
  anything `webRequest` could see is a clip we already have locally.

### Message identity

WhatsApp puts the message id straight on the row: `data-id="ACBA313E…"`. That is
the join key for both the local message database and the transcript cache.
Nothing is inferred from duration or DOM order — if you have read the Instagram
sibling's `audio-registry.ts`, none of that machinery is needed here, and it
should not be reintroduced.

The DOM carries the bare hash while the database keys on
`<fromMe>_<chatJid>_<hash>`, so lookups match on the last underscore-separated
field. Keep the separator in the match; a bare `includes` could match a hash
inside a chat's JID and hand back another conversation's audio.

### Never create WhatsApp's storage either

Both of WhatsApp's stores have an API that reads and an API that creates, and the
creating one is the obvious-looking one. Neither is used.

`indexedDB.open(name)` with no version *creates* a database that is not there, so
`voice-media.ts` checks `indexedDB.databases()` before opening and aborts the
version-change transaction if `onupgradeneeded` fires anyway. Planting an empty
`model-storage` in front of WhatsApp's own is the same intrusion as clearing one.
Do not drop either guard on the grounds that the database "is always there".

`caches.open(name)` creates a missing cache in exactly the same way — measured in
a browser: after `caches.open('x')` the name is in `caches.keys()`, while
`caches.match(url, { cacheName: 'x' })` on a missing cache resolves `undefined`
and leaves `caches.keys()` empty. So the clip is read with `caches.match` and its
`cacheName` option, never by opening the cache first. `loadClipBase64`'s tests
stub `caches.open` to throw, so reintroducing it fails the suite rather than
quietly planting an empty `lru-media-array-buffer-cache` on web.whatsapp.com.

### Locale-neutral selectors, English as fallback

Clip discovery keys on `data-icon="ptt-status"` and `role="slider"`, not on
aria-label text. The English labels remain as a *fallback* only, so a WhatsApp
rename of `ptt-status` degrades to English-only rather than to nothing. Don't
promote the labels back to primary, and don't delete the fallback — they cover
different failure modes. `src/lib/whatsapp/clips.test.ts` pins both paths, including a
German-interface case.

### Never clear WhatsApp's own storage

`clearAll` touches only this extension's `transcript:` keys in
`chrome.storage.local`. WhatsApp's IndexedDB (`model-storage`) and its media
cache (`lru-media-array-buffer-cache`) are read-only to this extension. They are
WhatsApp's copy of the user's messages; clearing them would damage the account's
local state and would destroy the very audio the extension depends on, to no
purpose — every transcript we hold is re-derivable by pressing Transcribe. A
request to "clear everything" means our cache, not theirs.


## Instagram

### Finding the audio

The clip url lives in Instagram's Relay store, readable from the page world via
`require('PolarisRelayEnvironment').getStore().getSource()`, as an
`XFBSlideAudioAttachment` record (`attachment_fbid`, `playable_duration_ms`,
`attachment_cdn_url`). The bubble's waveform SVG carries the same fbid as
`<clipPath id="waveform-clip-path-<fbid>">`. Verified live; see
`src/lib/instagram/relay-store.ts`.

An earlier design watched `webRequest` for the clip and joined on duration.
Don't go back to it: Chrome's request details carry no document url, a reload
is served from Blink's memory cache so the request is never seen again, and
duration is not unique — a quoted reply to a voice note renders a second
waveform for the same attachment.


## RED

### Finding the audio

A RED DM row carries its own identity: `<div class="chat-item"
data-store-id="105" data-message-id="…" data-content-type="9">`. Content type 9
is a voice message. Nothing is inferred from order or duration.

The audio is not in the DOM until played. The IM history API hands it back, one
message at a time when asked with `last_id = start_id = <store id>`:
`content` is a JSON string whose own `content` is another JSON string holding
`link` (a plain MP4/AAC file on `msg-video.xhscdn.com`, no signing) and
`voiceFileId` (the audio's identity, which the transcript cache is stamped
with). Verified live; see `src/lib/red/voice.ts`.

The API lives on `edith.xiaohongshu.com` and refuses unsigned calls; the signer
is obfuscated. The page patches `window.fetch` to sign everything on the way
out, so `xiaohongshu-main.content.ts` calls it from the main world and is signed
for free. Don't reimplement the signer: it breaks on RED's next deploy. Read
`window.fetch` at call time, after the page has patched it.

RED's own speech-to-text is app-only: every voice message read on the web
carried `toTextState: -1`.

## Discord

### Finding the audio

Everything is in the DOM, so there is no main-world script. The row is
`<li id="chat-messages-<channel>-<message>">`; the player's `<audio
preload="none">` holds a `<source>` whose src is
`https://cdn.discordapp.com/attachments/<channel>/<attachment>/voice-message.ogg?ex=…&is=…&hm=…`.
The `<audio>` itself has no src until it plays, so read the `<source>`. The
attachment id is the audio's identity, the same `attachments[].id` the REST API
returns. Verified live; see `src/lib/discord/voice.ts`.

The url is signed and expires (`ex=`). Discord re-signs it whenever it renders
the message, so it is read off the element at click time and never stored. The
clip is Ogg/Opus, like WhatsApp's, and the background fetches it like Instagram's
and RED's.

Only `voice-message.ogg` counts: an uploaded audio file plays in the same kind
of player, and two in one message would share a cache key. The block mounts
after the player's `nonVisualMediaItem_…` box, stamped with the message and
attachment ids, and a click sends the clip only if the player still plays that
attachment. Its colours are Discord's theme variables with `inherit` as the
fallback, so it follows light and dark.

## Shared

### The transcript cache must be checkable

Transcripts are keyed by site and message id **and** stamped with the identity of
the audio they were made from (WhatsApp's `filehash`, Instagram's attachment
fbid, RED's `voiceFileId`, Discord's attachment id; tabulated in `src/lib/transcript-store.ts`); `get` refuses an entry whose stamp does not match the
message's current audio. Do not "simplify" that away.

The reason is a real observed failure. A profile was found with one voice note
displaying the neighbouring message's transcript — persistently, surviving a full
reload, so it was in storage and not a DOM artefact. Everything else checked out:
the id join was exact, the cached bytes hash-verified against `filehash`, the
decoded audio length matched WhatsApp's own slider to 0.01s, QuillBot proved
deterministic on repeat calls, and four concurrent transcriptions came back
correctly paired. The write path could not be made to reproduce it.

That is the point. A cache keyed on identity alone cannot be audited, so a bad
entry — from a race, an earlier build, whatever — is indistinguishable from a
good one and is served with full confidence forever. Keying on content makes it
self-healing: the entry is re-derived once. Entries with no stamp are treated as
unverifiable and re-derived too.

For the same reason `loadClipBase64` hashes the bytes it pulls from Cache Storage
and refuses them if they do not match the `filehash` they were looked up under.
`filehash` is the SHA-256 of the decrypted file, so this is free to check and it
keeps the wrong clip from ever reaching the recognizer.

### The Transcribe button takes trusted clicks only

On every site. `event.isTrusted` is checked before anything loads. The button is injected into
WhatsApp's own DOM, so any script in the page can call `.click()` on it, and the
worker behind it can POST to QuillBot — which the page itself cannot, because
WhatsApp's `connect-src` CSP blocks it. Reading the cached audio is no privilege;
a page script is same-origin with Cache Storage and can read it directly. Sending
it to a third party is, and that is the bit worth gating.

Note this costs a little testability: `element.click()` from a page context is
untrusted, so driving the button from devtools needs a real input event
(`Input.dispatchMouseEvent`) rather than `.click()`.

### DOM blocks are stamped with their message id

WhatsApp, RED and Discord (which stamps the attachment id too); Instagram marks the bubble and checks its block is still there.
WhatsApp virtualises the thread and React owns the markup, so a row element can
be re-used for a different message. `scan` therefore compares the injected
block's `data-svt-wa-id` against the row's current `data-id` and remounts on a
mismatch. Asking only "is a block already here?" is what lets a recycled row keep
another message's transcript, with nothing able to detect it.

### The request deadline is a setting

`transcribe` takes `timeoutMs` and enforces it with an `AbortController`, over
both the fetch *and* the body read — a response that never finishes arriving
hangs as thoroughly as one that never starts. The timer is cleared in a `finally`
so a completed request leaves nothing behind to fire later.

A `timedOut` flag decides whether to report a timeout, rather than sniffing for
`AbortError`. Only our own abort should be relabelled; a foreign one keeps its
message. `src/lib/quillbot.test.ts` pins that distinction.

It is configurable because no constant works: a three-second note answers in
about a second, while a fifteen-minute one is a megabyte of Opus to upload and
recognise. Any default low enough to fail fast on a stalled request is too low
for somebody's long clips. `clampTimeout` is total — every unusable stored value
becomes the default or the nearest bound — because a bad value would otherwise
hang forever or abort instantly.

For Instagram, RED and Discord the background downloads the clip first, inside the same
budget: the deadline the user set is for the whole wait.

### Speech-to-text

`https://quillbot.com/api/raven/stt/process-recording`, posted from the service
worker. No API key, no account, no sign-in. It takes the clip as base64 bytes
and returns `data.raw`. It accepts WhatsApp's and Discord's Ogg/Opus and Instagram's and RED's MP4/AAC as-is —
verified against real clips — so there is no transcoding and no `AudioContext`.

Found via the sibling `reap-agent`, which uses the same endpoint server-side
(`app/services/stt_correction.py`).

Only `content-type: application/json` is required. QuillBot's own frontend also
sends `origin` and `platform-type`, but both were verified unnecessary — the
endpoint answers a `chrome-extension://` origin identically — so there is no
`declarativeNetRequest` header rewriting here. Don't add any back without
evidence it is needed.

The worker exists **only** for this call. WhatsApp's `connect-src` CSP blocks a
page-context fetch to QuillBot (verified: it fails outright), so the POST has to
happen off the page under `host_permissions`. It also fetches Instagram's, RED's and Discord's clips (Instagram's CDN sends no
CORS headers). Everything else, the DOM, each site's own stores, `chrome.storage`,
the content scripts do themselves.

Three earlier backends were tried and rejected, so don't re-propose them:

- **Puter** (`puter.ai.speech2txt`) — every auth path, temp accounts included,
  goes through `${defaultGUIOrigin}/action/sign-in` in a **popup**, which does
  not complete when opened from a `chrome-extension://` page. There is no
  headless temp-user endpoint in the SDK.
- **Driving the Gemini web app** — works (attach a `File` via a
  `ClipboardEvent`; drag-and-drop is ignored), but needs an open tab and breaks
  on any UI change. The direct RPC alternative cannot be captured: Gemini runs
  its upload and `StreamGenerate` in a Web Worker, out of reach of page-level
  hooks.
- **The browser's `SpeechRecognition`** — genuinely works on a file, because
  Chrome's `start()` accepts a `MediaStreamTrack`, so a decoded clip can be
  played into a `MediaStreamAudioDestinationNode` and passed off as a
  microphone. Rejected only because QuillBot is simpler (no offscreen document,
  no AudioContext, no playback timing to get right) and punctuates its output.
  Worth remembering if a fully local option is ever wanted: it needs no
  third-party host at all, and `processLocally` reports `downloadable`.

### Handing transcripts to other code on the page

`src/lib/bridge.ts`. Date Bro's chat imports run in each site's main world and
want a voice note's words; this extension's storage is out of their reach. Each
content script marks `<html>` with `data-svt-bridge="<site>"` and answers
`postMessage({ svt: 'transcripts?', nonce, items: [{ id, audio }] })` with
`{ svt: 'transcripts', nonce, texts }`, from `getMany`, so the audio check holds
here too. Read-only: nothing asked this way reaches QuillBot. Keep the message
shape stable; Date Bro depends on it.
