import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import Avatar from '../components/Avatar'
import ChatRoom from '../components/ChatRoom'
import ScreenHeader, { HeaderButton } from '../components/ScreenHeader'
import { showSheet } from '../components/Sheet'
import { markThreadRead } from '../lib/dms'
import {
  blockUser,
  loadBlockedIds,
  loadProfile,
  myUserId,
  promptReport,
  unblockUser,
  type Profile,
} from '../lib/profiles'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

// One direct-message conversation.
export default function DmThreadScreen() {
  const { threadId } = useLocalSearchParams<{ threadId: string }>()
  const router = useRouter()
  const [me, setMe] = useState<string | null>(null)
  const [otherId, setOtherId] = useState<string | null>(null)
  const [other, setOther] = useState<Profile | null>(null)
  const [iBlocked, setIBlocked] = useState(false)
  const [blockedEitherWay, setBlockedEitherWay] = useState(false)
  const [ready, setReady] = useState(false)

  const load = useCallback(async () => {
    const uid = await myUserId()
    setMe(uid)
    const { data: t } = await supabase.from('dm_threads').select('user_a, user_b').eq('id', threadId).maybeSingle()
    if (!uid || !t) {
      setReady(true)
      return
    }
    const oid = t.user_a === uid ? t.user_b : t.user_a
    setOtherId(oid)
    const [p, mine, either] = await Promise.all([
      loadProfile(oid),
      loadBlockedIds(),
      supabase.rpc('is_blocked_between', { p_a: uid, p_b: oid }),
    ])
    setOther(p)
    setIBlocked(mine.has(oid))
    setBlockedEitherWay(either.data === true)
    setReady(true)
  }, [threadId])

  // On focus, so unblocking from their profile shows up on return.
  useFocusEffect(useCallback(() => { load() }, [load]))

  // Opening the conversation, and leaving it, both count as reading it.
  useEffect(() => {
    markThreadRead(threadId)
    return () => { markThreadRead(threadId) }
  }, [threadId])

  const name = other?.display_name || 'PhotoMoto user'

  function menu() {
    if (!otherId) return
    showSheet({
      title: name,
      options: [
        { label: 'View profile', icon: 'person-outline', onPress: () => router.push({ pathname: '/user/[id]', params: { id: otherId } }) },
        iBlocked
          ? { label: `Unblock ${name}`, icon: 'lock-open-outline', onPress: async () => { if (await unblockUser(otherId)) load() } }
          : { label: `Block ${name}`, icon: 'ban-outline', destructive: true, onPress: async () => { if (await blockUser(otherId)) load() } },
        {
          label: 'Report', icon: 'flag-outline', destructive: true,
          onPress: () => promptReport({ kind: 'user', userId: otherId, targetId: null, name, onBlocked: load }),
        },
      ],
    })
  }

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader
        title={name}
        subtitle={other?.username ? `@${other.username}` : undefined}
        right={
          <>
            {otherId && (
              <TouchableOpacity onPress={() => router.push({ pathname: '/user/[id]', params: { id: otherId } })}
                accessibilityLabel="View profile" style={{ marginRight: 4 }}>
                <Avatar uri={other?.avatar_url} name={name} id={otherId} size={32} />
              </TouchableOpacity>
            )}
            <HeaderButton icon="ellipsis-vertical" label="More" onPress={menu} />
          </>
        }
      />
      {!ready || !me ? (
        <ActivityIndicator style={styles.flex} color={colors.accent} />
      ) : (
        <ChatRoom
          kind="dm"
          scopeId={threadId}
          me={me}
          blocked={new Set()}
          disabledReason={
            !otherId ? 'This conversation isn’t available.'
              : iBlocked ? `You blocked ${name}. Unblock them from the menu to reply.`
                : blockedEitherWay ? 'You can’t reply to this conversation.'
                  : null
          }
          emptyText={`Say hi to ${name}. Keep it friendly; you can block or report anyone from the menu.`}
          onOpenProfile={(uid) => router.push({ pathname: '/user/[id]', params: { id: uid } })}
          onBlocked={load}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  flex: { flex: 1 },
})
