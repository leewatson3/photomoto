import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import ChatRoom from '../components/ChatRoom'
import ScreenHeader, { HeaderButton } from '../components/ScreenHeader'
import { isEventMember } from '../lib/events'
import { loadBlockedIds, myUserId, startDm } from '../lib/profiles'
import { supabase } from '../lib/supabase'
import { timeAgo } from '../lib/time'
import colors from '../theme/colors'
import { SUNSET } from '../theme/tokens'

type Announcement = { id: string; body: string; created_at: string }

// Group chat for one event: ticket holders and the organizer.
export default function EventChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const [me, setMe] = useState<string | null>(null)
  const [name, setName] = useState('Event chat')
  const [organizerId, setOrganizerId] = useState<string | null>(null)
  const [member, setMember] = useState<boolean | null>(null)
  const [blocked, setBlocked] = useState<Set<string>>(new Set())
  const [pinned, setPinned] = useState<Announcement | null>(null)

  useEffect(() => {
    let alive = true
    Promise.all([
      myUserId(),
      supabase.from('events').select('name, organizer_id').eq('id', id).maybeSingle(),
      isEventMember(id),
      loadBlockedIds(),
      supabase.from('event_announcements').select('id, body, created_at')
        .eq('event_id', id).order('created_at', { ascending: false }).limit(1),
    ]).then(([uid, ev, isMember, blockedIds, ann]) => {
      if (!alive) return
      setMe(uid)
      if (ev.data) {
        setName(ev.data.name)
        setOrganizerId(ev.data.organizer_id)
      }
      setMember(isMember)
      setBlocked(blockedIds)
      setPinned((ann.data?.[0] as Announcement | undefined) ?? null)
    })

    const channel = supabase
      .channel(`chat-announcements:${id}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'event_announcements', filter: `event_id=eq.${id}` },
        (payload) => setPinned(payload.new as Announcement))
      .subscribe()
    return () => {
      alive = false
      supabase.removeChannel(channel)
    }
  }, [id])

  const openEvent = () => router.push({ pathname: '/event/[id]', params: { id } })

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader
        title={name}
        subtitle="Event chat · ticket holders"
        right={<HeaderButton icon="information-circle-outline" label="Event details" onPress={openEvent} />}
      />

      {pinned && (
        <TouchableOpacity style={styles.pinned} onPress={openEvent}>
          <Ionicons name="megaphone" size={16} color={SUNSET[0]} />
          <View style={styles.flex}>
            <Text style={styles.pinnedLabel}>Organizer update · {timeAgo(pinned.created_at)}</Text>
            <Text style={styles.pinnedText} numberOfLines={2}>{pinned.body}</Text>
          </View>
        </TouchableOpacity>
      )}

      {member === null || !me ? (
        <ActivityIndicator style={styles.flex} color={colors.accent} />
      ) : !member ? (
        <View style={styles.locked}>
          <Ionicons name="lock-closed" size={40} color={colors.nightLight} />
          <Text style={styles.lockedText}>This chat is for ticket holders and the organizer.</Text>
          <TouchableOpacity style={styles.btn} onPress={openEvent}>
            <Text style={styles.btnText}>Get tickets</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ChatRoom
          kind="event"
          scopeId={id}
          me={me}
          blocked={blocked}
          canModerate={me === organizerId}
          emptyText={'Say hi! Ask about rides, meeting points or the line-up.\nBe kind: the organizer can remove messages.'}
          onOpenProfile={(uid) => router.push({ pathname: '/user/[id]', params: { id: uid } })}
          onMessagePrivately={async (uid) => {
            const thread = await startDm(uid)
            if (thread) router.push({ pathname: '/messages/[threadId]', params: { threadId: thread } })
          }}
          onBlocked={(uid) => setBlocked((prev) => new Set(prev).add(uid))}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  flex: { flex: 1 },
  pinned: {
    flexDirection: 'row', gap: 10, alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10,
    backgroundColor: 'rgba(255,181,71,0.08)', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,181,71,0.25)',
  },
  pinnedLabel: { fontSize: 11, fontWeight: '700', color: SUNSET[0] },
  pinnedText: { fontSize: 13, color: colors.white, marginTop: 2 },
  locked: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 30 },
  lockedText: { fontSize: 15, color: colors.stone, textAlign: 'center' },
  btn: { backgroundColor: colors.accent, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 24 },
  btnText: { fontSize: 15, fontWeight: '700', color: colors.white },
})
