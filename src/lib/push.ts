import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants, { ExecutionEnvironment } from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { AndroidImportance } from 'expo-notifications'
import { Platform } from 'react-native'
import { supabase } from './supabase'

// Push notifications: this phone's token is saved against the signed-in user,
// and the notify Edge Function sends to it. Works in a development or store
// build; Expo Go can't receive push notifications on Android.

const TOKEN_KEY = 'photomoto.pushToken'

export type NotifyKind = 'dm' | 'event_message' | 'announcement'

export type NotificationPrefs = { dms: boolean; event_chat: boolean; announcements: boolean }

export const DEFAULT_PREFS: NotificationPrefs = { dms: true, event_chat: true, announcements: true }

// Show notifications that arrive while the app is open too.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

function projectId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId
}

export function pushSupported(): boolean {
  if (!Device.isDevice) return false
  return !(Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient)
}

// Ask for permission (once) and save this phone's token. Quietly does nothing
// where push can't work (simulator, Expo Go on Android, no EAS project yet).
export async function registerForPush(): Promise<void> {
  try {
    if (!pushSupported()) return
    const id = projectId()
    if (!id) {
      console.log('push_skipped', 'no EAS projectId in app config')
      return
    }
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Messages and updates',
        importance: AndroidImportance.HIGH,
      })
    }
    let { status } = await Notifications.getPermissionsAsync()
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status
    if (status !== 'granted') return

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id })
    const { error } = await supabase.rpc('register_push_token', {
      p_token: token,
      p_platform: Platform.OS === 'ios' ? 'ios' : 'android',
    })
    if (error) console.log('push_register_failed', error.message)
    else await AsyncStorage.setItem(TOKEN_KEY, token)
  } catch (e: any) {
    console.log('push_register_failed', e?.message)
  }
}

// Stop this phone getting the account's notifications, e.g. before logging out.
export async function unregisterPush(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(TOKEN_KEY)
    if (!token) return
    await supabase.rpc('unregister_push_token', { p_token: token })
    await AsyncStorage.removeItem(TOKEN_KEY)
  } catch (e: any) {
    console.log('push_unregister_failed', e?.message)
  }
}

export async function logOut(): Promise<void> {
  await unregisterPush()
  await supabase.auth.signOut()
}

// Ask the server to tell the right people about something just posted.
// Fire and forget: a failed notification never blocks sending the message.
export function notify(kind: NotifyKind, id: string): void {
  supabase.functions.invoke('notify', { body: { kind, id } })
    .then(({ error }) => { if (error) console.log('notify_failed', error.message) })
}

export async function loadNotificationPrefs(): Promise<NotificationPrefs> {
  const { data } = await supabase.from('notification_prefs')
    .select('dms, event_chat, announcements').maybeSingle()
  return (data as NotificationPrefs | null) ?? DEFAULT_PREFS
}

export async function saveNotificationPrefs(prefs: NotificationPrefs): Promise<boolean> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return false
  const { error } = await supabase.from('notification_prefs')
    .upsert({ user_id: session.user.id, ...prefs }, { onConflict: 'user_id' })
  if (error) console.log('notification_prefs_failed', error.message)
  return !error
}

// The screen a tapped notification should open, if it's one of ours.
export function urlFromResponse(response: Notifications.NotificationResponse | null | undefined): string | null {
  const url = response?.notification.request.content.data?.url
  return typeof url === 'string' && url.startsWith('/') ? url : null
}
