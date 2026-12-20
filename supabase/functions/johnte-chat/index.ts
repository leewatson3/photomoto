import Anthropic from 'npm:@anthropic-ai/sdk'
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Johnte, the in-app guide. Answers from PhotoMoto's real upcoming events and
// the signed-in user's own tickets. Needs the ANTHROPIC_API_KEY secret:
//   npx.cmd supabase secrets set ANTHROPIC_API_KEY=sk-ant-...

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SUPABASE_SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const ANTHROPIC_API_KEY = (Deno.env.get('ANTHROPIC_API_KEY') ?? '').trim()

const MODEL = 'claude-opus-5-5'
// Per user per day (Nairobi date), to keep costs predictable.
const DAILY_LIMIT = 40
const MAX_HISTORY = 20
const MAX_MESSAGE_CHARS = 2000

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

// Fixed instructions, kept identical between requests so they can be cached.
const INSTRUCTIONS = `You are Johnte, the friendly guide inside PhotoMoto, a Kenyan app for finding events, buying tickets with M-Pesa, chatting with other attendees and sharing event photos ("shotis").

How the app works, for when people ask:
- Events tab: search, filter by date and category, sort by distance. Tap an event for details, directions, tickets, who's going and the event chat.
- Tickets are paid with M-Pesa: pick a ticket, enter a Safaricom number, approve the prompt on the phone. Tickets live in Profile > My tickets with a QR code to show at the gate.
- Directions: the Directions button on an event opens the user's maps app (Google Maps by default; change it in Settings).
- Event chat opens to ticket holders and the organizer. Organizers post announcements at the top of the event page.
- Direct messages: tap a person in "Who's going" or in the chat. Settings > Privacy controls who can message you. People can be blocked or reported from their profile or a message.
- Shoot tab: take a photo and post it to an event. Feed shows everyone's shotis; tap the heart to give a Moto. Review lets you swipe right for Moto or left to skip; the most-loved shotis appear in Highlights.
- Anyone can sell tickets: Profile > Sell tickets, create an event, drop a pin for the venue, add ticket types and prices.

Rules:
- Only recommend events that appear in the EVENTS list you are given. Never invent events, prices, dates, venues or availability. If nothing fits, say so and suggest checking the Events tab later.
- Quote prices in KES exactly as listed. Mention that M-Pesa orders include the platform fee shown at checkout.
- You can't buy tickets, send messages or change settings yourself; tell the user where to tap.
- For payment problems: if money left their M-Pesa but no ticket appeared, tell them to open My tickets and pull down to refresh, and keep the M-Pesa SMS; they should not pay twice.
- Keep replies short and easy to read on a phone: a few sentences or a short list. No markdown headings or tables.
- Be warm and casual. Match the user's language: English, Kiswahili or Sheng.`

type ChatTurn = { role: 'user' | 'assistant'; text: string }

function nairobiDate(d: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' })
}

function nairobiDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Africa/Nairobi',
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

// The live part of the prompt: today's date, upcoming events, the user's tickets.
async function buildContext(admin: SupabaseClient, userId: string, language: string): Promise<string> {
  const now = new Date()
  const from = new Date(now.getTime() - 12 * 3600 * 1000).toISOString()
  const until = new Date(now.getTime() + 60 * 24 * 3600 * 1000).toISOString()

  const [eventsRes, ticketsRes, profileRes] = await Promise.all([
    admin.from('events')
      .select('id, name, venue, address, category, description, starts_at, doors_note, ticket_tiers(name, price, is_on_sale)')
      .gte('starts_at', from).lte('starts_at', until)
      .order('starts_at', { ascending: true }).limit(40),
    admin.from('payments')
      .select('event_id, quantity, checked_in_count')
      .eq('user_id', userId).eq('status', 'paid').limit(30),
    admin.from('profiles').select('display_name, home_city, interests').eq('id', userId).maybeSingle(),
  ])

  const events = (eventsRes.data ?? []).filter((e) => (e.ticket_tiers ?? []).length > 0)
  const eventLines = events.map((e) => {
    const tiers = (e.ticket_tiers ?? [])
      .map((t: { name: string; price: number; is_on_sale: boolean }) =>
        `${t.name} KES ${t.price}${t.is_on_sale ? '' : ' (not on sale)'}`)
      .join('; ')
    const where = [e.venue, e.address].filter(Boolean).join(', ')
    const about = (e.description ?? '').replace(/\s+/g, ' ').slice(0, 280)
    return `- ${e.name} | ${e.category} | ${nairobiDateTime(e.starts_at)}${e.doors_note ? ` (${e.doors_note})` : ''} | ${where} | ${tiers}${about ? ` | ${about}` : ''}`
  })

  // Names of events the user has tickets for, including past ones.
  const ticketRows = ticketsRes.data ?? []
  const ticketEventIds = [...new Set(ticketRows.map((t) => t.event_id).filter(Boolean))]
  let ticketLines: string[] = []
  if (ticketEventIds.length) {
    const { data: ticketEvents } = await admin
      .from('events').select('id, name, starts_at, venue').in('id', ticketEventIds)
    const byId = new Map((ticketEvents ?? []).map((e) => [e.id, e]))
    ticketLines = ticketRows.map((t) => {
      const e = byId.get(t.event_id)
      if (!e) return null
      return `- ${e.name}, ${nairobiDateTime(e.starts_at)}, ${e.venue}: ${t.quantity ?? 1} ticket(s), ${t.checked_in_count ?? 0} checked in`
    }).filter((l): l is string => l !== null)
  }

  const p = profileRes.data
  const languageNote = language === 'sw' ? 'Kiswahili' : language === 'sheng' ? 'Sheng' : 'English'
  return [
    `Today in Nairobi: ${nairobiDate(now)}.`,
    `User: ${p?.display_name || 'unknown name'}${p?.home_city ? `, based in ${p.home_city}` : ''}${p?.interests?.length ? `, likes ${p.interests.join(', ')}` : ''}.`,
    `The user's preferred language is ${languageNote}; use it unless they write in another.`,
    '',
    'EVENTS (upcoming, with ticket types):',
    eventLines.length ? eventLines.join('\n') : '(none listed right now)',
    '',
    "USER'S TICKETS:",
    ticketLines.length ? ticketLines.join('\n') : '(none)',
  ].join('\n')
}

