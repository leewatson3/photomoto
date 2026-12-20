import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
    ActivityIndicator,
    Animated,
    Dimensions,
    ScrollView,
    Share,
    StyleSheet, Text,
    TouchableOpacity,
    View
} from 'react-native'
import PhotoImage, { prefetchPhotos } from '../components/PhotoImage'
import { loadBlockedIds } from '../lib/profiles'
import { supabase } from '../lib/supabase'
import { formatClock } from '../lib/time'
import colors from '../theme/colors'
import { AVATAR_TONES } from '../theme/tokens'

const SCREEN_WIDTH = Dimensions.get('window').width

type Photo = {
  id: string
  user_name: string
  initials: string
  caption: string | null
  event_name: string
  image_url: string | null
  created_at: string
  user_id: string | null
  event_id: string | null
  motos: number
}

const WINDOWS = [
  { days: 7, label: 'This week' },
  { days: 30, label: 'This month' },
  { days: 365, label: 'This year' },
] as const

const AVATAR_COLORS = AVATAR_TONES
const RANK_COLORS = ['#D4AF37', '#A8A9AD', '#CD7F32', '#5F5E5A', '#5F5E5A', '#5F5E5A']
const RANK_LABELS = ['1st', '2nd', '3rd', '4th', '5th', '6th']

type ViewMode = 'reel' | 'grid'

