// Screens never talk to Supabase directly: data goes through src/lib/api/, sign-in through
// src/lib/auth.tsx and src/lib/mfa.ts. When the backend moves off Supabase (IT's servers), only
// those files change. See docs/superpowers/specs/2026-12-01-multi-branch-island-delivery-design.md
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = join(__dirname, '..')
const ALLOWED = [/^lib\/supabase\.ts$/, /^lib\/api\//, /^lib\/auth\.tsx$/, /^lib\/mfa\.ts$/]
/** Still to move; each one is a known debt, not a pattern to copy */
const PENDING = new Set([
  'routes/team/BoatSetup.tsx', // waits for the boat work on the raft-boat branch, to avoid a conflict
])

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return n === 'test' ? [] : files(p)
    return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : []
  })
}

const usesSupabase = (src: string) => /from '[./]*(lib\/)?supabase'/.test(src) || /@supabase\/supabase-js/.test(src)

test('only the data and sign-in layers use the Supabase client', () => {
  const offenders = files(SRC)
    .map((p) => relative(SRC, p))
    .filter((r) => !ALLOWED.some((a) => a.test(r)) && !PENDING.has(r))
    .filter((r) => usesSupabase(readFileSync(join(SRC, r), 'utf8')))
  expect(offenders).toEqual([])
})

test('the pending list only names files that still need moving', () => {
  for (const r of PENDING) expect(usesSupabase(readFileSync(join(SRC, r), 'utf8'))).toBe(true)
})
