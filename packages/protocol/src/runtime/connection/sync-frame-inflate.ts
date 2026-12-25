import { Inflate, strFromU8 } from 'fflate'

// Every frame ends with a sync flush. The runtime removes this constant tail, as RFC 7692 does.
const flushTail = new Uint8Array([0, 0, 0xff, 0xff])

/** Decodes the frames of one socket in order. Later frames refer to text in earlier ones. */
export function createSyncFrameInflater() {
  let chunks: Uint8Array[] = []
  const stream = new Inflate((chunk) => {
    // The next push can reuse the memory of this chunk.
    chunks.push(chunk.slice())
  })
  return (frame: ArrayBuffer) => {
    stream.push(new Uint8Array(frame))
    stream.push(flushTail)
    const text = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
    let offset = 0
    for (const chunk of chunks) {
      text.set(chunk, offset)
      offset += chunk.length
    }
    chunks = []
    return strFromU8(text)
  }
}
