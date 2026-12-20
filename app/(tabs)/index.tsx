import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useFocusEffect, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { memo, useCallback, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import GradientRing from '../../src/components/GradientRing'
import IridescentStar from '../../src/components/IridescentStar'
import PhotoImage, { prefetchPhotos } from '../../src/components/PhotoImage'
import { showSheet } from '../../src/components/Sheet'
import { unreadCount } from '../../src/lib/dms'
import { JOHNTE_ENABLED } from '../../src/lib/features'
import { categoryInfo, loadEvents, type TicketEvent } from '../../src/lib/events'
import { initialsOf, loadBlockedIds, loadMyProfile, myUserId, promptReport } from '../../src/lib/profiles'
import { supabase } from '../../src/lib/supabase'
import { fetchMyMotos, fetchMotoCounts, setMoto } from '../../src/lib/votes'
import { timeAgo } from '../../src/lib/time'
import colors from '../../src/theme/colors'
import { AVATAR_TONES, RADIUS, SERIF, SHADOW, SUNSET, TAB_BAR_SPACE } from '../../src/theme/tokens'

const CARD_WIDTH = Dimensions.get('window').width - 24
// A post takes its photo's own shape, kept between 4:5 portrait and 1.91:1
// landscape (the usual social-feed limits): never squashed, rarely trimmed.
const MIN_ASPECT = 0.8
const MAX_ASPECT = 1.91
const DEFAULT_ASPECT = 0.8
const DOUBLE_TAP_MS = 280
// Posts per request; more load as the user nears the end of the list.
const PAGE_SIZE = 20
const PHOTO_COLUMNS = 'id, user_id, user_name, initials, caption, event_name, event_id, image_url, created_at'

type Photo = {
  id: string
  user_id: string | null
  event_id: string | null
  user_name: string
  initials: string
  caption: string | null
  event_name: string
  image_url: string | null
  created_at: string
}

export default function FeedScreen() {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [liked, setLiked] = useState<Set<string>>(new Set())
  const [motos, setMotos] = useState<Map<string, number>>(new Map())
  const [blocked, setBlocked] = useState<Set<string>>(new Set())
  const [me, setMe] = useState<string | null>(null)
  const [myInitials, setMyInitials] = useState('?')
  const [myAvatar, setMyAvatar] = useState<string | null>(null)
  const [stories, setStories] = useState<TicketEvent[]>([])
  const [unread, setUnread] = useState(0)
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const fetching = useRef(false)

  // Who I am, who I've blocked, unread messages and the events row: refreshed
  // each time the feed opens.
  useFocusEffect(useCallback(() => {
    let alive = true
    ;(async () => {
      const uid = await myUserId()
      const [profile, blockedIds, count, events, tickets] = await Promise.all([
        loadMyProfile(),
        loadBlockedIds(),
        uid ? unreadCount(uid) : Promise.resolve(0),
        loadEvents().catch(() => [] as TicketEvent[]),
        supabase.from('payments').select('event_id').eq('status', 'paid'),
      ])
      if (!alive) return
      setMe(uid)
      if (profile?.display_name) setMyInitials(initialsOf(profile.display_name))
      setMyAvatar(profile?.avatar_url ?? null)
      setBlocked(blockedIds)
      setUnread(count)
      // Live events and ones I'm going to first, then the soonest others.
      const going = new Set((tickets.data ?? []).map((p) => p.event_id as string))
      const rank = (e: TicketEvent) => (e.status === 'live' ? 0 : going.has(e.id) ? 1 : 2)
      setStories([...events].sort((a, b) => rank(a) - rank(b)).slice(0, 10))
    })()
    return () => { alive = false }
  }, []))

  // My Motos and the totals for a page of posts.
  const loadVotes = useCallback(async (ids: string[], replace: boolean) => {
    const [mine, counts] = await Promise.all([fetchMyMotos(ids), fetchMotoCounts(ids)])
    setLiked((prev) => (replace ? mine : new Set([...prev, ...mine])))
    setMotos((prev) => (replace ? counts : new Map([...prev, ...counts])))
  }, [])

  // Newest page; replaces the list so new posts appear after posting.
  const fetchFirstPage = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    const { data, error } = await supabase
      .from('photos')
      .select(PHOTO_COLUMNS)
      .order('created_at', { ascending: false })
      .range(0, PAGE_SIZE - 1)
    fetching.current = false
    if (!error && data) {
      setPhotos(data as Photo[])
      setHasMore(data.length === PAGE_SIZE)
      prefetchPhotos(data.slice(0, 3).map((p) => p.image_url))
      loadVotes(data.map((p) => p.id), true)
    }
    setLoading(false)
  }, [loadVotes])

  async function loadMore() {
    if (fetching.current || !hasMore || loading) return
    fetching.current = true
    setLoadingMore(true)
    const { data, error } = await supabase
      .from('photos')
      .select(PHOTO_COLUMNS)
      .order('created_at', { ascending: false })
      .range(photos.length, photos.length + PAGE_SIZE - 1)
    fetching.current = false
    setLoadingMore(false)
    if (!error && data) {
      setPhotos((prev) => {
        const seen = new Set(prev.map((p) => p.id))
        return [...prev, ...(data as Photo[]).filter((p) => !seen.has(p.id))]
      })
      setHasMore(data.length === PAGE_SIZE)
      loadVotes(data.map((p) => p.id), false)
    }
  }

  // Refresh when the tab gains focus, e.g. after posting from the camera.
  useFocusEffect(useCallback(() => { fetchFirstPage() }, [fetchFirstPage]))

  async function pullToRefresh() {
    setRefreshing(true)
    await fetchFirstPage()
    setRefreshing(false)
  }

  // Optimistic: the heart and count change at once and are put back if saving fails.
  const applyLike = useCallback((id: string, value: boolean) => {
    let changed = false
    setLiked((prev) => {
      if (prev.has(id) === value) return prev
      changed = true
      const next = new Set(prev)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })
    return changed
  }, [])

  const setLike = useCallback(async (id: string, value: boolean) => {
    if (!applyLike(id, value)) return
    setMotos((prev) => new Map(prev).set(id, Math.max(0, (prev.get(id) ?? 0) + (value ? 1 : -1))))
    if (!(await setMoto(id, value))) {
      applyLike(id, !value)
      setMotos((prev) => new Map(prev).set(id, Math.max(0, (prev.get(id) ?? 0) + (value ? -1 : 1))))
    }
  }, [applyLike])

  const openMenu = useCallback((item: Photo) => {
    const mine = item.user_id !== null && item.user_id === me
    showSheet({
      title: item.caption || `Shoti by ${item.user_name}`,
      options: mine
        ? [{
          label: 'Delete post', icon: 'trash-outline', destructive: true,
          onPress: async () => {
            const { error } = await supabase.from('photos').delete().eq('id', item.id)
            if (!error) setPhotos((list) => list.filter((p) => p.id !== item.id))
          },
        }]
        : [
          ...(item.user_id ? [{
            label: `View ${item.user_name}'s profile`, icon: 'person-outline' as const,
            onPress: () => router.push({ pathname: '/user/[id]', params: { id: item.user_id! } }),
          }] : []),
          {
            label: 'Report post', icon: 'flag-outline', destructive: true,
            onPress: () => promptReport({
              kind: 'photo', userId: item.user_id, targetId: item.id, name: item.user_name,
              onBlocked: () => item.user_id && setBlocked((prev) => new Set(prev).add(item.user_id!)),
            }),
          },
        ],
    })
  }, [me, router])

  const visible = photos.filter((p) => !p.user_id || !blocked.has(p.user_id))

  // Built once and passed as an element: an inline component function here
  // would remount the whole row on every render.
  const header = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storiesRow}>
      <TouchableOpacity style={styles.storyItem} onPress={() => router.push('/(tabs)/camera')}>
        <GradientRing size={70} seen>
          <View style={[styles.storyFill, { backgroundColor: colors.nightMid }]}>
            {myAvatar
              ? <PhotoImage uri={myAvatar} style={StyleSheet.absoluteFill} iconSize={20} />
              : <Text style={styles.storyInitials}>{myInitials}</Text>}
          </View>
        </GradientRing>
        <LinearGradient colors={SUNSET} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={styles.addBadge}>
          <Ionicons name="add" size={14} color={colors.white} />
        </LinearGradient>
        <Text style={styles.storyLabel} numberOfLines={1}>Your shot</Text>
      </TouchableOpacity>

      <TouchableOpacity style={styles.storyItem} onPress={() => router.push('/(tabs)/highlights')}>
        <GradientRing size={70}>
          <View style={[styles.storyFill, { backgroundColor: AVATAR_TONES[0] }]}>
            <Ionicons name="trophy" size={24} color={colors.white} />
          </View>
        </GradientRing>
        <Text style={styles.storyLabel} numberOfLines={1}>Top shotis</Text>
      </TouchableOpacity>

      {stories.map((e, i) => (
        <TouchableOpacity key={e.id} style={styles.storyItem}
          onPress={() => router.push({ pathname: '/event/[id]', params: { id: e.id } })}>
          <GradientRing size={70} seen={e.status !== 'live'}>
            <View style={[styles.storyFill, { backgroundColor: AVATAR_TONES[(i + 1) % AVATAR_TONES.length] }]}>
              {e.coverUrl
                ? <PhotoImage uri={e.coverUrl} style={StyleSheet.absoluteFill} iconSize={20} />
                : <Ionicons name={categoryInfo(e.category).icon} size={24} color={colors.white} />}
            </View>
          </GradientRing>
          <Text style={styles.storyLabel} numberOfLines={1}>{e.status === 'live' ? `● ${e.name}` : e.name}</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  )

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
        <IridescentStar size={22} />
        <Text style={styles.wordmark}>PhotoMoto</Text>
        <View style={styles.flex} />
        <TouchableOpacity onPress={() => router.push('/my-tickets')} style={styles.topIcon} accessibilityLabel="My tickets">
          <Ionicons name="ticket-outline" size={24} color={colors.white} />
        </TouchableOpacity>
        {JOHNTE_ENABLED && (
          <TouchableOpacity onPress={() => router.push('/(tabs)/johnte')} style={styles.topIcon} accessibilityLabel="Ask Johnte">
            <Ionicons name="sparkles-outline" size={23} color={colors.white} />
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={() => router.push('/messages')} style={styles.topIcon}
          accessibilityLabel={unread ? `Messages, ${unread} unread` : 'Messages'}>
          <Ionicons name="paper-plane-outline" size={23} color={colors.white} />
          {unread > 0 && (
            <View style={styles.badge}><Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text></View>
          )}
        </TouchableOpacity>
      </View>

      <FlatList
        data={visible}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE + insets.bottom }}
        renderItem={({ item, index }) => (
          <PostCard
            item={item}
            avatarColor={AVATAR_TONES[index % AVATAR_TONES.length]}
            isLiked={liked.has(item.id)}
            motos={motos.get(item.id) ?? 0}
            onSetLike={setLike}
            onMenu={openMenu}
            onOpenUser={(uid) => router.push({ pathname: '/user/[id]', params: { id: uid } })}
            onOpenEvent={(eid) => router.push({ pathname: '/event/[id]', params: { id: eid } })}
          />
        )}
        extraData={[liked, motos]}
        initialNumToRender={3}
        maxToRenderPerBatch={4}
        windowSize={7}
        removeClippedSubviews
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />
        }
        ListEmptyComponent={
          !loading ? (
            <View style={styles.emptyWrap}>
              <Ionicons name="camera-outline" size={56} color={colors.nightLight} />
              <Text style={styles.emptyTitle}>No shotis yet</Text>
              <Text style={styles.emptySub}>Be the first to post one from an event!</Text>
            </View>
          ) : undefined
        }
        ListFooterComponent={
          loading || loadingMore ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size={loading ? 'large' : 'small'} color={colors.accent} />
            </View>
          ) : undefined
        }
      />
    </View>
  )
}

