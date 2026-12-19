import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { MAX_QUANTITY, MAX_TRANSACTION, ticketTotal } from '../_shared/pricing.ts'

// Secrets pasted into the dashboard often carry a stray space or newline,
// which makes Safaricom reject the credentials. Trim them.
const env = (name: string, fallback = '') => (Deno.env.get(name) ?? fallback).trim()
const CONSUMER_KEY = env('MPESA_CONSUMER_KEY')
const CONSUMER_SECRET = env('MPESA_CONSUMER_SECRET')
const SHORTCODE = env('MPESA_SHORTCODE', '174379')
const PASSKEY = env('MPESA_PASSKEY')
const CALLBACK_URL = env('MPESA_CALLBACK_URL')
const CALLBACK_TOKEN = env('MPESA_CALLBACK_TOKEN')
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

function formatPhone(raw: string): string | null {
  const digits = raw.replace(/[\s+\-()]/g, '')
  if (/^254(7|1)\d{8}$/.test(digits)) return digits
  if (/^0(7|1)\d{8}$/.test(digits)) return '254' + digits.slice(1)
  if (/^(7|1)\d{8}$/.test(digits)) return '254' + digits
  return null
}

// mpesa-callback rejects any request without this token.
function callbackUrlWithToken(): string {
  const url = new URL(CALLBACK_URL)
  url.searchParams.set('token', CALLBACK_TOKEN)
  return url.toString()
}

// Daraja allows at most 12 characters in AccountReference.
const REFERENCE_PATTERN = /^[A-Za-z0-9-]{1,12}$/

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type ResolvedTicket = { eventId: string; tierId: string; quantity: number; amount: number }

// Resolves what is being bought from the organizer's ticket_tiers row. The
// client says which ticket and how many; the price always comes from the
// database. Returns an error code instead when it can't be sold.
async function resolveTicket(
  admin: SupabaseClient,
  body: Record<string, unknown>,
): Promise<ResolvedTicket | { error: string }> {
  const { eventId, tierId, quantity } = body
  if (typeof eventId !== 'string' || typeof tierId !== 'string') return { error: 'invalid_ticket' }
  if (!UUID_PATTERN.test(eventId) || !UUID_PATTERN.test(tierId)) return { error: 'invalid_ticket' }
  const qty = Number(quantity)
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QUANTITY) return { error: 'invalid_ticket' }

  const { data: tier, error } = await admin
    .from('ticket_tiers')
    .select('id, event_id, price, is_on_sale')
    .eq('id', tierId)
    .eq('event_id', eventId)
    .maybeSingle()
  if (error) throw error
  if (!tier || !tier.is_on_sale) return { error: 'invalid_ticket' }

  const { data: availability, error: availabilityError } = await admin
    .rpc('ticket_tier_availability', { p_tier_ids: [tierId] })
  if (availabilityError) throw availabilityError
  const remaining = availability?.[0]?.remaining
  if (remaining !== null && remaining !== undefined && remaining < qty) {
    return { error: 'sold_out' }
  }

  return { eventId, tierId, quantity: qty, amount: ticketTotal(tier.price, qty) }
}

async function getAccessToken(): Promise<string> {
  const credentials = btoa(`${CONSUMER_KEY}:${CONSUMER_SECRET}`)
  const response = await fetch(
    'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials',
    { headers: { Authorization: `Basic ${credentials}` } }
  )
  const text = await response.text()
  let data: { access_token?: string } = {}
  try { data = JSON.parse(text) } catch { /* not JSON */ }
  if (!response.ok || !data.access_token) {
    // Status and Safaricom's message only; never the credentials.
    console.error('mpesa_auth_failed', { status: response.status, body: text.slice(0, 300) })
    throw new Error('mpesa_auth_failed')
  }
  return data.access_token
}

