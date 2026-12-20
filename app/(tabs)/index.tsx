import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useFocusEffect, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { memo, useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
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
import { supabase } from '../../src/lib/supabase'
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
const PHOTO_COLUMNS = 'id, user_name, initials, caption, event_name, image_url, created_at'

type Photo = {
  id: string
  user_name: string
  initials: string
  caption: string | null
  event_name: string
  image_url: string | null
  created_at: string
}

const HIGHLIGHTS: { id: string; label: string; icon: ComponentProps<typeof Ionicons>['name'] }[] = [
  { id: '1', label: 'Top shotis', icon: 'trophy' },
  { id: '2', label: 'Opening', icon: 'musical-notes' },
  { id: '3', label: 'Crowd', icon: 'people' },
  { id: '4', label: 'Sunset', icon: 'sunny' },
  { id: '5', label: 'Food', icon: 'fast-food' },
  { id: '6', label: 'VIP', icon: 'star' },
]

function initialsOf(name: string): string {
  return name.split(' ').filter(Boolean).map((n) => n[0]).join('').toUpperCase().slice(0, 2) || '?'
}

export default function FeedScreen() {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [liked, setLiked] = useState<Set<string>>(new Set())
  const [myInitials, setMyInitials] = useState('?')
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const fetching = useRef(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const name = session?.user?.user_metadata?.full_name
      if (name) setMyInitials(initialsOf(name))
    })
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
    }
    setLoading(false)
  }, [])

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
    }
  }

  // Refresh when the tab gains focus, e.g. after posting from the camera.
  useFocusEffect(useCallback(() => { fetchFirstPage() }, [fetchFirstPage]))

  async function pullToRefresh() {
    setRefreshing(true)
    await fetchFirstPage()
    setRefreshing(false)
  }

  const setLike = useCallback((id: string, value: boolean) => {
    setLiked((prev) => {
      if (prev.has(id) === value) return prev
      const next = new Set(prev)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  // Built once and passed as an element: an inline component function here
  // would remount the whole row on every render.
  const header = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storiesRow}>
      <TouchableOpacity style={styles.storyItem} onPress={() => router.push('/(tabs)/camera')}>
        <GradientRing size={70} seen>
          <View style={[styles.storyFill, { backgroundColor: colors.nightMid }]}>
            <Text style={styles.storyInitials}>{myInitials}</Text>
          </View>
        </GradientRing>
        <LinearGradient colors={SUNSET} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={styles.addBadge}>
          <Ionicons name="add" size={14} color={colors.white} />
        </LinearGradient>
        <Text style={styles.storyLabel} numberOfLines={1}>Your shot</Text>
      </TouchableOpacity>

      {HIGHLIGHTS.map((h, i) => (
        <TouchableOpacity key={h.id} style={styles.storyItem} onPress={() => router.push('/(tabs)/highlights')}>
          <GradientRing size={70}>
            <View style={[styles.storyFill, { backgroundColor: AVATAR_TONES[i % AVATAR_TONES.length] }]}>
              <Ionicons name={h.icon} size={24} color={colors.white} />
            </View>
          </GradientRing>
          <Text style={styles.storyLabel} numberOfLines={1}>{h.label}</Text>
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
        <TouchableOpacity onPress={() => router.push('/(tabs)/johnte')} style={styles.topIcon} accessibilityLabel="Chat with Johnte">
          <Ionicons name="chatbubble-ellipses-outline" size={24} color={colors.white} />
        </TouchableOpacity>
      </View>

      <FlatList
        data={photos}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE + insets.bottom }}
        renderItem={({ item, index }) => (
          <PostCard
            item={item}
            avatarColor={AVATAR_TONES[index % AVATAR_TONES.length]}
            isLiked={liked.has(item.id)}
            onSetLike={setLike}
          />
        )}
        extraData={liked}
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
              <Text style={styles.emptySub}>Be the first to shoot at this event!</Text>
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
  onSetLike,
}: {
  item: Photo
  avatarColor: string
  isLiked: boolean
  onSetLike: (id: string, value: boolean) => void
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
      `${item.user_name} at ${item.event_name}, on PhotoMoto`,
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
        <View style={styles.flex}>
          <Text style={styles.postUser} numberOfLines={1}>{item.user_name}</Text>
          <Text style={styles.postMeta} numberOfLines={1}>{item.event_name}</Text>
        </View>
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
        <LinearGradient colors={SUNSET} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.eventPill}>
          <Ionicons name="location" size={11} color={colors.white} />
          <Text style={styles.eventPillText} numberOfLines={1}>{item.event_name}</Text>
        </LinearGradient>
      </View>

      {isLiked && <Text style={styles.likedBy}>Liked by you</Text>}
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
