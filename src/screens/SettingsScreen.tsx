import { Ionicons } from '@expo/vector-icons'
import { FunctionsHttpError } from '@supabase/supabase-js'
import Constants from 'expo-constants'
import { useFocusEffect, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useState, type ComponentProps, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import Avatar from '../components/Avatar'
import ScreenHeader from '../components/ScreenHeader'
import { showSheet } from '../components/Sheet'
import { loadMyProfile, updateMyProfile, type DmPolicy, type Profile } from '../lib/profiles'
import { JOHNTE_ENABLED } from '../lib/features'
import { updateSettings, useSettings, type EventSort, type JohnteLanguage, type MapsApp } from '../lib/settings'
import {
  DEFAULT_PREFS,
  loadNotificationPrefs,
  logOut as signOutAndForgetDevice,
  pushSupported,
  saveNotificationPrefs,
  type NotificationPrefs,
} from '../lib/push'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

const DM_LABELS: Record<DmPolicy, string> = {
  everyone: 'Everyone',
  attendees: 'People at the same events',
  nobody: 'Nobody',
}
const MAPS_LABELS: Record<MapsApp, string> = { google: 'Google Maps', apple: 'Apple Maps', waze: 'Waze' }
const SORT_LABELS: Record<EventSort, string> = { soonest: 'Soonest first', nearest: 'Nearest first' }
const LANGUAGE_LABELS: Record<JohnteLanguage, string> = { en: 'English', sw: 'Kiswahili', sheng: 'Sheng' }

export default function SettingsScreen() {
  const router = useRouter()
  const settings = useSettings()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [email, setEmail] = useState('')
  const [pwOpen, setPwOpen] = useState(false)
  const [pw1, setPw1] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS)

  const load = useCallback(async () => {
    const [{ data: { user } }, p, n] = await Promise.all([supabase.auth.getUser(), loadMyProfile(), loadNotificationPrefs()])
    setEmail(user?.email ?? '')
    setProfile(p)
    setPrefs(n)
  }, [])

  async function setPref(key: keyof NotificationPrefs, value: boolean) {
    const before = prefs
    const next = { ...prefs, [key]: value }
    setPrefs(next)
    if (!(await saveNotificationPrefs(next))) {
      setPrefs(before)
      Alert.alert('Couldn’t save', 'Check your connection and try again.')
    }
  }

  function prefSwitch(key: keyof NotificationPrefs) {
    return (
      <Switch value={prefs[key]} onValueChange={(v) => setPref(key, v)}
        trackColor={{ true: colors.accent, false: colors.nightLight }} thumbColor={colors.white} />
    )
  }

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function setPrivacy(patch: Partial<Pick<Profile, 'dm_policy' | 'show_in_attendees'>>) {
    if (!profile) return
    const before = profile
    setProfile({ ...profile, ...patch })
    const err = await updateMyProfile(patch)
    if (err) {
      setProfile(before)
      Alert.alert('Couldn’t save', err)
    }
  }

  function pick<T extends string>(title: string, labels: Record<T, string>, value: T, onPick: (v: T) => void, keys?: T[]) {
    showSheet({
      title,
      options: (keys ?? (Object.keys(labels) as T[])).map((k) => ({
        label: labels[k],
        selected: k === value,
        onPress: () => onPick(k),
      })),
    })
  }

  async function changePassword() {
    if (pw1.length < 8) return Alert.alert('Hold on', 'Use at least 8 characters.')
    if (pw1 !== pw2) return Alert.alert('Hold on', 'The two passwords don’t match.')
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: pw1 })
    setBusy(false)
    if (error) return Alert.alert('Couldn’t change password', error.message)
    setPw1('')
    setPw2('')
    setPwOpen(false)
    Alert.alert('Password changed', 'Use your new password next time you log in.')
  }

  function logOut() {
    Alert.alert('Log out', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: () => { signOutAndForgetDevice() } },
    ])
  }

  function deleteAccount() {
    Alert.alert(
      'Delete your account?',
      'This permanently deletes your profile, shotis, messages and tickets. Tickets you’ve bought can’t be recovered or refunded through the app.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete forever', style: 'destructive', onPress: async () => {
            setBusy(true)
            const { error } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } })
            setBusy(false)
            if (error) {
              let code = ''
              if (error instanceof FunctionsHttpError) {
                code = (await error.context.json().catch(() => ({})))?.error ?? ''
              }
              return Alert.alert('Couldn’t delete account', code === 'has_upcoming_sales'
                ? 'You have an upcoming event with tickets sold. You can delete your account after it ends.'
                : 'Please try again later.')
            }
            await supabase.auth.signOut()
          },
        },
      ],
    )
  }

  const mapsKeys: MapsApp[] = Platform.OS === 'ios' ? ['google', 'apple', 'waze'] : ['google', 'waze']

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader title="Settings" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {/* Profile card */}
        <TouchableOpacity style={styles.profileCard} onPress={() => router.push('/settings/profile')}>
          <Avatar uri={profile?.avatar_url} name={profile?.display_name} id={profile?.id} size={56} />
          <View style={styles.flex}>
            <Text style={styles.profileName}>{profile?.display_name || 'Add your name'}</Text>
            <Text style={styles.muted}>{profile?.username ? `@${profile.username}` : email}</Text>
          </View>
          <Text style={styles.link}>Edit</Text>
        </TouchableOpacity>

        <Section title="Privacy & safety">
          <Item icon="chatbubble-ellipses-outline" tint={colors.violet} label="Who can message me"
            value={profile ? DM_LABELS[profile.dm_policy] : '…'}
            onPress={() => profile && pick('Who can message you', DM_LABELS, profile.dm_policy, (v) => setPrivacy({ dm_policy: v }))} />
          <Item icon="people-outline" tint={colors.sky} label="Show me in “Who’s going”"
            right={<Switch value={profile?.show_in_attendees ?? true} disabled={!profile}
              onValueChange={(v) => setPrivacy({ show_in_attendees: v })}
              trackColor={{ true: colors.accent, false: colors.nightLight }} thumbColor={colors.white} />} />
          <Item icon="ban-outline" tint={colors.coral} label="Blocked people" onPress={() => router.push('/settings/blocked')} last />
        </Section>
        <Text style={styles.footnote}>
          “People at the same events” means someone who has a ticket to, or is organizing, an event you’re going to.
        </Text>

        <Section title="Notifications">
          <Item icon="paper-plane-outline" tint={colors.accent} label="Direct messages" right={prefSwitch('dms')} />
          <Item icon="chatbubbles-outline" tint={colors.violet} label="Event chats" right={prefSwitch('event_chat')} />
          <Item icon="megaphone-outline" tint={colors.gold} label="Organizer updates" right={prefSwitch('announcements')} />
          <Item icon="notifications-outline" tint={colors.sky} label="Phone notification settings" value="Open"
            onPress={() => Linking.openSettings()} last />
        </Section>
        <Text style={styles.footnote}>
          {pushSupported()
            ? 'Ticket confirmations always come through. Busy event chats notify you at most every 10 minutes.'
            : 'Notifications need the installed PhotoMoto app; they don’t work in Expo Go or a simulator.'}
        </Text>

        <Section title="Events & maps">
          <Item icon="navigate-outline" tint={colors.green} label="Directions open in"
            value={MAPS_LABELS[settings.mapsApp]}
            onPress={() => pick('Open directions in', MAPS_LABELS, settings.mapsApp, (v) => updateSettings({ mapsApp: v }), mapsKeys)} />
          <Item icon="swap-vertical-outline" tint={colors.gold} label="Sort events"
            value={SORT_LABELS[settings.eventSort]}
            onPress={() => pick('Sort events', SORT_LABELS, settings.eventSort, (v) => updateSettings({ eventSort: v }))} />
          <Item icon="heart-outline" tint={colors.like} label="Interests" value={profile?.interests.length ? `${profile.interests.length} chosen` : 'None'}
            onPress={() => router.push('/settings/profile')} />
          <Item icon="location-outline" tint={colors.sky} label="Location access" value="Phone settings"
            onPress={() => Linking.openSettings()} last />
        </Section>

        {JOHNTE_ENABLED && (
          <Section title="Johnte">
            <Item icon="language-outline" tint={colors.violet} label="Johnte replies in"
              value={LANGUAGE_LABELS[settings.johnteLanguage]}
              onPress={() => pick('Johnte replies in', LANGUAGE_LABELS, settings.johnteLanguage, (v) => updateSettings({ johnteLanguage: v }))} />
            <Item icon="sparkles-outline" tint={colors.gold} label="Chat with Johnte" onPress={() => router.push('/(tabs)/johnte')} last />
          </Section>
        )}

        <Section title="Account">
          <Item icon="mail-outline" tint={colors.stone} label="Email" value={email} />
          <Item icon="key-outline" tint={colors.gold} label="Change password" onPress={() => setPwOpen((o) => !o)}
            right={<Ionicons name={pwOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.stone} />} last={!pwOpen} />
          {pwOpen && (
            <View style={styles.pwForm}>
              <TextInput style={styles.input} placeholder="New password (8+ characters)" placeholderTextColor={colors.stone}
                secureTextEntry value={pw1} onChangeText={setPw1} autoCapitalize="none" />
              <TextInput style={styles.input} placeholder="Type it again" placeholderTextColor={colors.stone}
                secureTextEntry value={pw2} onChangeText={setPw2} autoCapitalize="none" />
              <TouchableOpacity style={styles.saveBtn} onPress={changePassword} disabled={busy}>
                {busy ? <ActivityIndicator color={colors.white} /> : <Text style={styles.saveText}>Save password</Text>}
              </TouchableOpacity>
            </View>
          )}
        </Section>

        <Section title="About">
          <Item icon="shield-checkmark-outline" tint={colors.green} label="Community guidelines"
            onPress={() => Alert.alert('Community guidelines',
              'Be kind. No harassment, hate, scams or fake tickets. Don’t share other people’s private details. ' +
              'Organizers can remove messages in their event chat. Report anything that breaks these rules from the ••• menu; repeat offenders lose access.')} />
          <Item icon="information-circle-outline" tint={colors.stone} label="Version"
            value={Constants.expoConfig?.version ?? '1.0.0'} last />
        </Section>

        <TouchableOpacity style={styles.logout} onPress={logOut}>
          <Ionicons name="log-out-outline" size={18} color={colors.white} />
          <Text style={styles.logoutText}>Log out</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.delete} onPress={deleteAccount} disabled={busy}>
          <Text style={styles.deleteText}>Delete account</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  )
}

