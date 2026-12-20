import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { MAX_TRANSACTION, PLATFORM_FEE } from '../../supabase/functions/_shared/pricing'
import {
  EVENT_COLUMNS,
  fetchAvailability,
  formatEventDate,
  formatEventTime,
  sortTiers,
  type EventRow,
  type TierRow,
} from '../lib/events'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

// Organizers create events and set their own ticket prices here. Row level
// security on public.events / public.ticket_tiers means a user can only ever
// change their own events; mpesa-stk charges whatever price is stored.

type EventForm = { name: string; venue: string; date: string; time: string; doorsNote: string }
type TierForm = { name: string; price: string; quantity: string; description: string; perks: string }

const EMPTY_EVENT: EventForm = { name: '', venue: '', date: '', time: '', doorsNote: '' }
const EMPTY_TIER: TierForm = { name: '', price: '', quantity: '', description: '', perks: '' }

function parsePrice(raw: string): number | null {
  const n = Number(raw.replace(/[,\s]/g, ''))
  return Number.isInteger(n) && n >= 1 && n <= MAX_TRANSACTION ? n : null
}

// "2026-03-29" + "14:00" in the phone's local time zone.
function parseStart(date: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim())
  const t = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!d || !t) return null
  const [y, mo, da, h, mi] = [+d[1], +d[2], +d[3], +t[1], +t[2]]
  if (h > 23 || mi > 59) return null
  const start = new Date(y, mo - 1, da, h, mi)
  // Rejects dates like 2026-02-31 that Date would roll over.
  if (start.getFullYear() !== y || start.getMonth() !== mo - 1 || start.getDate() !== da) return null
  return start
}

