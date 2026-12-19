import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { memo, useCallback, useRef, useState, type ComponentProps } from 'react'
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet, Text,
  TouchableOpacity,
  View
} from 'react-native'
import PhotoImage, { prefetchPhotos } from '../../src/components/PhotoImage'
import { supabase } from '../../src/lib/supabase'
import { timeAgo } from '../../src/lib/time'
import colors from '../../src/theme/colors'

const SCREEN_WIDTH = Dimensions.get('window').width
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

const AVATAR_COLORS = ['#D85A30', '#1D9E75', '#534AB7', '#BA7517', '#993C1D']

const HIGHLIGHTS: { id: string; label: string; color: string; icon: ComponentProps<typeof Ionicons>['name'] }[] = [
  { id: '1', label: 'Top shotis', color: '#D85A30', icon: 'trophy-outline' },
  { id: '2', label: 'Opening', color: '#1D9E75', icon: 'musical-notes-outline' },
  { id: '3', label: 'Crowd', color: '#534AB7', icon: 'people-outline' },
  { id: '4', label: 'Sunset', color: '#BA7517', icon: 'sunny-outline' },
  { id: '5', label: 'Food', color: '#993C1D', icon: 'fast-food-outline' },
  { id: '6', label: 'VIP', color: '#0F6E56', icon: 'star-outline' },
]

export default function FeedScreen() {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)
  const [liked, setLiked] = useState<Set<string>>(new Set())
  const router = useRouter()
  const fetching = useRef(false)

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
    setLiked(prev => {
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
      {/* Stories / Highlights row */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.storiesRow}
      >
        {HIGHLIGHTS.map((h) => (
          <TouchableOpacity
            key={h.id}
            style={styles.storyItem}
            onPress={() => router.push('/(tabs)/highlights')}
          >
            <View style={[styles.storyRing, { borderColor: h.color }]}>
              <View style={[styles.storyCircle, { backgroundColor: h.color }]}>
                <Ionicons name={h.icon} size={24} color={colors.white} />
              </View>
            </View>
            <Text style={styles.storyLabel} numberOfLines={1}>{h.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={styles.sectionDivider} />
    </View>
  )

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      <FlatList
        data={photos}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        renderItem={({ item, index }) => (
          <PostItem
            item={item}
            avatarColor={AVATAR_COLORS[index % AVATAR_COLORS.length]}
            isLiked={liked.has(item.id)}
            onToggleLike={toggleLike}
          />
        )}
        extraData={liked}
        // Full-width photos: render a few rows up front, keep a small window.
        initialNumToRender={3}
        maxToRenderPerBatch={4}
        windowSize={7}
        removeClippedSubviews
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.orange} />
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
              <ActivityIndicator size={loading ? 'large' : 'small'} color={colors.orange} />
            </View>
          ) : undefined
        }
      />
    </View>
  )
}

// Memoised so liking one post re-renders only that post.
const PostItem = memo(function PostItem({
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
  const posted = timeAgo(item.created_at)
  return (
    <View style={styles.post}>

      {/* Post header */}
      <View style={styles.postHeader}>
        <View style={[styles.postAvatar, { backgroundColor: avatarColor }]}>
          <Text style={styles.postAvatarText}>{item.initials}</Text>
        </View>
        <View style={styles.postHeaderInfo}>
          <Text style={styles.postUserName}>{item.user_name}</Text>
          <Text style={styles.postMeta}>{item.event_name} · {posted}</Text>
        </View>
        <TouchableOpacity style={styles.postMoreBtn}>
          <Ionicons name="ellipsis-horizontal" size={18} color={colors.stone} />
        </TouchableOpacity>
      </View>

      {/* Photo */}
      <PhotoImage uri={item.image_url} recyclingKey={item.id} style={styles.postImage} iconSize={64} />

      {/* Action row */}
      <View style={styles.postActions}>
        <View style={styles.postActionsLeft}>
          <TouchableOpacity
            style={styles.postActionBtn}
            onPress={() => onToggleLike(item.id)}
          >
            <Ionicons
              name={isLiked ? 'heart' : 'heart-outline'}
              size={26}
              color={isLiked ? '#FF3B30' : colors.white}
            />
          </TouchableOpacity>
          <TouchableOpacity style={styles.postActionBtn}>
            <Ionicons name="chatbubble-outline" size={24} color={colors.white} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.postActionBtn}>
            <Ionicons name="paper-plane-outline" size={24} color={colors.white} />
          </TouchableOpacity>
        </View>
        <TouchableOpacity>
          <Ionicons name="bookmark-outline" size={24} color={colors.white} />
        </TouchableOpacity>
      </View>

      {/* Likes */}
      <View style={styles.postLikes}>
        <Text style={styles.postLikesText}>
          {isLiked ? '1 like' : 'Be the first to like'}
        </Text>
      </View>

      {/* Caption */}
      {item.caption ? (
        <View style={styles.postCaption}>
          <Text style={styles.postCaptionUser}>{item.user_name} </Text>
          <Text style={styles.postCaptionText}>{item.caption}</Text>
        </View>
      ) : null}

      {/* Time */}
      <Text style={styles.postTime}>{posted}</Text>

    </View>
  )
})

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.night,
  },
  storiesRow: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 14,
  },
  storyItem: {
    alignItems: 'center',
    gap: 5,
    width: 68,
  },
  storyRing: {
    width: 66,
    height: 66,
    borderRadius: 99,
    borderWidth: 2.5,
    padding: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyCircle: {
    width: 54,
    height: 54,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyLabel: {
    fontSize: 11,
    color: colors.white,
    textAlign: 'center',
    fontWeight: '500',
  },
  sectionDivider: {
    height: 0.5,
    backgroundColor: colors.nightLight,
  },
  post: {
    marginBottom: 4,
  },
  postHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  postAvatar: {
    width: 36,
    height: 36,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  postAvatarText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.white,
  },
  postHeaderInfo: {
    flex: 1,
  },
  postUserName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.white,
  },
  postMeta: {
    fontSize: 11,
    color: colors.stone,
    marginTop: 1,
  },
  postMoreBtn: {
    padding: 4,
  },
  postImage: {
    width: SCREEN_WIDTH,
    height: SCREEN_WIDTH,
  },
  postActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  postActionsLeft: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
  },
  postActionBtn: {
    padding: 2,
  },
  postLikes: {
    paddingHorizontal: 14,
    marginBottom: 4,
  },
  postLikesText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.white,
  },
  postCaption: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 14,
    marginBottom: 4,
  },
  postCaptionUser: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.white,
  },
  postCaptionText: {
    fontSize: 13,
    color: colors.dust,
    flex: 1,
  },
  postTime: {
    fontSize: 11,
    color: colors.stone,
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
  loadingWrap: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  emptyWrap: {
    alignItems: 'center',
    paddingTop: 80,
    gap: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.white,
  },
  emptySub: {
    fontSize: 14,
    color: colors.stone,
  },
})