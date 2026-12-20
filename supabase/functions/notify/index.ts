import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { sendPush } from '../_shared/push.ts'

// Called by the app right after it saves a direct message, event chat message
// or announcement: { kind, id }. Checks the caller really sent it, then
// notifies the people who should hear about it. Each message notifies once.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SUPABASE_SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

// Only fresh messages notify, so old ones can't be replayed.
const MAX_AGE_MS = 10 * 60 * 1000
// A busy event chat buzzes each person at most once per this window.
const CHAT_QUIET_MS = 10 * 60 * 1000

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

type Kind = 'dm' | 'event_message' | 'announcement'

async function displayName(admin: SupabaseClient, userId: string): Promise<string> {
  const { data } = await admin.from('profiles').select('display_name').eq('id', userId).maybeSingle()
  return data?.display_name || 'Someone'
}

// People with a paid ticket to the event, plus its organizer.
async function eventMembers(admin: SupabaseClient, eventId: string, organizerId: string): Promise<string[]> {
  const { data } = await admin.from('payments').select('user_id').eq('event_id', eventId).eq('status', 'paid')
  return [organizerId, ...(data ?? []).map((p) => p.user_id as string)]
}

// Everyone the sender has blocked or been blocked by.
async function blockedWith(admin: SupabaseClient, userId: string): Promise<Set<string>> {
  const { data } = await admin.from('blocks').select('blocker_id, blocked_id')
    .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`)
  return new Set((data ?? []).map((b) => (b.blocker_id === userId ? b.blocked_id : b.blocker_id) as string))
}

function fresh(createdAt: string): boolean {
  return Date.now() - new Date(createdAt).getTime() < MAX_AGE_MS
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405)

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) return jsonResponse({ error: 'unauthorized' }, 401)
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) return jsonResponse({ error: 'unauthorized' }, 401)

    const body = await req.json().catch(() => null) as { kind?: Kind; id?: string } | null
    const kind = body?.kind
    const id = body?.id
    if (!id || !/^[0-9a-f-]{36}$/i.test(id) || !kind || !['dm', 'event_message', 'announcement'].includes(kind)) {
      return jsonResponse({ error: 'invalid_request' }, 400)
    }

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE)

    // Load the message and check the caller wrote it, before claiming it.
    let send: () => Promise<number>

    if (kind === 'dm') {
      const { data: m } = await admin.from('dm_messages')
        .select('thread_id, sender_id, body, created_at').eq('id', id).maybeSingle()
      if (!m || m.sender_id !== user.id) return jsonResponse({ error: 'not_found' }, 404)
      if (!fresh(m.created_at)) return jsonResponse({ sent: 0 })
      const { data: t } = await admin.from('dm_threads').select('user_a, user_b').eq('id', m.thread_id).maybeSingle()
      if (!t) return jsonResponse({ error: 'not_found' }, 404)
      const other = t.user_a === user.id ? t.user_b : t.user_a
      send = async () => {
        if ((await blockedWith(admin, user.id)).has(other)) return 0
        return sendPush(admin, [other], {
          title: await displayName(admin, user.id),
          body: m.body,
          url: `/messages/${m.thread_id}`,
          threadId: `dm:${m.thread_id}`,
        }, 'dms')
      }
    } else if (kind === 'event_message') {
      const { data: m } = await admin.from('event_messages')
        .select('event_id, user_id, body, created_at').eq('id', id).maybeSingle()
      if (!m || m.user_id !== user.id) return jsonResponse({ error: 'not_found' }, 404)
      if (!fresh(m.created_at)) return jsonResponse({ sent: 0 })
      const { data: e } = await admin.from('events').select('name, organizer_id').eq('id', m.event_id).maybeSingle()
      if (!e) return jsonResponse({ error: 'not_found' }, 404)
      send = async () => {
        const blocked = await blockedWith(admin, user.id)
        let recipients = (await eventMembers(admin, m.event_id, e.organizer_id))
          .filter((uid) => uid !== user.id && !blocked.has(uid))
        recipients = [...new Set(recipients)]
        if (!recipients.length) return 0

        // Skip people who were buzzed about this chat a moment ago.
        const key = `chat:${m.event_id}`
        const since = new Date(Date.now() - CHAT_QUIET_MS).toISOString()
        const { data: recent } = await admin.from('push_throttle').select('user_id')
          .eq('key', key).gt('last_at', since).in('user_id', recipients)
        const quiet = new Set((recent ?? []).map((r) => r.user_id as string))
        recipients = recipients.filter((uid) => !quiet.has(uid))
        if (!recipients.length) return 0
        await admin.from('push_throttle').upsert(
          recipients.map((uid) => ({ user_id: uid, key, last_at: new Date().toISOString() })))

        return sendPush(admin, recipients, {
          title: e.name,
          body: `${await displayName(admin, user.id)}: ${m.body}`,
          url: `/event/${m.event_id}/chat`,
          threadId: key,
        }, 'event_chat')
      }
    } else {
      const { data: a } = await admin.from('event_announcements')
        .select('event_id, author_id, body, created_at').eq('id', id).maybeSingle()
      if (!a || a.author_id !== user.id) return jsonResponse({ error: 'not_found' }, 404)
      if (!fresh(a.created_at)) return jsonResponse({ sent: 0 })
      const { data: e } = await admin.from('events').select('name, organizer_id').eq('id', a.event_id).maybeSingle()
      if (!e || e.organizer_id !== user.id) return jsonResponse({ error: 'not_found' }, 404)
      send = async () => {
        // Ticket holders and people who saved the event.
        const [members, saves] = await Promise.all([
          eventMembers(admin, a.event_id, e.organizer_id),
          admin.from('event_saves').select('user_id').eq('event_id', a.event_id),
        ])
        const recipients = [...members, ...(saves.data ?? []).map((s) => s.user_id as string)]
          .filter((uid) => uid !== user.id)
        return sendPush(admin, recipients, {
          title: `Update: ${e.name}`,
          body: a.body,
          url: `/event/${a.event_id}`,
          threadId: `event:${a.event_id}`,
        }, 'announcements')
      }
    }

    // Claim the message; a second call for the same one does nothing.
    const { error: claimError } = await admin.from('push_log').insert({ kind, ref_id: id })
    if (claimError) {
      if (claimError.code === '23505') return jsonResponse({ sent: 0, already: true })
      throw new Error(claimError.message)
    }

    return jsonResponse({ sent: await send() })
  } catch (error) {
    console.error('notify_failed', error instanceof Error ? error.message : String(error))
    return jsonResponse({ error: 'server_error' }, 500)
  }
})
