/**
 * Reads a text response and stops at the byte limit. Chunked and compressed responses have no
 * Content-Length, so the received bytes are counted. Undefined means nothing was read: the
 * announced size is over the limit, or there is no stream to stop.
 */
export async function readTextWithLimit(
  response: Pick<Response, 'headers' | 'body'>,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean } | undefined> {
  const reader = response.body?.getReader()
  if (!reader) return
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await reader.cancel()
    return
  }
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return { text: text + decoder.decode(), truncated: false }
    // Decoding as a stream drops a character that the limit cuts in half.
    text += decoder.decode(value.subarray(0, maxBytes - received), { stream: true })
    received += value.byteLength
    if (received > maxBytes) {
      await reader.cancel()
      return { text, truncated: true }
    }
  }
}
