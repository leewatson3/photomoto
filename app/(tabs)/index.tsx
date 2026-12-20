import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useFocusEffect, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { memo, useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Glass from '../../src/components/Glass'
import IridescentStar from '../../src/components/IridescentStar'
import PhotoImage, { prefetchPhotos } from '../../src/components/PhotoImage'
import { supabase } from '../../src/lib/supabase'
import { timeAgo } from '../../src/lib/time'
import colors from '../../src/theme/colors'
import { AVATAR_TONES, RADIUS, SERIF, SHADOW, TAB_BAR_SPACE } from '../../src/theme/tokens'

const CARD_WIDTH = Dimensions.get('window').width - 32
// Cards take the photo's own shape, kept between 3:4 portrait and 1.6:1
// landscape so a photo is never squashed and only trimmed at the extremes.
const MIN_ASPECT = 0.75
const MAX_ASPECT = 1.6
const DEFAULT_ASPECT = 0.8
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
  { id: '1', label: 'Top shotis', icon: 'trophy-outline' },
  { id: '2', label: 'Opening', icon: 'musical-notes-outline' },
  { id: '3', label: 'Crowd', icon: 'people-outline' },
  { id: '4', label: 'Sunset', icon: 'sunny-outline' },
  { id: '5', label: 'Food', icon: 'fast-food-outline' },
  { id: '6', label: 'VIP', icon: 'star-outline' },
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

  const toggleLike = useCallback((id: string) => {
    setLiked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // Built once and passed as an element: an inline component function here
  // would remount the whole row on every render.
  const header = (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storiesRow}>
        {HIGHLIGHTS.map((h, i) => (
          <TouchableOpacity key={h.id} style={styles.storyItem} onPress={() => router.push('/(tabs)/highlights')}>
            <View style={[styles.storyTile, { backgroundColor: AVATAR_TONES[i % AVATAR_TONES.length] }]}>
              <Ionicons name={h.icon} size={24} color={colors.white} />
            </View>
            <Text style={styles.storyLabel} numberOfLines={1}>{h.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <Text style={styles.sectionTitle}>
        Latest <Text style={styles.sectionTitleMuted}>shotis</Text>
      </Text>
    </View>
  )

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
        <IridescentStar size={22} />
        <Text style={styles.wordmark}>PhotoMoto</Text>
        <View style={styles.flex} />
        <TouchableOpacity onPress={() => router.push('/my-tickets')} accessibilityLabel="My tickets">
          <Glass style={styles.roundBtn} tint={colors.glassLight}>
            <Ionicons name="ticket-outline" size={19} color={colors.white} />
          </Glass>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.push('/(tabs)/profile')} accessibilityLabel="Profile">
          <View style={styles.meAvatar}>
            <Text style={styles.meAvatarText}>{myInitials}</Text>
          </View>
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
            onToggleLike={toggleLike}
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
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.white} />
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
              <ActivityIndicator size={loading ? 'large' : 'small'} color={colors.white} />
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
  onToggleLike,
}: {
  item: Photo
  avatarColor: string
  isLiked: boolean
  onToggleLike: (id: string) => void
}) {
  const [aspect, setAspect] = useState(DEFAULT_ASPECT)
  const onAspect = useCallback((a: number) => {
    setAspect(Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, a)))
  }, [])

  return (
    <View style={[styles.card, { height: CARD_WIDTH / aspect }]}>
      <PhotoImage
        uri={item.image_url}
        recyclingKey={item.id}
        style={StyleSheet.absoluteFill}
        iconSize={56}
        onAspect={onAspect}
      />

      <LinearGradient
        colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0.85)']}
        locations={[0.45, 0.65, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      {/* Who posted it */}
      <Glass style={styles.authorPill}>
        <View style={[styles.authorAvatar, { backgroundColor: avatarColor }]}>
          <Text style={styles.authorAvatarText}>{item.initials}</Text>
        </View>
        <View>
          <Text style={styles.authorName} numberOfLines={1}>{item.user_name}</Text>
          <Text style={styles.authorMeta}>{timeAgo(item.created_at)}</Text>
        </View>
      </Glass>

      {/* Caption, event and like */}
      <View style={styles.cardBottom}>
        <View style={styles.flex}>
          {item.caption ? (
            <Text style={styles.cardTitle} numberOfLines={2}>{item.caption.toUpperCase()}</Text>
          ) : null}
          <View style={styles.eventPill}>
            <Ionicons name="location-outline" size={12} color={colors.white} />
            <Text style={styles.eventPillText} numberOfLines={1}>{item.event_name}</Text>
          </View>
        </View>
        <TouchableOpacity onPress={() => onToggleLike(item.id)} accessibilityLabel={isLiked ? 'Unlike' : 'Like'}>
          <Glass style={styles.likeBtn}>
            <Ionicons name={isLiked ? 'heart' : 'heart-outline'} size={22} color={isLiked ? '#FF4D6D' : colors.white} />
          </Glass>
        </TouchableOpacity>
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  flex: { flex: 1 },

  topBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 8 },
  wordmark: { fontFamily: SERIF, fontSize: 24, color: colors.white, letterSpacing: 0.3 },
  roundBtn: { width: 40, height: 40, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  meAvatar: {
    width: 40, height: 40, borderRadius: 13, backgroundColor: colors.nightLight,
    borderWidth: 1, borderColor: colors.glassBorder, alignItems: 'center', justifyContent: 'center',
  },
  meAvatarText: { fontSize: 13, fontWeight: '700', color: colors.white },

  storiesRow: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6, gap: 14 },
  storyItem: { alignItems: 'center', gap: 6, width: 66 },
  storyTile: {
    width: 62, height: 62, borderRadius: RADIUS.tile, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.glassBorder,
  },
  storyLabel: { fontSize: 11, color: colors.dustMid, textAlign: 'center' },

  sectionTitle: { fontSize: 22, fontWeight: '700', color: colors.white, paddingHorizontal: 16, marginTop: 18, marginBottom: 12 },
  sectionTitleMuted: { color: colors.stone, fontWeight: '400' },

  card: {
    width: CARD_WIDTH, alignSelf: 'center', marginBottom: 18, borderRadius: RADIUS.card,
    overflow: 'hidden', backgroundColor: colors.nightMid, ...SHADOW,
  },
  authorPill: {
    position: 'absolute', top: 12, left: 12, maxWidth: '75%',
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 6, paddingLeft: 6, paddingRight: 14, borderRadius: RADIUS.pill,
  },
  authorAvatar: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  authorAvatarText: { fontSize: 11, fontWeight: '700', color: colors.white },
  authorName: { fontSize: 13, fontWeight: '600', color: colors.white },
  authorMeta: { fontSize: 11, color: 'rgba(255,255,255,0.7)' },

  cardBottom: {
    position: 'absolute', left: 16, right: 14, bottom: 16,
    flexDirection: 'row', alignItems: 'flex-end', gap: 12,
  },
  cardTitle: { fontSize: 20, fontWeight: '800', color: colors.white, letterSpacing: 0.4, marginBottom: 8 },
  eventPill: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%',
    backgroundColor: colors.accent, borderRadius: RADIUS.pill, paddingHorizontal: 10, paddingVertical: 4,
  },
  eventPillText: { fontSize: 12, fontWeight: '600', color: colors.white },
  likeBtn: { width: 46, height: 46, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },

  loadingWrap: { paddingVertical: 40, alignItems: 'center' },
  emptyWrap: { alignItems: 'center', paddingTop: 80, gap: 12 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: colors.white },
  emptySub: { fontSize: 14, color: colors.stone },
})
