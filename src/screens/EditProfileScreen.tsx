import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import Avatar from '../components/Avatar'
import ScreenHeader from '../components/ScreenHeader'
import { CATEGORIES } from '../lib/events'
import { loadMyProfile, pickAndUploadImage, updateMyProfile, type Profile } from '../lib/profiles'
import colors from '../theme/colors'

export default function EditProfileScreen() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [city, setCity] = useState('')
  const [bio, setBio] = useState('')
  const [interests, setInterests] = useState<string[]>([])
  const [avatar, setAvatar] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    loadMyProfile().then((p) => {
      if (!p) return
      setProfile(p)
      setName(p.display_name)
      setUsername(p.username ?? '')
      setCity(p.home_city)
      setBio(p.bio)
      setInterests(p.interests)
      setAvatar(p.avatar_url)
    })
  }, [])

  async function changePhoto() {
    setUploading(true)
    const url = await pickAndUploadImage('avatar', { width: 512, aspect: [1, 1] })
    setUploading(false)
    if (url) setAvatar(url)
  }

  async function save() {
    const display = name.trim()
    const handle = username.trim().toLowerCase().replace(/^@/, '')
    if (!display) return Alert.alert('Hold on', 'Add your name so people know who you are.')
    if (handle && !/^[a-z0-9_]{3,20}$/.test(handle)) {
      return Alert.alert('Hold on', 'Usernames are 3–20 characters: letters, numbers and underscores.')
    }
    setSaving(true)
    const err = await updateMyProfile({
      display_name: display,
      username: handle || null,
      home_city: city.trim(),
      bio: bio.trim(),
      interests,
      avatar_url: avatar,
    })
    setSaving(false)
    if (err) return Alert.alert('Couldn’t save', err)
    router.back()
  }

  function toggleInterest(id: string) {
    setInterests((list) => (list.includes(id) ? list.filter((i) => i !== id) : [...list, id]))
  }

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader
        title="Edit profile"
        right={
          <TouchableOpacity onPress={save} disabled={saving || !profile} style={styles.saveBtn}>
            {saving ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.saveText}>Save</Text>}
          </TouchableOpacity>
        }
      />
      {!profile ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : (
        <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <TouchableOpacity style={styles.avatarWrap} onPress={changePhoto} disabled={uploading}>
              <Avatar uri={avatar} name={name} id={profile.id} size={104} />
              <View style={styles.cameraBadge}>
                {uploading ? <ActivityIndicator size="small" color={colors.white} /> : <Ionicons name="camera" size={16} color={colors.white} />}
              </View>
            </TouchableOpacity>
            {avatar && (
              <TouchableOpacity onPress={() => setAvatar(null)} style={{ alignSelf: 'center' }}>
                <Text style={styles.removePhoto}>Remove photo</Text>
              </TouchableOpacity>
            )}

            <Field label="Name" value={name} onChangeText={setName} maxLength={60} placeholder="Your name" />
            <Field label="Username" value={username} onChangeText={setUsername} maxLength={21}
              placeholder="e.g. wanjiku_k" autoCapitalize="none" prefix="@" />
            <Field label="City" value={city} onChangeText={setCity} maxLength={60} placeholder="e.g. Nairobi" />
            <Field label="Bio" value={bio} onChangeText={setBio} maxLength={160} placeholder="A line about you" multiline />
            <Text style={styles.count}>{bio.length}/160</Text>

            <Text style={styles.label}>What are you into?</Text>
            <Text style={styles.help}>We show these kinds of events first.</Text>
            <View style={styles.chips}>
              {CATEGORIES.filter((c) => c.id !== 'other').map((c) => {
                const on = interests.includes(c.id)
                return (
                  <TouchableOpacity key={c.id} style={[styles.chip, on && styles.chipOn]} onPress={() => toggleInterest(c.id)}
                    accessibilityState={{ selected: on }}>
                    <Ionicons name={c.icon} size={14} color={on ? colors.white : colors.stone} />
                    <Text style={[styles.chipText, on && { color: colors.white }]}>{c.label}</Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </View>
  )
}

function Field(props: {
  label: string
  value: string
  onChangeText: (v: string) => void
  maxLength: number
  placeholder?: string
  multiline?: boolean
  autoCapitalize?: 'none' | 'sentences'
  prefix?: string
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <View style={styles.inputWrap}>
        {props.prefix && <Text style={styles.prefix}>{props.prefix}</Text>}
        <TextInput
          style={[styles.input, props.multiline && { minHeight: 70, textAlignVertical: 'top' }]}
          value={props.value}
          onChangeText={props.onChangeText}
          maxLength={props.maxLength}
          placeholder={props.placeholder}
          placeholderTextColor={colors.stone}
          multiline={props.multiline}
          autoCapitalize={props.autoCapitalize}
          autoCorrect={props.autoCapitalize !== 'none'}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  content: { padding: 16, paddingBottom: 60 },
  saveBtn: { paddingHorizontal: 12, paddingVertical: 8 },
  saveText: { fontSize: 16, fontWeight: '700', color: colors.accent },
  avatarWrap: { alignSelf: 'center', marginVertical: 10 },
  cameraBadge: {
    position: 'absolute', right: 0, bottom: 0, width: 34, height: 34, borderRadius: 17,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.night,
  },
  removePhoto: { fontSize: 13, color: colors.stone, marginBottom: 6 },
  field: { marginTop: 14 },
  label: { fontSize: 13, fontWeight: '700', color: colors.stone, marginBottom: 6, marginTop: 4 },
  help: { fontSize: 12, color: colors.stone, marginBottom: 10 },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.nightMid, borderRadius: 12,
    paddingHorizontal: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  prefix: { fontSize: 15, color: colors.stone, marginRight: 2 },
  input: { flex: 1, color: colors.white, fontSize: 15, paddingVertical: 11 },
  count: { fontSize: 11, color: colors.stone, alignSelf: 'flex-end', marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99,
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.stone },
})
