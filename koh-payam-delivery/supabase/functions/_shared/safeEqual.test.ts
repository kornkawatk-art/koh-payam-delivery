import { describe, expect, it } from 'vitest'
import { safeEqual } from './safeEqual'

describe('safeEqual', () => {
  it('accepts the same secret', async () => {
    expect(await safeEqual('s3cret-value', 's3cret-value')).toBe(true)
  })
  it('rejects a different secret, a prefix, and a missing header', async () => {
    expect(await safeEqual('s3cret-value', 's3cret-valuf')).toBe(false)
    expect(await safeEqual('s3cret', 's3cret-value')).toBe(false)
    expect(await safeEqual(null, 's3cret-value')).toBe(false)
  })
  it('never accepts when the expected secret is unset', async () => {
    expect(await safeEqual('', '')).toBe(false)
    expect(await safeEqual('x', undefined)).toBe(false)
  })
})
