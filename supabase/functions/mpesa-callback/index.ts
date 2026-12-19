import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
// Shared secret that mpesa-stk appends to the CallBackURL it gives Safaricom
// (?token=...). This function runs with verify_jwt = false, so without it
// anyone who learns a CheckoutRequestID could post a fake "paid" result.
const CALLBACK_TOKEN = Deno.env.get('MPESA_CALLBACK_TOKEN') ?? ''

// Constant-time comparison so the token can't be guessed byte by byte.
function tokenMatches(given: string | null): boolean {
  if (!CALLBACK_TOKEN || !given) return false
  const a = new TextEncoder().encode(given)
  const b = new TextEncoder().encode(CALLBACK_TOKEN)
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

serve(async (req) => {
  // M-Pesa only POSTs here. No CORS — this is server-to-server.
  if (req.method !== 'POST') {
    return new Response('method_not_allowed', { status: 405 })
  }

  // Fail closed: if the secret isn't configured, accept nothing.
  if (!tokenMatches(new URL(req.url).searchParams.get('token'))) {
    console.error('mpesa_callback_rejected', { configured: CALLBACK_TOKEN !== '' })
    return new Response('unauthorized', { status: 401 })
  }

  try {
    const payload = await req.json()
    console.log('mpesa_callback_received', JSON.stringify(payload))

    const stkCallback = payload?.Body?.stkCallback
    if (!stkCallback) {
      return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'ignored' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const checkoutRequestId = stkCallback.CheckoutRequestID
    const resultCode = stkCallback.ResultCode
    const resultDesc = stkCallback.ResultDesc

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE)

    const { data: payment, error: findError } = await admin
      .from('payments')
      .select('*')
      .eq('checkout_request_id', checkoutRequestId)
      .maybeSingle()

    if (findError || !payment) {
      console.error('payment_not_found', { checkoutRequestId, findError })
      return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'unknown_payment' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (payment.status !== 'pending') {
      return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'already_processed' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (resultCode === 0) {
      const metadata = stkCallback.CallbackMetadata?.Item ?? []
      const getValue = (name: string) =>
        metadata.find((i: { Name: string; Value?: unknown }) => i.Name === name)?.Value

      const mpesaReceipt = String(getValue('MpesaReceiptNumber') ?? '')
      // A missing Amount must not count as fully paid.
      const paidAmount = Number(getValue('Amount') ?? 0)

      if (!mpesaReceipt) {
        await admin
          .from('payments')
          .update({ status: 'failed', failure_reason: 'missing_receipt' })
          .eq('id', payment.id)
          .eq('status', 'pending')
      } else if (!Number.isFinite(paidAmount) || paidAmount < payment.amount) {
        await admin
          .from('payments')
          .update({
            status: 'failed',
            failure_reason: `underpaid: expected ${payment.amount}, got ${paidAmount}`,
          })
          .eq('id', payment.id)
          .eq('status', 'pending')
      } else {
        await admin
          .from('payments')
          .update({
            status: 'paid',
            mpesa_receipt: mpesaReceipt,
          })
          .eq('id', payment.id)
          .eq('status', 'pending')
      }
    } else {
      await admin
        .from('payments')
        .update({
          status: resultCode === 1032 ? 'cancelled' : 'failed',
          failure_reason: resultDesc ?? `code_${resultCode}`,
        })
        .eq('id', payment.id)
        .eq('status', 'pending')
    }

    return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'ok' }), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (e) {
    console.error('mpesa_callback_error', e)
    return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'error' }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }
})