// Memoised so liking one post re-renders only that post.
const PostCard = memo(function PostCard({
  item,
  avatarColor,
  isLiked,
  motos,
  onSetLike,
  onMenu,
  onOpenUser,
  onOpenEvent,
}: {
  item: Photo
  avatarColor: string
  isLiked: boolean
  motos: number
  onSetLike: (id: string, value: boolean) => void
  onMenu: (item: Photo) => void
  onOpenUser: (userId: string) => void
  onOpenEvent: (eventId: string) => void
}) {
  const [aspect, setAspect] = useState(DEFAULT_ASPECT)
  const lastTap = useRef(0)
  // In state rather than a ref: the value is created once and read in render.
  const [heart] = useState(() => new Animated.Value(0))
  const [heartScale] = useState(() => heart.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }))

  const onAspect = useCallback((a: number) => {
    setAspect(Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, a)))
  }, [])

  // Double-tap the photo to like it, with a heart that pops and fades.
  function onPhotoPress(e: GestureResponderEvent) {
    const now = e.nativeEvent.timestamp
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0
      onSetLike(item.id, true)
      heart.setValue(0)
      Animated.sequence([
        Animated.spring(heart, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }),
        Animated.timing(heart, { toValue: 0, duration: 250, delay: 350, useNativeDriver: true }),
      ]).start()
    } else {
      lastTap.current = now
    }
  }

  function share() {
    const text = [
      item.caption ? `“${item.caption}”` : null,
      item.event_name ? `${item.user_name} at ${item.event_name}, on PhotoMoto` : `${item.user_name} on PhotoMoto`,
      item.image_url,
    ].filter(Boolean).join('\n')
    Share.share({ message: text }).catch(() => {})
  }

  return (
    <View style={styles.card}>
      <View style={styles.postHeader}>
        <GradientRing size={40} ring={2} gap={2}>
          <View style={[styles.storyFill, { backgroundColor: avatarColor }]}>
            <Text style={styles.postAvatarText}>{item.initials}</Text>
          </View>
        </GradientRing>
        <TouchableOpacity style={styles.flex} disabled={!item.user_id} onPress={() => item.user_id && onOpenUser(item.user_id)}>
          <Text style={styles.postUser} numberOfLines={1}>{item.user_name}</Text>
          {item.event_name ? <Text style={styles.postMeta} numberOfLines={1}>{item.event_name}</Text> : null}
        </TouchableOpacity>
        <TouchableOpacity onPress={() => onMenu(item)} style={styles.actionBtn} accessibilityLabel="More options">
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.white} />
        </TouchableOpacity>
      </View>

      <Pressable onPress={onPhotoPress}>
        <PhotoImage
          uri={item.image_url}
          recyclingKey={item.id}
          style={{ width: CARD_WIDTH, height: CARD_WIDTH / aspect }}
          iconSize={56}
          onAspect={onAspect}
        />
        <Animated.View
          pointerEvents="none"
          style={[styles.bigHeart, { opacity: heart, transform: [{ scale: heartScale }] }]}
        >
          <Ionicons name="heart" size={96} color={colors.white} />
        </Animated.View>
      </Pressable>

      <View style={styles.actions}>
        <TouchableOpacity onPress={() => onSetLike(item.id, !isLiked)} style={styles.actionBtn}
          accessibilityLabel={isLiked ? 'Unlike' : 'Like'}>
          <Ionicons name={isLiked ? 'heart' : 'heart-outline'} size={27} color={isLiked ? colors.like : colors.white} />
        </TouchableOpacity>
        <TouchableOpacity onPress={share} style={styles.actionBtn} accessibilityLabel="Share">
          <Ionicons name="paper-plane-outline" size={25} color={colors.white} />
        </TouchableOpacity>
        <View style={styles.flex} />
        {item.event_name ? (
          <TouchableOpacity disabled={!item.event_id} onPress={() => item.event_id && onOpenEvent(item.event_id)}>
            <LinearGradient colors={SUNSET} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.eventPill}>
              <Ionicons name="location" size={11} color={colors.white} />
              <Text style={styles.eventPillText} numberOfLines={1}>{item.event_name}</Text>
            </LinearGradient>
          </TouchableOpacity>
        ) : null}
      </View>

      {motos > 0 && (
        <Text style={styles.likedBy}>
          {motos} Moto{motos === 1 ? '' : 's'}{isLiked ? (motos === 1 ? ' · yours' : ' · including yours') : ''}
        </Text>
      )}
      {item.caption ? (
        <Text style={styles.caption}>
          <Text style={styles.captionUser}>{item.user_name} </Text>
          {item.caption}
        </Text>
      ) : null}
      <Text style={styles.time}>{timeAgo(item.created_at)}</Text>
    </View>
  )
})

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  flex: { flex: 1 },

  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 4 },
  wordmark: { fontFamily: SERIF, fontSize: 26, color: colors.white, letterSpacing: 0.3 },
  topIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute', top: 4, right: 2, minWidth: 16, height: 16, borderRadius: 8,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3,
  },
  badgeText: { fontSize: 9, fontWeight: '800', color: colors.white },

  storiesRow: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 14, gap: 12 },
  storyItem: { alignItems: 'center', gap: 6, width: 74 },
  storyFill: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' },
  storyInitials: { fontSize: 20, fontWeight: '700', color: colors.white },
  addBadge: {
    position: 'absolute', top: 50, right: 4, width: 22, height: 22, borderRadius: 11,
    borderWidth: 2, borderColor: colors.night, alignItems: 'center', justifyContent: 'center',
  },
  storyLabel: { fontSize: 11, color: colors.dustMid, textAlign: 'center' },

  card: {
    width: CARD_WIDTH, alignSelf: 'center', marginBottom: 16, borderRadius: RADIUS.card,
    overflow: 'hidden', backgroundColor: colors.nightMid,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, ...SHADOW,
  },
  postHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  postAvatarText: { fontSize: 12, fontWeight: '700', color: colors.white },
  postUser: { fontSize: 14, fontWeight: '700', color: colors.white },
  postMeta: { fontSize: 12, color: colors.stone, marginTop: 1 },
  bigHeart: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },

  actions: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingTop: 8 },
  actionBtn: { padding: 6 },
  eventPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '55%',
    borderRadius: RADIUS.pill, paddingHorizontal: 10, paddingVertical: 4, marginRight: 4,
  },
  eventPillText: { fontSize: 11, fontWeight: '700', color: colors.white },
  likedBy: { fontSize: 13, fontWeight: '700', color: colors.white, paddingHorizontal: 14, marginTop: 4 },
  caption: { fontSize: 14, color: colors.dust, paddingHorizontal: 14, marginTop: 4, lineHeight: 19 },
  captionUser: { fontWeight: '700', color: colors.white },
  time: { fontSize: 11, color: colors.stone, paddingHorizontal: 14, marginTop: 6, marginBottom: 14 },

  loadingWrap: { paddingVertical: 40, alignItems: 'center' },
  emptyWrap: { alignItems: 'center', paddingTop: 80, gap: 12 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: colors.white },
  emptySub: { fontSize: 14, color: colors.stone },
})
