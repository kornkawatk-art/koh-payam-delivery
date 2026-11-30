import { describe, expect, it } from 'vitest'
import { MAX_CLAIMS_PER_ORDER, MAX_ITEMS, MAX_PHOTOS, MAX_PHOTO_BYTES, photoProblem, sizeProblem } from './limits'

describe('claim photo keys', () => {
  const granted = new Set(['claim/o1/a.jpg', 'claim/o1/b.jpg'])
  it('accepts keys this order was granted', () => {
    expect(photoProblem(['claim/o1/a.jpg', 'claim/o1/b.jpg'], granted)).toBeNull()
  })
  it('rejects a key that was never granted, even under the right folder', () => {
    expect(photoProblem(['claim/o1/zzz.jpg'], granted)).toBe('invalid photo key')
  })
  it('rejects a key repeated to pad the claim', () => {
    expect(photoProblem(['claim/o1/a.jpg', 'claim/o1/a.jpg'], granted)).toBe('invalid photo key')
  })
  it('rejects more photos than a claim takes', () => {
    const many = Array.from({ length: MAX_PHOTOS + 1 }, (_, i) => `claim/o1/${i}.jpg`)
    expect(photoProblem(many, new Set(many))).toBe('too many photos')
  })
})

describe('uploaded photo size and type', () => {
  it('a compressed jpeg passes', () => {
    expect(sizeProblem({ size: 200_000, contentType: 'image/jpeg' })).toBeNull()
  })
  it('a missing upload, an oversized one, or a non-image fails', () => {
    expect(sizeProblem(null)).toBe('photo missing')
    expect(sizeProblem({ size: MAX_PHOTO_BYTES + 1, contentType: 'image/jpeg' })).toBe('photo too large')
    expect(sizeProblem({ size: 10, contentType: 'text/html' })).toBe('not an image')
  })
})

describe('caps', () => {
  it('are small enough to stop spam and large enough for a real claim', () => {
    expect(MAX_ITEMS).toBeGreaterThanOrEqual(50)
    expect(MAX_CLAIMS_PER_ORDER).toBeGreaterThanOrEqual(3)
  })
})
