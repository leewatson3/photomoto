import { Ionicons } from '@expo/vector-icons'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { useEffect, useRef, useState, type ComponentProps } from 'react'
import {
  ActivityIndicator, Dimensions,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet, Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native'
import type { ScrollViewInstance } from 'react-native'
import { useSettings, type Settings } from '../lib/settings'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

// Johnte: an AI guide (the johnte-chat Edge Function) that answers from the
// app's real upcoming events and the user's own tickets.

const SCREEN_WIDTH = Dimensions.get('window').width

type Message = {
  id: string
  role: 'johnte' | 'user'
  text: string
  time: string
  // Local notices (errors, the greeting) are shown but not sent as history.
  local?: boolean
}

type Language = Settings['johnteLanguage']

const QUICK_REPLIES: Record<Language, { icon: ComponentProps<typeof Ionicons>['name']; label: string }[]> = {
  en: [
    { icon: 'musical-notes-outline', label: 'What’s on this weekend?' },
    { icon: 'ticket-outline', label: 'Which tickets do I have?' },
    { icon: 'cash-outline', label: 'Events under KES 1,000' },
    { icon: 'navigate-outline', label: 'How do I get directions?' },
    { icon: 'chatbubbles-outline', label: 'How does event chat work?' },
  ],
  sw: [
    { icon: 'musical-notes-outline', label: 'Kuna nini wikendi hii?' },
    { icon: 'ticket-outline', label: 'Nina tiketi gani?' },
    { icon: 'cash-outline', label: 'Matukio chini ya KES 1,000' },
    { icon: 'navigate-outline', label: 'Nitafikaje kwa event?' },
    { icon: 'chatbubbles-outline', label: 'Chat ya event inafanyaje kazi?' },
  ],
  sheng: [
    { icon: 'musical-notes-outline', label: 'Weekend hii kuna nini?' },
    { icon: 'ticket-outline', label: 'Niko na tickets gani?' },
    { icon: 'cash-outline', label: 'Events chini ya 1K' },
    { icon: 'navigate-outline', label: 'Nafika aje kwa event?' },
    { icon: 'chatbubbles-outline', label: 'Event chat iko aje?' },
  ],
}

const GREETING: Record<Language, string> = {
  en: 'Hi, I’m Johnte, your PhotoMoto guide. Ask me what’s on, what fits your budget, how to get there, or anything about your tickets.',
  sw: 'Habari! Mimi ni Johnte, msaidizi wako wa PhotoMoto. Niulize kuhusu matukio, bei, jinsi ya kufika, au tiketi zako.',
  sheng: 'Sema! Mimi ni Johnte, guide yako ya PhotoMoto. Niulize kuna nini, bei, venue iko wapi, ama tickets zako.',
}

const PLACEHOLDER: Record<Language, string> = {
  en: 'Ask Johnte anything...',
  sw: 'Muulize Johnte chochote...',
  sheng: 'Uliza Johnte chochote...',
}

const ERRORS: Record<string, string> = {
  not_configured: 'Johnte isn’t switched on yet. Try again later.',
  daily_limit: 'That’s all the questions for today. Johnte will be back tomorrow.',
  busy: 'Johnte is busy right now. Try again in a minute.',
  ai_unavailable: 'Johnte couldn’t answer just now. Try again in a minute.',
  invalid_messages: 'Something went wrong with that message. Try asking again.',
  unauthorized: 'You’re signed out. Log in again to chat with Johnte.',
}

function clock() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

async function askJohnte(history: Message[], language: Language): Promise<{ reply?: string; error?: string }> {
  const messages = history
    .filter((m) => !m.local)
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text }))
  const { data, error } = await supabase.functions.invoke('johnte-chat', { body: { messages, language } })
  if (error) {
    let code = 'ai_unavailable'
    if (error instanceof FunctionsHttpError) {
      const body = await error.context.json().catch(() => null)
      if (body?.error) code = body.error
    }
    return { error: code }
  }
  return { reply: typeof data?.reply === 'string' ? data.reply : undefined }
}

