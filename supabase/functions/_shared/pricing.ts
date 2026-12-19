// Pricing rules shared by the app (display) and the mpesa-stk Edge Function
// (what is actually charged). Ticket prices themselves are set by organizers
// in public.ticket_tiers; mpesa-stk reads them from there.
//
// Keep this file free of Deno- or React Native-specific code so both runtimes
// can load it.

export const PLATFORM_FEE = 30
export const MAX_QUANTITY = 10
// M-Pesa STK push limit per transaction.
export const MAX_TRANSACTION = 150000

export function ticketTotal(price: number, quantity: number): number {
  return price * quantity + PLATFORM_FEE
}
