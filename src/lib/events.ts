import type { ComponentProps } from 'react'
import type { Ionicons } from '@expo/vector-icons'
import { supabase } from './supabase'

export const CATEGORIES = [
  { id: 'music', label: 'Music', icon: 'musical-notes' },
  { id: 'party', label: 'Party', icon: 'sparkles' },
  { id: 'festival', label: 'Festival', icon: 'bonfire' },
  { id: 'arts', label: 'Arts', icon: 'color-palette' },
  { id: 'sports', label: 'Sports', icon: 'football' },
  { id: 'food', label: 'Food & drink', icon: 'restaurant' },
  { id: 'comedy', label: 'Comedy', icon: 'happy' },
  { id: 'tech', label: 'Tech', icon: 'hardware-chip' },
  { id: 'community', label: 'Community', icon: 'people' },
  { id: 'other', label: 'Other', icon: 'ellipsis-horizontal-circle' },
] as const satisfies readonly { id: string; label: string; icon: ComponentProps<typeof Ionicons>['name'] }[]

export type Category = (typeof CATEGORIES)[number]['id']

export function categoryInfo(id: string) {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1]
}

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
  organizerId: string
  name: string
  date: string
  venue: string
  time: string
  status: 'live' | 'upcoming'
  startsAt: string
  description: string
  category: Category
  coverUrl: string | null
  address: string
  latitude: number | null
  longitude: number | null
  // People with paid tickets.
  going: number
  // Cheapest ticket that can still be bought, or null if none.
  fromPrice: number | null
  tiers: TicketTier[]
}

export type EventRow = {
  id: string
  organizer_id: string
  name: string
  venue: string
  starts_at: string
  doors_note: string | null
  description: string
  category: string
  cover_url: string | null
  address: string
  latitude: number | null
  longitude: number | null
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
  'id, organizer_id, name, venue, starts_at, doors_note, description, category, cover_url, address, latitude, longitude, ' +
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

export async function fetchGoing(eventIds: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  if (eventIds.length === 0) return result
  const { data, error } = await supabase.rpc('event_going_counts', { p_event_ids: eventIds })
  if (error) {
    console.log('going_counts_failed', error.message)
    return result
  }
  for (const row of (data ?? []) as { event_id: string; going: number }[]) result.set(row.event_id, row.going)
  return result
}

function toTicketEvent(
  e: EventRow,
  availability: Map<string, number | null>,
  going: Map<string, number>,
  now: number,
): TicketEvent {
  const start = new Date(e.starts_at)
  const tiers = sortTiers(e.ticket_tiers).map((t) => {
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
  })
  const buyable = tiers.filter((t) => t.available).map((t) => t.price)
  return {
    id: e.id,
    organizerId: e.organizer_id,
    name: e.name,
    venue: e.venue,
    startsAt: e.starts_at,
    date: formatEventDate(start),
    time: e.doors_note?.trim() || `Starts ${formatEventTime(start)}`,
    status: start.getTime() <= now ? 'live' : 'upcoming',
    description: e.description ?? '',
    category: categoryInfo(e.category).id,
    coverUrl: e.cover_url,
    address: e.address ?? '',
    latitude: e.latitude,
    longitude: e.longitude,
    going: going.get(e.id) ?? 0,
    fromPrice: buyable.length ? Math.min(...buyable) : null,
    tiers,
  }
}

// Upcoming and currently live events that have at least one ticket type.
export async function loadEvents(): Promise<TicketEvent[]> {
  const now = Date.now()
  const { data, error } = await supabase
    .from('events')
    .select(EVENT_COLUMNS)
    .gte('starts_at', new Date(now - LIVE_WINDOW_MS).toISOString())
    .order('starts_at', { ascending: true })
    .limit(100)
  if (error) throw error

  const rows = ((data ?? []) as unknown as EventRow[]).filter((e) => e.ticket_tiers.length > 0)
  const [availability, going] = await Promise.all([
    fetchAvailability(rows.flatMap((e) => e.ticket_tiers.map((t) => t.id))),
    fetchGoing(rows.map((e) => e.id)),
  ])
  return rows.map((e) => toTicketEvent(e, availability, going, now))
}

// One event by id, past or future, or null if it no longer exists.
export async function loadEvent(id: string): Promise<TicketEvent | null> {
  const { data, error } = await supabase.from('events').select(EVENT_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as unknown as EventRow
  const [availability, going] = await Promise.all([
    fetchAvailability(row.ticket_tiers.map((t) => t.id)),
    fetchGoing([row.id]),
  ])
  return toTicketEvent(row, availability, going, Date.now())
}

export async function loadSavedEventIds(): Promise<Set<string>> {
  const { data } = await supabase.from('event_saves').select('event_id')
  return new Set((data ?? []).map((r) => r.event_id as string))
}

export async function setEventSaved(eventId: string, saved: boolean): Promise<boolean> {
  const { error } = saved
    ? await supabase.from('event_saves').insert({ event_id: eventId })
    : await supabase.from('event_saves').delete().eq('event_id', eventId)
  // A duplicate save (23505) still means it's saved.
  return !error || error.code === '23505'
}

// True when the user is the organizer or holds a paid ticket.
export async function isEventMember(eventId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_event_member', { p_event_id: eventId })
  return !error && data === true
}

// Date windows for the Events tab filter chips, in the phone's time zone.
export type DateFilter = 'all' | 'today' | 'weekend' | 'week' | 'month'

export function inDateWindow(startsAt: string, filter: DateFilter, now = new Date()): boolean {
  if (filter === 'all') return true
  const start = new Date(startsAt)
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
  if (filter === 'today') return start < addDays(dayStart, 1)
  if (filter === 'week') return start < addDays(dayStart, 7)
  if (filter === 'month') return start < addDays(dayStart, 31)
  // Weekend: this Friday 17:00 to Monday 00:00; on a weekend, the current one.
  const dow = dayStart.getDay() // 0 Sun … 6 Sat
  const toFriday = dow === 0 ? -2 : dow === 6 ? -1 : 5 - dow
  const friday = addDays(dayStart, toFriday)
  const from = new Date(friday.getFullYear(), friday.getMonth(), friday.getDate(), 17)
  const until = addDays(friday, 3)
  return start < until && (start >= from || start <= now)
}
