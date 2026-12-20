import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useState, type ComponentProps, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import GradientRing from '../components/GradientRing'
import PhotoImage from '../components/PhotoImage'
import { unreadCount } from '../lib/dms'
import { JOHNTE_ENABLED } from '../lib/features'
import { initialsOf, loadProfile as loadPublicProfile } from '../lib/profiles'
import { logOut } from '../lib/push'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'
import { AURORA, SUNSET } from '../theme/tokens'

const GRID_GAP = 2
const TILE = (Dimensions.get('window').width - GRID_GAP * 2) / 3
const GRID_LIMIT = 60

type GridPhoto = { id: string; image_url: string | null }

type Profile = {
  name: string
  username: string | null
  avatarUrl: string | null
  bio: string | null
  city: string | null
  email: string
  photos: GridPhoto[]
  photoCount: number
  ticketCount: number
  motos: number
  unread: number
}

async function loadProfile(): Promise<Profile | null> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const [photos, count, tickets, motos, me, unread] = await Promise.all([
    supabase.from('photos').select('id, image_url').eq('user_id', user.id)
      .order('created_at', { ascending: false }).limit(GRID_LIMIT),
    supabase.from('photos').select('*', { count: 'exact', head: true }).eq('user_id', user.id),
    // Payments are readable only by their owner, so this is the user's own.
    supabase.from('payments').select('quantity').eq('status', 'paid'),
    supabase.rpc('my_moto_count'),
    loadPublicProfile(user.id),
    unreadCount(user.id),
  ])
  return {
    name: me?.display_name || user.user_metadata?.full_name || 'Photographer',
    username: me?.username ?? null,
    avatarUrl: me?.avatar_url ?? null,
    bio: me?.bio ?? null,
    city: me?.home_city ?? null,
    email: user.email ?? '',
    photos: (photos.data ?? []) as GridPhoto[],
    photoCount: count.count ?? 0,
    ticketCount: (tickets.data ?? []).reduce((n, p) => n + (p.quantity ?? 1), 0),
    motos: typeof motos.data === 'number' ? motos.data : 0,
    unread,
  }
}

export default function ProfileScreen() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const router = useRouter()

  // Reload on focus so a new post or ticket shows up straight away.
  useFocusEffect(useCallback(() => {
    let alive = true
    loadProfile().then((p) => {
      if (!alive) return
      setProfile(p)
      setLoading(false)
    })
    return () => { alive = false }
  }, []))

  function handleLogout() {
    Alert.alert('Log out', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: () => { logOut() } },
    ])
  }

  if (loading) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    )
  }

  const name = profile?.name ?? 'Photographer'

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Avatar and counts */}
      <View style={styles.headRow}>
        <GradientRing size={96} ring={3} gap={3}>
          <LinearGradient colors={AURORA} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.avatarFill}>
            {profile?.avatarUrl
              ? <PhotoImage uri={profile.avatarUrl} style={StyleSheet.absoluteFill} iconSize={24} />
              : <Text style={styles.avatarText}>{initialsOf(name)}</Text>}
          </LinearGradient>
        </GradientRing>
        <View style={styles.stats}>
          <Stat value={profile?.photoCount ?? 0} label="Shotis" />
          <Stat value={profile?.ticketCount ?? 0} label="Tickets" />
          <Stat value={profile?.motos ?? 0} label="Motos" />
        </View>
      </View>

      <Text style={styles.userName}>{name}</Text>
      <Text style={styles.userEmail}>
        {[profile?.username ? `@${profile.username}` : profile?.email, profile?.city].filter(Boolean).join(' · ')}
      </Text>
      {profile?.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

      <TouchableOpacity style={styles.editBtn} onPress={() => router.push('/settings/profile')}>
        <Text style={styles.editText}>{profile?.username ? 'Edit profile' : 'Finish your profile'}</Text>
      </TouchableOpacity>

      {/* Quick actions */}
      <View style={styles.actionRow}>
        <TouchableOpacity style={styles.flex} onPress={() => router.push('/my-tickets')}>
          <LinearGradient colors={SUNSET} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.primaryBtn}>
            <Ionicons name="ticket" size={16} color={colors.white} />
            <Text style={styles.primaryText}>My tickets</Text>
          </LinearGradient>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.flex, styles.secondaryBtn]} onPress={() => router.push('/(tabs)/sell')}>
          <Ionicons name="pricetags-outline" size={16} color={colors.white} />
          <Text style={styles.secondaryText}>Sell tickets</Text>
        </TouchableOpacity>
      </View>

      {/* Grid of the user's shotis */}
      <View style={styles.gridTabs}>
        <View style={styles.gridTabOn}>
          <Ionicons name="grid" size={20} color={colors.white} />
        </View>
      </View>
      {profile && profile.photos.length > 0 ? (
        <View style={styles.grid}>
          {profile.photos.map((p) => (
            <PhotoImage key={p.id} uri={p.image_url} recyclingKey={p.id} iconSize={24}
              style={styles.tile} />
          ))}
        </View>
      ) : (
        <View style={styles.gridEmpty}>
          <Ionicons name="camera-outline" size={40} color={colors.nightLight} />
          <Text style={styles.gridEmptyText}>Your shotis will show up here.</Text>
          <TouchableOpacity onPress={() => router.push('/(tabs)/camera')}>
            <Text style={styles.link}>Take your first one</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* More */}
      <View style={styles.menu}>
        <MenuItem icon="paper-plane-outline" tint={colors.accent} label="Messages"
          badge={profile?.unread ? <View style={styles.countBadge}><Text style={styles.countBadgeText}>{profile.unread}</Text></View> : null}
          onPress={() => router.push('/messages')} />
        <MenuItem icon="heart-outline" tint={colors.coral} label="Saved events"
          onPress={() => router.push({ pathname: '/(tabs)/explore', params: { show: 'saved' } })} />
        <MenuItem icon="star-outline" tint={colors.gold} label="Top shotis"
          onPress={() => router.push('/(tabs)/highlights')} />
        {JOHNTE_ENABLED && (
          <MenuItem icon="sparkles-outline" tint={colors.violet} label="Ask Johnte"
            badge={<View style={styles.aiBadge}><Text style={styles.aiBadgeText}>AI</Text></View>}
            onPress={() => router.push('/(tabs)/johnte')} />
        )}
        <MenuItem icon="settings-outline" tint={colors.sky} label="Settings" onPress={() => router.push('/settings')} />
        <MenuItem icon="log-out-outline" tint={colors.coral} label="Log out" onPress={handleLogout} last />
      </View>

      <Text style={styles.version}>PhotoMoto v1.0.0 · Made in Nairobi 🇰🇪</Text>
    </ScrollView>
  )
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statVal}>{value}</Text>
      <Text style={styles.statLbl}>{label}</Text>
    </View>
  )
}

