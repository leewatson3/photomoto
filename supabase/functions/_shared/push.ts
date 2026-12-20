import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Sends push notifications through Expo's push service (free; Expo forwards
// to Apple and Google). Needs the service-role client: it reads other
// people's device tokens and settings.

export type PrefKey = 'dms' | 'event_chat' | 'announcements'

export type PushMessage = {
  title: string
  body: string
  // Screen to open when the notification is tapped, e.g. /event/<id>/chat.
  url: string
  // Notifications with the same thread id are grouped on the phone.
  threadId?: string
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
const CHUNK = 100

function preview(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

// Sends to every device of each user, skipping anyone who turned this kind
// off (pref). Removes tokens Expo reports as no longer registered.
export async function sendPush(
  admin: SupabaseClient,
  userIds: string[],
  message: PushMessage,
  pref?: PrefKey,
): Promise<number> {
  let recipients = [...new Set(userIds)].filter(Boolean)
  if (!recipients.length) return 0

  if (pref) {
    const { data: prefs } = await admin.from('notification_prefs')
      .select(`user_id, ${pref}`).in('user_id', recipients)
    const off = new Set((prefs ?? [])
      .filter((p) => (p as Record<string, unknown>)[pref] === false)
      .map((p) => p.user_id as string))
    recipients = recipients.filter((id) => !off.has(id))
    if (!recipients.length) return 0
  }

  const { data: tokens } = await admin.from('push_tokens').select('token').in('user_id', recipients)
  const list = (tokens ?? []).map((t) => t.token as string)
  if (!list.length) return 0

  const body = preview(message.body)
  const stale: string[] = []
  for (let i = 0; i < list.length; i += CHUNK) {
    const chunk = list.slice(i, i + CHUNK)
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(chunk.map((to) => ({
          to,
          title: message.title,
          body,
          sound: 'default',
          channelId: 'default',
          data: { url: message.url },
          ...(message.threadId ? { threadId: message.threadId } : {}),
        }))),
      })
      const json = await res.json().catch(() => null) as { data?: { status: string; details?: { error?: string } }[] } | null
      json?.data?.forEach((ticket, j) => {
        if (ticket.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') stale.push(chunk[j])
      })
      if (!res.ok) console.error('push_send_failed', res.status)
    } catch (e) {
      console.error('push_send_error', e instanceof Error ? e.message : String(e))
    }
  }
  if (stale.length) await admin.from('push_tokens').delete().in('token', stale)
  return list.length - stale.length
}
