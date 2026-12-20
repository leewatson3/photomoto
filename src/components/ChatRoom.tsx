import { Ionicons } from '@expo/vector-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { loadProfiles, promptReport, type Profile } from '../lib/profiles'
import { notify } from '../lib/push'
import { supabase } from '../lib/supabase'
import { formatClock, parseDbTime } from '../lib/time'
import colors from '../theme/colors'
import Avatar from './Avatar'
import { showSheet, type SheetOption } from './Sheet'

// A live chat over one table: event_messages (group chat for one event) or
// dm_messages (one conversation). Row level security decides who can read
// and post; this component only renders, sends and listens for changes.

const PAGE = 40
const MAX_LENGTH = 1000

type Kind = 'event' | 'dm'

const CONFIG = {
  event: { table: 'event_messages', scope: 'event_id', sender: 'user_id', report: 'event_message' },
  dm: { table: 'dm_messages', scope: 'thread_id', sender: 'sender_id', report: 'dm_message' },
} as const

export type ChatMessage = { id: string; sender: string; body: string; created_at: string; pending?: boolean }

type Row = Record<string, string>

function toMessage(kind: Kind, row: Row): ChatMessage {
  return { id: row.id, sender: row[CONFIG[kind].sender], body: row.body, created_at: row.created_at }
}

