import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createRoom, joinRoom, MAX_NAME, MAX_PHOTO, MAX_TEXT } from './room.ts'

const message = (changes: object = {}) => ({ id: crypto.randomUUID(), time: 1, name: 'Guest', text: 'hi', ...changes })
const jpeg = 'data:image/jpeg;base64,'

test('a message opens once, and never for its sender or another room', async () => {
  const link = await createRoom()
  const [sender, receiver, outsider] = await Promise.all([joinRoom(link), joinRoom(link), joinRoom(await createRoom())])
  const sent = message()
  const sealed = await sender.seal(sent)

  assert.equal(sender.topic, receiver.topic)
  assert.notEqual(sender.topic, outsider.topic)
  assert.equal(await outsider.open(sealed), undefined)
  assert.deepEqual(await receiver.open(sealed), sent)
  assert.equal(await receiver.open(sealed), undefined)
  assert.equal(await sender.open(sealed), undefined)
})

test('only well-formed messages within the limits open', async () => {
  const link = await createRoom()
  const [sender, receiver] = await Promise.all([joinRoom(link), joinRoom(link)])
  const opens = async (value: any) => (await receiver.open(await sender.seal(value))) !== undefined

  assert.ok(await opens(message({ name: 'n'.repeat(MAX_NAME), text: 't'.repeat(MAX_TEXT) })))
  assert.ok(await opens(message({ text: undefined, photo: jpeg.padEnd(MAX_PHOTO, 'A') })))
  for (const changes of [
    { id: undefined },
    { id: 'i'.repeat(37) },
    { time: 'now' },
    { name: ' ' },
    { name: 'n'.repeat(MAX_NAME + 1) },
    { text: '' },
    { text: 5 },
    { text: 't'.repeat(MAX_TEXT + 1) },
    { photo: jpeg.padEnd(MAX_PHOTO + 1, 'A') },
    { photo: 'data:image/svg+xml;base64,AAAA' },
    { photo: 'https://example.com/track.jpg' },
  ]) {
    assert.equal(await opens(message(changes)), false, JSON.stringify(changes).slice(0, 80))
  }
  for (const junk of [undefined, 'text', new Uint8Array(3), new Uint8Array(50), new Uint8Array(MAX_PHOTO * 2)]) {
    assert.equal(await receiver.open(junk), undefined)
  }
})

test('damaged links are rejected', async () => {
  const link = await createRoom()
  for (const damaged of ['', '#', link.slice(0, -1), `${link}A`, link.replace('.', '')]) {
    await assert.rejects(joinRoom(damaged))
  }
})
