// Caps on what one customer link can file, so a leaked or scripted link cannot flood the claim queue
// or storage. Pure, so vitest covers it (no Deno harness in this repo).

export const MAX_PHOTOS = 20
export const MAX_ITEMS = 100
// Claims one order can hold in its 48h window: a real customer files one or two.
export const MAX_CLAIMS_PER_ORDER = 5
// The app compresses to ~200 KB; 5 MB leaves room for a phone that skipped compression.
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** Photo keys must be distinct keys photo-upload-url granted to this order. */
export function photoProblem(keys: string[], granted: Set<string>): string | null {
  if (keys.length > MAX_PHOTOS) return 'too many photos'
  if (new Set(keys).size !== keys.length || keys.some((k) => !granted.has(k))) return 'invalid photo key'
  return null
}

/** What R2 holds under a key, checked after the upload (the presigned URL cannot cap it). */
export function sizeProblem(obj: { size: number; contentType: string } | null): string | null {
  if (!obj) return 'photo missing'
  if (obj.size > MAX_PHOTO_BYTES) return 'photo too large'
  if (!IMAGE_TYPES.includes(obj.contentType.split(';')[0].trim().toLowerCase())) return 'not an image'
  return null
}
