import { Ionicons } from '@expo/vector-icons'
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera'
import * as Haptics from 'expo-haptics'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { parseTicketCode, verdictFor, type CheckInResult, type Verdict } from '../lib/gate'
import { supabase } from '../lib/supabase'
import { formatClock } from '../lib/time'
import colors from '../theme/colors'

// How long a result stays up before the scanner takes the next code.
const RESULT_MS = 2500
// The camera reports the same code many times a second; ignore repeats.
const SAME_CODE_MS = 4000

const TONE = {
  ok: { bg: colors.green, icon: 'checkmark-circle' },
  warn: { bg: '#C98A0B', icon: 'alert-circle' },
  bad: { bg: '#C0392B', icon: 'close-circle' },
} as const

type Summary = { sold: number; checkedIn: number }

async function fetchSummary(eventId: string): Promise<Summary | null> {
  const { data } = await supabase.rpc('event_check_in_summary', { p_event_id: eventId })
  const row = Array.isArray(data) ? data[0] : null
  return row ? { sold: row.sold, checkedIn: row.checked_in } : null
}

export default function GateScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { eventId, name } = useLocalSearchParams<{ eventId: string; name?: string }>()
  const [permission, requestPermission] = useCameraPermissions()
  const [checking, setChecking] = useState(false)
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const busy = useRef(false)
  const lastCode = useRef<{ data: string; at: number } | null>(null)
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadSummary = useCallback(() => {
    fetchSummary(eventId).then((s) => { if (s) setSummary(s) })
  }, [eventId])

  useEffect(() => {
    let alive = true
    fetchSummary(eventId).then((s) => { if (alive && s) setSummary(s) })
    return () => {
      alive = false
      if (dismissTimer.current) clearTimeout(dismissTimer.current)
    }
  }, [eventId])

  const dismiss = useCallback(() => {
    if (dismissTimer.current) clearTimeout(dismissTimer.current)
    dismissTimer.current = null
    setVerdict(null)
    busy.current = false
  }, [])

  const show = useCallback((v: Verdict) => {
    setVerdict(v)
    Haptics.notificationAsync(
      v.tone === 'ok' ? Haptics.NotificationFeedbackType.Success
        : v.tone === 'warn' ? Haptics.NotificationFeedbackType.Warning
          : Haptics.NotificationFeedbackType.Error
    ).catch(() => {})
    dismissTimer.current = setTimeout(dismiss, RESULT_MS)
  }, [dismiss])

  const onScanned = useCallback(async ({ data }: BarcodeScanningResult) => {
    const now = Date.now()
    if (busy.current) return
    if (lastCode.current && lastCode.current.data === data && now - lastCode.current.at < SAME_CODE_MS) return
    busy.current = true
    lastCode.current = { data, at: now }

    const ticket = parseTicketCode(data)
    if (!ticket) {
      show({ tone: 'bad', title: 'Not a PhotoMoto ticket', detail: 'This QR code isn’t a ticket.' })
      return
    }

    setChecking(true)
    const { data: result, error } = await supabase.rpc('check_in_ticket', {
      p_event_id: eventId,
      p_reference: ticket.reference,
      p_tier_id: ticket.tierId,
    })
    setChecking(false)

    if (error || !result) {
      // Nothing was recorded, so the same code can be scanned again at once.
      lastCode.current = null
      show({ tone: 'bad', title: 'Couldn’t check', detail: 'No connection to PhotoMoto. Scan again.' })
      return
    }
    const r = result as CheckInResult
    show(verdictFor(r, formatClock))
    if (r.result === 'admitted') loadSummary()
  }, [eventId, loadSummary, show])

  if (!permission) return <View style={styles.container} />

  if (!permission.granted) {
    return (
      <View style={[styles.container, styles.center, { padding: 32 }]}>
        <Ionicons name="qr-code-outline" size={56} color={colors.orange} />
        <Text style={styles.permTitle}>Camera needed to scan tickets</Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
          <Text style={styles.primaryText}>Allow camera</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.back()} style={{ marginTop: 16 }}>
          <Text style={styles.link}>Go back</Text>
        </TouchableOpacity>
      </View>
    )
  }

  const tone = verdict ? TONE[verdict.tone] : null

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={verdict ? undefined : onScanned}
      />

      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.white} />
        </TouchableOpacity>
        <View style={styles.flex}>
          <Text style={styles.title} numberOfLines={1}>{name || 'Gate'}</Text>
          <Text style={styles.sub}>
            {summary ? `${summary.checkedIn} of ${summary.sold} checked in` : 'Scan tickets'}
          </Text>
        </View>
      </View>

      {!verdict && (
        <View style={styles.center} pointerEvents="none">
          <View style={styles.frame} />
          <Text style={styles.hint}>{checking ? 'Checking…' : 'Point at the ticket’s QR code'}</Text>
          {checking && <ActivityIndicator color={colors.white} style={{ marginTop: 12 }} />}
        </View>
      )}

      {verdict && tone && (
        <TouchableOpacity activeOpacity={0.9} onPress={dismiss}
          style={[styles.result, { backgroundColor: tone.bg }]}>
          <Ionicons name={tone.icon} size={96} color={colors.white} />
          <Text style={styles.resultTitle}>{verdict.title}</Text>
          {verdict.detail ? <Text style={styles.resultDetail}>{verdict.detail}</Text> : null}
          <Text style={styles.resultHint}>Tap to scan the next ticket</Text>
        </TouchableOpacity>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  header: {
    position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingBottom: 12, backgroundColor: 'rgba(28,26,24,0.75)',
  },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '700', color: colors.white },
  sub: { fontSize: 13, color: colors.dustMid, marginTop: 2 },
  frame: { width: 240, height: 240, borderRadius: 24, borderWidth: 3, borderColor: colors.white },
  hint: {
    marginTop: 20, color: colors.white, fontSize: 15, fontWeight: '600',
    backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, overflow: 'hidden',
  },
  result: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 3, alignItems: 'center', justifyContent: 'center', padding: 32 },
  resultTitle: { fontSize: 36, fontWeight: '800', color: colors.white, marginTop: 12, textAlign: 'center' },
  resultDetail: { fontSize: 18, color: colors.white, marginTop: 10, textAlign: 'center' },
  resultHint: { position: 'absolute', bottom: 48, fontSize: 14, color: 'rgba(255,255,255,0.85)' },
  permTitle: { fontSize: 18, fontWeight: '700', color: colors.white, marginVertical: 16, textAlign: 'center' },
  primaryBtn: { backgroundColor: colors.orange, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 28 },
  primaryText: { color: colors.white, fontWeight: '700', fontSize: 15 },
  link: { color: colors.stone, fontSize: 14 },
})