export default function ChatRoom({
  kind,
  scopeId,
  me,
  blocked,
  canModerate = false,
  disabledReason,
  emptyText,
  onOpenProfile,
  onMessagePrivately,
  onBlocked,
}: {
  kind: Kind
  scopeId: string
  me: string
  blocked: Set<string>
  // The event's organizer can remove anyone's message.
  canModerate?: boolean
  // When set, the composer is replaced by this note.
  disabledReason?: string | null
  emptyText: string
  onOpenProfile: (userId: string) => void
  onMessagePrivately?: (userId: string) => void
  onBlocked?: (userId: string) => void
}) {
  const cfg = CONFIG[kind]
  const insets = useSafeAreaInsets()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [profiles, setProfiles] = useState<Map<string, Profile>>(new Map())
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [hasOlder, setHasOlder] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  // Ids already fetched or being fetched, so each sender is looked up once.
  const requested = useRef(new Set<string>())

  const ensureProfiles = useCallback(async (ids: string[]) => {
    const missing = [...new Set(ids)].filter((id) => !requested.current.has(id))
    if (!missing.length) return
    missing.forEach((id) => requested.current.add(id))
    const found = await loadProfiles(missing)
    setProfiles((prev) => new Map([...prev, ...found]))
  }, [])

  // Newest first: the list is inverted so the latest message sits at the bottom.
  const loadLatest = useCallback(async () => {
    const { data, error } = await supabase.from(cfg.table)
      .select(`id, ${cfg.sender}, body, created_at`)
      .eq(cfg.scope, scopeId)
      .order('created_at', { ascending: false })
      .limit(PAGE)
    if (error) {
      console.log('chat_load_failed', error.message)
      setFailed(true)
    } else {
      const list = (data as unknown as Row[]).map((r) => toMessage(kind, r))
      setMessages(list)
      setHasOlder(list.length === PAGE)
      setFailed(false)
      ensureProfiles(list.map((m) => m.sender))
    }
    setLoading(false)
  }, [cfg, kind, scopeId, ensureProfiles])

  async function loadOlder() {
    if (loadingOlder || !hasOlder || messages.length === 0) return
    setLoadingOlder(true)
    const oldest = messages[messages.length - 1]
    const { data } = await supabase.from(cfg.table)
      .select(`id, ${cfg.sender}, body, created_at`)
      .eq(cfg.scope, scopeId)
      .lt('created_at', oldest.created_at)
      .order('created_at', { ascending: false })
      .limit(PAGE)
    const list = ((data ?? []) as unknown as Row[]).map((r) => toMessage(kind, r))
    setMessages((prev) => [...prev, ...list.filter((m) => !prev.some((p) => p.id === m.id))])
    setHasOlder(list.length === PAGE)
    ensureProfiles(list.map((m) => m.sender))
    setLoadingOlder(false)
  }

  // The first load happens once the live channel is joined (or fails to join),
  // so no message can slip in between loading and listening.
  useEffect(() => {
    const channel = supabase
      .channel(`${cfg.table}:${scopeId}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: cfg.table, filter: `${cfg.scope}=eq.${scopeId}` },
        (payload) => {
          const m = toMessage(kind, payload.new as Row)
          ensureProfiles([m.sender])
          setMessages((prev) => {
            if (prev.some((p) => p.id === m.id)) return prev
            // Replace our own optimistic copy if this is it.
            const pendingIdx = prev.findIndex((p) => p.pending && p.sender === m.sender && p.body === m.body)
            if (pendingIdx >= 0) {
              const next = [...prev]
              next[pendingIdx] = m
              return next
            }
            return [m, ...prev]
          })
        })
      // Deletes can't be filtered by column; ignore ids that aren't in this chat.
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: cfg.table }, (payload) => {
        const id = (payload.old as Row).id
        if (id) setMessages((prev) => prev.filter((p) => p.id !== id))
      })
      .subscribe((status) => {
        // After a reconnect, catch up on anything missed.
        if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') loadLatest()
      })
    return () => { supabase.removeChannel(channel) }
  }, [cfg, kind, scopeId, loadLatest, ensureProfiles])

  async function send() {
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    const temp: ChatMessage = { id: `temp-${Date.now()}`, sender: me, body, created_at: new Date().toISOString(), pending: true }
    setMessages((prev) => [temp, ...prev])
    setDraft('')
    const { data, error } = await supabase.from(cfg.table)
      .insert({ [cfg.scope]: scopeId, body })
      .select(`id, ${cfg.sender}, body, created_at`)
      .single()
    setSending(false)
    if (error) {
      console.log('chat_send_failed', error.message)
      setMessages((prev) => prev.filter((p) => p.id !== temp.id))
      setDraft(body)
      Alert.alert('Not sent', error.code === '42501'
        ? 'You can’t post here any more.'
        : 'Check your connection and try again.')
      return
    }
    const saved = toMessage(kind, data as unknown as Row)
    notify(kind === 'dm' ? 'dm' : 'event_message', saved.id)
    setMessages((prev) => {
      const withoutTemp = prev.filter((p) => p.id !== temp.id)
      return withoutTemp.some((p) => p.id === saved.id) ? withoutTemp : [saved, ...withoutTemp]
    })
  }

  async function remove(m: ChatMessage) {
    const { error } = await supabase.from(cfg.table).delete().eq('id', m.id)
    if (error) Alert.alert('Couldn’t delete', 'Please try again.')
    else setMessages((prev) => prev.filter((p) => p.id !== m.id))
  }

  function openMenu(m: ChatMessage) {
    if (m.pending) return
    const mine = m.sender === me
    const name = profiles.get(m.sender)?.display_name || 'this person'
    const options: SheetOption[] = []
    if (!mine) {
      options.push({ label: `View ${name}’s profile`, icon: 'person-outline', onPress: () => onOpenProfile(m.sender) })
      if (onMessagePrivately) {
        options.push({ label: 'Message privately', icon: 'chatbubble-outline', onPress: () => onMessagePrivately(m.sender) })
      }
    }
    if (mine || canModerate) {
      options.push({
        label: mine ? 'Delete message' : 'Remove message (organizer)', icon: 'trash-outline', destructive: true,
        onPress: () => Alert.alert('Delete this message?', 'It’s removed for everyone.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => remove(m) },
        ]),
      })
    }
    if (!mine) {
      options.push({
        label: 'Report message', icon: 'flag-outline', destructive: true,
        onPress: () => promptReport({ kind: cfg.report, userId: m.sender, targetId: m.id, name, onBlocked: () => onBlocked?.(m.sender) }),
      })
    }
    showSheet({ title: m.body.length > 80 ? m.body.slice(0, 80) + '…' : m.body, options })
  }

  const visible = useMemo(() => messages.filter((m) => !blocked.has(m.sender)), [messages, blocked])

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {loading ? (
        <ActivityIndicator style={styles.flex} color={colors.accent} />
      ) : (
        <FlatList
          style={styles.flex}
          inverted
          data={visible}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          onEndReached={loadOlder}
          onEndReachedThreshold={0.3}
          ListFooterComponent={loadingOlder ? <ActivityIndicator color={colors.stone} style={{ marginVertical: 10 }} /> : undefined}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name={failed ? 'cloud-offline-outline' : 'chatbubbles-outline'} size={40} color={colors.nightLight} />
              <Text style={styles.emptyText}>{failed ? 'Couldn’t load messages.' : emptyText}</Text>
            </View>
          }
          renderItem={({ item, index }) => {
            const mine = item.sender === me
            // Older neighbour is the next item in an inverted list.
            const older = visible[index + 1]
            const firstOfRun = !older || older.sender !== item.sender ||
              parseDbTime(item.created_at).getTime() - parseDbTime(older.created_at).getTime() > 5 * 60 * 1000
            const p = profiles.get(item.sender)
            return (
              <View style={[styles.row, mine && styles.rowMine, firstOfRun && { marginTop: 10 }]}>
                {!mine && kind === 'event' && (
                  <TouchableOpacity style={styles.avatarSlot} onPress={() => onOpenProfile(item.sender)} disabled={!firstOfRun}>
                    {firstOfRun ? <Avatar uri={p?.avatar_url} name={p?.display_name} id={item.sender} size={30} /> : null}
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  activeOpacity={0.8}
                  onLongPress={() => openMenu(item)}
                  delayLongPress={300}
                  style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, item.pending && styles.pending]}
                >
                  {!mine && kind === 'event' && firstOfRun && (
                    <Text style={styles.sender}>{p?.display_name || 'Guest'}</Text>
                  )}
                  <Text style={styles.body}>{item.body}</Text>
                  <Text style={[styles.time, mine && styles.timeMine]}>
                    {item.pending ? 'Sending…' : formatClock(item.created_at)}
                  </Text>
                </TouchableOpacity>
              </View>
            )
          }}
        />
      )}

      {disabledReason ? (
        <View style={[styles.disabledBar, { paddingBottom: insets.bottom + 12 }]}>
          <Ionicons name="lock-closed-outline" size={16} color={colors.stone} />
          <Text style={styles.disabledText}>{disabledReason}</Text>
        </View>
      ) : (
        <View style={[styles.composer, { paddingBottom: insets.bottom + 8 }]}>
          <TextInput
            style={styles.input}
            placeholder="Message"
            placeholderTextColor={colors.stone}
            value={draft}
            onChangeText={setDraft}
            maxLength={MAX_LENGTH}
            multiline
          />
          <TouchableOpacity
            style={[styles.sendBtn, !draft.trim() && styles.sendOff]}
            onPress={send}
            disabled={!draft.trim() || sending}
            accessibilityLabel="Send"
          >
            <Ionicons name="arrow-up" size={20} color={colors.white} />
          </TouchableOpacity>
        </View>
      )}
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { paddingHorizontal: 12, paddingVertical: 10, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 30, transform: [{ scaleY: -1 }] },
  emptyText: { fontSize: 14, color: colors.stone, textAlign: 'center', lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 3, gap: 6 },
  rowMine: { justifyContent: 'flex-end' },
  avatarSlot: { width: 30 },
  bubble: { maxWidth: '78%', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 },
  bubbleMine: { backgroundColor: colors.accent, borderBottomRightRadius: 6 },
  bubbleTheirs: { backgroundColor: colors.nightMid, borderBottomLeftRadius: 6 },
  pending: { opacity: 0.6 },
  sender: { fontSize: 12, fontWeight: '700', color: colors.gold, marginBottom: 2 },
  body: { fontSize: 15, color: colors.white, lineHeight: 20 },
  time: { fontSize: 10, color: colors.stone, marginTop: 3, alignSelf: 'flex-end' },
  timeMine: { color: 'rgba(255,255,255,0.75)' },
  composer: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.nightLight, backgroundColor: colors.night,
  },
  input: {
    flex: 1, minHeight: 42, maxHeight: 120, backgroundColor: colors.nightMid, borderRadius: 21,
    paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, color: colors.white, fontSize: 15,
  },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  sendOff: { opacity: 0.4 },
  disabledBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: 12, paddingHorizontal: 20,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.nightLight,
  },
  disabledText: { fontSize: 13, color: colors.stone, textAlign: 'center', flexShrink: 1 },
})
