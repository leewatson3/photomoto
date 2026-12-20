import { Ionicons } from '@expo/vector-icons'
import { CameraType, CameraView, useCameraPermissions } from 'expo-camera'
import { Image } from 'expo-image'
import * as ImageManipulator from 'expo-image-manipulator'
import { useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
    Alert,
    KeyboardAvoidingView, Platform, ScrollView,
    StyleSheet, Text,
    TextInput,
    TouchableOpacity,
    View
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { showSheet } from '../components/Sheet'
import { loadEvents } from '../lib/events'
import { loadMyProfile } from '../lib/profiles'
import { supabase } from '../lib/supabase'
import colors from '../theme/colors'

type PostEvent = { id: string; name: string; live: boolean; mine: boolean }

// Events a shoti can be posted to: live ones, and upcoming ones the user has a
// ticket for or organizes. Live and own events first.
async function loadPostEvents(): Promise<PostEvent[]> {
  const [events, payments, { data: { session } }] = await Promise.all([
    loadEvents().catch(() => []),
    supabase.from('payments').select('event_id').eq('status', 'paid'),
    supabase.auth.getSession(),
  ])
  const ticketEvents = new Set((payments.data ?? []).map((p) => p.event_id as string))
  return events
    .map((e) => ({
      id: e.id,
      name: e.name,
      live: e.status === 'live',
      mine: ticketEvents.has(e.id) || e.organizerId === session?.user.id,
    }))
    .filter((e) => e.live || e.mine)
    .sort((a, b) => Number(b.live && b.mine) - Number(a.live && a.mine) || Number(b.live) - Number(a.live))
}

type Mode = 'Photo' | 'Video' | 'Burst'
type Screen = 'camera' | 'preview'

const VIDEO_DURATION = 3

export default function CameraScreen() {
  const [facing, setFacing] = useState<CameraType>('back')
  const [zoom, setZoom] = useState(0)
  const [mode, setMode] = useState<Mode>('Photo')
  const [isRecording, setIsRecording] = useState(false)
  const [timer, setTimer] = useState(VIDEO_DURATION)
  const [permission, requestPermission] = useCameraPermissions()
  const [screen, setScreen] = useState<Screen>('camera')
  const [photoUri, setPhotoUri] = useState<string | null>(null)
  const [caption, setCaption] = useState('')
  const [uploading, setUploading] = useState(false)
  const cameraRef = useRef<CameraView>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const zoomBase = useRef(0)
  const params = useLocalSearchParams<{ eventId?: string }>()
  const [postEvents, setPostEvents] = useState<PostEvent[]>([])
  const [eventId, setEventId] = useState<string | null>(null)

  // Refresh the event choices each time the tab opens; an event page can
  // open the camera with its own id preselected.
  useFocusEffect(useCallback(() => {
    let alive = true
    loadPostEvents().then((list) => {
      if (!alive) return
      setPostEvents(list)
      setEventId((current) => {
        if (params.eventId && list.some((e) => e.id === params.eventId)) return params.eventId
        if (current && list.some((e) => e.id === current)) return current
        return list.find((e) => e.live && e.mine)?.id ?? list.find((e) => e.live)?.id ?? null
      })
    })
    return () => { alive = false }
  }, [params.eventId]))

  const postEvent = postEvents.find((e) => e.id === eventId) ?? null

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [])

  if (!permission) return <View style={styles.container} />

  if (!permission.granted) {
    return (
      <View style={styles.permissionScreen}>
        <Text style={styles.permissionText}>
          PhotoMoto needs camera access to take shotis.
        </Text>
        <TouchableOpacity style={styles.permissionBtn} onPress={requestPermission}>
          <Text style={styles.permissionBtnText}>Allow Camera</Text>
        </TouchableOpacity>
      </View>
    )
  }

  async function takePhoto() {
    if (!cameraRef.current) return
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.8 })
      if (photo) {
        setPhotoUri(photo.uri)
        setScreen('preview')
      }
    } catch {
      Alert.alert('Error', 'Could not take photo.')
    }
  }

  async function startVideo() {
    if (!cameraRef.current || isRecording) return
    setIsRecording(true)
    setTimer(VIDEO_DURATION)

    let remaining = VIDEO_DURATION
    timerRef.current = setInterval(() => {
      remaining -= 1
      setTimer(remaining)
      if (remaining <= 0) {
        clearInterval(timerRef.current!)
        stopVideo()
      }
    }, 1000)

    try {
      await cameraRef.current.recordAsync({ maxDuration: VIDEO_DURATION })
    } catch (e) {
      console.log('Video error:', e)
    }
  }

  async function stopVideo() {
    if (!cameraRef.current) return
    if (timerRef.current) clearInterval(timerRef.current)
    cameraRef.current.stopRecording()
    setIsRecording(false)
    setTimer(VIDEO_DURATION)
    Alert.alert('Video saved', `${VIDEO_DURATION}s boomerang captured.`)
  }

  function handleShutter() {
    if (mode === 'Photo' || mode === 'Burst') {
      takePhoto()
    } else if (mode === 'Video') {
      if (isRecording) stopVideo()
      else startVideo()
    }
  }

  function flipCamera() {
    setFacing(facing === 'back' ? 'front' : 'back')
  }

  async function uploadPhoto() {
    if (!photoUri) return
    setUploading(true)

    try {
      // Get current user
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        Alert.alert('Error', 'You must be logged in to upload.')
        setUploading(false)
        return
      }

      // Resize image to save storage
      const manipulated = await ImageManipulator.manipulateAsync(
        photoUri,
        [{ resize: { width: 1080 } }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
      )

      // Read the resized file straight into a buffer for upload.
      const response = await fetch(manipulated.uri)
      const arrayBuffer = await response.arrayBuffer()

      // Upload to Supabase Storage
      const fileName = `${user.id}/${Date.now()}.jpg`
      const { error: uploadError } = await supabase.storage
        .from('photos')
        .upload(fileName, arrayBuffer, {
          contentType: 'image/jpeg',
          upsert: false,
        })

      if (uploadError) {
        Alert.alert('Upload failed', uploadError.message)
        setUploading(false)
        return
      }

      // Get public URL
      const { data: { publicUrl } } = supabase.storage
        .from('photos')
        .getPublicUrl(fileName)

      // Name from the profile, falling back to the sign-up name.
      const profile = await loadMyProfile()
      const name = profile?.display_name || user.user_metadata?.full_name || 'Photographer'
      const initials = name
        .split(' ')
        .map((n: string) => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2)

      // Save to photos table
      const { error: dbError } = await supabase
        .from('photos')
        .insert({
          user_id: user.id,
          user_name: name,
          initials,
          caption: caption || null,
          event_name: postEvent?.name ?? '',
          event_id: postEvent?.id ?? null,
          image_url: publicUrl,
        })

      if (dbError) {
        Alert.alert('Error saving photo', dbError.message)
        setUploading(false)
        return
      }

      // Success
      Alert.alert('Shoti posted', 'Your photo is now live in the feed.')
      setCaption('')
      setPhotoUri(null)
      setScreen('camera')

    } catch (e: any) {
      Alert.alert('Error', e.message ?? 'Something went wrong.')
    }

    setUploading(false)
  }

  const pinchGesture = Gesture.Pinch()
    .onStart(() => { zoomBase.current = zoom })
    .onUpdate((e) => {
      if (isRecording) return
      const newZoom = Math.min(Math.max(zoomBase.current + (e.scale - 1) * 0.1, 0), 0.5)
      setZoom(newZoom)
    })

  const progress = ((VIDEO_DURATION - timer) / VIDEO_DURATION) * 100

  // ── PREVIEW SCREEN ──────────────────────────────────────
  if (screen === 'preview' && photoUri) {
    return (
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView contentContainerStyle={styles.previewContent}>

          {/* Header */}
          <View style={styles.previewHeader}>
            <TouchableOpacity style={styles.previewBackBtn} onPress={() => setScreen('camera')}>
              <Ionicons name="chevron-back" size={18} color={colors.accent} />
              <Text style={styles.previewBack}>Retake</Text>
            </TouchableOpacity>
            <Text style={styles.previewTitle}>Post shoti</Text>
            <View style={{ width: 80 }} />
          </View>

          {/* Photo preview */}
          <View style={styles.previewImageWrap}>
            <Image
              source={{ uri: photoUri }}
              style={styles.previewImage}
              contentFit="cover"
              accessibilityLabel="Photo ready to post"
            />
          </View>

          {/* Event to post to */}
          <View style={styles.previewEventRow}>
            <TouchableOpacity
              style={styles.previewEventPill}
              onPress={() => showSheet({
                title: 'Post to which event?',
                message: postEvents.length ? undefined : 'Events you have tickets for, and live events, show up here.',
                options: [
                  ...postEvents.map((e) => ({
                    label: e.live ? `${e.name} · live` : e.name,
                    icon: (e.live ? 'radio-outline' : 'calendar-outline') as 'radio-outline' | 'calendar-outline',
                    selected: e.id === eventId,
                    onPress: () => setEventId(e.id),
                  })),
                  { label: 'No event', icon: 'close-circle-outline', selected: eventId === null, onPress: () => setEventId(null) },
                ],
              })}
              accessibilityLabel="Choose event"
            >
              {postEvent?.live && <View style={styles.liveDot} />}
              <Text style={styles.previewEventText}>{postEvent?.name ?? 'No event'}</Text>
              <Ionicons name="chevron-down" size={14} color={colors.white} />
            </TouchableOpacity>
          </View>

          {/* Caption */}
          <TextInput
            style={styles.captionInput}
            placeholder="Add a caption... (optional)"
            placeholderTextColor={colors.stone}
            value={caption}
            onChangeText={setCaption}
            multiline
            maxLength={500}
          />

          {/* Post button */}
          <TouchableOpacity
            style={[styles.postBtn, uploading && styles.postBtnDisabled]}
            onPress={uploadPhoto}
            disabled={uploading}
          >
            <Text style={styles.postBtnText}>
              {uploading ? 'Posting...' : postEvent ? 'Post to event' : 'Post to feed'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.discardBtn}
            onPress={() => {
              setPhotoUri(null)
              setScreen('camera')
            }}
          >
            <Text style={styles.discardText}>Discard</Text>
          </TouchableOpacity>

        </ScrollView>
      </KeyboardAvoidingView>
    )
  }

  // ── CAMERA SCREEN ────────────────────────────────────────
  return (
    <View style={styles.container}>

      <GestureDetector gesture={pinchGesture}>
        <View style={styles.cameraContainer}>
          <CameraView
            style={styles.camera}
            facing={facing}
            ref={cameraRef}
            zoom={zoom}
            mode={mode === 'Video' ? 'video' : 'picture'}
          />

          <View style={styles.cameraOverlay}>

            <View style={styles.eventPill}>
              <View style={styles.liveDot} />
              <Text style={styles.eventPillText}>Blankets & Wine · 347 shooting</Text>
            </View>

            {isRecording && (
              <View style={styles.recordingBanner}>
                <View style={styles.recordingDot} />
                <Text style={styles.recordingText}>REC · {timer}s</Text>
                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${progress}%` }]} />
                </View>
              </View>
            )}

            <View style={[styles.corner, styles.cornerTL]} />
            <View style={[styles.corner, styles.cornerTR]} />
            <View style={[styles.corner, styles.cornerBL]} />
            <View style={[styles.corner, styles.cornerBR]} />

            <View style={styles.zoomBar}>
              <TouchableOpacity
                style={[styles.zoomBtn, zoom === 0 && styles.zoomBtnActive]}
                onPress={() => !isRecording && setZoom(0)}
              >
                <Text style={[styles.zoomText, isRecording && styles.zoomTextDisabled]}>1×</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.zoomBtn, zoom === 0.1 && styles.zoomBtnActive]}
                onPress={() => !isRecording && setZoom(0.1)}
              >
                <Text style={[styles.zoomText, isRecording && styles.zoomTextDisabled]}>2×</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.zoomBtn, zoom === 0.2 && styles.zoomBtnActive]}
                onPress={() => !isRecording && setZoom(0.2)}
              >
                <Text style={[styles.zoomText, isRecording && styles.zoomTextDisabled]}>3×</Text>
              </TouchableOpacity>
            </View>

          </View>
        </View>
      </GestureDetector>

      <View style={styles.bottomBar}>

        <View style={styles.modeTabs}>
          {(['Video', 'Photo', 'Burst'] as Mode[]).map((m) => (
            <TouchableOpacity key={m} onPress={() => !isRecording && setMode(m)}>
              <Text style={m === mode ? styles.modeTabActive : styles.modeTabInactive}>
                {m}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.shutterRow}>

          <View style={styles.thumbnail}>
            <Ionicons name="images-outline" size={22} color={colors.white} />
          </View>

          <TouchableOpacity
            style={[styles.shutterBtn, isRecording && styles.shutterBtnRecording]}
            onPress={handleShutter}
          >
            <View style={[
              styles.shutterInner,
              mode === 'Video' && styles.shutterInnerVideo,
              isRecording && styles.shutterInnerRecording,
            ]} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.flipBtn, isRecording && styles.flipBtnDisabled]}
            onPress={() => !isRecording && flipCamera()}
          >
            <Ionicons name="camera-reverse-outline" size={24} color={colors.white} />
          </TouchableOpacity>

        </View>

        {mode === 'Video' && !isRecording && (
          <Text style={styles.videoHint}>Tap to record · {VIDEO_DURATION}s boomerang</Text>
        )}

      </View>

    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111',
  },
  permissionScreen: {
    flex: 1,
    backgroundColor: colors.night,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 20,
  },
  permissionText: {
    fontSize: 16,
    color: colors.white,
    textAlign: 'center',
    lineHeight: 24,
  },
  permissionBtn: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingHorizontal: 28,
    paddingVertical: 14,
  },
  permissionBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.white,
  },
  cameraContainer: {
    flex: 1,
    position: 'relative',
  },
  camera: {
    flex: 1,
  },
  cameraOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  eventPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: 'rgba(232,64,123,0.85)',
    borderRadius: 99,
    paddingHorizontal: 14,
    paddingVertical: 6,
    gap: 6,
    marginTop: 56,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 99,
    backgroundColor: '#7CFF6B',
  },
  eventPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.white,
  },
  recordingBanner: {
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 6,
    minWidth: 160,
    marginTop: 12,
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 99,
    backgroundColor: '#FF3B30',
    alignSelf: 'center',
  },
  recordingText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.white,
    letterSpacing: 1,
  },
  progressTrack: {
    width: 120,
    height: 3,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 99,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent,
    borderRadius: 99,
  },
  corner: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderColor: colors.accent,
    borderWidth: 2,
  },
  cornerTL: {
    top: 100,
    left: 40,
    borderRightWidth: 0,
    borderBottomWidth: 0,
  },
  cornerTR: {
    top: 100,
    right: 40,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
  },
  cornerBL: {
    bottom: 20,
    left: 40,
    borderRightWidth: 0,
    borderTopWidth: 0,
  },
  cornerBR: {
    bottom: 20,
    right: 40,
    borderLeftWidth: 0,
    borderTopWidth: 0,
  },
  zoomBar: {
    position: 'absolute',
    bottom: 30,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  zoomBtn: {
    backgroundColor: 'rgba(0,0,0,0.4)',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 99,
  },
  zoomBtnActive: {
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  zoomText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.white,
  },
  zoomTextDisabled: {
    color: 'rgba(255,255,255,0.3)',
  },
  bottomBar: {
    backgroundColor: '#111',
    paddingBottom: 32,
    paddingTop: 12,
  },
  modeTabs: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 28,
    marginBottom: 20,
  },
  modeTabActive: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.white,
    borderBottomWidth: 2,
    borderBottomColor: colors.accent,
    paddingBottom: 2,
  },
  modeTabInactive: {
    fontSize: 14,
    color: colors.stone,
  },
  shutterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 48,
  },
  thumbnail: {
    width: 48,
    height: 48,
    borderRadius: 10,
    backgroundColor: '#333',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterBtn: {
    width: 72,
    height: 72,
    borderRadius: 99,
    borderWidth: 3,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterBtnRecording: {
    borderColor: '#FF3B30',
  },
  shutterInner: {
    width: 58,
    height: 58,
    borderRadius: 99,
    backgroundColor: colors.white,
  },
  shutterInnerVideo: {
    backgroundColor: '#FF3B30',
  },
  shutterInnerRecording: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: '#FF3B30',
  },
  flipBtn: {
    width: 48,
    height: 48,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flipBtnDisabled: {
    opacity: 0.3,
  },
  videoHint: {
    textAlign: 'center',
    fontSize: 11,
    color: colors.stone,
    marginTop: 10,
  },
  previewContent: {
    flexGrow: 1,
    backgroundColor: colors.night,
    paddingBottom: 40,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 56,
    paddingBottom: 14,
    backgroundColor: colors.nightMid,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.nightLight,
  },
  previewBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 80,
  },
  previewBack: {
    fontSize: 16,
    color: colors.accent,
  },
  previewTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.white,
  },
  previewImageWrap: {
    margin: 18,
  },
  previewImage: {
    height: 300,
    backgroundColor: colors.nightMid,
    borderRadius: 16,
  },
  previewEventRow: {
    paddingHorizontal: 18,
    marginBottom: 14,
  },
  previewEventPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(232,64,123,0.2)',
    borderRadius: 99,
    paddingHorizontal: 12,
    paddingVertical: 5,
    gap: 6,
  },
  previewEventText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.accent,
  },
  captionInput: {
    backgroundColor: colors.nightMid,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.white,
    borderWidth: 0.5,
    borderColor: colors.nightLight,
    marginHorizontal: 18,
    marginBottom: 14,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  postBtn: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginHorizontal: 18,
    marginBottom: 12,
  },
  postBtnDisabled: {
    opacity: 0.6,
  },
  postBtnText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.white,
  },
  discardBtn: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  discardText: {
    fontSize: 14,
    color: colors.stone,
  },
})