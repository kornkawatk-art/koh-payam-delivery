// Live updates: call onChange whenever a row of the watched tables changes.
// The only place screens get push updates from; on another backend this is the one file to replace.
import { supabase } from '../supabase'

export type Watch = { table: string; /** PostgREST filter, e.g. `ship_date=eq.2026-12-02` */ filter?: string }

/** Starts watching; returns the function that stops it (call it from the effect's cleanup). */
export function watchTables(name: string, watches: Watch[], onChange: () => void): () => void {
  let ch = supabase.channel(name)
  for (const w of watches)
    ch = ch.on(
      'postgres_changes' as never,
      { event: '*', schema: 'public', table: w.table, ...(w.filter ? { filter: w.filter } : {}) },
      onChange,
    )
  ch.subscribe()
  return () => {
    supabase.removeChannel(ch)
  }
}
