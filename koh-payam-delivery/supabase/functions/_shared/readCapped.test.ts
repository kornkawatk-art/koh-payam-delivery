import { describe, expect, it } from 'vitest'
import { readCapped } from './readCapped'

const streamOf = (...chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(new TextEncoder().encode(s))
      c.close()
    },
  })

describe('readCapped', () => {
  it('returns the text when it fits', async () => {
    expect(await readCapped(streamOf('{"a":', '1}'), 100)).toBe('{"a":1}')
  })
  it('returns null once the bytes pass the cap (e.g. a gzip that inflates far past its size)', async () => {
    expect(await readCapped(streamOf('12345', '67890', 'x'), 10)).toBeNull()
  })
  it('an empty body is empty text', async () => {
    expect(await readCapped(null, 10)).toBe('')
  })
})
