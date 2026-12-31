import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'wxt'

const chromeProfile = '.wxt/chrome-data'
mkdirSync(chromeProfile, { recursive: true })

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))

export default defineConfig({
  srcDir: 'src',
  webExt: {
    chromiumProfile: chromeProfile,
    keepProfileChanges: true,
    chromiumArgs: ['--hide-crash-restore-bubble'],
  },
  vite: () => ({
    plugins: [
      {
        // Unminified output marks each module with `//#region <id>`, and a
        // virtual entry's id embeds its source's absolute path, which would
        // ship the build machine's home directory in the release zip.
        name: 'strip-project-root',
        generateBundle(_: unknown, bundle: Record<string, { type: string; code?: string }>) {
          const root = resolve('.')
          for (const file of Object.values(bundle)) {
            if (file.type === 'chunk' && file.code) file.code = file.code.replaceAll(root, '.')
          }
        },
      },
    ],
    define: {
      __VERSION__: JSON.stringify(pkg.version),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    build: {
      // Loaded unpacked, never from the Web Store, so bundle size buys nothing
      // — and readable output means the voice-message handling is auditable.
      minify: false,
    },
  }),
  manifest: {
    name: 'Social Voice Transcriber',
    description: 'Transcribe WhatsApp, Instagram, RED and Discord voice messages in place',
    // `storage` holds the transcript cache, without which scrolling loses every
    // transcript. That is the whole list: each site's audio is read out of the
    // page itself (WhatsApp's decrypted-media cache, Instagram's Relay store,
    // RED's own IM API, Discord's player), so there is no request watching and no tab inspection.
    permissions: ['storage'],
    host_permissions: [
      // The transcription endpoint.
      'https://quillbot.com/*',
      // Instagram's voice clips. Its CDN sends no CORS headers, so the
      // background worker fetches them instead of the page.
      '*://*.fbsbx.com/*',
      '*://*.fbcdn.net/*',
      '*://*.cdninstagram.com/*',
      // RED's voice clips, fetched by the worker for the same single code path.
      '*://*.xhscdn.com/*',
      // Discord's voice clips: the same path, so one fetch and one host check.
      'https://cdn.discordapp.com/*',
    ],
    icons: {
      16: 'assets/icon-16.png',
      32: 'assets/icon-32.png',
      48: 'assets/icon-48.png',
      128: 'assets/icon-128.png',
    },
  },
})