function getTimestamp(): string {
  const now = new Date()
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('')
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405)

  // Set once the payment row exists, so a failure after that point can mark
  // it failed instead of leaving it pending (which holds tickets for 15 min).
  let pendingPaymentId: string | null = null
  try {
    if (!CALLBACK_URL || !CALLBACK_TOKEN) {
      console.error('mpesa_stk_misconfigured', {
        callbackUrl: CALLBACK_URL !== '',
        callbackToken: CALLBACK_TOKEN !== '',
      })
      return jsonResponse({ error: 'server_error' }, 500)
    }

    // 1. Auth: require a logged-in user
    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse({ error: 'unauthorized' }, 401)
    }
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: { user }, error: userError } = await userClient.auth.getUser()
    if (userError || !user) return jsonResponse({ error: 'unauthorized' }, 401)

    // 2. Validate inputs
    const body = await req.json().catch(() => null)
    if (!body) return jsonResponse({ error: 'invalid_json' }, 400)

    const { phone, amount, reference } = body
    if (typeof phone !== 'string' || typeof reference !== 'string' || !REFERENCE_PATTERN.test(reference)) {
      return jsonResponse({ error: 'invalid_input' }, 400)
    }
    const formattedPhone = formatPhone(phone)
    if (!formattedPhone) return jsonResponse({ error: 'invalid_phone' }, 400)
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE)
    const ticket = await resolveTicket(admin, body)
    if ('error' in ticket) {
      return jsonResponse({ error: ticket.error }, ticket.error === 'sold_out' ? 409 : 400)
    }

    // The client's amount is only what it showed the user. Charge the
    // organizer's current price; if they differ (price changed since the app
    // loaded it, or tampering), refuse rather than bill a figure the user
    // never saw.
    if (Number(amount) !== ticket.amount) {
      console.warn('price_mismatch', { reference, sent: amount, expected: ticket.amount })
      return jsonResponse({ error: 'price_changed', amount: ticket.amount }, 409)
    }
    if (ticket.amount > MAX_TRANSACTION) return jsonResponse({ error: 'invalid_amount' }, 400)

    // 3. Idempotency: insert payment row first, fail loudly on duplicate reference
    const { data: payment, error: insertError } = await admin
      .from('payments')
      .insert({
        user_id: user.id,
        reference,
        phone: formattedPhone,
        amount: ticket.amount,
        status: 'pending',
        event_id: ticket.eventId,
        tier_id: ticket.tierId,
        quantity: ticket.quantity,
      })
      .select()
      .single()

    if (insertError) {
      // unique violation on reference = duplicate request
      if (insertError.code === '23505') {
        return jsonResponse({ error: 'duplicate_reference' }, 409)
      }
      console.error('payment_insert_failed', insertError)
      return jsonResponse({ error: 'server_error' }, 500)
    }

    pendingPaymentId = payment.id

    // 4. Trigger STK push
    const accessToken = await getAccessToken()
    const timestamp = getTimestamp()
    const password = btoa(`${SHORTCODE}${PASSKEY}${timestamp}`)

    const stkResponse = await fetch(
      'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          BusinessShortCode: SHORTCODE,
          Password: password,
          Timestamp: timestamp,
          TransactionType: 'CustomerPayBillOnline',
          Amount: ticket.amount,
          PartyA: formattedPhone,
          PartyB: SHORTCODE,
          PhoneNumber: formattedPhone,
          CallBackURL: callbackUrlWithToken(),
          AccountReference: reference,
          TransactionDesc: `PhotoMoto ticket - ${reference}`,
        }),
      }
    )

    const stkText = await stkResponse.text()
    let stkData: Record<string, string> = {}
    try { stkData = JSON.parse(stkText) } catch { /* not JSON */ }
    console.log('stk_response', JSON.stringify({
      reference,
      status: stkResponse.status,
      code: stkData.ResponseCode,
      error: stkData.errorMessage ?? (stkData.ResponseCode ? undefined : stkText.slice(0, 300)),
    }))

    if (stkData.ResponseCode === '0') {
      await admin
        .from('payments')
        .update({
          checkout_request_id: stkData.CheckoutRequestID,
          merchant_request_id: stkData.MerchantRequestID,
        })
        .eq('id', payment.id)

      return jsonResponse({
        success: true,
        message: 'STK push sent. Awaiting confirmation.',
        paymentId: payment.id,
      })
    }

    await admin
      .from('payments')
      .update({ status: 'failed', failure_reason: stkData.errorMessage ?? 'unknown' })
      .eq('id', payment.id)
    pendingPaymentId = null

    return jsonResponse({ success: false, error: 'stk_failed' }, 400)
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'unknown'
    console.error('mpesa_stk_error', e)
    if (pendingPaymentId) {
      const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE)
      await admin
        .from('payments')
        .update({ status: 'failed', failure_reason: reason })
        .eq('id', pendingPaymentId)
        .eq('status', 'pending')
        .then(({ error }) => { if (error) console.error('payment_fail_update_failed', error) })
    }
    if (reason === 'mpesa_auth_failed') return jsonResponse({ error: 'mpesa_unavailable' }, 503)
    return jsonResponse({ error: 'server_error' }, 500)
  }
})