function MenuItem({ icon, tint, label, badge, onPress, last }: {
  icon: ComponentProps<typeof Ionicons>['name']
  tint: string
  label: string
  badge?: ReactNode
  onPress?: () => void
  last?: boolean
}) {
  return (
    <TouchableOpacity style={[styles.menuItem, last && { borderBottomWidth: 0 }]} onPress={onPress}>
      <View style={[styles.menuIcon, { backgroundColor: tint + '26' }]}>
        <Ionicons name={icon} size={18} color={tint} />
      </View>
      <Text style={styles.menuLabel}>{label}</Text>
      {badge}
      <Ionicons name="chevron-forward" size={16} color={colors.stone} />
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  content: { paddingBottom: 40 },
  flex: { flex: 1 },
  loadingWrap: { flex: 1, backgroundColor: colors.night, justifyContent: 'center', alignItems: 'center' },

  headRow: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingTop: 16 },
  avatarFill: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 30, fontWeight: '800', color: colors.white },
  stats: { flex: 1, flexDirection: 'row', justifyContent: 'space-around' },
  stat: { alignItems: 'center' },
  statVal: { fontSize: 20, fontWeight: '800', color: colors.white },
  statLbl: { fontSize: 12, color: colors.stone, marginTop: 2 },

  userName: { fontSize: 16, fontWeight: '700', color: colors.white, paddingHorizontal: 16, marginTop: 12 },
  userEmail: { fontSize: 13, color: colors.stone, paddingHorizontal: 16, marginTop: 2 },

  actionRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginTop: 14 },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 12, paddingVertical: 10,
  },
  primaryText: { fontSize: 14, fontWeight: '700', color: colors.white },
  secondaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderRadius: 12, paddingVertical: 10, backgroundColor: colors.nightLight,
  },
  secondaryText: { fontSize: 14, fontWeight: '700', color: colors.white },

  gridTabs: {
    flexDirection: 'row', justifyContent: 'center', marginTop: 18,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.nightLight,
  },
  gridTabOn: { paddingVertical: 10, paddingHorizontal: 30, borderTopWidth: 1.5, borderTopColor: colors.white, marginTop: -1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP },
  gridEmpty: { alignItems: 'center', paddingVertical: 40, gap: 8 },
  gridEmptyText: { fontSize: 14, color: colors.stone },
  link: { fontSize: 14, fontWeight: '700', color: colors.accent },

  menu: {
    marginHorizontal: 16, marginTop: 24, backgroundColor: colors.nightMid, borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, overflow: 'hidden',
  },
  menuItem: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.nightLight,
  },
  menuIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  menuLabel: { flex: 1, fontSize: 15, color: colors.white },
  aiBadge: { backgroundColor: colors.violet, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
  aiBadgeText: { fontSize: 10, fontWeight: '800', color: colors.white },
  countBadge: { backgroundColor: colors.accent, borderRadius: 99, minWidth: 20, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center' },
  countBadgeText: { fontSize: 11, fontWeight: '800', color: colors.white },
  tile: { width: TILE, height: TILE },
  bio: { fontSize: 14, color: colors.dust, paddingHorizontal: 16, marginTop: 6, lineHeight: 20 },
  editBtn: {
    marginHorizontal: 16, marginTop: 12, borderRadius: 12, paddingVertical: 9, alignItems: 'center',
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  editText: { fontSize: 14, fontWeight: '700', color: colors.white },
  version: { fontSize: 12, color: colors.stone, textAlign: 'center', marginTop: 24 },
})
