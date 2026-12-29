/// <reference types="bun" />
import { GlobalRegistrator } from '@happy-dom/global-registrator'
if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()

import { beforeEach, describe, expect, test } from 'bun:test'
import { answer, BRIDGE_ATTR, startBridge } from './bridge'
import { installFakeStorage } from './test-storage'
import * as store from './transcript-store'

/**
 * The handoff to other code on the page (Date Bro's chat imports). It may only
 * hand back what is stored for the page's own site, and only what was made from
 * the audio named.
 */

const AUDIO = 'j60pavpmJRtwH6+8UFKdV2gk/HJwGgAJ3EGt0S3YMBc='
const OTHER_AUDIO = '2PLNyG8fuMUQ5QXrlGG84953/bNnVf8pm5DL/lOONI0='

beforeEach(() => {
  installFakeStorage()
})

describe('answer', () => {
  test('hands back the stored transcripts made from the audio named', async () => {
    await store.set('wa', 'A1', AUDIO, 'see u at 8')
    await store.set('wa', 'A2', OTHER_AUDIO, 'made from other audio')
    const reply = await answer('wa', {
      svt: 'transcripts?',
      nonce: 'n1',
      items: [
        { id: 'A1', audio: AUDIO },
        { id: 'A2', audio: AUDIO },
        { id: 'A3', audio: AUDIO },
      ],
    })
    expect(reply).toEqual({ svt: 'transcripts', nonce: 'n1', texts: { A1: 'see u at 8' } })
  })

  test('answers only from the site it was started for', async () => {
    await store.set('ig', 'A1', 'A1', 'instagram')
    const reply = await answer('red', { svt: 'transcripts?', nonce: 'n1', items: [{ id: 'A1', audio: 'A1' }] })
    expect(reply?.texts).toEqual({})
  })

  test('ignores anything that is not an ask, its own answers included', async () => {
    expect(await answer('wa', null)).toBeNull()
    expect(await answer('wa', 'transcripts?')).toBeNull()
    expect(await answer('wa', { svt: 'transcripts', nonce: 'n1', texts: {} })).toBeNull()
    expect(await answer('wa', { svt: 'transcripts?', items: [] })).toBeNull()
  })

  test('skips malformed items rather than refusing the ask', async () => {
    await store.set('wa', 'A1', AUDIO, 'one')
    const reply = await answer('wa', {
      svt: 'transcripts?',
      nonce: 'n1',
      items: [null, { id: 1, audio: AUDIO }, { id: 'A1', audio: AUDIO }],
    })
    expect(reply?.texts).toEqual({ A1: 'one' })
  })

  // An extension reloaded under a live page throws on every storage call. The
  // asker still gets an answer, so it doesn't sit out its timeout.
  test('answers empty when storage is unreachable', async () => {
    ;(globalThis as { chrome?: unknown }).chrome = {
      storage: { local: { get: async () => Promise.reject(new Error('Extension context invalidated.')) } },
    }
    const reply = await answer('wa', { svt: 'transcripts?', nonce: 'n1', items: [{ id: 'A1', audio: AUDIO }] })
    expect(reply).toEqual({ svt: 'transcripts', nonce: 'n1', texts: {} })
  })
})

describe('startBridge', () => {
  test('marks the page with its site, so an asker knows to ask', () => {
    document.documentElement.removeAttribute(BRIDGE_ATTR)
    startBridge('red', window)
    expect(document.documentElement.getAttribute(BRIDGE_ATTR)).toBe('red')
  })
})
