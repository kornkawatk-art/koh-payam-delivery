// Compare a shared secret from a request header without leaking, through response timing, how many
// leading characters matched: both sides are hashed to SHA-256 first (same length whatever came in),
// then every byte is compared. An unset or empty expected secret never matches.
// Dependency-free (Web Crypto): runs in the edge functions (Deno) and under vitest.

export async function safeEqual(given: string | null | undefined, expected: string | null | undefined): Promise<boolean> {
  if (!expected) return false
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given ?? '')),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ])
  const x = new Uint8Array(a)
  const y = new Uint8Array(b)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}
