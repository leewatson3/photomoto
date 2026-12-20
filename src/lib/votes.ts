import { supabase } from './supabase'

// Moto votes on photos (public.photo_votes): 'moto' from the feed heart or a
// right swipe in Review, 'skip' from a left swipe.

export async function fetchMyMotos(photoIds: string[]): Promise<Set<string>> {
  if (!photoIds.length) return new Set()
  const { data } = await supabase.from('photo_votes').select('photo_id')
    .in('photo_id', photoIds).eq('vote', 'moto')
  return new Set((data ?? []).map((r) => r.photo_id as string))
}

export async function fetchMotoCounts(photoIds: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  if (!photoIds.length) return result
  const { data, error } = await supabase.rpc('photo_moto_counts', { p_photo_ids: photoIds })
  if (error) console.log('moto_counts_failed', error.message)
  for (const r of (data ?? []) as { photo_id: string; motos: number }[]) result.set(r.photo_id, r.motos)
  return result
}

// Give or take back a Moto. Returns false if it couldn't be saved.
export async function setMoto(photoId: string, on: boolean): Promise<boolean> {
  const { error } = on
    ? await supabase.from('photo_votes').upsert({ photo_id: photoId, vote: 'moto' }, { onConflict: 'photo_id,user_id' })
    : await supabase.from('photo_votes').delete().eq('photo_id', photoId).eq('vote', 'moto')
  if (error) console.log('moto_save_failed', error.message)
  return !error
}

export async function recordVote(photoId: string, vote: 'moto' | 'skip'): Promise<boolean> {
  const { error } = await supabase.from('photo_votes')
    .upsert({ photo_id: photoId, vote }, { onConflict: 'photo_id,user_id' })
  if (error) console.log('vote_save_failed', error.message)
  return !error
}

// Photos this user has already swiped on, so Review doesn't repeat them.
export async function fetchVotedIds(photoIds: string[]): Promise<Set<string>> {
  if (!photoIds.length) return new Set()
  const { data } = await supabase.from('photo_votes').select('photo_id').in('photo_id', photoIds)
  return new Set((data ?? []).map((r) => r.photo_id as string))
}
