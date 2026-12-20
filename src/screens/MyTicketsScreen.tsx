import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useState } from 'react'
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { formatEventDate, formatEventTime } from '../lib/events'
import { supabase } from '../lib/supabase'
import { parseDbTime } from '../lib/time'
import colors from '../theme/colors'

type Ticket = {
  reference: string
  eventId: string
  tierId: string
  quantity: number
  checkedIn: number
  eventName: string
  venue: string
  startsAt: string | null
  tierName: string
}

// The buyer's paid tickets, newest first. Payments are readable only by
// their owner (RLS); events and tiers are joined in the app because
// payments.event_id and tier_id are text columns without foreign keys.
async function loadTickets(): Promise<Ticket[]> {
  const { data: payments, error } = await supabase
    .from('payments')
    .select('*')
    .eq('status', 'paid')
    .not('event_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  if (!payments?.length) return []

  const eventIds = [...new Set(payments.map((p) => p.event_id as string))]
  const { data: events } = await supabase
    .from('events')
    .select('id, name, venue, starts_at, ticket_tiers(id, name)')
    .in('id', eventIds)
  const byId = new Map((events ?? []).map((e) => [e.id as string, e]))

  return payments.map((p) => {
    const e = byId.get(p.event_id)
    const tier = e?.ticket_tiers?.find((t: { id: string }) => t.id === p.tier_id)
    return {
      reference: p.reference,
      eventId: p.event_id,
      tierId: p.tier_id,
      quantity: p.quantity ?? 1,
      checkedIn: p.checked_in_count ?? 0,
      eventName: e?.name ?? 'Event',
      venue: e?.venue ?? '',
      startsAt: e?.starts_at ?? null,
      tierName: tier?.name ?? 'Ticket',
    }
  })
}

export default function MyTicketsScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const [tickets, setTickets] = useState<Ticket[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(() => {
    return loadTickets()
      .then((t) => { setTickets(t); setFailed(false) })
      .catch(() => setFailed(true))
  }, [])

  useFocusEffect(useCallback(() => { load() }, [load]))

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.white} />
        </TouchableOpacity>
        <Text style={styles.title}>My tickets</Text>
      </View>

      {tickets === null && !failed ? (
        <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          data={tickets ?? []}
          keyExtractor={(t) => t.reference}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={refreshing} tintColor={colors.accent}
              onRefresh={() => { setRefreshing(true); load().finally(() => setRefreshing(false)) }} />
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name={failed ? 'cloud-offline-outline' : 'ticket-outline'} size={48} color={colors.nightLight} />
              <Text style={styles.emptyText}>
                {failed ? 'Couldn’t load your tickets. Pull down to try again.' : 'Tickets you buy show up here.'}
              </Text>
              {!failed && (
                <TouchableOpacity style={styles.primaryBtn} onPress={() => router.push('/(tabs)/explore')}>
                  <Text style={styles.primaryText}>Find events</Text>
                </TouchableOpacity>
              )}
            </View>
          }
          renderItem={({ item }) => (
            <TicketCard ticket={item}
              onOpen={() => router.push({ pathname: '/event/[id]', params: { id: item.eventId } })}
              onChat={() => router.push({ pathname: '/event/[id]/chat', params: { id: item.eventId } })} />
          )}
        />
      )}
    </View>
  )
}

function TicketCard({ ticket, onOpen, onChat }: { ticket: Ticket; onOpen: () => void; onChat: () => void }) {
  const start = ticket.startsAt ? parseDbTime(ticket.startsAt) : null
  const allIn = ticket.checkedIn >= ticket.quantity
  return (
    <View style={[styles.card, allIn && styles.cardUsed]}>
      <TouchableOpacity onPress={onOpen} accessibilityLabel={`Open ${ticket.eventName}`}>
        <Text style={styles.cardTitle}>{ticket.eventName}</Text>
      </TouchableOpacity>
      <Text style={styles.meta}>
        {[start && `${formatEventDate(start)} · ${formatEventTime(start)}`, ticket.venue].filter(Boolean).join(' · ')}
      </Text>
      <Text style={styles.meta}>
        {ticket.quantity > 1 ? `${ticket.quantity} × ` : ''}{ticket.tierName} · #{ticket.reference}
      </Text>
      <View style={styles.qr}>
        <QRCode
          value={`PHOTOMOTO:${ticket.reference}:${ticket.eventId}:${ticket.tierId}`}
          size={180}
          color={colors.nightMid}
          backgroundColor={colors.dust}
        />
      </View>
      <View style={styles.statusRow}>
        <Ionicons name={allIn ? 'checkmark-done' : 'scan-outline'} size={16} color={allIn ? colors.green : colors.stone} />
        <Text style={[styles.status, allIn && { color: colors.green }]}>
          {allIn
            ? ticket.quantity > 1 ? 'Everyone is checked in' : 'Checked in'
            : ticket.checkedIn > 0
              ? `${ticket.checkedIn} of ${ticket.quantity} checked in`
              : ticket.quantity > 1 ? `Show at the gate · admits ${ticket.quantity}` : 'Show this at the gate'}
        </Text>
      </View>
      <View style={styles.linkRow}>
        <TouchableOpacity style={styles.linkBtn} onPress={onOpen}>
          <Ionicons name="navigate-outline" size={15} color={colors.white} />
          <Text style={styles.linkText}>Event & directions</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.linkBtn} onPress={onChat}>
          <Ionicons name="chatbubbles-outline" size={15} color={colors.white} />
          <Text style={styles.linkText}>Event chat</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 20, fontWeight: '700', color: colors.white },
  list: { padding: 16, gap: 16, flexGrow: 1 },
  card: { backgroundColor: colors.nightMid, borderRadius: 16, padding: 16, gap: 4 },
  linkRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  linkBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 10, borderRadius: 12, backgroundColor: colors.nightLight,
  },
  linkText: { fontSize: 13, fontWeight: '700', color: colors.white },
  cardUsed: { opacity: 0.6 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: colors.white },
  meta: { fontSize: 13, color: colors.stone },
  qr: { alignSelf: 'center', backgroundColor: colors.dust, padding: 14, borderRadius: 12, marginTop: 12 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12 },
  status: { fontSize: 13, color: colors.stone, fontWeight: '600' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, paddingTop: 80 },
  emptyText: { color: colors.stone, fontSize: 15, textAlign: 'center' },
  primaryBtn: { backgroundColor: colors.accent, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24 },
  primaryText: { color: colors.white, fontWeight: '700' },
})
