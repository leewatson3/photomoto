import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { findPurchasableTier, MAX_QUANTITY, ticketTotal } from '../_shared/ticket-catalog.ts'

const CONSUMER_KEY = Deno.env.get('MPESA_CONSUMER_KEY') ?? ''
const CONSUMER_SECRET = Deno.env.get('MPESA_CONSUMER_SECRET') ?? ''
const SHORTCODE = Deno.env.get('MPESA_SHORTCODE') ?? '174379'
const PASSKEY = Deno.env.get('MPESA_PASSKEY') ?? ''
const CALLBACK_URL = Deno.env.get('MPESA_CALLBACK_URL') ?? ''
const CALLBACK_TOKEN = Deno.env.get('MPESA_CALLBACK_TOKEN') ?? ''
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

// Resolves what is being bought from the shared catalog. The client says
// which ticket and how many; the price always comes from here.
function resolveTicket(body: Record<string, unknown>):
  | { eventId: string; tierId: string; quantity: number; amount: number }
  | null {
  const { eventId, tierId, quantity } = body
  if (typeof eventId !== 'string' || typeof tierId !== 'string') return null
  const qty = Number(quantity)
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QUANTITY) return null
  const tier = findPurchasableTier(eventId, tierId)
  if (!tier) return null
  return { eventId, tierId, quantity: qty, amount: ticketTotal(tier, qty) }
}

async function getAccessToken(): Promise<string> {
  const credentials = btoa(`${CONSUMER_KEY}:${CONSUMER_SECRET}`)
  const response = await fetch(
    'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials',
    { headers: { Authorization: `Basic ${credentials}` } }
  )
  if (!response.ok) throw new Error('mpesa_auth_failed')
  const data = await response.json()
  if (!data.access_token) throw new Error('mpesa_auth_failed')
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
    const ticket = resolveTicket(body)
    if (!ticket) return jsonResponse({ error: 'invalid_ticket' }, 400)

    // The client's amount is only what it showed the user. Charge the catalog
    // price; if they differ (stale app or tampering), refuse rather than bill
    // a figure the user never saw.
    if (Number(amount) !== ticket.amount) {
      console.warn('price_mismatch', { reference, sent: amount, expected: ticket.amount })
      return jsonResponse({ error: 'price_changed', amount: ticket.amount }, 409)
    }
    if (ticket.amount > 150000) return jsonResponse({ error: 'invalid_amount' }, 400)

    // 3. Idempotency: insert payment row first, fail loudly on duplicate reference
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE)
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

    const stkData = await stkResponse.json()
    console.log('stk_response', JSON.stringify({ reference, code: stkData.ResponseCode }))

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

    return jsonResponse({ success: false, error: 'stk_failed' }, 400)
  } catch (e) {
    console.error('mpesa_stk_error', e)
    return jsonResponse({ error: 'server_error' }, 500)
  }
})