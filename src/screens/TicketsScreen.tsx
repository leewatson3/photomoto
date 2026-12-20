import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { memo, useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react'
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import PhotoImage from '../components/PhotoImage'
import {
  CATEGORIES,
  categoryInfo,
  inDateWindow,
  loadEvents,
  loadSavedEventIds,
  setEventSaved,
  type Category,
  type DateFilter,
  type TicketEvent,
} from '../lib/events'
import { currentCoords, distanceKm, formatDistance, type Coords } from '../lib/maps'
import { loadMyProfile } from '../lib/profiles'
import { updateSettings, useSettings } from '../lib/settings'
import colors from '../theme/colors'
import { AVATAR_TONES, SUNSET } from '../theme/tokens'

// The Events tab: find something to go to. Search, filter by date and
// category, sort by start time or distance, save for later. Tapping an event
// opens its page, where tickets, directions and chat live.

const DATE_FILTERS: { id: DateFilter | 'saved'; label: string }[] = [
  { id: 'all', label: 'Any time' },
  { id: 'today', label: 'Today' },
  { id: 'weekend', label: 'This weekend' },
  { id: 'week', label: 'Next 7 days' },
  { id: 'month', label: 'This month' },
  { id: 'saved', label: 'Saved' },
]

type Row = TicketEvent & { km: number | null; saved: boolean }

export default function TicketsScreen() {
  const router = useRouter()
  const settings = useSettings()
  const [events, setEvents] = useState<TicketEvent[]>([])
  const [saved, setSaved] = useState<Set<string>>(new Set())
  const [interests, setInterests] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [query, setQuery] = useState('')
  const [when, setWhen] = useState<DateFilter | 'saved'>('all')
  const [category, setCategory] = useState<Category | null>(null)
  const [here, setHere] = useState<Coords | null>(null)
  const [locating, setLocating] = useState(false)
  const { show } = useLocalSearchParams<{ show?: string }>()

  // Profile's "Saved events" opens this tab with ?show=saved.
  const [seenShow, setSeenShow] = useState<string | undefined>(undefined)
  if (show !== seenShow) {
    setSeenShow(show)
    if (show === 'saved') setWhen('saved')
  }
  // Clear it so the next visit from Profile applies again.
  useEffect(() => {
    if (show) router.setParams({ show: undefined })
  }, [show, router])

  const load = useCallback(async () => {
    try {
      const [list, savedIds, profile] = await Promise.all([loadEvents(), loadSavedEventIds(), loadMyProfile()])
      setEvents(list)
      setSaved(savedIds)
      setInterests(profile?.interests ?? [])
      setFailed(false)
    } catch (e: any) {
      console.log('events_load_failed', e?.message)
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  // Reload on focus, e.g. after buying a ticket or an organizer changing prices.
  useFocusEffect(useCallback(() => { load() }, [load]))

  // Location is only asked for when sorting by distance.
  useFocusEffect(useCallback(() => {
    if (settings.eventSort !== 'nearest' || here) return
    setLocating(true)
    currentCoords().then((c) => {
      setHere(c)
      setLocating(false)
    })
  }, [settings.eventSort, here]))

  async function pullToRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const toggleSaved = useCallback(async (id: string, value: boolean) => {
    setSaved((prev) => {
      const next = new Set(prev)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })
    if (!(await setEventSaved(id, value))) {
      setSaved((prev) => {
        const next = new Set(prev)
        if (value) next.delete(id)
        else next.add(id)
        return next
      })
    }
  }, [])

  const rows: Row[] = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = events
      .filter((e) => (when === 'saved' ? saved.has(e.id) : inDateWindow(e.startsAt, when)))
      .filter((e) => !category || e.category === category)
      .filter((e) => !q || [e.name, e.venue, e.address, e.description, categoryInfo(e.category).label]
        .some((s) => s.toLowerCase().includes(q)))
      .map((e) => ({
        ...e,
        saved: saved.has(e.id),
        km: here && e.latitude !== null && e.longitude !== null
          ? distanceKm(here, { latitude: e.latitude, longitude: e.longitude })
          : null,
      }))
    if (settings.eventSort === 'nearest' && here) {
      // Events without a pin go last, by date.
      list.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.startsAt.localeCompare(b.startsAt))
    } else if (interests.length && !category && !q) {
      // Within the same day, things the user said they like come first.
      list.sort((a, b) => {
        const day = a.startsAt.slice(0, 10).localeCompare(b.startsAt.slice(0, 10))
        if (day) return day
        const ai = interests.includes(a.category) ? 0 : 1
        const bi = interests.includes(b.category) ? 0 : 1
        return ai - bi || a.startsAt.localeCompare(b.startsAt)
      })
    }
    return list
  }, [events, saved, query, when, category, here, settings.eventSort, interests])

  const usedCategories = useMemo(
    () => CATEGORIES.filter((c) => events.some((e) => e.category === c.id)),
    [events],
  )

  const header = (
    <View>
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={18} color={colors.stone} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search events, venues, artists"
            placeholderTextColor={colors.stone}
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
            autoCorrect={false}
          />
          {query ? (
            <TouchableOpacity onPress={() => setQuery('')} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={colors.stone} />
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity
          style={[styles.sortBtn, settings.eventSort === 'nearest' && styles.sortBtnOn]}
          onPress={() => updateSettings({ eventSort: settings.eventSort === 'nearest' ? 'soonest' : 'nearest' })}
          accessibilityLabel={settings.eventSort === 'nearest' ? 'Sorted by distance. Sort by date instead' : 'Sort by distance'}
        >
          {locating ? (
            <ActivityIndicator size="small" color={colors.white} />
          ) : (
            <Ionicons name={settings.eventSort === 'nearest' ? 'navigate' : 'navigate-outline'} size={18} color={colors.white} />
          )}
        </TouchableOpacity>
      </View>

      {settings.eventSort === 'nearest' && !locating && !here && (
        <Text style={styles.hint}>Turn on location for PhotoMoto to sort by distance. Showing soonest first.</Text>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {DATE_FILTERS.map((f) => (
          <Chip key={f.id} label={f.label} on={when === f.id} onPress={() => setWhen(f.id)}
            icon={f.id === 'saved' ? 'heart' : undefined} />
        ))}
      </ScrollView>

      {usedCategories.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {usedCategories.map((c) => (
            <Chip key={c.id} label={c.label} icon={c.icon} on={category === c.id}
              onPress={() => setCategory(category === c.id ? null : c.id)} />
          ))}
        </ScrollView>
      )}

      <TouchableOpacity style={styles.sellBtn} onPress={() => router.push('/(tabs)/sell')}>
        <Ionicons name="pricetags-outline" size={18} color={colors.accent} />
        <Text style={styles.sellBtnText}>Hosting something? Sell tickets</Text>
        <Ionicons name="chevron-forward" size={18} color={colors.stone} />
      </TouchableOpacity>
    </View>
  )

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={rows}
      keyExtractor={(e) => e.id}
      ListHeaderComponent={header}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />}
      renderItem={({ item }) => (
        <EventCard
          event={item}
          onOpen={() => router.push({ pathname: '/event/[id]', params: { id: item.id } })}
          onToggleSaved={toggleSaved}
        />
      )}
      ListEmptyComponent={
        loading ? (
          <ActivityIndicator style={styles.listState} color={colors.accent} />
        ) : (
          <View style={styles.listState}>
            <Ionicons name={failed ? 'cloud-offline-outline' : when === 'saved' ? 'heart-outline' : 'calendar-outline'}
              size={44} color={colors.nightLight} />
            <Text style={styles.listStateText}>
              {failed
                ? 'Couldn’t load events. Pull down to try again.'
                : when === 'saved'
                  ? 'Tap the heart on an event to save it here.'
                  : events.length === 0
                    ? 'No events on sale yet. Check back soon.'
                    : 'Nothing matches. Try another date or clear your search.'}
            </Text>
            {!failed && (query || category || (when !== 'all' && when !== 'saved')) ? (
              <TouchableOpacity onPress={() => { setQuery(''); setCategory(null); setWhen('all') }}>
                <Text style={styles.link}>Clear filters</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )
      }
    />
  )
}

function Chip({ label, on, onPress, icon }: {
  label: string
  on: boolean
  onPress: () => void
  icon?: ComponentProps<typeof Ionicons>['name']
}) {
  return (
    <TouchableOpacity style={[styles.chip, on && styles.chipOn]} onPress={onPress}
      accessibilityRole="button" accessibilityState={{ selected: on }}>
      {icon && <Ionicons name={icon} size={14} color={on ? colors.white : colors.stone} />}
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </TouchableOpacity>
  )
}

const EventCard = memo(function EventCard({ event, onOpen, onToggleSaved }: {
  event: Row
  onOpen: () => void
  onToggleSaved: (id: string, value: boolean) => void
}) {
  const cat = categoryInfo(event.category)
  const tone = AVATAR_TONES[CATEGORIES.findIndex((c) => c.id === cat.id) % AVATAR_TONES.length]
  const soldOut = event.fromPrice === null
  return (
    <TouchableOpacity style={styles.card} onPress={onOpen} activeOpacity={0.85}
      accessibilityLabel={`${event.name}, ${event.date}, ${event.venue}`}>
      <View style={styles.cover}>
        {event.coverUrl ? (
          <PhotoImage uri={event.coverUrl} recyclingKey={event.id} style={StyleSheet.absoluteFill} />
        ) : (
          <LinearGradient colors={[tone, colors.nightMid]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, styles.coverFallback]}>
            <Ionicons name={cat.icon} size={42} color="rgba(255,255,255,0.75)" />
          </LinearGradient>
        )}
        <View style={styles.coverTop}>
          {event.status === 'live' ? (
            <View style={styles.livePill}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>LIVE</Text>
            </View>
          ) : (
            <View style={styles.catPill}>
              <Ionicons name={cat.icon} size={12} color={colors.white} />
              <Text style={styles.catText}>{cat.label}</Text>
            </View>
          )}
          <TouchableOpacity
            style={styles.saveBtn}
            onPress={() => onToggleSaved(event.id, !event.saved)}
            hitSlop={10}
            accessibilityLabel={event.saved ? 'Remove from saved' : 'Save event'}
          >
            <Ionicons name={event.saved ? 'heart' : 'heart-outline'} size={20} color={event.saved ? colors.like : colors.white} />
          </TouchableOpacity>
        </View>
      </View>
      <View style={styles.body}>
        <Text style={styles.name} numberOfLines={2}>{event.name}</Text>
        <View style={styles.metaRow}>
          <Ionicons name="calendar-outline" size={13} color={colors.stone} />
          <Text style={styles.meta} numberOfLines={1}>{event.date} · {event.time}</Text>
        </View>
        <View style={styles.metaRow}>
          <Ionicons name="location-outline" size={13} color={colors.stone} />
          <Text style={styles.meta} numberOfLines={1}>
            {event.venue}{event.km !== null ? ` · ${formatDistance(event.km)}` : ''}
          </Text>
        </View>
        <View style={styles.footer}>
          {soldOut ? (
            <Text style={styles.soldOut}>Sold out</Text>
          ) : (
            <Text style={styles.price}>From KES {event.fromPrice!.toLocaleString()}</Text>
          )}
          {event.going > 0 && (
            <View style={styles.going}>
              <Ionicons name="people" size={13} color={colors.stone} />
              <Text style={styles.goingText}>{event.going} going</Text>
            </View>
          )}
        </View>
      </View>
    </TouchableOpacity>
  )
})

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  content: { padding: 16, paddingBottom: 40, flexGrow: 1 },

  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  searchBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.nightMid, borderRadius: 14, paddingHorizontal: 12,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  searchInput: { flex: 1, color: colors.white, fontSize: 15, paddingVertical: 11 },
  sortBtn: {
    width: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  sortBtnOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  hint: { fontSize: 12, color: colors.stone, marginBottom: 8 },

  chips: { gap: 8, paddingBottom: 10 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99,
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 13, color: colors.stone, fontWeight: '600' },
  chipTextOn: { color: colors.white },

  sellBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: colors.nightMid, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12,
    marginBottom: 14, marginTop: 2, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  sellBtnText: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.white },

  card: {
    backgroundColor: colors.nightMid, borderRadius: 22, overflow: 'hidden', marginBottom: 16,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  cover: { height: 150 },
  coverFallback: { alignItems: 'center', justifyContent: 'center' },
  coverTop: {
    position: 'absolute', top: 10, left: 10, right: 10,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  catPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.glass,
    borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4,
  },
  catText: { fontSize: 11, fontWeight: '700', color: colors.white },
  livePill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(255,77,94,0.9)',
    borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.white },
  liveText: { fontSize: 11, fontWeight: '800', color: colors.white, letterSpacing: 1 },
  saveBtn: {
    width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.glass,
  },
  body: { padding: 14, gap: 5 },
  name: { fontSize: 18, fontWeight: '700', color: colors.white, marginBottom: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meta: { flex: 1, fontSize: 13, color: colors.stone },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  price: { fontSize: 14, fontWeight: '700', color: SUNSET[0] },
  soldOut: { fontSize: 13, fontWeight: '700', color: colors.stone },
  going: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  goingText: { fontSize: 12, color: colors.stone },

  listState: { paddingVertical: 40, alignItems: 'center', gap: 12 },
  listStateText: { fontSize: 14, color: colors.stone, textAlign: 'center', paddingHorizontal: 20 },
  link: { fontSize: 14, fontWeight: '700', color: colors.accent },
})
