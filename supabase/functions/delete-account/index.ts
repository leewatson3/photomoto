import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Deletes the signed-in user's account. Their profile, photos' storage files,
// votes, messages, saved events and blocks go with it (foreign keys cascade
// from auth.users). The app asks the user to type DELETE first.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SUPABASE_SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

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

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405)

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) return jsonResponse({ error: 'unauthorized' }, 401)
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: { user }, error: userError } = await userClient.auth.getUser()
    if (userError || !user) return jsonResponse({ error: 'unauthorized' }, 401)

    const body = await req.json().catch(() => null) as { confirm?: unknown } | null
    if (body?.confirm !== 'DELETE') return jsonResponse({ error: 'not_confirmed' }, 400)

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE)

    // Organizers with tickets already sold must keep their account until the
    // event is over, so buyers aren't left without a gate scanner.
    const { data: events } = await admin
      .from('events').select('id, starts_at').eq('organizer_id', user.id)
      .gte('starts_at', new Date(Date.now() - 12 * 3600 * 1000).toISOString())
    if (events?.length) {
      const { data: counts } = await admin
        .rpc('event_going_counts', { p_event_ids: events.map((e) => e.id) })
      if ((counts ?? []).some((c: { going: number }) => c.going > 0)) {
        return jsonResponse({ error: 'has_upcoming_sales' }, 409)
      }
    }

    // Files under the user's folder in the photos bucket.
    const { data: files } = await admin.storage.from('photos').list(user.id, { limit: 1000 })
    const paths = (files ?? []).filter((f) => f.id).map((f) => `${user.id}/${f.name}`)
    if (paths.length) await admin.storage.from('photos').remove(paths)
    const { data: eventFiles } = await admin.storage.from('photos').list(`${user.id}/events`, { limit: 1000 })
    const eventPaths = (eventFiles ?? []).filter((f) => f.id).map((f) => `${user.id}/events/${f.name}`)
    if (eventPaths.length) await admin.storage.from('photos').remove(eventPaths)

    await admin.from('photos').delete().eq('user_id', user.id)

    const { error } = await admin.auth.admin.deleteUser(user.id)
    if (error) {
      console.error('delete_user_failed', error.message)
      return jsonResponse({ error: 'server_error' }, 500)
    }
    return jsonResponse({ success: true })
  } catch (error) {
    console.error('delete_account_failed', error instanceof Error ? error.message : String(error))
    return jsonResponse({ error: 'server_error' }, 500)
  }
})
