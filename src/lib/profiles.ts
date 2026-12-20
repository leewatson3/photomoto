import * as ImageManipulator from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import { Alert } from 'react-native'
import { showSheet } from '../components/Sheet'
import { supabase } from './supabase'

export type DmPolicy = 'everyone' | 'attendees' | 'nobody'

export type Profile = {
  id: string
  display_name: string
  username: string | null
  avatar_url: string | null
  bio: string
  home_city: string
  interests: string[]
  dm_policy: DmPolicy
  show_in_attendees: boolean
}

export const PROFILE_COLUMNS =
  'id, display_name, username, avatar_url, bio, home_city, interests, dm_policy, show_in_attendees'

export function initialsOf(name: string | null | undefined): string {
  return (name ?? '').split(' ').filter(Boolean).map((n) => n[0]).join('').toUpperCase().slice(0, 2) || '?'
}

export async function myUserId(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession()
  return session?.user.id ?? null
}

export async function loadProfile(id: string): Promise<Profile | null> {
  const { data } = await supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', id).maybeSingle()
  return (data as Profile | null) ?? null
}

export async function loadMyProfile(): Promise<Profile | null> {
  const id = await myUserId()
  return id ? loadProfile(id) : null
}

export async function loadProfiles(ids: string[]): Promise<Map<string, Profile>> {
  const unique = [...new Set(ids)].filter(Boolean)
  if (!unique.length) return new Map()
  const { data } = await supabase.from('profiles').select(PROFILE_COLUMNS).in('id', unique)
  return new Map(((data ?? []) as Profile[]).map((p) => [p.id, p]))
}

export type ProfilePatch = Partial<Omit<Profile, 'id'>>

// Returns an error message, or null on success. Also keeps the sign-up name
// in auth metadata in step, which older screens still read.
export async function updateMyProfile(patch: ProfilePatch): Promise<string | null> {
  const id = await myUserId()
  if (!id) return 'You’re signed out. Log in again.'
  const { error } = await supabase.from('profiles').update(patch).eq('id', id)
  if (error) {
    if (error.code === '23505') return 'That username is taken. Try another.'
    if (error.code === '23514') return 'Some details are too long or in the wrong format.'
    console.log('profile_update_failed', error.message)
    return 'Couldn’t save. Check your connection and try again.'
  }
  if (patch.display_name !== undefined) {
    await supabase.auth.updateUser({ data: { full_name: patch.display_name } }).catch(() => {})
  }
  return null
}

// Lets the user pick a photo, resizes it and uploads it to their folder in the
// photos bucket. Returns the public URL, or null if cancelled or it failed.
export async function pickAndUploadImage(folder: 'avatar' | 'events', opts: { width: number; aspect: [number, number] }): Promise<string | null> {
  const id = await myUserId()
  if (!id) return null
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!perm.granted) {
    Alert.alert('Photos access needed', 'Allow PhotoMoto to use your photos in your phone’s settings.')
    return null
  }
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: opts.aspect,
    quality: 1,
  })
  if (picked.canceled || !picked.assets?.[0]) return null
  return uploadImage(picked.assets[0].uri, folder === 'avatar' ? `${id}/avatar-${Date.now()}.jpg` : `${id}/events/${Date.now()}.jpg`, opts.width)
}

export async function uploadImage(uri: string, path: string, width: number): Promise<string | null> {
  try {
    const resized = await ImageManipulator.manipulateAsync(uri, [{ resize: { width } }], {
      compress: 0.8,
      format: ImageManipulator.SaveFormat.JPEG,
    })
    const buffer = await (await fetch(resized.uri)).arrayBuffer()
    const { error } = await supabase.storage.from('photos').upload(path, buffer, {
      contentType: 'image/jpeg',
      upsert: false,
    })
    if (error) {
      console.log('image_upload_failed', error.message)
      Alert.alert('Upload failed', 'Check your connection and try again.')
      return null
    }
    return supabase.storage.from('photos').getPublicUrl(path).data.publicUrl
  } catch (e: any) {
    console.log('image_upload_failed', e?.message)
    Alert.alert('Upload failed', 'Check your connection and try again.')
    return null
  }
}

// ── Safety ────────────────────────────────────────────────────────────────

export async function loadBlockedIds(): Promise<Set<string>> {
  const { data } = await supabase.from('blocks').select('blocked_id')
  return new Set((data ?? []).map((r) => r.blocked_id as string))
}

export async function blockUser(userId: string): Promise<boolean> {
  const { error } = await supabase.from('blocks').insert({ blocked_id: userId })
  return !error || error.code === '23505'
}

export async function unblockUser(userId: string): Promise<boolean> {
  const { error } = await supabase.from('blocks').delete().eq('blocked_id', userId)
  return !error
}

export type ReportKind = 'user' | 'event_message' | 'dm_message' | 'photo' | 'event'
export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'scam' | 'other'

export async function report(kind: ReportKind, targetUser: string | null, targetId: string | null, reason: ReportReason): Promise<boolean> {
  const { error } = await supabase.from('reports').insert({
    target_kind: kind,
    target_user: targetUser,
    target_id: targetId,
    reason,
  })
  if (error) console.log('report_failed', error.message)
  return !error
}

// Report sheet: reason picker, then optional block. Used from chats and profiles.
export function promptReport(opts: {
  kind: ReportKind
  userId: string | null
  targetId: string | null
  name?: string
  onBlocked?: () => void
}) {
  const send = async (reason: ReportReason) => {
    const ok = await report(opts.kind, opts.userId, opts.targetId, reason)
    if (!ok) return Alert.alert('Couldn’t send report', 'Check your connection and try again.')
    if (!opts.userId) return Alert.alert('Thanks', 'We’ll review this.')
    Alert.alert('Thanks, we’ll review this', `Do you also want to block ${opts.name || 'this person'}? They won’t be able to message you.`, [
      { text: 'Not now', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: async () => {
          if (await blockUser(opts.userId!)) opts.onBlocked?.()
          else Alert.alert('Couldn’t block', 'Please try again.')
        },
      },
    ])
  }
  showSheet({
    title: 'Report',
    message: 'What’s wrong? Reports are private.',
    options: [
      { label: 'Spam', icon: 'mail-unread-outline', onPress: () => send('spam') },
      { label: 'Harassment or bullying', icon: 'hand-left-outline', onPress: () => send('harassment') },
      { label: 'Scam or fake tickets', icon: 'warning-outline', onPress: () => send('scam') },
      { label: 'Inappropriate content', icon: 'eye-off-outline', onPress: () => send('inappropriate') },
      { label: 'Something else', icon: 'ellipsis-horizontal', onPress: () => send('other') },
    ],
  })
}

// ── Direct messages ──────────────────────────────────────────────────────

const DM_ERRORS: Record<string, string> = {
  self: 'That’s you!',
  not_found: 'This account no longer exists.',
  blocked: 'You can’t message this person.',
  not_allowed: 'This person only accepts messages from people at the same events, or has turned messages off.',
}

// Opens or finds the conversation; returns its id, or null after explaining why not.
export async function startDm(otherUserId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('start_dm', { p_other: otherUserId })
  if (error) {
    console.log('start_dm_failed', error.message)
    Alert.alert('Couldn’t open chat', 'Check your connection and try again.')
    return null
  }
  const result = data as { thread_id?: string; error?: string }
  if (result.thread_id) return result.thread_id
  Alert.alert('Can’t message', DM_ERRORS[result.error ?? ''] ?? 'Please try again later.')
  return null
}
