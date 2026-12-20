import { Ionicons } from '@expo/vector-icons'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  RefreshControl,
  ScrollView,
  StyleSheet, Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import {
  MAX_QUANTITY,
  PLATFORM_FEE,
  ticketTotal,
} from '../../supabase/functions/_shared/pricing'
import { loadEvents, type TicketEvent, type TicketTier } from '../lib/events'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

// How often to re-read the payment row, and how long before we stop
// polling and let the user check manually. The STK prompt itself expires
// after ~60s, but Safaricom's callback can arrive later than that.
const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 120000

type PaymentStatus = 'pending' | 'paid' | 'failed' | 'cancelled'

type PaymentRow = {
  id: string
  reference: string
  amount: number
  status: PaymentStatus
  mpesa_receipt: string | null
  failure_reason: string | null
}

// Same rules as formatPhone() in supabase/functions/mpesa-stk.
function normalisePhone(raw: string): string | null {
  const digits = raw.replace(/[\s+\-()]/g, '')
  if (/^254(7|1)\d{8}$/.test(digits)) return digits
  if (/^0(7|1)\d{8}$/.test(digits)) return '254' + digits.slice(1)
  if (/^(7|1)\d{8}$/.test(digits)) return '254' + digits
  return null
}

// Unique per attempt (payments.reference is UNIQUE) and ≤ 12 chars, the
// Daraja limit for AccountReference.
function newReference(): string {
  return 'PM' + Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, '0')
}

const STK_ERRORS: Record<string, string> = {
  unauthorized: 'Your session has expired. Please log in again.',
  invalid_phone: 'That doesn’t look like a Safaricom number. Use 07XX or 01XX.',
  invalid_amount: 'That amount can’t be paid via M-Pesa.',
  invalid_ticket: 'This ticket isn’t on sale any more. Go back and pick another.',
  sold_out: 'Not enough of these tickets are left. Try a smaller quantity or another ticket.',
  price_changed: 'The organizer has just changed this ticket’s price. Check the new total and try again.',
  stk_failed: 'M-Pesa couldn’t send the prompt to your phone. Try again in a moment.',
  server_error: 'The payment service had a problem. You have not been charged. Try again.',
  mpesa_unavailable: 'M-Pesa is not responding right now. You have not been charged. Try again in a few minutes.',
}

async function readFunctionError(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json()
      if (typeof body?.error === 'string') return body.error
    } catch {}
  }
  return 'network'
}

type Screen = 'browse' | 'checkout' | 'stk' | 'waiting' | 'failed' | 'success'