export default function HighlightsScreen() {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [loading, setLoading] = useState(true)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [viewMode, setViewMode] = useState<ViewMode>('reel')
  const [paused, setPaused] = useState(false)
  const [days, setDays] = useState<number>(30)
  const [progressAnim] = useState(() => new Animated.Value(0))
  const progressRef = useRef<Animated.CompositeAnimation | null>(null)
  const router = useRouter()
  const SLIDE_DURATION = 4000

  // Ranked by Motos; refreshed when the tab opens so new votes show up.
  const fetchPhotos = useCallback(async () => {
    const [{ data, error }, blocked] = await Promise.all([
      supabase.rpc('top_photos', { p_limit: 12, p_days: days }),
      loadBlockedIds(),
    ])
    if (error) console.log('top_photos_failed', error.message)
    const list = ((data ?? []) as Photo[]).filter((p) => !(p.user_id && blocked.has(p.user_id)))
    setPhotos(list)
    setCurrentIndex(0)
    prefetchPhotos(list.slice(0, 2).map((p) => p.image_url))
    setLoading(false)
  }, [days])

  useFocusEffect(useCallback(() => { fetchPhotos() }, [fetchPhotos]))

  // Each slide runs its bar, then moves on (looping at the end).
  useEffect(() => {
    if (photos.length === 0 || viewMode !== 'reel' || paused) return
    progressAnim.setValue(0)
    // Native driver: the bar animates on the UI thread, not via JS layout every frame.
    const anim = Animated.timing(progressAnim, {
      toValue: 1,
      duration: SLIDE_DURATION,
      useNativeDriver: true,
    })
    progressRef.current = anim
    anim.start(({ finished }) => {
      if (finished) setCurrentIndex((i) => (i + 1) % photos.length)
    })
    return () => anim.stop()
  }, [currentIndex, photos, viewMode, paused, progressAnim])

  // Download the next photo while this one is showing.
  useEffect(() => {
    prefetchPhotos([photos[currentIndex + 1]?.image_url])
  }, [currentIndex, photos])

  function nextSlide() {
    setCurrentIndex((i) => (i + 1) % Math.max(1, photos.length))
  }

  function share(photo: Photo) {
    const text = [
      photo.caption ? `“${photo.caption}”` : null,
      `A top shoti by ${photo.user_name}${photo.event_name ? ` at ${photo.event_name}` : ''}, on PhotoMoto`,
      photo.image_url,
    ].filter(Boolean).join('\n')
    Share.share({ message: text }).catch(() => {})
  }

  const windowLabel = WINDOWS.find((w) => w.days === days)?.label ?? 'Recent'
  const windowPicker = (
    <View style={styles.windowRow}>
      {WINDOWS.map((w) => (
        <TouchableOpacity key={w.days} onPress={() => { setLoading(true); setDays(w.days) }}
          style={[styles.windowChip, days === w.days && styles.windowChipOn]}>
          <Text style={[styles.windowChipText, days === w.days && styles.windowChipTextOn]}>{w.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  )

  function prevSlide() {
    if (currentIndex > 0) {
      setCurrentIndex(i => i - 1)
    }
  }

  function togglePause() {
    if (paused) {
      setPaused(false)
    } else {
      if (progressRef.current) progressRef.current.stop()
      setPaused(true)
    }
  }

  if (loading) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={styles.loadingText}>Loading top shotis...</Text>
      </View>
    )
  }

  if (photos.length === 0) {
    return (
      <View style={styles.emptyWrap}>
        <Ionicons name="images-outline" size={56} color={colors.nightLight} />
        <Text style={styles.emptyTitle}>No shotis {windowLabel.toLowerCase()}</Text>
        <Text style={styles.emptySub}>Post from an event, or give shotis a Moto in Review.</Text>
        {windowPicker}
      </View>
    )
  }

  // ── GRID VIEW ─────────────────────────────────────────────
  if (viewMode === 'grid') {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <View>
            <Text style={styles.headerTitle}>Top shotis</Text>
            <Text style={styles.headerSub}>{windowLabel} · ranked by Motos</Text>
          </View>
          <TouchableOpacity
            style={styles.viewToggle}
            onPress={() => setViewMode('reel')}
          >
            <Ionicons name="play" size={12} color={colors.white} />
            <Text style={styles.viewToggleText}>Reel</Text>
          </TouchableOpacity>
        </View>

        {windowPicker}
        <ScrollView contentContainerStyle={styles.grid}>
          {photos.map((photo, i) => (
            <TouchableOpacity
              key={photo.id}
              style={styles.gridItem}
              onPress={() => {
                setCurrentIndex(i)
                setViewMode('reel')
              }}
            >
              <PhotoImage
                uri={photo.image_url}
                recyclingKey={photo.id}
                style={styles.gridPhoto}
                iconSize={32}
                backgroundColor={AVATAR_COLORS[i % AVATAR_COLORS.length]}
              />
              <View style={[styles.gridRank, { backgroundColor: RANK_COLORS[i] ?? RANK_COLORS[3] }]}>
                <Text style={styles.gridRankText}>{RANK_LABELS[i] ?? `${i + 1}`}</Text>
              </View>
              <View style={styles.gridVotes}>
                <Ionicons name="flame" size={10} color={colors.accent} />
                <Text style={styles.gridVotesText}>{photo.motos}</Text>
              </View>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    )
  }

  // ── REEL VIEW ─────────────────────────────────────────────
  const current = photos[currentIndex]
  const avatarColor = AVATAR_COLORS[currentIndex % AVATAR_COLORS.length]
  const rankColor = RANK_COLORS[currentIndex] ?? RANK_COLORS[3]
  const rankLabel = RANK_LABELS[currentIndex] ?? `${currentIndex + 1}`
  const votes = current.motos
  // Share of the top shoti's Motos, so #1 fills the bar.
  const votePct = photos[0].motos > 0 ? Math.round((votes / photos[0].motos) * 100) : 0

  return (
    <View style={styles.container}>

      {/* Fullscreen background */}
      <PhotoImage
        uri={current.image_url}
        recyclingKey={current.id}
        style={styles.reelBg}
        iconSize={96}
        backgroundColor={avatarColor}
      />

      {/* Dark overlay */}
      <View style={styles.reelOverlay} />

      {/* Top HUD */}
      <View style={styles.reelTop}>

        {/* Progress dots */}
        <View style={styles.progressDots}>
          {photos.map((_, i) => (
            <View key={i} style={styles.progressDotWrap}>
              {i < currentIndex ? (
                <View style={[styles.progressDot, styles.progressDotDone]} />
              ) : i === currentIndex ? (
                <View style={styles.progressDot}>
                  <Animated.View style={[
                    styles.progressDotFill,
                    { transform: [{ scaleX: progressAnim }] },
                  ]} />
                </View>
              ) : (
                <View style={[styles.progressDot, styles.progressDotEmpty]} />
              )}
            </View>
          ))}
        </View>

        {/* Header row */}
        <View style={styles.reelHeader}>
          <View style={styles.reelEventPill}>
            <Ionicons name="star" size={11} color={colors.white} />
            <Text style={styles.reelEventPillText} numberOfLines={1}>
              Top shotis · {current.event_name || windowLabel}
            </Text>
          </View>
          <View style={styles.reelActions}>
            <TouchableOpacity style={styles.reelIconBtn} onPress={togglePause}>
              <Ionicons name={paused ? 'play' : 'pause'} size={15} color={colors.white} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.reelIconBtn} onPress={() => setViewMode('grid')}>
              <Ionicons name="grid-outline" size={15} color={colors.white} />
            </TouchableOpacity>
          </View>
        </View>

      </View>

      {/* Tap zones */}
      <View style={styles.tapZones}>
        <TouchableOpacity style={styles.tapLeft} onPress={prevSlide} />
        <TouchableOpacity style={styles.tapRight} onPress={nextSlide} />
      </View>

      {/* Rank badge */}
      <View style={[styles.rankBadge, { backgroundColor: rankColor }]}>
        <Text style={styles.rankBadgeText}>{rankLabel}</Text>
      </View>

      {/* Bottom info */}
      <View style={styles.reelBottom}>

        {/* Vote bar */}
        <View style={styles.voteBarWrap}>
          <View style={styles.voteBarTop}>
            <View style={styles.voteBarLeft}>
              <Ionicons name="flame" size={15} color={colors.accent} />
              <Text style={styles.voteCount}>{votes.toLocaleString()}</Text>
              <Text style={styles.voteLabel}> Moto{votes === 1 ? '' : 's'}</Text>
            </View>
            <Text style={styles.votePct}>{votePct}%</Text>
          </View>
          <View style={styles.voteTrack}>
            <View style={[styles.voteFill, { width: `${votePct}%` }]} />
          </View>
        </View>

        {/* Shooter */}
        <View style={styles.shooterRow}>
          <View style={[styles.shooterAvatar, { backgroundColor: avatarColor }]}>
            <Text style={styles.shooterAvatarText}>{current.initials}</Text>
          </View>
          <View>
            <Text style={styles.shooterName}>{current.user_name}</Text>
            <Text style={styles.shooterMeta}>
              Shot {currentIndex + 1} of {photos.length} · {formatClock(current.created_at)}
            </Text>
          </View>
        </View>

        {current.caption ? (
          <Text style={styles.reelCaption}>{current.caption}</Text>
        ) : null}

        {/* CTA buttons */}
        <View style={styles.ctaRow}>
          {current.event_id ? (
            <TouchableOpacity style={styles.ctaSave}
              onPress={() => router.push({ pathname: '/event/[id]', params: { id: current.event_id! } })}>
              <Ionicons name="calendar-outline" size={16} color={colors.nightMid} />
              <Text style={styles.ctaSaveText}>See the event</Text>
            </TouchableOpacity>
          ) : current.user_id ? (
            <TouchableOpacity style={styles.ctaSave}
              onPress={() => router.push({ pathname: '/user/[id]', params: { id: current.user_id! } })}>
              <Ionicons name="person-outline" size={16} color={colors.nightMid} />
              <Text style={styles.ctaSaveText}>See their shotis</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.ctaShare} onPress={() => share(current)}>
            <Ionicons name="share-outline" size={16} color={colors.white} />
            <Text style={styles.ctaShareText}>Share</Text>
          </TouchableOpacity>
        </View>

      </View>

    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.night,
  },
  loadingWrap: {
    flex: 1,
    backgroundColor: colors.night,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: colors.stone,
  },
  emptyWrap: {
    flex: 1,
    backgroundColor: colors.night,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
    gap: 12,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: colors.white,
  },
  emptySub: {
    fontSize: 14,
    color: colors.stone,
    textAlign: 'center',
    lineHeight: 22,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 56,
    paddingBottom: 14,
    backgroundColor: colors.nightMid,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.nightLight,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: colors.white,
  },
  headerSub: {
    fontSize: 12,
    color: colors.stone,
    marginTop: 2,
  },
  viewToggle: {
    backgroundColor: colors.accent,
    borderRadius: 99,
    paddingHorizontal: 14,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  windowRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  windowChip: {
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99,
    borderWidth: 1, borderColor: colors.nightLight,
  },
  windowChipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  windowChipText: { fontSize: 12, color: colors.stone, fontWeight: '600' },
  windowChipTextOn: { color: colors.white },
  viewToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.white,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 2,
    gap: 2,
  },
  gridItem: {
    width: (SCREEN_WIDTH - 8) / 3,
    position: 'relative',
  },
  gridPhoto: {
    width: '100%',
    aspectRatio: 1,
  },
  gridRank: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 28,
    height: 28,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridRankText: {
    fontSize: 9,
    fontWeight: 'bold',
    color: colors.white,
  },
  gridVotes: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 99,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  gridVotesText: {
    fontSize: 9,
    color: colors.white,
    fontWeight: '600',
  },
  reelBg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  reelOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  reelTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: 56,
    paddingHorizontal: 14,
    zIndex: 10,
  },
  progressDots: {
    flexDirection: 'row',
    gap: 3,
    marginBottom: 10,
  },
  progressDotWrap: {
    flex: 1,
  },
  progressDot: {
    height: 2.5,
    backgroundColor: 'rgba(255,255,255,0.3)',
    borderRadius: 99,
    overflow: 'hidden',
  },
  progressDotDone: {
    backgroundColor: colors.white,
  },
  progressDotEmpty: {
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  progressDotFill: {
    height: '100%',
    width: '100%',
    backgroundColor: colors.white,
    borderRadius: 99,
    // Grow from the left edge as scaleX goes 0 → 1.
    transformOrigin: 'left',
  },
  reelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  reelEventPill: {
    backgroundColor: 'rgba(232,64,123,0.85)',
    borderRadius: 99,
    paddingHorizontal: 12,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  reelEventPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.white,
  },
  reelActions: {
    flexDirection: 'row',
    gap: 8,
  },
  reelIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 99,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tapZones: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    zIndex: 5,
  },
  tapLeft: {
    width: '40%',
    height: '100%',
  },
  tapRight: {
    width: '60%',
    height: '100%',
  },
  rankBadge: {
    position: 'absolute',
    top: 120,
    left: 18,
    width: 44,
    height: 44,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.4)',
  },
  rankBadgeText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.white,
  },
  reelBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 18,
    paddingBottom: 36,
    zIndex: 10,
    gap: 12,
  },
  voteBarWrap: {
    gap: 6,
  },
  voteBarTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  voteBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  voteCount: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
  },
  voteLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.7)',
  },
  votePct: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.accent,
  },
  voteTrack: {
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 99,
    overflow: 'hidden',
  },
  voteFill: {
    height: '100%',
    backgroundColor: colors.accent,
    borderRadius: 99,
  },
  shooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  shooterAvatar: {
    width: 36,
    height: 36,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  shooterAvatarText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.white,
  },
  shooterName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
  },
  shooterMeta: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.6)',
  },
  reelCaption: {
    fontSize: 14,
    color: colors.white,
    lineHeight: 20,
  },
  ctaRow: {
    flexDirection: 'row',
    gap: 10,
  },
  ctaSave: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  ctaSaveText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.nightMid,
  },
  ctaShare: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  ctaShareText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.white,
  },
})