/// <reference types="bun" />
import { GlobalRegistrator } from '@happy-dom/global-registrator'
if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register()

import { afterEach, describe, expect, test } from 'bun:test'
import { attachmentIdOf, clipUrl, findClips } from './voice'

/** Discord's markup around a voice message, in the shape read off the live page. */

const CHANNEL = '1554814253393780766'
const src = (attachment: string, host = 'cdn.discordapp.com') =>
  `https://${host}/attachments/${CHANNEL}/${attachment}/voice-message.ogg?ex=6957&is=6956&hm=abc`

function row({ message = '1587365000000000001', attachment = '1587365593386844360', host = 'cdn.discordapp.com' } = {}) {
  return `
    <li id="chat-messages-${CHANNEL}-${message}">
      <div class="message__5126c"><div class="container_YUQhib">
        <div class="nonVisualMediaItemContainer_idVBIj">
          <div class="nonVisualMediaItem_idVBIj"><div class="mosaicItem_xyz"><div class="wrapper_seLrDE">
            <div class="container_seLrDE" role="region">
              <audio class="audioElement_seLrDE" preload="none"><source src="${src(attachment, host)}"></audio>
            </div>
          </div></div></div>
        </div>
      </div></div>
    </li>`
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('attachmentIdOf', () => {
  test('reads the attachment id out of a signed CDN url', () => {
    expect(attachmentIdOf(src('1587365593386844360'))).toBe('1587365593386844360')
  })

  test('refuses an uploaded audio file: only voice messages count', () => {
    expect(attachmentIdOf(src('1').replace('voice-message.ogg', 'song.mp3'))).toBeNull()
    expect(attachmentIdOf(src('1').replace('voice-message.ogg', 'memo.ogg'))).toBeNull()
  })

  test('refuses anything but Discord’s CDN', () => {
    expect(attachmentIdOf(src('1', 'media.example.com'))).toBeNull()
    expect(attachmentIdOf('https://cdn.discordapp.com/emojis/123.png')).toBeNull()
    expect(attachmentIdOf('not a url')).toBeNull()
  })
})

describe('findClips', () => {
  test('finds voice messages with their message and attachment ids', () => {
    document.body.innerHTML = row() + row({ message: '2', attachment: '3' })
    const clips = findClips()
    expect(clips.map((c) => [c.messageId, c.attachmentId])).toEqual([
      ['1587365000000000001', '1587365593386844360'],
      ['2', '3'],
    ])
    expect(clips[0]!.item.className).toBe('nonVisualMediaItem_idVBIj')
  })

  test('reads a src set on the <audio> itself, once it plays', () => {
    document.body.innerHTML = row()
    const audio = document.querySelector('audio')!
    audio.innerHTML = ''
    audio.src = src('7')
    expect(findClips().map((c) => c.attachmentId)).toEqual(['7'])
  })

  test('skips audio that is not a message’s, or not on the CDN', () => {
    document.body.innerHTML = `<div><audio src="${src('9')}"></audio></div>` + row({ host: 'example.com' })
    expect(findClips()).toEqual([])
  })

  test('clipUrl reads the current src, so a re-signed url is the one sent', () => {
    document.body.innerHTML = row()
    const [clip] = findClips()
    const source = clip!.item.querySelector('source')!
    source.src = src('1587365593386844360').replace('hm=abc', 'hm=fresh')
    expect(clipUrl(clip!.item, clip!.attachmentId)).toContain('hm=fresh')
  })

  test('clipUrl refuses a player that now plays another attachment, or nothing', () => {
    document.body.innerHTML = row()
    const [clip] = findClips()
    const source = clip!.item.querySelector('source')!
    source.src = src('999')
    expect(clipUrl(clip!.item, clip!.attachmentId)).toBeNull()
    clip!.item.querySelector('audio')!.remove()
    expect(clipUrl(clip!.item, clip!.attachmentId)).toBeNull()
  })
})
