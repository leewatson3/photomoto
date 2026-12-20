import AsyncStorage from '@react-native-async-storage/async-storage'
import { loadProfiles, type Profile } from './profiles'
import { supabase } from './supabase'

// Direct-message inbox. When each conversation was last read is kept on the
// phone, which is enough for unread dots without another table.

export type Conversation = {
  id: string
  other: Profile | null
  otherId: string
  lastBody: string | null
  lastSender: string | null
  lastAt: string
  unread: boolean
}

const READ_KEY = 'photomoto.dm.read.v1'
let readCache: Record<string, string> | null = null

async function readMap(): Promise<Record<string, string>> {
  if (!readCache) {
    try {
      readCache = JSON.parse((await AsyncStorage.getItem(READ_KEY)) ?? '{}')
    } catch {
      readCache = {}
    }
  }
  return readCache!
}

export async function markThreadRead(threadId: string): Promise<void> {
  const map = await readMap()
  map[threadId] = new Date().toISOString()
  await AsyncStorage.setItem(READ_KEY, JSON.stringify(map)).catch(() => {})
}

export async function loadConversations(me: string): Promise<Conversation[]> {
  const { data: threads, error } = await supabase
    .from('dm_threads')
    .select('id, user_a, user_b, last_message_at')
    .order('last_message_at', { ascending: false })
    .limit(100)
  if (error) throw error
  if (!threads?.length) return []

  const ids = threads.map((t) => t.id as string)
  const [{ data: recent }, profiles, read] = await Promise.all([
    supabase.from('dm_messages').select('thread_id, sender_id, body, created_at')
      .in('thread_id', ids).order('created_at', { ascending: false }).limit(300),
    loadProfiles(threads.map((t) => (t.user_a === me ? t.user_b : t.user_a) as string)),
    readMap(),
  ])
  const latest = new Map<string, { sender_id: string; body: string; created_at: string }>()
  for (const m of recent ?? []) if (!latest.has(m.thread_id)) latest.set(m.thread_id, m)

  return threads
    .map((t) => {
      const otherId = (t.user_a === me ? t.user_b : t.user_a) as string
      const last = latest.get(t.id)
      const lastRead = read[t.id]
      return {
        id: t.id,
        otherId,
        other: profiles.get(otherId) ?? null,
        lastBody: last?.body ?? null,
        lastSender: last?.sender_id ?? null,
        lastAt: last?.created_at ?? t.last_message_at,
        unread: !!last && last.sender_id !== me &&
          (!lastRead || new Date(last.created_at).getTime() > new Date(lastRead).getTime()),
      }
    })
    // Threads opened but never written in aren't shown.
    .filter((c) => c.lastBody !== null)
}

export async function unreadCount(me: string): Promise<number> {
  try {
    return (await loadConversations(me)).filter((c) => c.unread).length
  } catch {
    return 0
  }
}
