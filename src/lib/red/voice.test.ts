/// <reference types="bun" />
import { GlobalRegistrator } from '@happy-dom/global-registrator'
if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()

import { afterEach, describe, expect, test } from 'bun:test'
import { findClips, peerFrom, voiceOf } from './voice'

/** RED's markup and its IM API's voice payload, in the shapes read off the live page. */

function row({ type = '9', storeId = '105', messageId = 'm-1', voice = true } = {}) {
  return `
    <div class="chat-item" data-store-id="${storeId}" data-message-id="${messageId}" data-content-type="${type}">
      <div class="chat-item__content chat-item__content--right">
        <div class="chat-item__body chat-item__body--right">
          <div class="chat-item__bubble-row">
            <div class="chat-item__bubble ${voice ? 'chat-item__bubble--voice' : ''}">
              <div class="xhs-im-bubble__voice"><div class="xhs-im-bubble__voice-duration">4"</div></div>
            </div>
          </div>
        </div>
      </div>
    </div>`
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('findClips', () => {
  test('finds voice messages with their ids and bubble', () => {
    document.body.innerHTML = row() + row({ type: '1', messageId: 'text' }) + row({ storeId: '106', messageId: 'm-2' })
    const clips = findClips()
    expect(clips.map((c) => [c.messageId, c.storeId])).toEqual([
      ['m-1', '105'],
      ['m-2', '106'],
    ])
    expect(clips[0]!.bubble.classList.contains('chat-item__bubble--voice')).toBe(true)
  })

  test('skips a row missing what the lookup needs', () => {
    document.body.innerHTML = row({ storeId: '' }) + row({ storeId: 'abc' }) + row({ voice: false })
    expect(findClips()).toEqual([])
  })
})

describe('peerFrom', () => {
  test('reads both urls that open a thread', () => {
    expect(peerFrom({ pathname: '/chat/678527e7000000000801a16c', search: '' })).toBe('678527e7000000000801a16c')
    expect(peerFrom({ pathname: '/chat', search: '?openUid=abc123' })).toBe('abc123')
    expect(peerFrom({ pathname: '/explore', search: '' })).toBeNull()
  })
})

describe('voiceOf', () => {
  const content = (inner: unknown, type = 9) =>
    JSON.stringify({ content_type: type, front_chain: '[语音]', content: JSON.stringify(inner) })

  test('reads the link and the audio id', () => {
    const link = 'https://msg-video.xhscdn.com/audio/1040g0bg329bkebhs4o405njnhhd082vru2raad0'
    expect(voiceOf({ content: content({ link, voiceFileId: 'vf-1', duration: 4400 }) })).toEqual({
      link,
      voiceFileId: 'vf-1',
    })
  })

  test('null for any other type, a missing field, or a body that is not JSON', () => {
    expect(voiceOf({ content: content({ link: 'x', voiceFileId: 'vf' }, 1) })).toBeNull()
    expect(voiceOf({ content: content({ link: 'x' }) })).toBeNull()
    expect(voiceOf({ content: 'not json' })).toBeNull()
    expect(voiceOf({})).toBeNull()
  })
})
