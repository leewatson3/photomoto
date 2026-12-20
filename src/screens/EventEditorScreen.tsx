import { Ionicons } from '@expo/vector-icons'
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useLocalSearchParams, useRouter } from 'expo-router'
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
import PhotoImage from '../components/PhotoImage'
import ScreenHeader from '../components/ScreenHeader'
import { CATEGORIES, formatEventDate, formatEventTime, type Category } from '../lib/events'
import {
  coordsFromMapsLink,
  geocode,
  openMap,
  preciseCoords,
  reverseGeocode,
  type Coords,
} from '../lib/maps'
import { pickAndUploadImage } from '../lib/profiles'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

// Create or edit an event's details: /sell/new or /sell/<event id>.
// Tickets and prices are managed on the Sell tickets screen.

function defaultStart(): Date {
  const d = new Date()
  d.setDate(d.getDate() + 7)
  d.setHours(18, 0, 0, 0)
  return d
}

export default function EventEditorScreen() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>()
  const isNew = eventId === 'new'
  const router = useRouter()
  const [loading, setLoading] = useState(!isNew)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [category, setCategory] = useState<Category>('music')
  const [description, setDescription] = useState('')
  const [cover, setCover] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [start, setStart] = useState<Date>(defaultStart)
  const [doorsNote, setDoorsNote] = useState('')
  const [venue, setVenue] = useState('')
  const [address, setAddress] = useState('')
  const [pin, setPin] = useState<Coords | null>(null)
  const [link, setLink] = useState('')
  const [locating, setLocating] = useState<'gps' | 'address' | 'link' | null>(null)
  const [hasSales, setHasSales] = useState(false)

  useEffect(() => {
    if (isNew) return
    let alive = true
    Promise.all([
      supabase.from('events')
        .select('name, category, description, cover_url, starts_at, doors_note, venue, address, latitude, longitude')
        .eq('id', eventId).maybeSingle(),
      supabase.rpc('event_going_counts', { p_event_ids: [eventId] }),
    ]).then(([{ data, error }, going]) => {
      if (!alive) return
      if (error || !data) {
        Alert.alert('Couldn’t load this event', 'Please try again.')
        router.back()
        return
      }
      setName(data.name)
      setCategory((CATEGORIES.find((c) => c.id === data.category)?.id ?? 'other') as Category)
      setDescription(data.description ?? '')
      setCover(data.cover_url)
      setStart(new Date(data.starts_at))
      setDoorsNote(data.doors_note ?? '')
      setVenue(data.venue)
      setAddress(data.address ?? '')
      setPin(data.latitude !== null && data.longitude !== null ? { latitude: data.latitude, longitude: data.longitude } : null)
      setHasSales(((going.data ?? [])[0]?.going ?? 0) > 0)
      setLoading(false)
    })
    return () => { alive = false }
  }, [eventId, isNew, router])

  function pickDate(mode: 'date' | 'time') {
    DateTimePickerAndroid.open({
      value: start,
      mode,
      is24Hour: false,
      minimumDate: mode === 'date' ? new Date() : undefined,
      onChange: (e, d) => {
        if (e.type !== 'set' || !d) return
        const next = new Date(start)
        if (mode === 'date') next.setFullYear(d.getFullYear(), d.getMonth(), d.getDate())
        else next.setHours(d.getHours(), d.getMinutes(), 0, 0)
        setStart(next)
      },
    })
  }

  async function useMyLocation() {
    setLocating('gps')
    const c = await preciseCoords()
    setLocating(null)
    if (!c) return Alert.alert('Location unavailable', 'Allow location for PhotoMoto, or find the venue by address instead.')
    setPin(c)
    if (!address.trim()) {
      const found = await reverseGeocode(c)
      if (found) setAddress(found)
    }
  }

  async function findAddress() {
    const q = [venue, address].map((s) => s.trim()).filter(Boolean).join(', ')
    if (!q) return Alert.alert('Hold on', 'Type the venue name or address first.')
    setLocating('address')
    const c = await geocode(q)
    setLocating(null)
    if (!c) return Alert.alert('Not found', 'Try a fuller address, paste a Google Maps link, or pin it from the venue with “Use my location”.')
    setPin(c)
  }

  async function useLink() {
    if (!link.trim()) return
    setLocating('link')
    const c = await coordsFromMapsLink(link)
    setLocating(null)
    if (!c) return Alert.alert('Couldn’t read that link', 'In Google Maps, find the venue, tap Share and copy the link, then paste it here.')
    setPin(c)
    setLink('')
  }

  async function changeCover() {
    setUploading(true)
    const url = await pickAndUploadImage('events', { width: 1600, aspect: [16, 9] })
    setUploading(false)
    if (url) setCover(url)
  }

  async function save() {
    const n = name.trim()
    const v = venue.trim()
    if (!n) return Alert.alert('Hold on', 'Give your event a name.')
    if (!v) return Alert.alert('Hold on', 'Add the venue name.')
    if (isNew && start.getTime() < Date.now()) return Alert.alert('Hold on', 'The start time is in the past.')
    if (!pin) {
      const go = await new Promise<boolean>((resolve) => Alert.alert(
        'No map pin',
        'Without a pin, “Directions” searches for the venue by name and may land in the wrong place. Save anyway?',
        [{ text: 'Add pin', style: 'cancel', onPress: () => resolve(false) }, { text: 'Save anyway', onPress: () => resolve(true) }],
      ))
      if (!go) return
    }

    const row = {
      name: n,
      category,
      description: description.trim(),
      cover_url: cover,
      starts_at: start.toISOString(),
      doors_note: doorsNote.trim() || null,
      venue: v,
      address: address.trim(),
      latitude: pin?.latitude ?? null,
      longitude: pin?.longitude ?? null,
    }
    setSaving(true)
    const result = isNew
      ? await supabase.from('events').insert(row).select('id').single()
      : await supabase.from('events').update(row).eq('id', eventId).select('id').single()
    setSaving(false)
    if (result.error) {
      console.log('event_save_failed', result.error.message)
      return Alert.alert('Couldn’t save', 'Please check the details and try again.')
    }
    if (isNew) {
      // Straight to adding the first ticket type: events without one aren't listed.
      router.replace({ pathname: '/(tabs)/sell', params: { addTierFor: result.data.id } })
    } else {
      router.back()
    }
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <ScreenHeader title="Edit event" />
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      </View>
    )
  }

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader
        title={isNew ? 'New event' : 'Edit event'}
        right={
          <TouchableOpacity onPress={save} disabled={saving} style={styles.headerSave}>
            {saving ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.headerSaveText}>{isNew ? 'Next' : 'Save'}</Text>}
          </TouchableOpacity>
        }
      />
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {/* Cover */}
          <TouchableOpacity style={styles.cover} onPress={changeCover} disabled={uploading}>
            {cover ? (
              <PhotoImage uri={cover} style={StyleSheet.absoluteFill} />
            ) : (
              <View style={styles.coverEmpty}>
                <Ionicons name="image-outline" size={32} color={colors.stone} />
                <Text style={styles.muted}>Add a cover picture (poster or flyer)</Text>
              </View>
            )}
            {uploading && <View style={styles.coverBusy}><ActivityIndicator color={colors.white} /></View>}
          </TouchableOpacity>
          {cover && (
            <TouchableOpacity onPress={() => setCover(null)}><Text style={styles.remove}>Remove cover</Text></TouchableOpacity>
          )}

          <Label text="Event name" />
          <Input value={name} onChangeText={setName} maxLength={120} placeholder="e.g. Sunset Sessions Vol. 3" />

          <Label text="Category" />
          <View style={styles.chips}>
            {CATEGORIES.map((c) => (
              <TouchableOpacity key={c.id} style={[styles.chip, category === c.id && styles.chipOn]} onPress={() => setCategory(c.id)}>
                <Ionicons name={c.icon} size={13} color={category === c.id ? colors.white : colors.stone} />
                <Text style={[styles.chipText, category === c.id && { color: colors.white }]}>{c.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Label text="About" />
          <Input value={description} onChangeText={setDescription} maxLength={2000} multiline
            placeholder="Line-up, dress code, age limit, what’s included, parking…" />

          {/* When */}
          <Label text="Starts" />
          {Platform.OS === 'android' ? (
            <View style={styles.row}>
              <TouchableOpacity style={[styles.pickBtn, styles.flex]} onPress={() => pickDate('date')}>
                <Ionicons name="calendar-outline" size={16} color={colors.white} />
                <Text style={styles.pickText}>{formatEventDate(start)}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.pickBtn} onPress={() => pickDate('time')}>
                <Ionicons name="time-outline" size={16} color={colors.white} />
                <Text style={styles.pickText}>{formatEventTime(start)}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.iosPicker}>
              <DateTimePicker value={start} mode="datetime" display="compact" themeVariant="dark"
                minimumDate={isNew ? new Date() : undefined}
                onChange={(_, d) => { if (d) setStart(d) }} />
            </View>
          )}
          {hasSales && <Text style={styles.warn}>Tickets are sold for this event. If you change the time, post an update so buyers know.</Text>}

          <Label text="Doors note (optional)" />
          <Input value={doorsNote} onChangeText={setDoorsNote} maxLength={60} placeholder="e.g. Doors 5 PM · Ends late" />

          {/* Where */}
          <Label text="Venue" />
          <Input value={venue} onChangeText={setVenue} maxLength={120} placeholder="e.g. The Alchemist" />
          <Label text="Address or directions" />
          <Input value={address} onChangeText={setAddress} maxLength={200} placeholder="e.g. Parklands Rd, Westlands, Nairobi" />

          <View style={styles.pinCard}>
            <View style={styles.pinHead}>
              <Ionicons name={pin ? 'location' : 'location-outline'} size={20} color={pin ? colors.green : colors.stone} />
              <Text style={styles.pinTitle}>{pin ? 'Venue pinned on the map' : 'Pin the venue for Google Maps directions'}</Text>
            </View>
            {pin && (
              <View style={styles.pinRow}>
                <Text style={styles.muted}>{pin.latitude.toFixed(5)}, {pin.longitude.toFixed(5)}</Text>
                <TouchableOpacity onPress={() => openMap({ venue, address, ...pin })}>
                  <Text style={styles.link}>Check on map</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setPin(null)}><Text style={styles.removeInline}>Clear</Text></TouchableOpacity>
              </View>
            )}
            <View style={styles.row}>
              <PinBtn icon="locate" label="Use my location" busy={locating === 'gps'} onPress={useMyLocation} />
              <PinBtn icon="search" label="Find address" busy={locating === 'address'} onPress={findAddress} />
            </View>
            <Text style={styles.help}>Or paste a Google Maps link (Share → Copy link):</Text>
            <View style={styles.row}>
              <TextInput style={[styles.input, styles.flex]} value={link} onChangeText={setLink}
                placeholder="https://maps.app.goo.gl/…" placeholderTextColor={colors.stone}
                autoCapitalize="none" autoCorrect={false} />
              <TouchableOpacity style={[styles.pickBtn, !link.trim() && { opacity: 0.5 }]} onPress={useLink} disabled={!link.trim()}>
                {locating === 'link' ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={styles.pickText}>Use</Text>}
              </TouchableOpacity>
            </View>
            <Text style={styles.help}>“Use my location” is the most accurate when you’re at the venue.</Text>
          </View>

          <TouchableOpacity style={styles.saveBtn} onPress={save} disabled={saving}>
            {saving ? <ActivityIndicator color={colors.white} /> : (
              <Text style={styles.saveText}>{isNew ? 'Create event and add tickets' : 'Save changes'}</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}

function Label({ text }: { text: string }) {
  return <Text style={styles.label}>{text}</Text>
}

function Input(props: {
  value: string
  onChangeText: (v: string) => void
  maxLength: number
  placeholder?: string
  multiline?: boolean
}) {
  return (
    <TextInput
      style={[styles.input, props.multiline && { minHeight: 100, textAlignVertical: 'top' }]}
      placeholderTextColor={colors.stone}
      {...props}
    />
  )
}

function PinBtn({ icon, label, busy, onPress }: {
  icon: 'locate' | 'search'
  label: string
  busy: boolean
  onPress: () => void
}) {
  return (
    <TouchableOpacity style={[styles.pickBtn, styles.flex]} onPress={onPress} disabled={busy}>
      {busy ? <ActivityIndicator size="small" color={colors.white} /> : <Ionicons name={icon} size={16} color={colors.white} />}
      <Text style={styles.pickText}>{label}</Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  content: { padding: 16, paddingBottom: 60 },
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  headerSave: { paddingHorizontal: 12, paddingVertical: 8 },
  headerSaveText: { fontSize: 16, fontWeight: '700', color: colors.accent },
  cover: {
    height: 180, borderRadius: 18, overflow: 'hidden', backgroundColor: colors.nightMid,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  coverEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  coverBusy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  remove: { fontSize: 13, color: colors.stone, textAlign: 'center', marginTop: 8 },
  removeInline: { fontSize: 13, color: colors.stone },
  label: { fontSize: 13, fontWeight: '700', color: colors.stone, marginTop: 18, marginBottom: 6 },
  input: {
    backgroundColor: colors.nightMid, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11,
    color: colors.white, fontSize: 15, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 99,
    backgroundColor: colors.nightMid, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.stone },
  pickBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.nightLight, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
  },
  pickText: { fontSize: 14, fontWeight: '600', color: colors.white },
  iosPicker: { alignItems: 'flex-start' },
  warn: { fontSize: 12, color: colors.gold, marginTop: 8, lineHeight: 17 },
  pinCard: {
    marginTop: 16, padding: 14, gap: 10, borderRadius: 16, backgroundColor: colors.nightMid,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  pinHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pinTitle: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.white },
  pinRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  help: { fontSize: 12, color: colors.stone, lineHeight: 17 },
  muted: { fontSize: 13, color: colors.stone },
  link: { fontSize: 13, fontWeight: '700', color: colors.accent },
  saveBtn: { marginTop: 24, backgroundColor: colors.accent, borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  saveText: { fontSize: 15, fontWeight: '700', color: colors.white },
})