function Item({ icon, tint, label, value, right, onPress, last }: {
  icon: ComponentProps<typeof Ionicons>['name']
  tint: string
  label: string
  value?: string
  right?: ReactNode
  onPress?: () => void
  last?: boolean
}) {
  const content = (
    <>
      <View style={[styles.itemIcon, { backgroundColor: tint + '26' }]}>
        <Ionicons name={icon} size={18} color={tint} />
      </View>
      <Text style={styles.itemLabel}>{label}</Text>
      {value ? <Text style={styles.itemValue} numberOfLines={1}>{value}</Text> : null}
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={16} color={colors.stone} /> : null)}
    </>
  )
  return onPress ? (
    <TouchableOpacity style={[styles.item, last && styles.itemLast]} onPress={onPress}>{content}</TouchableOpacity>
  ) : (
    <View style={[styles.item, last && styles.itemLast]}>{content}</View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  content: { padding: 16, paddingBottom: 60 },
  flex: { flex: 1 },
  muted: { fontSize: 13, color: colors.stone, marginTop: 2 },
  link: { fontSize: 14, fontWeight: '700', color: colors.accent },
  profileCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20,
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  profileName: { fontSize: 17, fontWeight: '700', color: colors.white },
  section: { marginTop: 22 },
  sectionTitle: { fontSize: 12, fontWeight: '700', color: colors.stone, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8, marginLeft: 4 },
  card: {
    backgroundColor: colors.nightMid, borderRadius: 20, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  item: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.nightLight,
  },
  itemLast: { borderBottomWidth: 0 },
  itemIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  itemLabel: { flex: 1, fontSize: 15, color: colors.white },
  itemValue: { fontSize: 13, color: colors.stone, maxWidth: '45%' },
  footnote: { fontSize: 12, color: colors.stone, marginTop: 8, marginHorizontal: 4, lineHeight: 17 },
  pwForm: { padding: 14, gap: 10 },
  input: {
    backgroundColor: colors.night, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11,
    color: colors.white, fontSize: 15, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.nightLight,
  },
  saveBtn: { backgroundColor: colors.accent, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  saveText: { fontSize: 15, fontWeight: '700', color: colors.white },
  logout: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 28,
    paddingVertical: 14, borderRadius: 16, backgroundColor: colors.nightMid,
  },
  logoutText: { fontSize: 15, fontWeight: '700', color: colors.white },
  delete: { alignItems: 'center', paddingVertical: 16 },
  deleteText: { fontSize: 14, fontWeight: '600', color: colors.like },
})
