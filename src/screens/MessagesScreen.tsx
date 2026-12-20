import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Avatar from '../components/Avatar'
import ScreenHeader from '../components/ScreenHeader'
import { loadConversations, type Conversation } from '../lib/dms'
import { myUserId } from '../lib/profiles'
import { supabase } from '../lib/supabase'
import { timeAgo } from '../lib/time'
import colors from '../theme/colors'

// Inbox of direct messages, newest first.
export default function MessagesScreen() {
  const router = useRouter()
  const [me, setMe] = useState<string | null>(null)
  const [list, setList] = useState<Conversation[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    const uid = await myUserId()
    setMe(uid)
    if (!uid) return
    try {
      setList(await loadConversations(uid))
      setFailed(false)
    } catch {
      setFailed(true)
      setList((l) => l ?? [])
    }
  }, [])

  useFocusEffect(useCallback(() => { load() }, [load]))

  // Row level security only delivers messages from the user's own threads.
  useEffect(() => {
    const channel = supabase
      .channel('inbox')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dm_messages' }, () => { load() })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [load])

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader title="Messages" />
      {list === null ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(c) => c.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.accent}
            onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false) }} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name={failed ? 'cloud-offline-outline' : 'paper-plane-outline'} size={44} color={colors.nightLight} />
              <Text style={styles.emptyTitle}>{failed ? 'Couldn’t load messages' : 'No messages yet'}</Text>
              <Text style={styles.emptyText}>
                {failed
                  ? 'Pull down to try again.'
                  : 'Open an event you have tickets for and tap someone under “Who’s going”, or long-press a message in the event chat.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.row}
              onPress={() => router.push({ pathname: '/messages/[threadId]', params: { threadId: item.id } })}>
              <Avatar uri={item.other?.avatar_url} name={item.other?.display_name} id={item.otherId} size={50} />
              <View style={styles.flex}>
                <View style={styles.topLine}>
                  <Text style={[styles.name, item.unread && styles.bold]} numberOfLines={1}>
                    {item.other?.display_name || 'PhotoMoto user'}
                  </Text>
                  <Text style={styles.time}>{timeAgo(item.lastAt)}</Text>
                </View>
                <Text style={[styles.preview, item.unread && styles.previewUnread]} numberOfLines={1}>
                  {item.lastSender === me ? 'You: ' : ''}{item.lastBody}
                </Text>
              </View>
              {item.unread && <View style={styles.dot} />}
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  flex: { flex: 1 },
  list: { paddingVertical: 6, flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  topLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  name: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.white },
  bold: { fontWeight: '800' },
  time: { fontSize: 12, color: colors.stone },
  preview: { fontSize: 13, color: colors.stone, marginTop: 2 },
  previewUnread: { color: colors.white, fontWeight: '600' },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32, paddingTop: 80 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.white },
  emptyText: { fontSize: 14, color: colors.stone, textAlign: 'center', lineHeight: 20 },
})
