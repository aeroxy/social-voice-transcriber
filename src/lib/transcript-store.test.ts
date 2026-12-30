/// <reference types="bun" />
import { beforeEach, describe, expect, test } from 'bun:test'
import { installFakeStorage } from './test-storage'
import * as store from './transcript-store'

/**
 * The cache has to be *checkable*, not merely fast: an entry is bound to the
 * identity of the audio it was made from, so a wrong one is detected and
 * re-derived rather than trusted forever. And sites never share an entry.
 */

const MESSAGE = 'AC6B622229B5DEB7D08EA31138FCEBC7'
const AUDIO = 'j60pavpmJRtwH6+8UFKdV2gk/HJwGgAJ3EGt0S3YMBc='
const OTHER_AUDIO = '2PLNyG8fuMUQ5QXrlGG84953/bNnVf8pm5DL/lOONI0='

let data: Record<string, unknown>
beforeEach(() => {
  data = installFakeStorage()
})

describe('transcript cache', () => {
  test('returns a transcript made from the same audio', async () => {
    await store.set('wa', MESSAGE, AUDIO, 'By the way, did you take any photos?')
    expect(await store.get('wa', MESSAGE, AUDIO)).toBe('By the way, did you take any photos?')
  })

  // The observed failure: the entry exists under the right message id, but the
  // text came from different audio. It must not be served.
  test('refuses a transcript whose audio no longer matches', async () => {
    await store.set('wa', MESSAGE, OTHER_AUDIO, 'No, I didn’t.')
    expect(await store.get('wa', MESSAGE, AUDIO)).toBeNull()
  })

  test('a rejected entry is replaced by the next write', async () => {
    await store.set('wa', MESSAGE, OTHER_AUDIO, 'wrong')
    await store.set('wa', MESSAGE, AUDIO, 'right')
    expect(await store.get('wa', MESSAGE, AUDIO)).toBe('right')
  })

  test('returns null for a message never transcribed', async () => {
    expect(await store.get('wa', 'ACNOPESUCHMESSAGE', AUDIO)).toBeNull()
  })

  // Ids are only unique within a site: the same string on two sites is two messages.
  test('keeps sites apart', async () => {
    await store.set('wa', MESSAGE, AUDIO, 'whatsapp')
    expect(await store.get('ig', MESSAGE, AUDIO)).toBeNull()
    expect(await store.get('red', MESSAGE, AUDIO)).toBeNull()
  })

  test('getMany returns each transcript made from the audio named, and only those', async () => {
    await store.set('red', 'A1', AUDIO, 'one')
    await store.set('red', 'A2', OTHER_AUDIO, 'made from other audio')
    await store.set('wa', 'A3', AUDIO, 'another site')
    expect(
      await store.getMany('red', [
        { id: 'A1', audio: AUDIO },
        { id: 'A2', audio: AUDIO },
        { id: 'A3', audio: AUDIO },
      ]),
    ).toEqual({ A1: 'one' })
  })
})

describe('count and clearAll', () => {
  test('counts transcript entries per site, and nothing else', async () => {
    await store.set('wa', 'A1', AUDIO, 'one')
    await store.set('ig', 'A2', 'A2', 'two')
    await store.set('red', 'A3', AUDIO, 'three')
    await store.set('red', 'A4', AUDIO, 'four')
    // The write counter shares the storage area and must not be counted.
    expect(await store.count()).toEqual({ wa: 1, ig: 1, red: 2, dc: 0 })
  })

  test('clearAll removes every transcript and the sweep counter, and reports the number', async () => {
    await store.set('wa', 'A1', AUDIO, 'one')
    await store.set('red', 'A2', AUDIO, 'two')
    expect(await store.clearAll()).toBe(2)
    expect(Object.keys(data)).toEqual([])
  })

  // Unrelated keys are not ours to delete.
  test('clearAll leaves foreign keys alone', async () => {
    data['some_other_setting'] = 42
    await store.set('wa', 'A1', AUDIO, 'one')
    await store.clearAll()
    expect(data['some_other_setting']).toBe(42)
  })
})
