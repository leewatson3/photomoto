import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useState } from 'react'
import { ActivityIndicator, Alert, Dimensions, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Avatar from '../components/Avatar'
import PhotoImage from '../components/PhotoImage'
import ScreenHeader, { HeaderButton } from '../components/ScreenHeader'
import { showSheet } from '../components/Sheet'
import { categoryInfo } from '../lib/events'
import {
  blockUser,
  loadBlockedIds,
  loadProfile,
  myUserId,
  promptReport,
  startDm,
  unblockUser,
  type Profile,
} from '../lib/profiles'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

const GAP = 2
const TILE = (Dimensions.get('window').width - GAP * 2) / 3

// Someone else's profile: who they are, their shotis, message / block / report.
export default function UserScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined)
  const [me, setMe] = useState<string | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [photos, setPhotos] = useState<{ id: string; image_url: string | null }[]>([])
  const [opening, setOpening] = useState(false)

  const load = useCallback(async () => {
    const [p, uid, blockedIds, pics] = await Promise.all([
      loadProfile(id),
      myUserId(),
      loadBlockedIds(),
      supabase.from('photos').select('id, image_url').eq('user_id', id)
        .order('created_at', { ascending: false }).limit(30),
    ])
    setProfile(p)
    setMe(uid)
    setBlocked(blockedIds.has(id))
    setPhotos(pics.data ?? [])
  }, [id])

  useFocusEffect(useCallback(() => { load() }, [load]))

  if (profile === undefined) {
    return <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" /></View>
  }

  const name = profile?.display_name || 'PhotoMoto user'
  const isMe = me === id

  async function message() {
    setOpening(true)
    const thread = await startDm(id)
    setOpening(false)
    if (thread) router.push({ pathname: '/messages/[threadId]', params: { threadId: thread } })
  }

  function menu() {
    showSheet({
      title: name,
      options: [
        blocked
          ? { label: `Unblock ${name}`, icon: 'lock-open-outline', onPress: async () => { if (await unblockUser(id)) setBlocked(false) } }
          : {
            label: `Block ${name}`, icon: 'ban-outline', destructive: true,
            onPress: () => Alert.alert(`Block ${name}?`, 'They won’t be able to message you, and you won’t see their messages in event chats.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Block', style: 'destructive', onPress: async () => { if (await blockUser(id)) setBlocked(true) } },
            ]),
          },
        {
          label: 'Report', icon: 'flag-outline', destructive: true,
          onPress: () => promptReport({ kind: 'user', userId: id, targetId: null, name, onBlocked: () => setBlocked(true) }),
        },
      ],
    })
  }

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader
        title={profile?.username ? `@${profile.username}` : name}
        right={!isMe && profile ? <HeaderButton icon="ellipsis-vertical" label="More" onPress={menu} /> : undefined}
      />
      {!profile ? (
        <View style={styles.center}>
          <Text style={styles.muted}>This account no longer exists.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
          <View style={styles.head}>
            <Avatar uri={profile.avatar_url} name={name} id={id} size={96} />
            <Text style={styles.name}>{name}</Text>
            {!!profile.home_city && (
              <View style={styles.cityRow}>
                <Ionicons name="location-outline" size={14} color={colors.stone} />
                <Text style={styles.muted}>{profile.home_city}</Text>
              </View>
            )}
            {!!profile.bio && <Text style={styles.bio}>{profile.bio}</Text>}
            {profile.interests.length > 0 && (
              <View style={styles.tags}>
                {profile.interests.map((i) => (
                  <View key={i} style={styles.tag}>
                    <Ionicons name={categoryInfo(i).icon} size={12} color={colors.white} />
                    <Text style={styles.tagText}>{categoryInfo(i).label}</Text>
                  </View>
                ))}
              </View>
            )}

            {isMe ? (
              <TouchableOpacity style={styles.btn} onPress={() => router.push('/settings/profile')}>
                <Ionicons name="create-outline" size={16} color={colors.white} />
                <Text style={styles.btnText}>Edit profile</Text>
              </TouchableOpacity>
            ) : blocked ? (
              <Text style={styles.blockedNote}>You blocked {name}.</Text>
            ) : (
              <TouchableOpacity style={[styles.btn, styles.btnPrimary]} onPress={message} disabled={opening}>
                {opening ? <ActivityIndicator size="small" color={colors.white} /> : <Ionicons name="chatbubble" size={16} color={colors.white} />}
                <Text style={styles.btnText}>Message</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.gridHead}>
            <Ionicons name="grid" size={18} color={colors.white} />
            <Text style={styles.gridTitle}>Shotis</Text>
          </View>
          {photos.length === 0 ? (
            <Text style={[styles.muted, { textAlign: 'center', marginTop: 20 }]}>No shotis yet.</Text>
          ) : (
            <View style={styles.grid}>
              {photos.map((p) => (
                <PhotoImage key={p.id} uri={p.image_url} recyclingKey={p.id} iconSize={22} style={{ width: TILE, height: TILE }} />
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  center: { flex: 1, backgroundColor: colors.night, alignItems: 'center', justifyContent: 'center' },
  head: { alignItems: 'center', paddingHorizontal: 24, paddingTop: 20, gap: 8 },
  name: { fontSize: 22, fontWeight: '800', color: colors.white, marginTop: 4 },
  cityRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  muted: { fontSize: 13, color: colors.stone },
  bio: { fontSize: 14, color: colors.dustMid, textAlign: 'center', lineHeight: 20 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, marginTop: 4 },
  tag: {
    flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.nightLight,
    borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4,
  },
  tagText: { fontSize: 12, color: colors.white },
  btn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10,
    backgroundColor: colors.nightLight, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 22,
  },
  btnPrimary: { backgroundColor: colors.accent },
  btnText: { fontSize: 15, fontWeight: '700', color: colors.white },
  blockedNote: { fontSize: 13, color: colors.stone, marginTop: 10 },
  gridHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 24, paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.nightLight,
  },
  gridTitle: { fontSize: 14, fontWeight: '700', color: colors.white },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
})