function validTurns(raw: unknown): ChatTurn[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const turns = raw.slice(-MAX_HISTORY).map((m) => {
    if (!m || typeof m !== 'object') return null
    const { role, text } = m as Record<string, unknown>
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') return null
    const trimmed = text.trim().slice(0, MAX_MESSAGE_CHARS)
    return trimmed ? { role, text: trimmed } as ChatTurn : null
  })
  if (turns.some((t) => t === null)) return null
  const list = turns as ChatTurn[]
  // The API needs the conversation to start with the user and end with them.
  while (list.length && list[0].role !== 'user') list.shift()
  if (!list.length || list[list.length - 1].role !== 'user') return null
  return list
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

    if (!ANTHROPIC_API_KEY) {
      console.error('johnte_not_configured')
      return jsonResponse({ error: 'not_configured' }, 503)
    }

    const body = await req.json().catch(() => null) as Record<string, unknown> | null
    const turns = validTurns(body?.messages)
    if (!turns) return jsonResponse({ error: 'invalid_messages' }, 400)
    const language = typeof body?.language === 'string' ? body.language : 'en'

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE)

    // Daily cap. A race between two requests can let one extra through; fine.
    const day = nairobiDate(new Date())
    const { data: usage } = await admin
      .from('ai_usage').select('messages').eq('user_id', user.id).eq('day', day).maybeSingle()
    const used = usage?.messages ?? 0
    if (used >= DAILY_LIMIT) return jsonResponse({ error: 'daily_limit', limit: DAILY_LIMIT }, 429)
    await admin.from('ai_usage').upsert({ user_id: user.id, day, messages: used + 1 })

    const context = await buildContext(admin, user.id, language)
    const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY })

    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      // Short, conversational answers: low effort keeps replies quick and cheap.
      output_config: { effort: 'low' },
      // If a reply is declined by a safety classifier, retry on a suitable model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [
        { type: 'text', text: INSTRUCTIONS, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: context },
      ],
      messages: turns.map((t) => ({ role: t.role, content: t.text })),
    })

    if (response.stop_reason === 'refusal') {
      return jsonResponse({ reply: "Sorry, I can't help with that one. Ask me about events, tickets or how the app works." })
    }

    const reply = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()

    return jsonResponse({ reply: reply || 'Sorry, I lost my train of thought. Try asking again?' })
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) {
      console.error('johnte_rate_limited', error.message)
      return jsonResponse({ error: 'busy' }, 503)
    }
    if (error instanceof Anthropic.AuthenticationError) {
      console.error('johnte_bad_api_key')
      return jsonResponse({ error: 'not_configured' }, 503)
    }
    if (error instanceof Anthropic.APIError) {
      console.error('johnte_api_error', error.status, error.message)
      return jsonResponse({ error: 'ai_unavailable' }, 502)
    }
    console.error('johnte_failed', error instanceof Error ? error.message : String(error))
    return jsonResponse({ error: 'server_error' }, 500)
  }
})