export default function SellScreen() {
  const router = useRouter()
  const [events, setEvents] = useState<EventRow[]>([])
  const [remaining, setRemaining] = useState<Map<string, number | null>>(new Map())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showNewEvent, setShowNewEvent] = useState(false)
  const [eventForm, setEventForm] = useState<EventForm>(EMPTY_EVENT)
  const [tierFormFor, setTierFormFor] = useState<string | null>(null)
  const [tierForm, setTierForm] = useState<TierForm>(EMPTY_TIER)
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data, error } = await supabase
      .from('events')
      .select(EVENT_COLUMNS)
      .eq('organizer_id', user.id)
      .order('starts_at', { ascending: false })
    if (error) {
      console.log('my_events_load_failed', error.message)
      Alert.alert('Couldn’t load your events', 'Check your connection and try again.')
    } else {
      const rows = (data ?? []) as unknown as EventRow[]
      setEvents(rows)
      try {
        setRemaining(await fetchAvailability(rows.flatMap((e) => e.ticket_tiers.map((t) => t.id))))
      } catch (e: any) {
        console.log('availability_load_failed', e?.message)
      }
    }
    setLoading(false)
  }, [])

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function createEvent() {
    const name = eventForm.name.trim()
    const venue = eventForm.venue.trim()
    const start = parseStart(eventForm.date, eventForm.time)
    if (!name || !venue) return Alert.alert('Hold on', 'Give your event a name and a venue.')
    if (!start) return Alert.alert('Hold on', 'Enter the date as YYYY-MM-DD and the time as HH:MM (24-hour).')
    if (start.getTime() < Date.now()) return Alert.alert('Hold on', 'The event start time is in the past.')

    setSaving(true)
    const { data, error } = await supabase
      .from('events')
      .insert({
        name,
        venue,
        starts_at: start.toISOString(),
        doors_note: eventForm.doorsNote.trim() || null,
      })
      .select('id')
      .single()
    setSaving(false)
    if (error) {
      console.log('event_create_failed', error.message)
      return Alert.alert('Couldn’t create event', 'Please check the details and try again.')
    }
    setEventForm(EMPTY_EVENT)
    setShowNewEvent(false)
    // Straight to adding the first ticket type: events without one aren't listed.
    setTierFormFor(data.id)
    setTierForm(EMPTY_TIER)
    load()
  }

  async function addTier(event: EventRow) {
    const name = tierForm.name.trim()
    const price = parsePrice(tierForm.price)
    const quantityRaw = tierForm.quantity.trim()
    const quantity = quantityRaw === '' ? null : Number(quantityRaw)
    const perks = tierForm.perks.split(',').map((p) => p.trim()).filter(Boolean)
    if (!name) return Alert.alert('Hold on', 'Name this ticket type, e.g. Regular or VIP.')
    if (price === null) return Alert.alert('Hold on', `Price must be a whole number of KES from 1 to ${MAX_TRANSACTION.toLocaleString()}.`)
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1)) {
      return Alert.alert('Hold on', 'Tickets available must be a whole number, or leave it empty for no limit.')
    }
    if (perks.length > 6) return Alert.alert('Hold on', 'Up to 6 perks per ticket type.')

    setSaving(true)
    const { error } = await supabase.from('ticket_tiers').insert({
      event_id: event.id,
      name,
      price,
      quantity_total: quantity,
      description: tierForm.description.trim(),
      perks,
      sort_order: event.ticket_tiers.length,
    })
    setSaving(false)
    if (error) {
      console.log('tier_create_failed', error.message)
      return Alert.alert('Couldn’t add ticket type', 'Please check the details and try again.')
    }
    setTierFormFor(null)
    setTierForm(EMPTY_TIER)
    load()
  }

  async function savePrice(tier: TierRow) {
    const price = parsePrice(priceDrafts[tier.id] ?? '')
    if (price === null) {
      return Alert.alert('Hold on', `Price must be a whole number of KES from 1 to ${MAX_TRANSACTION.toLocaleString()}.`)
    }
    setSaving(true)
    const { error } = await supabase.from('ticket_tiers').update({ price }).eq('id', tier.id)
    setSaving(false)
    if (error) {
      console.log('price_update_failed', error.message)
      return Alert.alert('Couldn’t update price', 'Please try again.')
    }
    setPriceDrafts((d) => {
      const next = { ...d }
      delete next[tier.id]
      return next
    })
    load()
  }

  async function toggleOnSale(tier: TierRow, value: boolean) {
    // Optimistic, reverted by the reload if the update fails.
    setEvents((list) => list.map((e) => ({
      ...e,
      ticket_tiers: e.ticket_tiers.map((t) => (t.id === tier.id ? { ...t, is_on_sale: value } : t)),
    })))
    const { error } = await supabase.from('ticket_tiers').update({ is_on_sale: value }).eq('id', tier.id)
    if (error) {
      console.log('on_sale_update_failed', error.message)
      Alert.alert('Couldn’t update', 'Please try again.')
      load()
    }
  }

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    )
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <TouchableOpacity style={styles.backRow} onPress={() => router.back()}>
        <Ionicons name="chevron-back" size={20} color={colors.accent} />
        <Text style={styles.backText}>Back to events</Text>
      </TouchableOpacity>

      <Text style={styles.title}>Sell tickets</Text>
      <Text style={styles.sub}>
        Create your event and set your own prices. Buyers pay by M-Pesa; a KES {PLATFORM_FEE} platform
        fee is added to each order.
      </Text>

      {showNewEvent ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>New event</Text>
          <Field label="Event name" value={eventForm.name} maxLength={120}
            onChangeText={(name) => setEventForm((f) => ({ ...f, name }))} />
          <Field label="Venue" value={eventForm.venue} maxLength={120}
            onChangeText={(venue) => setEventForm((f) => ({ ...f, venue }))} />
          <View style={styles.row}>
            <Field label="Date" placeholder="2026-03-29" value={eventForm.date} style={styles.flex}
              onChangeText={(date) => setEventForm((f) => ({ ...f, date }))} />
            <Field label="Start time" placeholder="14:00" value={eventForm.time} style={styles.flex}
              onChangeText={(time) => setEventForm((f) => ({ ...f, time }))} />
          </View>
          <Field label="Doors note (optional)" placeholder="Doors 2:00 PM" value={eventForm.doorsNote} maxLength={60}
            onChangeText={(doorsNote) => setEventForm((f) => ({ ...f, doorsNote }))} />
          <View style={styles.row}>
            <TouchableOpacity style={[styles.secondaryBtn, styles.flex]}
              onPress={() => { setShowNewEvent(false); setEventForm(EMPTY_EVENT) }}>
              <Text style={styles.secondaryBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.primaryBtn, styles.flex, saving && styles.disabled]}
              onPress={createEvent} disabled={saving}>
              <Text style={styles.primaryBtnText}>Create event</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <TouchableOpacity style={styles.primaryBtn} onPress={() => setShowNewEvent(true)}>
          <Text style={styles.primaryBtnText}>+ New event</Text>
        </TouchableOpacity>
      )}

      {events.length === 0 && !showNewEvent && (
        <Text style={styles.empty}>You haven’t created any events yet.</Text>
      )}

      {events.map((event) => {
        const start = new Date(event.starts_at)
        const tiers = sortTiers(event.ticket_tiers)
        return (
          <View key={event.id} style={styles.card}>
            <Text style={styles.cardTitle}>{event.name}</Text>
            <Text style={styles.meta}>
              {formatEventDate(start)} · {formatEventTime(start)} · {event.venue}
            </Text>
            {tiers.length > 0 && (
              <TouchableOpacity style={styles.scanBtn}
                onPress={() => router.push({ pathname: '/gate/[eventId]', params: { eventId: event.id, name: event.name } })}>
                <Ionicons name="qr-code-outline" size={16} color={colors.white} />
                <Text style={styles.scanText}>Scan tickets at the gate</Text>
              </TouchableOpacity>
            )}
            {tiers.length === 0 && (
              <Text style={styles.warn}>Add a ticket type: events without one aren’t shown to buyers.</Text>
            )}

            {tiers.map((tier) => {
              const left = remaining.get(tier.id) ?? null
              const draft = priceDrafts[tier.id]
              return (
                <View key={tier.id} style={styles.tier}>
                  <View style={styles.tierHead}>
                    <View style={styles.flex}>
                      <Text style={styles.tierName}>{tier.name}</Text>
                      <Text style={styles.meta}>
                        {tier.quantity_total === null
                          ? 'No limit'
                          : `${left ?? tier.quantity_total} of ${tier.quantity_total} left`}
                      </Text>
                    </View>
                    <Text style={styles.onSaleLabel}>{tier.is_on_sale ? 'On sale' : 'Paused'}</Text>
                    <Switch
                      value={tier.is_on_sale}
                      onValueChange={(v) => toggleOnSale(tier, v)}
                      trackColor={{ true: colors.green, false: colors.nightLight }}
                    />
                  </View>
                  <View style={styles.priceRow}>
                    <Text style={styles.kes}>KES</Text>
                    <TextInput
                      style={styles.priceInput}
                      keyboardType="number-pad"
                      value={draft ?? String(tier.price)}
                      onChangeText={(v) => setPriceDrafts((d) => ({ ...d, [tier.id]: v }))}
                    />
                    {draft !== undefined && draft !== String(tier.price) && (
                      <TouchableOpacity style={[styles.smallBtn, saving && styles.disabled]}
                        onPress={() => savePrice(tier)} disabled={saving}>
                        <Text style={styles.primaryBtnText}>Save price</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )
            })}

            {tierFormFor === event.id ? (
              <View style={styles.tierForm}>
                <Text style={styles.formTitle}>New ticket type</Text>
                <View style={styles.row}>
                  <Field label="Name" placeholder="VIP" value={tierForm.name} maxLength={60} style={styles.flex}
                    onChangeText={(name) => setTierForm((f) => ({ ...f, name }))} />
                  <Field label="Price (KES)" placeholder="1500" value={tierForm.price} keyboardType="number-pad"
                    style={styles.flex} onChangeText={(price) => setTierForm((f) => ({ ...f, price }))} />
                </View>
                <Field label="Tickets available (empty = no limit)" value={tierForm.quantity} keyboardType="number-pad"
                  onChangeText={(quantity) => setTierForm((f) => ({ ...f, quantity }))} />
                <Field label="Description (optional)" value={tierForm.description} maxLength={200}
                  onChangeText={(description) => setTierForm((f) => ({ ...f, description }))} />
                <Field label="Perks, comma separated (optional)" placeholder="Priority entry, HD downloads"
                  value={tierForm.perks} onChangeText={(perks) => setTierForm((f) => ({ ...f, perks }))} />
                <View style={styles.row}>
                  <TouchableOpacity style={[styles.secondaryBtn, styles.flex]} onPress={() => setTierFormFor(null)}>
                    <Text style={styles.secondaryBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.primaryBtn, styles.flex, saving && styles.disabled]}
                    onPress={() => addTier(event)} disabled={saving}>
                    <Text style={styles.primaryBtnText}>Add ticket type</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <TouchableOpacity style={styles.addTier}
                onPress={() => { setTierFormFor(event.id); setTierForm(EMPTY_TIER) }}>
                <Ionicons name="add" size={16} color={colors.accent} />
                <Text style={styles.addTierText}>Add ticket type</Text>
              </TouchableOpacity>
            )}
          </View>
        )
      })}
    </ScrollView>
  )
}

