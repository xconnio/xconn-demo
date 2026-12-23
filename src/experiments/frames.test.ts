import assert from 'node:assert/strict'
import { test } from 'node:test'

import { frameParser, packFrame, shouldSkip } from './frames.ts'

test('frames survive being split at every byte and joined together', () => {
  const frames = [
    { key: true, time: 12.5, data: Uint8Array.of(1, 2, 3) },
    { key: false, time: 45.75, data: new Uint8Array(0) },
    { key: false, time: 79, data: Uint8Array.of(4) },
  ]
  const bytes = Uint8Array.from(frames.flatMap((frame) => [...packFrame(frame)]))

  assert.deepEqual(frameParser()(bytes), frames)
  const parse = frameParser()
  assert.deepEqual([...bytes].flatMap((byte) => parse(Uint8Array.of(byte))), frames)
})

test('skips once the oldest frame is 150 ms later than the best delay', () => {
  assert.equal(shouldSkip(900, undefined), false)
  assert.equal(shouldSkip(1100, undefined), true)
  assert.equal(shouldSkip(320, 180), false)
  assert.equal(shouldSkip(340, 180), true)
})