export default function JohnteScreen() {
  const { johnteLanguage: language } = useSettings()
  const [messages, setMessages] = useState<Message[]>(() => [
    { id: 'greeting', role: 'johnte', text: GREETING[language], time: clock(), local: true },
  ])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const scrollRef = useRef<ScrollViewInstance>(null)
  const nextId = useRef(1)

  useEffect(() => {
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100)
    return () => clearTimeout(timer)
  }, [messages, loading])

  async function sendMessage(text?: string) {
    const msg = (text ?? input).trim()
    if (!msg || loading) return
    setInput('')

    const userMsg: Message = { id: `m${nextId.current++}`, role: 'user', text: msg, time: clock() }
    const history = [...messages, userMsg]
    setMessages(history)
    setLoading(true)

    const { reply, error } = await askJohnte(history, language)
    setLoading(false)
    setMessages((prev) => [...prev, {
      id: `m${nextId.current++}`,
      role: 'johnte',
      text: reply ?? ERRORS[error ?? ''] ?? ERRORS.ai_unavailable,
      time: clock(),
      local: !reply,
    }])
  }

  function clearChat() {
    setMessages([{ id: `m${nextId.current++}`, role: 'johnte', text: GREETING[language], time: clock(), local: true }])
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={90}
    >

      <View style={styles.hero}>
        <View style={styles.heroGlow} />
        <View style={styles.avatarWrap}>
          <View style={styles.avatarRing}>
            <View style={styles.avatar}>
              <Ionicons name="sparkles" size={24} color={colors.white} />
            </View>
          </View>
        </View>
        <Text style={styles.heroName}>Johnte</Text>
        <Text style={styles.heroSub}>AI guide · knows today’s events and your tickets</Text>
        {messages.length > 1 && (
          <TouchableOpacity style={styles.clearBtn} onPress={clearChat} accessibilityLabel="Start a new chat">
            <Ionicons name="refresh" size={14} color={colors.stone} />
            <Text style={styles.clearText}>New chat</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.messages}
        contentContainerStyle={styles.messagesContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {messages.map((msg, index) => {
          const isJohnte = msg.role === 'johnte'
          const prevMsg = messages[index - 1]
          const showAvatar = isJohnte && (!prevMsg || prevMsg.role !== 'johnte')

          return (
            <View key={msg.id} style={styles.messageGroup}>
              <View style={[
                styles.messageRow,
                !isJohnte && styles.messageRowUser,
              ]}>
                {isJohnte && (
                  <View style={[styles.msgAvatar, !showAvatar && styles.msgAvatarHidden]}>
                    {showAvatar && <Ionicons name="sparkles" size={13} color={colors.white} />}
                  </View>
                )}
                <View style={[
                  styles.bubble,
                  isJohnte ? styles.bubbleJohnte : styles.bubbleUser,
                ]}>
                  <Text selectable style={[
                    styles.bubbleText,
                    !isJohnte && styles.bubbleTextUser,
                  ]}>
                    {msg.text}
                  </Text>
                </View>
              </View>
              <Text style={[
                styles.msgTime,
                !isJohnte && styles.msgTimeUser,
              ]}>
                {msg.time}
              </Text>
            </View>
          )
        })}

        {loading && (
          <View style={styles.messageGroup}>
            <View style={styles.messageRow}>
              <View style={styles.msgAvatar}>
                <Ionicons name="sparkles" size={13} color={colors.white} />
              </View>
              <View style={[styles.bubble, styles.bubbleJohnte, styles.bubbleTyping]}>
                <View style={styles.typingWrap}>
                  <ActivityIndicator size="small" color={colors.stone} />
                  <Text style={styles.typingText}>Johnte is typing...</Text>
                </View>
              </View>
            </View>
          </View>
        )}

      </ScrollView>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.quickReplies}
        style={styles.quickRepliesWrap}
        keyboardShouldPersistTaps="handled"
      >
        {QUICK_REPLIES[language].map((q) => (
          <TouchableOpacity
            key={q.label}
            style={styles.quickReply}
            onPress={() => sendMessage(q.label)}
            disabled={loading}
          >
            <Ionicons name={q.icon} size={14} color={colors.accent} />
            <Text style={styles.quickReplyText}>{q.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={styles.inputBar}>
        <View style={styles.inputWrap}>
          <TextInput
            style={styles.input}
            placeholder={PLACEHOLDER[language]}
            placeholderTextColor={colors.stone}
            value={input}
            onChangeText={setInput}
            multiline
            maxLength={1000}
          />
        </View>
        <TouchableOpacity
          style={[styles.sendBtn, (!input.trim() || loading) && styles.sendBtnDisabled]}
          onPress={() => sendMessage()}
          disabled={!input.trim() || loading}
          accessibilityLabel="Send"
        >
          <Ionicons name="send" size={16} color={colors.white} />
        </TouchableOpacity>
      </View>

    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.night,
  },
  hero: {
    alignItems: 'center',
    paddingTop: 20,
    paddingBottom: 20,
    backgroundColor: colors.nightMid,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.nightLight,
    position: 'relative',
    overflow: 'hidden',
  },
  heroGlow: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: 99,
    backgroundColor: colors.accent,
    opacity: 0.06,
    top: -60,
  },
  avatarWrap: {
    alignItems: 'center',
    marginBottom: 10,
  },
  avatarRing: {
    width: 68,
    height: 68,
    borderRadius: 99,
    borderWidth: 2,
    borderColor: colors.accent,
    padding: 3,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 99,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 22,
    fontWeight: 'bold',
    color: colors.white,
  },
  onlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(124,255,107,0.15)',
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  onlineDot: {
    width: 6,
    height: 6,
    borderRadius: 99,
    backgroundColor: '#7CFF6B',
  },
  onlineText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#7CFF6B',
  },
  heroName: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.white,
    marginBottom: 3,
  },
  clearBtn: {
    position: 'absolute', top: 12, right: 14, flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: colors.night,
  },
  clearText: { fontSize: 11, fontWeight: '600', color: colors.stone },
  heroSub: {
    fontSize: 12,
    color: colors.stone,
  },
  messages: {
    flex: 1,
  },
  messagesContent: {
    padding: 16,
    paddingBottom: 8,
    gap: 4,
  },
  messageGroup: {
    marginBottom: 8,
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  messageRowUser: {
    flexDirection: 'row-reverse',
  },
  msgAvatar: {
    width: 28,
    height: 28,
    borderRadius: 99,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  msgAvatarHidden: {
    backgroundColor: 'transparent',
  },
  msgAvatarText: {
    fontSize: 11,
    fontWeight: 'bold',
    color: colors.white,
  },
  bubble: {
    maxWidth: SCREEN_WIDTH * 0.72,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bubbleJohnte: {
    backgroundColor: colors.nightMid,
    borderBottomLeftRadius: 4,
    borderWidth: 0.5,
    borderColor: colors.nightLight,
  },
  bubbleUser: {
    backgroundColor: colors.accent,
    borderBottomRightRadius: 4,
  },
  bubbleTyping: {
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  bubbleText: {
    fontSize: 14,
    color: colors.white,
    lineHeight: 21,
  },
  bubbleTextUser: {
    color: colors.white,
  },
  msgTime: {
    fontSize: 10,
    color: colors.nightLight,
    marginTop: 4,
    marginLeft: 36,
  },
  msgTimeUser: {
    textAlign: 'right',
    marginLeft: 0,
    marginRight: 4,
  },
  typingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  typingText: {
    fontSize: 12,
    color: colors.stone,
  },
  quickRepliesWrap: {
    backgroundColor: colors.night,
    borderTopWidth: 0.5,
    borderTopColor: colors.nightLight,
    maxHeight: 52,
  },
  quickReplies: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    alignItems: 'center',
  },
  quickReply: {
    backgroundColor: colors.nightMid,
    borderRadius: 99,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 0.5,
    borderColor: colors.nightLight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickReplyText: {
    fontSize: 12,
    color: colors.white,
    fontWeight: '500',
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 14,
    paddingVertical: 10,
    paddingBottom: 16,
    gap: 10,
    backgroundColor: colors.nightMid,
    borderTopWidth: 0.5,
    borderTopColor: colors.nightLight,
  },
  inputWrap: {
    flex: 1,
    backgroundColor: colors.night,
    borderRadius: 22,
    borderWidth: 0.5,
    borderColor: colors.nightLight,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  input: {
    fontSize: 14,
    color: colors.white,
    maxHeight: 100,
    padding: 0,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 99,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    backgroundColor: colors.nightLight,
  },
})