export default function TicketsScreen() {
  const router = useRouter()
  const [screen, setScreen] = useState<Screen>('browse')
  const [events, setEvents] = useState<TicketEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(true)
  const [eventsError, setEventsError] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<TicketEvent | null>(null)
  const [selectedTier, setSelectedTier] = useState<TicketTier | null>(null)
  const [qty, setQty] = useState(1)
  const [phone, setPhone] = useState('')
  const [loading, setLoading] = useState(false)
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const [payment, setPayment] = useState<PaymentRow | null>(null)
  const [timedOut, setTimedOut] = useState(false)
  const [checking, setChecking] = useState(false)
  const pollStartedAt = useRef(0)

  // Display only: mpesa-stk charges the organizer's price from the database
  // and refuses if this total no longer matches it.
  const total = selectedTier ? ticketTotal(selectedTier.price, qty) : 0

  const refreshEvents = useCallback(async () => {
    try {
      const list = await loadEvents()
      setEvents(list)
      setEventsError(false)
      return list
    } catch (e: any) {
      console.log('events_load_failed', e?.message)
      setEventsError(true)
      return null
    } finally {
      setEventsLoading(false)
    }
  }, [])

  // Reload whenever the tab gains focus, e.g. after an organizer edits prices.
  useFocusEffect(
    useCallback(() => {
      if (screen === 'browse') refreshEvents()
    }, [screen, refreshEvents])
  )

  async function pullToRefresh() {
    setRefreshing(true)
    await refreshEvents()
    setRefreshing(false)
  }

  // After the server reports a new price or sold-out tier, show the current
  // figures before the user tries again.
  async function reloadSelection() {
    const list = await refreshEvents()
    const event = list?.find((e) => e.id === selectedEvent?.id)
    const tier = event?.tiers.find((t) => t.id === selectedTier?.id)
    if (!event || !tier || !tier.available) {
      setScreen('browse')
      return
    }
    setSelectedEvent(event)
    setSelectedTier(tier)
    if (tier.remaining !== null) setQty((q) => Math.max(1, Math.min(q, tier.remaining ?? q)))
    setScreen('checkout')
  }

  function selectTicket(event: TicketEvent, tier: TicketTier) {
    if (!tier.available) return
    setSelectedEvent(event)
    setSelectedTier(tier)
    setQty(1)
    setScreen('checkout')
  }

  // Reads the payment row written by mpesa-stk and updated by mpesa-callback.
  // Returns true once the payment has reached a final state.
  const checkPayment = useCallback(async (id: string): Promise<boolean> => {
    const { data, error } = await supabase
      .from('payments')
      .select('id, reference, amount, status, mpesa_receipt, failure_reason')
      .eq('id', id)
      .single()

    if (error || !data) {
      console.log('payment_check_failed', error?.message)
      return false
    }

    const row = data as PaymentRow
    setPayment(row)
    if (row.status === 'paid') {
      setScreen('success')
      return true
    }
    if (row.status === 'failed' || row.status === 'cancelled') {
      setScreen('failed')
      return true
    }
    return false
  }, [])

  // Poll while waiting; also re-check as soon as the user comes back from
  // the M-Pesa prompt.
  useEffect(() => {
    if (screen !== 'waiting' || !paymentId || timedOut) return

    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      if (done) return
      if (await checkPayment(paymentId)) {
        done = true
        return
      }
      if (Date.now() - pollStartedAt.current >= POLL_TIMEOUT_MS) {
        setTimedOut(true)
        return
      }
      if (!done) timer = setTimeout(tick, POLL_INTERVAL_MS)
    }
    timer = setTimeout(tick, POLL_INTERVAL_MS)

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !done) checkPayment(paymentId)
    })

    return () => {
      done = true
      if (timer) clearTimeout(timer)
      sub.remove()
    }
  }, [screen, paymentId, timedOut, checkPayment])

  async function confirmPayment() {
    if (!selectedEvent || !selectedTier) return
    const msisdn = normalisePhone(phone)
    if (!msisdn) {
      Alert.alert('Hold on', STK_ERRORS.invalid_phone)
      return
    }
    setLoading(true)

    try {
      // invoke() sends the logged-in user's access token, which mpesa-stk
      // requires. A reference clash (409) is retried once with a fresh one.
      let errorCode: string | null = null
      let id: string | null = null
      for (let attempt = 0; attempt < 2; attempt++) {
        const { data, error } = await supabase.functions.invoke('mpesa-stk', {
          body: {
            phone: msisdn,
            amount: total,
            reference: newReference(),
            eventId: selectedEvent.id,
            tierId: selectedTier.id,
            quantity: qty,
          },
        })
        if (!error && data?.success && data.paymentId) {
          id = data.paymentId
          break
        }
        errorCode = error ? await readFunctionError(error) : (data?.error ?? 'stk_failed')
        if (errorCode !== 'duplicate_reference') break
      }

      if (!id) {
        console.log('stk_push_failed', errorCode)
        Alert.alert(
          'Payment not started',
          STK_ERRORS[errorCode ?? ''] ?? 'Could not reach the payment service. Check your connection and try again.'
        )
        if (errorCode === 'price_changed' || errorCode === 'sold_out' || errorCode === 'invalid_ticket') {
          await reloadSelection()
        }
        return
      }

      setPaymentId(id)
      setPayment(null)
      setTimedOut(false)
      pollStartedAt.current = Date.now()
      setScreen('waiting')
    } finally {
      setLoading(false)
    }
  }

  async function checkAgain() {
    if (!paymentId) return
    setChecking(true)
    const final = await checkPayment(paymentId)
    setChecking(false)
    if (!final) {
      // Still pending: resume automatic polling for another window.
      pollStartedAt.current = Date.now()
      setTimedOut(false)
    }
  }

  function retryPayment() {
    setPaymentId(null)
    setPayment(null)
    setTimedOut(false)
    setScreen('stk')
  }

  function backToEvents() {
    setPaymentId(null)
    setPayment(null)
    setTimedOut(false)
    setScreen('browse')
  }

  // ── BROWSE ───────────────────────────────────────────────
  if (screen === 'browse') {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />
        }
      >
        <TouchableOpacity style={styles.sellBtn} onPress={() => router.push('/(tabs)/sell')}>
          <Ionicons name="pricetags-outline" size={18} color={colors.accent} />
          <Text style={styles.sellBtnText}>Sell tickets for your event</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.stone} />
        </TouchableOpacity>

        {eventsLoading && (
          <ActivityIndicator style={styles.listState} color={colors.accent} />
        )}
        {!eventsLoading && eventsError && events.length === 0 && (
          <View style={styles.listState}>
            <Text style={styles.listStateText}>Couldn’t load events. Pull down to try again.</Text>
          </View>
        )}
        {!eventsLoading && !eventsError && events.length === 0 && (
          <View style={styles.listState}>
            <Text style={styles.listStateText}>No events on sale yet.</Text>
          </View>
        )}

        {events.map((event) => (
          <View key={event.id} style={styles.eventCard}>
            <View style={styles.eventHeader}>
              <View style={styles.eventHeaderLeft}>
                {event.status === 'live' && (
                  <View style={styles.livePill}>
                    <View style={styles.liveDot} />
                    <Text style={styles.liveText}>LIVE</Text>
                  </View>
                )}
                <Text style={styles.eventName}>{event.name}</Text>
                <Text style={styles.eventMeta}>{event.date} · {event.venue}</Text>
                <Text style={styles.eventMeta}>{event.time}</Text>
              </View>
            </View>
            {event.tiers.map((tier) => (
              <TouchableOpacity
                key={tier.id}
                style={[styles.tierRow, tier.soldOut && styles.tierRowSoldOut]}
                onPress={() => selectTicket(event, tier)}
                disabled={tier.soldOut}
              >
                <View style={styles.tierLeft}>
                  <Text style={[styles.tierName, tier.soldOut && styles.tierNameSoldOut]}>
                    {tier.name}
                  </Text>
                  {!!tier.description && <Text style={styles.tierDesc}>{tier.description}</Text>}
                  {tier.available && tier.remaining !== null && tier.remaining <= 20 && (
                    <Text style={styles.remainingText}>Only {tier.remaining} left</Text>
                  )}
                  <View style={styles.tierPerks}>
                    {tier.perks.slice(0, 2).map((perk, i) => (
                      <View key={i} style={styles.perkPill}>
                        <Text style={styles.perkText}>{perk}</Text>
                      </View>
                    ))}
                  </View>
                </View>
                <View style={styles.tierRight}>
                  {tier.soldOut ? (
                    <View style={styles.soldOutBadge}>
                      <Text style={styles.soldOutText}>Sold out</Text>
                    </View>
                  ) : (
                    <>
                      <Text style={styles.tierPrice}>KES {tier.price.toLocaleString()}</Text>
                      <View style={styles.buyBtn}>
                        <Text style={styles.buyBtnText}>Buy</Text>
                      </View>
                    </>
                  )}
                </View>
              </TouchableOpacity>
            ))}
          </View>
        ))}
      </ScrollView>
    )
  }

  // Every screen past browse is reached through selectTicket().
  if (!selectedEvent || !selectedTier) return null
  const maxQty = Math.max(1, Math.min(MAX_QUANTITY, selectedTier.remaining ?? MAX_QUANTITY))

  // ── CHECKOUT ─────────────────────────────────────────────
  if (screen === 'checkout') {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <TouchableOpacity style={styles.backRow} onPress={() => setScreen('browse')}>
          <Ionicons name="chevron-back" size={20} color={colors.accent} />
          <Text style={styles.backText}>Back to events</Text>
        </TouchableOpacity>

        <Text style={styles.sectionTitle}>Select ticket</Text>

        {selectedEvent.tiers.filter(t => t.available).map((tier) => (
          <TouchableOpacity
            key={tier.id}
            style={[
              styles.selectTierCard,
              selectedTier.id === tier.id && styles.selectTierCardActive,
            ]}
            onPress={() => {
              setSelectedTier(tier)
              setQty(q => Math.max(1, Math.min(q, tier.remaining ?? MAX_QUANTITY, MAX_QUANTITY)))
            }}
          >
            <View style={styles.selectTierLeft}>
              <View style={[
                styles.radioOuter,
                selectedTier.id === tier.id && styles.radioOuterActive,
              ]}>
                {selectedTier.id === tier.id && <View style={styles.radioInner} />}
              </View>
              <View style={styles.selectTierInfo}>
                <Text style={styles.selectTierName}>{tier.name}</Text>
                <Text style={styles.selectTierDesc}>{tier.description}</Text>
                <View style={styles.tierPerks}>
                  {tier.perks.map((perk, i) => (
                    <View key={i} style={[
                      styles.perkPill,
                      selectedTier.id === tier.id && styles.perkPillActive,
                    ]}>
                      <Text style={[
                        styles.perkText,
                        selectedTier.id === tier.id && styles.perkTextActive,
                      ]}>{perk}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </View>
            <Text style={[
              styles.selectTierPrice,
              selectedTier.id === tier.id && styles.selectTierPriceActive,
            ]}>
              KES {tier.price.toLocaleString()}
            </Text>
          </TouchableOpacity>
        ))}

        <View style={styles.qtyRow}>
          <Text style={styles.qtyLabel}>Quantity</Text>
          <View style={styles.qtyCtrl}>
            <TouchableOpacity style={styles.qtyBtn} onPress={() => setQty(q => Math.max(1, q - 1))}>
              <Text style={styles.qtyBtnText}>−</Text>
            </TouchableOpacity>
            <Text style={styles.qtyNum}>{qty}</Text>
            <TouchableOpacity style={styles.qtyBtn} onPress={() => setQty(q => Math.min(maxQty, q + 1))}>
              <Text style={styles.qtyBtnText}>+</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.totalRow}>
          <View>
            <Text style={styles.totalLabel}>Total to pay</Text>
            <Text style={styles.totalFee}>Incl. KES {PLATFORM_FEE} platform fee</Text>
          </View>
          <Text style={styles.totalAmount}>KES {total.toLocaleString()}</Text>
        </View>

        <TouchableOpacity style={styles.mpesaBtn} onPress={() => setScreen('stk')}>
          <View style={styles.mpesaLogo}>
            <Text style={styles.mpesaLogoText}>M</Text>
          </View>
          <Text style={styles.mpesaBtnText}>Pay with M-Pesa</Text>
        </TouchableOpacity>

        <View style={styles.secureRow}>
          <Ionicons name="lock-closed" size={11} color={colors.stone} />
          <Text style={styles.secureNote}>Secured by Safaricom Daraja API</Text>
        </View>
      </ScrollView>
    )
  }

  // ── STK PUSH ─────────────────────────────────────────────
  if (screen === 'stk') {
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <TouchableOpacity style={styles.backRow} onPress={() => setScreen('checkout')}>
            <Ionicons name="chevron-back" size={20} color={colors.accent} />
            <Text style={styles.backText}>Back</Text>
          </TouchableOpacity>

          <View style={styles.stkTop}>
            <View style={styles.stkIcon}>
              <Ionicons name="phone-portrait-outline" size={32} color={colors.green} />
            </View>
            <Text style={styles.stkTitle}>M-Pesa checkout</Text>
            <Text style={styles.stkSub}>Enter your Safaricom number</Text>
          </View>

          <View style={styles.phoneInputWrap}>
            <View style={styles.phonePrefix}>
              <Text style={styles.phonePrefixCode}>+254</Text>
            </View>
            <TextInput
              style={styles.phoneInput}
              placeholder="7XX XXX XXX"
              placeholderTextColor={colors.stone}
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              maxLength={10}
            />
          </View>

          <View style={styles.summaryCard}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Event</Text>
              <Text style={styles.summaryVal}>{selectedEvent.name}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Ticket</Text>
              <Text style={styles.summaryVal}>{selectedTier.name} × {qty}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Date</Text>
              <Text style={styles.summaryVal}>{selectedEvent.date}</Text>
            </View>
            <View style={[styles.summaryRow, styles.summaryTotal]}>
              <Text style={styles.summaryTotalLabel}>Total</Text>
              <Text style={styles.summaryTotalVal}>KES {total.toLocaleString()}</Text>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.stkBtn, loading && styles.stkBtnDisabled]}
            onPress={confirmPayment}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color={colors.white} />
            ) : (
              <Text style={styles.stkBtnText}>Send M-Pesa request</Text>
            )}
          </TouchableOpacity>

          <Text style={styles.stkNote}>
            You’ll receive a pop-up on your phone.{'\n'}
            Enter your M-Pesa PIN to complete payment.
          </Text>
        </ScrollView>
      </View>
    )
  }

  // ── WAITING FOR M-PESA ───────────────────────────────────
  if (screen === 'waiting') {
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.stkTop}>
            <View style={styles.stkIcon}>
              <Ionicons name="phone-portrait-outline" size={32} color={colors.green} />
            </View>
            <Text style={styles.stkTitle}>
              {timedOut ? 'Still waiting for M-Pesa' : 'Check your phone'}
            </Text>
            <Text style={styles.waitSub}>
              {timedOut
                ? 'We haven’t heard back from M-Pesa yet. If you entered your PIN, you’ll get an SMS from M-PESA. Tap below to check again.'
                : `Enter your M-Pesa PIN on the prompt to pay KES ${total.toLocaleString()}.`}
            </Text>
          </View>

          {!timedOut && (
            <View style={styles.waitRow}>
              <ActivityIndicator color={colors.green} />
              <Text style={styles.waitText}>Waiting for confirmation from M-Pesa…</Text>
            </View>
          )}

          <View style={styles.summaryCard}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Event</Text>
              <Text style={styles.summaryVal}>{selectedEvent.name}</Text>
            </View>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Ticket</Text>
              <Text style={styles.summaryVal}>{selectedTier.name} × {qty}</Text>
            </View>
            <View style={[styles.summaryRow, styles.summaryTotal]}>
              <Text style={styles.summaryTotalLabel}>Total</Text>
              <Text style={styles.summaryTotalVal}>KES {total.toLocaleString()}</Text>
            </View>
          </View>

          {timedOut && (
            <>
              <TouchableOpacity
                style={[styles.stkBtn, checking && styles.stkBtnDisabled]}
                onPress={checkAgain}
                disabled={checking}
              >
                {checking ? (
                  <ActivityIndicator color={colors.white} />
                ) : (
                  <Text style={styles.stkBtnText}>I’ve paid, check again</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondaryBtn} onPress={retryPayment}>
                <Text style={styles.secondaryBtnText}>I didn’t get a prompt, try again</Text>
              </TouchableOpacity>
            </>
          )}

          <Text style={styles.stkNote}>
            Don’t pay twice. Your ticket appears here as soon as M-Pesa confirms.
          </Text>
        </ScrollView>
      </View>
    )
  }

  // ── PAYMENT FAILED / CANCELLED ───────────────────────────
  if (screen === 'failed') {
    const cancelled = payment?.status === 'cancelled'
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.stkTop}>
            <View style={[styles.stkIcon, styles.failIcon]}>
              <Ionicons name="close" size={32} color={colors.accent} />
            </View>
            <Text style={styles.stkTitle}>
              {cancelled ? 'Payment cancelled' : 'Payment didn’t go through'}
            </Text>
            <Text style={styles.waitSub}>
              {cancelled
                ? 'The M-Pesa prompt was cancelled. You have not been charged.'
                : payment?.failure_reason
                  ? `M-Pesa said: ${payment.failure_reason}`
                  : 'M-Pesa could not complete the payment.'}
            </Text>
          </View>

          <TouchableOpacity style={styles.stkBtn} onPress={retryPayment}>
            <Text style={styles.stkBtnText}>Try again</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={backToEvents}>
            <Text style={styles.secondaryBtnText}>Back to events</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    )
  }

  // ── SUCCESS (payments.status = 'paid') ───────────────────
  if (!payment || payment.status !== 'paid') {
    // Only reachable via a confirmed payment; fall back safely otherwise.
    return null
  }
  const receipt = payment.mpesa_receipt || payment.reference

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>

        <View style={styles.successHeader}>
          <View style={styles.successIcon}>
            <Ionicons name="checkmark" size={32} color={colors.white} />
          </View>
          <Text style={styles.successTitle}>Ticket confirmed</Text>
          <Text style={styles.successSub}>
            KES {payment.amount.toLocaleString()} paid via M-Pesa · Receipt: {receipt}
          </Text>
        </View>

        <View style={styles.ticketCard}>
          <View style={styles.ticketCardTop}>
            <Text style={styles.ticketEventName}>{selectedEvent.name}</Text>
            <Text style={styles.ticketTierName}>{selectedTier.name} · {qty} ticket{qty > 1 ? 's' : ''}</Text>
          </View>

          <View style={styles.ticketDetails}>
            <View style={styles.ticketDetailItem}>
              <Text style={styles.ticketDetailLabel}>Date</Text>
              <Text style={styles.ticketDetailVal}>{selectedEvent.date}</Text>
            </View>
            <View style={styles.ticketDetailItem}>
              <Text style={styles.ticketDetailLabel}>Doors</Text>
              <Text style={styles.ticketDetailVal}>{selectedEvent.time}</Text>
            </View>
            <View style={styles.ticketDetailItem}>
              <Text style={styles.ticketDetailLabel}>Venue</Text>
              <Text style={styles.ticketDetailVal}>{selectedEvent.venue}</Text>
            </View>
            <View style={styles.ticketDetailItem}>
              <Text style={styles.ticketDetailLabel}>Ref</Text>
              <Text style={styles.ticketDetailVal}>#{payment.reference}</Text>
            </View>
          </View>

          <View style={styles.perforation}>
            <View style={styles.perforationCircleLeft} />
            <View style={styles.perforationLine} />
            <View style={styles.perforationCircleRight} />
          </View>

          <View style={styles.qrArea}>
            <QRCode
              value={`PHOTOMOTO:${payment.reference}:${selectedEvent.id}:${selectedTier.id}`}
              size={140}
              color={colors.nightMid}
              backgroundColor={colors.dust}
            />
            <Text style={styles.qrLabel}>Scan at the gate · always in Profile → My tickets</Text>
          </View>
        </View>

        <TouchableOpacity
          style={styles.openAppBtn}
          onPress={backToEvents}
        >
          <Text style={styles.openAppBtnText}>View more events</Text>
        </TouchableOpacity>

      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.night,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 4,
  },
  backText: {
    fontSize: 14,
    color: colors.accent,
  },
  sectionTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: colors.white,
    marginBottom: 14,
  },
  eventCard: {
    backgroundColor: colors.nightMid,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glassBorder,
    overflow: 'hidden',
    marginBottom: 16,
  },
  eventHeader: {
    padding: 14,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.nightLight,
  },
  eventHeaderLeft: {
    gap: 4,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255,90,54,0.16)',
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 3,
    gap: 5,
    marginBottom: 4,
  },
  liveDot: {
    width: 5,
    height: 5,
    borderRadius: 99,
    backgroundColor: '#7CFF6B',
  },
  liveText: {
    fontSize: 10,
    fontWeight: 'bold',
    color: colors.live,
    letterSpacing: 1,
  },
  eventName: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.white,
  },
  eventMeta: {
    fontSize: 12,
    color: colors.stone,
  },
  tierRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    padding: 14,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.nightLight,
    gap: 10,
  },
  tierRowSoldOut: {
    opacity: 0.4,
  },
  tierLeft: {
    flex: 1,
    gap: 4,
  },
  tierName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.white,
  },
  tierNameSoldOut: {
    color: colors.stone,
  },
  tierDesc: {
    fontSize: 12,
    color: colors.stone,
  },
  tierPerks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 4,
  },
  perkPill: {
    backgroundColor: colors.nightLight,
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  perkPillActive: {
    backgroundColor: 'rgba(232,64,123,0.2)',
  },
  perkText: {
    fontSize: 10,
    color: colors.stone,
  },
  perkTextActive: {
    color: colors.accent,
  },
  tierRight: {
    alignItems: 'flex-end',
    gap: 6,
  },
  tierPrice: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.accent,
  },
  buyBtn: {
    backgroundColor: colors.accent,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  buyBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.white,
  },
  soldOutBadge: {
    backgroundColor: colors.nightLight,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  soldOutText: {
    fontSize: 11,
    color: colors.stone,
  },
  selectTierCard: {
    backgroundColor: colors.nightMid,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderWidth: 1.5,
    borderColor: colors.nightLight,
    gap: 10,
  },
  selectTierCardActive: {
    borderColor: colors.accent,
    backgroundColor: 'rgba(232,64,123,0.08)',
  },
  selectTierLeft: {
    flexDirection: 'row',
    gap: 10,
    flex: 1,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: colors.stone,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    flexShrink: 0,
  },
  radioOuterActive: {
    borderColor: colors.accent,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 99,
    backgroundColor: colors.accent,
  },
  selectTierInfo: {
    flex: 1,
    gap: 3,
  },
  selectTierName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
  },
  selectTierDesc: {
    fontSize: 12,
    color: colors.stone,
  },
  selectTierPrice: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.stone,
    flexShrink: 0,
  },
  selectTierPriceActive: {
    color: colors.accent,
  },
  qtyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    borderTopWidth: 0.5,
    borderBottomWidth: 0.5,
    borderColor: colors.nightLight,
    marginVertical: 4,
  },
  qtyLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.white,
  },
  qtyCtrl: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  qtyBtn: {
    width: 30,
    height: 30,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: colors.nightLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: {
    fontSize: 18,
    color: colors.accent,
    fontWeight: '500',
  },
  qtyNum: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.white,
    minWidth: 24,
    textAlign: 'center',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 14,
    marginBottom: 16,
  },
  totalLabel: {
    fontSize: 13,
    color: colors.stone,
  },
  totalFee: {
    fontSize: 11,
    color: colors.nightLight,
    marginTop: 2,
  },
  totalAmount: {
    fontSize: 20,
    fontWeight: 'bold',
    color: colors.white,
  },
  mpesaBtn: {
    backgroundColor: colors.green,
    borderRadius: 14,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 10,
  },
  mpesaLogo: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mpesaLogoText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.green,
  },
  mpesaBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.white,
  },
  secureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  secureNote: {
    textAlign: 'center',
    fontSize: 11,
    color: colors.stone,
  },
  stkTop: {
    alignItems: 'center',
    paddingVertical: 24,
    gap: 8,
  },
  stkIcon: {
    width: 64,
    height: 64,
    borderRadius: 99,
    backgroundColor: 'rgba(0,166,81,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  stkTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.white,
  },
  stkSub: {
    fontSize: 13,
    color: colors.stone,
  },
  phoneInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.nightMid,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.nightLight,
    marginBottom: 14,
    overflow: 'hidden',
  },
  phonePrefix: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRightWidth: 0.5,
    borderRightColor: colors.nightLight,
  },
  phonePrefixCode: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.white,
  },
  phoneInput: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.white,
  },
  summaryCard: {
    backgroundColor: colors.nightMid,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
    gap: 8,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 13,
    color: colors.stone,
  },
  summaryVal: {
    fontSize: 13,
    color: colors.white,
    fontWeight: '500',
    maxWidth: '60%',
    textAlign: 'right',
  },
  summaryTotal: {
    borderTopWidth: 0.5,
    borderTopColor: colors.nightLight,
    paddingTop: 8,
    marginTop: 4,
  },
  summaryTotalLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
  },
  summaryTotalVal: {
    fontSize: 16,
    fontWeight: 'bold',
    color: colors.accent,
  },
  stkBtn: {
    backgroundColor: colors.green,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  stkBtnDisabled: {
    opacity: 0.6,
  },
  stkBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.white,
  },
  sellBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.nightMid,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.nightLight,
  },
  sellBtnText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
  },
  listState: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  listStateText: {
    fontSize: 13,
    color: colors.stone,
    textAlign: 'center',
  },
  remainingText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.accent,
  },
  stkNote: {
    textAlign: 'center',
    fontSize: 12,
    color: colors.stone,
    lineHeight: 20,
  },
  waitSub: {
    fontSize: 13,
    color: colors.stone,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 8,
  },
  waitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 16,
  },
  waitText: {
    fontSize: 13,
    color: colors.white,
  },
  failIcon: {
    backgroundColor: 'rgba(232,64,123,0.15)',
  },
  secondaryBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.nightLight,
    marginBottom: 12,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.white,
  },
  successHeader: {
    alignItems: 'center',
    paddingVertical: 24,
    gap: 8,
  },
  successIcon: {
    width: 64,
    height: 64,
    borderRadius: 99,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  successTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: colors.white,
  },
  successSub: {
    fontSize: 12,
    color: colors.stone,
    textAlign: 'center',
  },
  ticketCard: {
    backgroundColor: colors.white,
    borderRadius: 20,
    overflow: 'hidden',
    marginBottom: 16,
  },
  ticketCardTop: {
    backgroundColor: colors.accent,
    padding: 18,
    gap: 4,
  },
  ticketEventName: {
    fontSize: 16,
    fontWeight: 'bold',
    color: colors.white,
  },
  ticketTierName: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.8)',
  },
  ticketDetails: {
    padding: 16,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  ticketDetailItem: {
    width: '45%',
    gap: 2,
  },
  ticketDetailLabel: {
    fontSize: 10,
    color: colors.stone,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  ticketDetailVal: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.nightMid,
  },
  perforation: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: -1,
  },
  perforationCircleLeft: {
    width: 20,
    height: 20,
    borderRadius: 99,
    backgroundColor: colors.night,
    marginLeft: -10,
  },
  perforationLine: {
    flex: 1,
    height: 1,
    borderStyle: 'dashed',
    borderWidth: 1,
    borderColor: colors.dustMid,
  },
  perforationCircleRight: {
    width: 20,
    height: 20,
    borderRadius: 99,
    backgroundColor: colors.night,
    marginRight: -10,
  },
  qrArea: {
    alignItems: 'center',
    padding: 20,
    gap: 10,
  },
  qrLabel: {
    fontSize: 11,
    color: colors.stone,
    textAlign: 'center',
  },
  openAppBtn: {
    backgroundColor: colors.accent,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  openAppBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.white,
  },
})