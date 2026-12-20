import { supabase } from './supabase'

// Shapes the tickets screen renders. Built from public.events and
// public.ticket_tiers, which organizers manage from the Sell tickets screen.
export type TicketTier = {
  id: string
  name: string
  price: number
  description: string
  perks: string[]
  available: boolean
  soldOut: boolean
  // null = unlimited
  remaining: number | null
}

export type TicketEvent = {
  id: string
  name: string
  date: string
  venue: string
  time: string
  status: 'live' | 'upcoming'
  startsAt: string
  tiers: TicketTier[]
}

export type EventRow = {
  id: string
  organizer_id: string
  name: string
  venue: string
  starts_at: string
  doors_note: string | null
  ticket_tiers: TierRow[]
}

export type TierRow = {
  id: string
  event_id: string
  name: string
  description: string
  perks: string[]
  price: number
  quantity_total: number | null
  is_on_sale: boolean
  sort_order: number
}

export const EVENT_COLUMNS =
  'id, organizer_id, name, venue, starts_at, doors_note, ' +
  'ticket_tiers(id, event_id, name, description, perks, price, quantity_total, is_on_sale, sort_order)'

// An event counts as live from its start time for this long.
const LIVE_WINDOW_MS = 12 * 60 * 60 * 1000

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// Formatted by hand: Intl support varies across React Native engines.
export function formatEventDate(d: Date): string {
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

export function formatEventTime(d: Date): string {
  const h = d.getHours()
  const m = String(d.getMinutes()).padStart(2, '0')
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}

export function sortTiers(tiers: TierRow[]): TierRow[] {
  return [...tiers].sort((a, b) => a.sort_order - b.sort_order || a.price - b.price)
}

export async function fetchAvailability(tierIds: string[]): Promise<Map<string, number | null>> {
  const result = new Map<string, number | null>()
  if (tierIds.length === 0) return result
  const { data, error } = await supabase.rpc('ticket_tier_availability', { p_tier_ids: tierIds })
  if (error) throw error
  for (const row of (data ?? []) as { tier_id: string; remaining: number | null }[]) {
    result.set(row.tier_id, row.remaining)
  }
  return result
}

// Upcoming and currently live events that have at least one ticket type.
export async function loadEvents(): Promise<TicketEvent[]> {
  const now = Date.now()
  const { data, error } = await supabase
    .from('events')
    .select(EVENT_COLUMNS)
    .gte('starts_at', new Date(now - LIVE_WINDOW_MS).toISOString())
    .order('starts_at', { ascending: true })
    .limit(50)
  if (error) throw error

  const rows = (data ?? []) as unknown as EventRow[]
  const availability = await fetchAvailability(rows.flatMap((e) => e.ticket_tiers.map((t) => t.id)))

  return rows
    .filter((e) => e.ticket_tiers.length > 0)
    .map((e) => {
      const start = new Date(e.starts_at)
      return {
        id: e.id,
        name: e.name,
        venue: e.venue,
        startsAt: e.starts_at,
        date: formatEventDate(start),
        time: e.doors_note?.trim() || `Starts ${formatEventTime(start)}`,
        status: start.getTime() <= now ? 'live' : 'upcoming',
        tiers: sortTiers(e.ticket_tiers).map((t) => {
          const remaining = availability.get(t.id) ?? null
          const soldOut = remaining !== null && remaining <= 0
          return {
            id: t.id,
            name: t.name,
            price: t.price,
            description: t.description,
            perks: t.perks ?? [],
            remaining,
            soldOut: soldOut || !t.is_on_sale,
            available: t.is_on_sale && !soldOut,
          }
        }),
      }
    })
}
