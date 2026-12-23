/** An encoded video frame. `time` is when it was captured, in performance.now() milliseconds. */
export interface Frame {
  key: boolean
  time: number
  data: Uint8Array
}

// Payload length (4 bytes), keyframe flag (1), capture time (8).
const HEADER = 13

export function packFrame({ key, time, data }: Frame): Uint8Array {
  const bytes = new Uint8Array(HEADER + data.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, data.length)
  view.setUint8(4, key ? 1 : 0)
  view.setFloat64(5, time)
  bytes.set(data, HEADER)
  return bytes
}

/** Returns a function that takes stream chunks, split anywhere, and returns the frames they complete. */
export function frameParser(): (chunk: Uint8Array) => Frame[] {
  let buffer = new Uint8Array(0)
  return (chunk) => {
    const joined = new Uint8Array(buffer.length + chunk.length)
    joined.set(buffer)
    joined.set(chunk, buffer.length)
    buffer = joined

    const frames: Frame[] = []
    while (buffer.length >= HEADER) {
      const view = new DataView(buffer.buffer, buffer.byteOffset)
      const end = HEADER + view.getUint32(0)
      if (buffer.length < end) break
      frames.push({ key: view.getUint8(4) === 1, time: view.getFloat64(5), data: buffer.slice(HEADER, end) })
      buffer = buffer.subarray(end)
    }
    return frames
  }
}

/**
 * Whether to skip new frames until the receiver catches up. Router buffers hide a slow receiver
 * from the sender's writes, so this uses the age of the oldest frame that hasn't arrived.
 */
export function shouldSkip(oldestAge: number, lowestDelay: number | undefined): boolean {
  return oldestAge > (lowestDelay === undefined ? 1000 : lowestDelay + 150)
}
