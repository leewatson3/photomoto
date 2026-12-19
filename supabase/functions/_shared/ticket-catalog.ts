// Single source of truth for ticket prices.
//
// Imported by the app (src/screens/TicketsScreen.tsx) for display and by the
// mpesa-stk Edge Function, which charges the amount computed here and ignores
// any price sent by the client. Keep this file free of Deno- or React
// Native-specific code so both runtimes can load it.
//
// Changing a price needs both an app release and
// `supabase functions deploy mpesa-stk`; until both ship, mpesa-stk rejects
// requests whose displayed total no longer matches (error: price_changed).

export type TicketTier = {
  id: string
  name: string
  price: number
  description: string
  perks: string[]
  available: boolean
  soldOut?: boolean
}

export type TicketEvent = {
  id: string
  name: string
  date: string
  venue: string
  time: string
  status: 'live' | 'upcoming'
  tiers: TicketTier[]
}

export const PLATFORM_FEE = 30
export const MAX_QUANTITY = 10

export const EVENTS: TicketEvent[] = [
  {
    id: '1',
    name: 'Blankets & Wine Nairobi',
    date: 'Sat 29 Mar 2026',
    venue: 'Ngong Racecourse',
    time: 'Doors 2:00 PM',
    status: 'live',
    tiers: [
      {
        id: 't1',
        name: 'Regular entry',
        price: 1500,
        description: 'General access · Food & drink available',
        perks: ['PhotoMoto feed access', 'Swipe & vote'],
        available: true,
      },
      {
        id: 't2',
        name: 'VIP',
        price: 4500,
        description: 'VIP lounge · Priority entry · Meet & greet',
        perks: ['PhotoMoto Pro for the night', 'HD downloads', 'Featured in highlights'],
        available: true,
      },
      {
        id: 't3',
        name: 'VVIP Table',
        price: 18000,
        description: 'Private table · 6 guests · Open bar',
        perks: ['Everything in VIP', 'Private table', 'Open bar'],
        available: false,
        soldOut: true,
      },
    ],
  },
  {
    id: '2',
    name: 'Koroga Festival',
    date: 'Sun 30 Mar 2026',
    venue: 'Arboretum Nairobi',
    time: 'Doors 12:00 PM',
    status: 'upcoming',
    tiers: [
      {
        id: 't4',
        name: 'Regular entry',
        price: 800,
        description: 'General access',
        perks: ['PhotoMoto feed access', 'Swipe & vote'],
        available: true,
      },
      {
        id: 't5',
        name: 'VIP',
        price: 2500,
        description: 'VIP lounge · Priority entry',
        perks: ['PhotoMoto Pro for the night', 'HD downloads'],
        available: true,
      },
    ],
  },
]

// The tier only if it exists under that event and is on sale.
export function findPurchasableTier(eventId: string, tierId: string): TicketTier | null {
  const tier = EVENTS.find((e) => e.id === eventId)?.tiers.find((t) => t.id === tierId)
  if (!tier || !tier.available || tier.soldOut) return null
  return tier
}

export function ticketTotal(tier: TicketTier, quantity: number): number {
  return tier.price * quantity + PLATFORM_FEE
}
