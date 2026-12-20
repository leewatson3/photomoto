import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useState, type ComponentProps } from 'react'
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Avatar from '../components/Avatar'
import PhotoImage from '../components/PhotoImage'
import { showSheet } from '../components/Sheet'
import {
  categoryInfo,
  isEventMember,
  loadEvent,
  loadSavedEventIds,
  setEventSaved,
  type TicketEvent,
} from '../lib/events'
import { directionsUrl, mapUrl, openDirections, openMap } from '../lib/maps'
import { loadProfile, myUserId, promptReport, startDm, type Profile } from '../lib/profiles'
import { useSettings } from '../lib/settings'
import { notify } from '../lib/push'
import { supabase } from '../lib/supabase'
import { timeAgo } from '../lib/time'
import colors from '../theme/colors'
import { AVATAR_TONES, SUNSET } from '../theme/tokens'

const COVER_HEIGHT = 240
const GRID_GAP = 3
const TILE = (Dimensions.get('window').width - 32 - GRID_GAP * 2) / 3

type Announcement = { id: string; body: string; created_at: string }
type Attendee = { user_id: string; display_name: string; username: string | null; avatar_url: string | null; is_organizer: boolean }
type EventPhoto = { id: string; image_url: string | null }

export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const settings = useSettings()
  const [event, setEvent] = useState<TicketEvent | null>(null)
  const [missing, setMissing] = useState(false)
  // When the page opened; decides whether the event is over.
  const [openedAt] = useState(() => Date.now())
  const [me, setMe] = useState<string | null>(null)
  const [member, setMember] = useState(false)
  const [saved, setSaved] = useState(false)
  const [organizer, setOrganizer] = useState<Profile | null>(null)
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [attendees, setAttendees] = useState<Attendee[]>([])
  const [photos, setPhotos] = useState<EventPhoto[]>([])
  const [myTickets, setMyTickets] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [draft, setDraft] = useState('')
  const [posting, setPosting] = useState(false)

  const load = useCallback(async () => {
    try {
      const ev = await loadEvent(id)
      if (!ev) {
        setMissing(true)
        return
      }
      setEvent(ev)
      const [uid, isMember, savedIds, org, ann, pics, mine] = await Promise.all([
        myUserId(),
        isEventMember(id),
        loadSavedEventIds(),
        loadProfile(ev.organizerId),
        supabase.from('event_announcements').select('id, body, created_at')
          .eq('event_id', id).order('created_at', { ascending: false }).limit(10),
        supabase.from('photos').select('id, image_url')
          .eq('event_id', id).order('created_at', { ascending: false }).limit(9),
        supabase.from('payments').select('quantity').eq('event_id', id).eq('status', 'paid'),
      ])
      setMe(uid)
      setMember(isMember)
      setSaved(savedIds.has(id))
      setOrganizer(org)
      setAnnouncements((ann.data ?? []) as Announcement[])
      setPhotos((pics.data ?? []) as EventPhoto[])
      setMyTickets((mine.data ?? []).reduce((n, p) => n + (p.quantity ?? 1), 0))
      if (isMember) {
        const { data } = await supabase.rpc('event_attendees', { p_event_id: id })
        setAttendees((data ?? []) as Attendee[])
      } else {
        setAttendees([])
      }
    } catch (e: any) {
      console.log('event_page_load_failed', e?.message)
      if (!event) setMissing(true)
    }
    // `event` is only read to decide whether a failure leaves the page empty.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useFocusEffect(useCallback(() => { load() }, [load]))

  // New announcements appear while the page is open.
  useEffect(() => {
    const channel = supabase
      .channel(`announcements:${id}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'event_announcements', filter: `event_id=eq.${id}` },
        (payload) => {
          const row = payload.new as Announcement
          setAnnouncements((list) => (list.some((a) => a.id === row.id) ? list : [row, ...list]))
        })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [id])

  async function pullToRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  if (missing) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <Ionicons name="calendar-clear-outline" size={44} color={colors.nightLight} />
        <Text style={styles.muted}>This event isn’t available any more.</Text>
        <TouchableOpacity onPress={() => router.back()}><Text style={styles.link}>Go back</Text></TouchableOpacity>
      </View>
    )
  }

  if (!event) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} size="large" />
      </View>
    )
  }

  const isOrganizer = me === event.organizerId
  const cat = categoryInfo(event.category)
  const place = { venue: event.venue, address: event.address, latitude: event.latitude, longitude: event.longitude }
  const ended = openedAt - new Date(event.startsAt).getTime() > 12 * 3600 * 1000

  async function toggleSaved() {
    const next = !saved
    setSaved(next)
    if (!(await setEventSaved(event!.id, next))) setSaved(!next)
  }

  function share() {
    const lines = [
      event!.name,
      `${event!.date} · ${event!.time}`,
      [event!.venue, event!.address].filter(Boolean).join(', '),
      event!.fromPrice !== null ? `Tickets from KES ${event!.fromPrice.toLocaleString()} on PhotoMoto` : 'On PhotoMoto',
      `Map: ${mapUrl(place)}`,
      `Open in the app: photomoto://event/${event!.id}`,
    ]
    Share.share({ message: lines.join('\n') }).catch(() => {})
  }

  function moreMenu() {
    showSheet({
      title: event!.name,
      options: [
        { label: 'Share event', icon: 'share-outline', onPress: share },
        { label: 'Open in maps', icon: 'map-outline', onPress: () => openMap(place) },
        ...(!isOrganizer ? [{
          label: 'Report event', icon: 'flag-outline' as const, destructive: true,
          onPress: () => promptReport({ kind: 'event', userId: event!.organizerId, targetId: event!.id, name: organizer?.display_name }),
        }] : []),
      ],
    })
  }

  async function postAnnouncement() {
    const body = draft.trim()
    if (!body) return
    setPosting(true)
    const { data, error } = await supabase.from('event_announcements')
      .insert({ event_id: event!.id, body }).select('id, body, created_at').single()
    setPosting(false)
    if (error) return Alert.alert('Couldn’t post', 'Check your connection and try again.')
    setDraft('')
    notify('announcement', data.id)
    setAnnouncements((list) => (list.some((a) => a.id === data.id) ? list : [data as Announcement, ...list]))
  }

  function deleteAnnouncement(a: Announcement) {
    Alert.alert('Delete announcement?', a.body, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          const { error } = await supabase.from('event_announcements').delete().eq('id', a.id)
          if (error) Alert.alert('Couldn’t delete', 'Please try again.')
          else setAnnouncements((list) => list.filter((x) => x.id !== a.id))
        },
      },
    ])
  }

  async function messageOrganizer() {
    const thread = await startDm(event!.organizerId)
    if (thread) router.push({ pathname: '/messages/[threadId]', params: { threadId: thread } })
  }

  const tone = AVATAR_TONES[cat.label.length % AVATAR_TONES.length]

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />}
      >
        {/* Cover */}
        <View style={styles.cover}>
          {event.coverUrl ? (
            <PhotoImage uri={event.coverUrl} style={StyleSheet.absoluteFill} />
          ) : (
            <LinearGradient colors={[tone, colors.night]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
              style={[StyleSheet.absoluteFill, styles.coverFallback]}>
              <Ionicons name={cat.icon} size={64} color="rgba(255,255,255,0.7)" />
            </LinearGradient>
          )}
          <LinearGradient colors={['rgba(12,10,18,0.55)', 'transparent', colors.night]}
            locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} />
          <View style={[styles.coverBar, { paddingTop: insets.top + 4 }]}>
            <RoundBtn icon="chevron-back" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/explore'))} />
            <View style={styles.flex} />
            <RoundBtn icon={saved ? 'heart' : 'heart-outline'} label={saved ? 'Remove from saved' : 'Save event'}
              color={saved ? colors.like : colors.white} onPress={toggleSaved} />
            <RoundBtn icon="share-social-outline" label="Share" onPress={share} />
            <RoundBtn icon="ellipsis-horizontal" label="More" onPress={moreMenu} />
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.pills}>
            {event.status === 'live' && !ended && (
              <View style={styles.livePill}><View style={styles.liveDot} /><Text style={styles.liveText}>LIVE NOW</Text></View>
            )}
            <View style={styles.catPill}>
              <Ionicons name={cat.icon} size={12} color={colors.white} />
              <Text style={styles.catText}>{cat.label}</Text>
            </View>
          </View>
          <Text style={styles.title}>{event.name}</Text>

          <InfoRow icon="calendar-outline" title={event.date} sub={event.time} />
          <InfoRow icon="location-outline" title={event.venue} sub={event.address || undefined} />
          {event.going > 0 && <InfoRow icon="people-outline" title={`${event.going} going`} />}

          {/* Directions */}
          <View style={styles.actionRow}>
            <TouchableOpacity style={styles.flex} onPress={() => openDirections(place, settings.mapsApp)}
              accessibilityHint={directionsUrl(place, settings.mapsApp)}>
              <LinearGradient colors={SUNSET} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.primaryBtn}>
                <Ionicons name="navigate" size={16} color={colors.white} />
                <Text style={styles.primaryText}>Directions</Text>
              </LinearGradient>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.flex, styles.secondaryBtn]} onPress={() => openMap(place)}>
              <Ionicons name="map-outline" size={16} color={colors.white} />
              <Text style={styles.secondaryText}>View map</Text>
            </TouchableOpacity>
          </View>
          {event.latitude === null && (
            <Text style={styles.note}>The organizer hasn’t pinned this venue, so maps will search for it by name.</Text>
          )}
        </View>

        {/* Your tickets */}
        {myTickets > 0 && (
          <TouchableOpacity style={styles.banner} onPress={() => router.push('/my-tickets')}>
            <Ionicons name="ticket" size={20} color={colors.green} />
            <Text style={styles.bannerText}>You have {myTickets} ticket{myTickets > 1 ? 's' : ''}. Show the QR code at the gate.</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.stone} />
          </TouchableOpacity>
        )}

        {/* Organizer tools */}
        {isOrganizer && (
          <View style={styles.section}>
            <Text style={styles.h2}>Your event</Text>
            <View style={styles.toolRow}>
              <Tool icon="create-outline" label="Edit details"
                onPress={() => router.push({ pathname: '/sell/[eventId]', params: { eventId: event.id } })} />
              <Tool icon="pricetags-outline" label="Tickets" onPress={() => router.push('/(tabs)/sell')} />
              <Tool icon="qr-code-outline" label="Scan"
                onPress={() => router.push({ pathname: '/gate/[eventId]', params: { eventId: event.id, name: event.name } })} />
            </View>
          </View>
        )}

        {/* Announcements */}
        {(announcements.length > 0 || isOrganizer) && (
          <View style={styles.section}>
            <Text style={styles.h2}>Updates from the organizer</Text>
            {isOrganizer && (
              <View style={styles.composer}>
                <TextInput
                  style={styles.composerInput}
                  placeholder="Gate change, delays, line-up… everyone sees it here"
                  placeholderTextColor={colors.stone}
                  value={draft}
                  onChangeText={setDraft}
                  maxLength={500}
                  multiline
                />
                <TouchableOpacity onPress={postAnnouncement} disabled={posting || !draft.trim()}
                  style={[styles.sendBtn, (!draft.trim() || posting) && styles.disabled]} accessibilityLabel="Post update">
                  {posting ? <ActivityIndicator size="small" color={colors.white} /> : <Ionicons name="megaphone" size={18} color={colors.white} />}
                </TouchableOpacity>
              </View>
            )}
            {announcements.length === 0 ? (
              <Text style={styles.muted}>No updates yet.</Text>
            ) : announcements.map((a) => (
              <TouchableOpacity key={a.id} style={styles.announcement} disabled={!isOrganizer}
                onLongPress={() => deleteAnnouncement(a)} delayLongPress={400}>
                <Ionicons name="megaphone-outline" size={16} color={SUNSET[0]} style={{ marginTop: 2 }} />
                <View style={styles.flex}>
                  <Text style={styles.announcementText}>{a.body}</Text>
                  <Text style={styles.time}>{timeAgo(a.created_at)}</Text>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* About */}
        {!!event.description && (
          <View style={styles.section}>
            <Text style={styles.h2}>About</Text>
            <Text style={styles.body}>{event.description}</Text>
          </View>
        )}

        {/* Tickets */}
        <View style={styles.section}>
          <Text style={styles.h2}>Tickets</Text>
          {event.tiers.length === 0 && <Text style={styles.muted}>No tickets listed yet.</Text>}
          {event.tiers.map((tier) => (
            <TouchableOpacity
              key={tier.id}
              style={[styles.tier, !tier.available && styles.tierOff]}
              disabled={!tier.available || ended}
              onPress={() => router.push({ pathname: '/checkout/[eventId]', params: { eventId: event.id, tierId: tier.id } })}
            >
              <View style={styles.flex}>
                <Text style={styles.tierName}>{tier.name}</Text>
                {!!tier.description && <Text style={styles.tierDesc}>{tier.description}</Text>}
                {tier.perks.length > 0 && <Text style={styles.tierDesc}>{tier.perks.join(' · ')}</Text>}
                {tier.available && tier.remaining !== null && tier.remaining <= 20 && (
                  <Text style={styles.remaining}>Only {tier.remaining} left</Text>
                )}
              </View>
              <View style={styles.tierRight}>
                <Text style={[styles.tierPrice, !tier.available && { color: colors.stone }]}>KES {tier.price.toLocaleString()}</Text>
                {tier.available && !ended ? (
                  <View style={styles.buyBtn}><Text style={styles.buyText}>Buy</Text></View>
                ) : (
                  <Text style={styles.soldOut}>{ended ? 'Ended' : 'Sold out'}</Text>
                )}
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {/* Chat */}
        <View style={styles.section}>
          <Text style={styles.h2}>Event chat</Text>
          <TouchableOpacity
            style={styles.chatCard}
            onPress={() => (member
              ? router.push({ pathname: '/event/[id]/chat', params: { id: event.id } })
              : Alert.alert('Ticket holders only', 'Get a ticket to join the chat with other people going.'))}
          >
            <View style={styles.chatIcon}><Ionicons name="chatbubbles" size={22} color={colors.white} /></View>
            <View style={styles.flex}>
              <Text style={styles.chatTitle}>{member ? 'Open the chat' : 'Join the conversation'}</Text>
              <Text style={styles.chatSub}>
                {member
                  ? 'Meet up, share rides, ask where the entrance is.'
                  : 'Open to ticket holders and the organizer.'}
              </Text>
            </View>
            <Ionicons name={member ? 'chevron-forward' : 'lock-closed'} size={18} color={colors.stone} />
          </TouchableOpacity>
        </View>

        {/* Who's going */}
        {member && attendees.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.h2}>Who’s going</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.people}>
              {attendees.map((a) => (
                <TouchableOpacity key={a.user_id} style={styles.person}
                  onPress={() => router.push({ pathname: '/user/[id]', params: { id: a.user_id } })}>
                  <Avatar uri={a.avatar_url} name={a.display_name} id={a.user_id} size={52} />
                  <Text style={styles.personName} numberOfLines={1}>
                    {a.user_id === me ? 'You' : a.display_name || 'Guest'}
                  </Text>
                  {a.is_organizer && <Text style={styles.host}>Host</Text>}
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={styles.note}>Only people with tickets see this list. You can hide yourself in Settings.</Text>
          </View>
        )}

        {/* Organizer */}
        {organizer && (
          <View style={styles.section}>
            <Text style={styles.h2}>Hosted by</Text>
            <TouchableOpacity style={styles.hostRow}
              onPress={() => router.push({ pathname: '/user/[id]', params: { id: organizer.id } })}>
              <Avatar uri={organizer.avatar_url} name={organizer.display_name} id={organizer.id} size={44} />
              <View style={styles.flex}>
                <Text style={styles.hostName}>{organizer.display_name || 'Organizer'}</Text>
                {organizer.username ? <Text style={styles.muted}>@{organizer.username}</Text> : null}
              </View>
              {!isOrganizer && (
                <TouchableOpacity style={styles.smallBtn} onPress={messageOrganizer}>
                  <Ionicons name="chatbubble-outline" size={14} color={colors.white} />
                  <Text style={styles.smallBtnText}>Message</Text>
                </TouchableOpacity>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* Photos */}
        <View style={styles.section}>
          <View style={styles.h2Row}>
            <Text style={styles.h2}>Shotis from this event</Text>
            <TouchableOpacity onPress={() => router.push({ pathname: '/(tabs)/camera', params: { eventId: event.id } })}>
              <Text style={styles.link}>Post one</Text>
            </TouchableOpacity>
          </View>
          {photos.length === 0 ? (
            <Text style={styles.muted}>No shotis yet. Be the first to post from here.</Text>
          ) : (
            <View style={styles.grid}>
              {photos.map((p) => (
                <PhotoImage key={p.id} uri={p.image_url} recyclingKey={p.id} iconSize={20}
                  style={{ width: TILE, height: TILE, borderRadius: 8 }} />
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Sticky ticket button */}
      {!isOrganizer && !ended && event.fromPrice !== null && (
        <View style={[styles.sticky, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.flex}>
            <Text style={styles.stickyLabel}>From</Text>
            <Text style={styles.stickyPrice}>KES {event.fromPrice.toLocaleString()}</Text>
          </View>
          <TouchableOpacity onPress={() => router.push({ pathname: '/checkout/[eventId]', params: { eventId: event.id } })}>
            <LinearGradient colors={SUNSET} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.stickyBtn}>
              <Text style={styles.primaryText}>{myTickets > 0 ? 'Buy more' : 'Get tickets'}</Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      )}
    </View>
  )
}

function RoundBtn({ icon, label, onPress, color = colors.white }: {
  icon: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  color?: string
}) {
  return (
    <TouchableOpacity style={styles.roundBtn} onPress={onPress} accessibilityLabel={label}>
      <Ionicons name={icon} size={20} color={color} />
    </TouchableOpacity>
  )
}

function InfoRow({ icon, title, sub }: { icon: ComponentProps<typeof Ionicons>['name']; title: string; sub?: string }) {
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIcon}><Ionicons name={icon} size={18} color={colors.white} /></View>
      <View style={styles.flex}>
        <Text style={styles.infoTitle}>{title}</Text>
        {sub ? <Text style={styles.infoSub}>{sub}</Text> : null}
      </View>
    </View>
  )
}

function Tool({ icon, label, onPress }: { icon: ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.tool} onPress={onPress}>
      <Ionicons name={icon} size={20} color={colors.white} />
      <Text style={styles.toolText}>{label}</Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  center: { flex: 1, backgroundColor: colors.night, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  flex: { flex: 1 },
  cover: { height: COVER_HEIGHT },
  coverFallback: { alignItems: 'center', justifyContent: 'center' },
  coverBar: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12 },
  roundBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: colors.glass,
    alignItems: 'center', justifyContent: 'center',
  },

  section: { paddingHorizontal: 16, paddingTop: 18 },
  pills: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  catPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.nightLight,
    borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4,
  },
  catText: { fontSize: 11, fontWeight: '700', color: colors.white },
  livePill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.live,
    borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.white },
  liveText: { fontSize: 11, fontWeight: '800', color: colors.white, letterSpacing: 1 },
  title: { fontSize: 26, fontWeight: '800', color: colors.white, marginBottom: 12 },

  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  infoIcon: {
    width: 36, height: 36, borderRadius: 12, backgroundColor: colors.nightMid,
    alignItems: 'center', justifyContent: 'center',
  },
  infoTitle: { fontSize: 15, fontWeight: '600', color: colors.white },
  infoSub: { fontSize: 13, color: colors.stone, marginTop: 1 },

  actionRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 14, paddingVertical: 12,
  },
  primaryText: { fontSize: 15, fontWeight: '700', color: colors.white },
  secondaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 14, paddingVertical: 12, backgroundColor: colors.nightMid,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  secondaryText: { fontSize: 15, fontWeight: '700', color: colors.white },
  note: { fontSize: 12, color: colors.stone, marginTop: 8, lineHeight: 17 },

  banner: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 18,
    padding: 14, borderRadius: 14, backgroundColor: 'rgba(46,211,166,0.12)',
  },
  bannerText: { flex: 1, fontSize: 13, color: colors.white, lineHeight: 18 },

  h2: { fontSize: 17, fontWeight: '700', color: colors.white, marginBottom: 10 },
  h2Row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  body: { fontSize: 15, color: colors.dustMid, lineHeight: 22 },
  muted: { fontSize: 13, color: colors.stone },
  link: { fontSize: 14, fontWeight: '700', color: colors.accent },
  time: { fontSize: 11, color: colors.stone, marginTop: 4 },
  disabled: { opacity: 0.5 },

  toolRow: { flexDirection: 'row', gap: 10 },
  tool: {
    flex: 1, alignItems: 'center', gap: 6, paddingVertical: 14, borderRadius: 14,
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  toolText: { fontSize: 12, fontWeight: '600', color: colors.white },

  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginBottom: 10 },
  composerInput: {
    flex: 1, minHeight: 44, maxHeight: 120, backgroundColor: colors.nightMid, borderRadius: 14,
    paddingHorizontal: 12, paddingVertical: 10, color: colors.white, fontSize: 14,
  },
  sendBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  announcement: {
    flexDirection: 'row', gap: 10, padding: 12, borderRadius: 14, marginBottom: 8,
    backgroundColor: 'rgba(255,181,71,0.08)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,181,71,0.25)',
  },
  announcementText: { fontSize: 14, color: colors.white, lineHeight: 20 },

  tier: {
    flexDirection: 'row', gap: 12, padding: 14, borderRadius: 16, marginBottom: 10,
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  tierOff: { opacity: 0.5 },
  tierName: { fontSize: 15, fontWeight: '700', color: colors.white },
  tierDesc: { fontSize: 12, color: colors.stone, marginTop: 3 },
  remaining: { fontSize: 12, fontWeight: '700', color: colors.accent, marginTop: 4 },
  tierRight: { alignItems: 'flex-end', gap: 8 },
  tierPrice: { fontSize: 15, fontWeight: '700', color: SUNSET[0] },
  buyBtn: { backgroundColor: colors.accent, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 6 },
  buyText: { fontSize: 13, fontWeight: '700', color: colors.white },
  soldOut: { fontSize: 12, color: colors.stone, fontWeight: '600' },

  chatCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16,
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  chatIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.violet, alignItems: 'center', justifyContent: 'center' },
  chatTitle: { fontSize: 15, fontWeight: '700', color: colors.white },
  chatSub: { fontSize: 12, color: colors.stone, marginTop: 2 },

  people: { gap: 14 },
  person: { width: 64, alignItems: 'center', gap: 4 },
  personName: { fontSize: 11, color: colors.white, textAlign: 'center' },
  host: { fontSize: 10, fontWeight: '700', color: SUNSET[0] },

  hostRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  hostName: { fontSize: 15, fontWeight: '700', color: colors.white },
  smallBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.nightLight,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7,
  },
  smallBtnText: { fontSize: 13, fontWeight: '600', color: colors.white },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP },

  sticky: {
    position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingTop: 12, backgroundColor: colors.nightMid,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.glassBorder,
  },
  stickyLabel: { fontSize: 12, color: colors.stone },
  stickyPrice: { fontSize: 18, fontWeight: '800', color: colors.white },
  stickyBtn: { borderRadius: 14, paddingVertical: 13, paddingHorizontal: 28 },
})