function Field(props: {
  label: string
  value: string
  onChangeText: (v: string) => void
  placeholder?: string
  maxLength?: number
  keyboardType?: 'default' | 'number-pad'
  style?: object
}) {
  return (
    <View style={[styles.field, props.style]}>
      <Text style={styles.fieldLabel}>{props.label}</Text>
      <TextInput
        style={styles.input}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={colors.stone}
        maxLength={props.maxLength}
        keyboardType={props.keyboardType ?? 'default'}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  center: { justifyContent: 'center', alignItems: 'center' },
  content: { padding: 16, paddingBottom: 40 },
  backRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12, gap: 4 },
  backText: { fontSize: 14, color: colors.accent },
  title: { fontSize: 20, fontWeight: 'bold', color: colors.white, marginBottom: 6 },
  sub: { fontSize: 13, color: colors.stone, lineHeight: 19, marginBottom: 16 },
  empty: { fontSize: 13, color: colors.stone, textAlign: 'center', marginTop: 24 },
  card: { backgroundColor: colors.nightMid, borderRadius: 16, padding: 14, marginTop: 16, gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '600', color: colors.white },
  meta: { fontSize: 12, color: colors.stone },
  warn: { fontSize: 12, color: colors.accent },
  row: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  field: { gap: 4 },
  fieldLabel: { fontSize: 11, color: colors.stone },
  input: {
    backgroundColor: colors.night,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.nightLight,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.white,
  },
  primaryBtn: { backgroundColor: colors.accent, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  primaryBtnText: { fontSize: 14, fontWeight: '600', color: colors.white },
  secondaryBtn: {
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.nightLight,
  },
  secondaryBtnText: { fontSize: 14, fontWeight: '500', color: colors.white },
  disabled: { opacity: 0.6 },
  tier: { borderTopWidth: 0.5, borderTopColor: colors.nightLight, paddingTop: 10, gap: 8 },
  tierHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tierName: { fontSize: 14, fontWeight: '600', color: colors.white },
  onSaleLabel: { fontSize: 11, color: colors.stone },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kes: { fontSize: 13, color: colors.stone },
  priceInput: {
    flex: 1,
    backgroundColor: colors.night,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.nightLight,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    fontWeight: '600',
    color: colors.accent,
  },
  smallBtn: { backgroundColor: colors.accent, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  tierForm: { borderTopWidth: 0.5, borderTopColor: colors.nightLight, paddingTop: 10, gap: 8 },
  formTitle: { fontSize: 13, fontWeight: '600', color: colors.white },
  addTier: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderTopWidth: 0.5,
    borderTopColor: colors.nightLight,
    paddingTop: 10,
  },
  scanBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.nightLight, borderRadius: 10, paddingVertical: 10,
  },
  scanText: { fontSize: 13, fontWeight: '600', color: colors.white },
  addTierText: { fontSize: 13, fontWeight: '600', color: colors.accent },
})
