// Gate check-in: reading ticket QR codes and the server's verdict.
//
// A ticket QR (TicketsScreen) is PHOTOMOTO:<reference>:<event id>:<tier id>.

export type ScannedTicket = { reference: string; eventId: string; tierId: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REFERENCE = /^[A-Za-z0-9-]{1,12}$/

export function parseTicketCode(data: string): ScannedTicket | null {
  const parts = data.trim().split(':')
  if (parts.length !== 4 || parts[0] !== 'PHOTOMOTO') return null
  const [, reference, eventId, tierId] = parts
  if (!REFERENCE.test(reference) || !UUID.test(eventId) || !UUID.test(tierId)) return null
  return { reference, eventId: eventId.toLowerCase(), tierId: tierId.toLowerCase() }
}

// What public.check_in_ticket() returns.
export type CheckInResult =
  | { result: 'admitted'; admitted: number; quantity: number; tier_name: string | null }
  | { result: 'already_used'; quantity: number; last_checked_in_at: string | null; tier_name: string | null }
  | { result: 'not_paid'; status: string }
  | { result: 'wrong_event' }
  | { result: 'not_found' }
  | { result: 'not_organizer' }

export type Verdict = { tone: 'ok' | 'warn' | 'bad'; title: string; detail: string }

export function verdictFor(r: CheckInResult, formatTime: (iso: string) => string): Verdict {
  switch (r.result) {
    case 'admitted':
      return {
        tone: 'ok',
        title: 'Let in',
        detail: [r.tier_name, r.quantity > 1 ? `Person ${r.admitted} of ${r.quantity}` : null]
          .filter(Boolean).join(' · '),
      }
    case 'already_used':
      return {
        tone: 'warn',
        title: 'Already used',
        detail: [
          r.quantity > 1 ? `All ${r.quantity} people are already in` : 'This ticket is already in',
          r.last_checked_in_at ? `last at ${formatTime(r.last_checked_in_at)}` : null,
        ].filter(Boolean).join(', '),
      }
    case 'not_paid':
      return {
        tone: 'bad',
        title: 'Not paid',
        detail: r.status === 'pending' ? 'The M-Pesa payment hasn’t gone through yet.' : `Payment ${r.status}.`,
      }
    case 'wrong_event':
      return { tone: 'bad', title: 'Wrong event', detail: 'This ticket is for a different event.' }
    case 'not_found':
      return { tone: 'bad', title: 'Not a valid ticket', detail: 'No ticket matches this code.' }
    case 'not_organizer':
      return { tone: 'bad', title: 'Not your event', detail: 'Only the event’s organizer can check tickets in.' }
  }
}
