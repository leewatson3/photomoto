import { Ionicons } from '@expo/vector-icons'
import { useEffect, useState, type ComponentProps } from 'react'
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import colors from '../theme/colors'

// A bottom sheet of choices, shown from anywhere with showSheet(). Android's
// Alert allows only three buttons, so menus longer than that use this.
export type SheetOption = {
  label: string
  icon?: ComponentProps<typeof Ionicons>['name']
  destructive?: boolean
  selected?: boolean
  onPress: () => void
}

type SheetRequest = { title?: string; message?: string; options: SheetOption[] }

let show: ((r: SheetRequest) => void) | null = null

export function showSheet(request: SheetRequest) {
  show?.(request)
}

// Mount once, near the root of the app.
export function SheetHost() {
  const [request, setRequest] = useState<SheetRequest | null>(null)
  const insets = useSafeAreaInsets()

  useEffect(() => {
    show = setRequest
    return () => { show = null }
  }, [])

  const close = () => setRequest(null)

  return (
    <Modal visible={request !== null} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.handle} />
        {request?.title ? <Text style={styles.title}>{request.title}</Text> : null}
        {request?.message ? <Text style={styles.message}>{request.message}</Text> : null}
        {request?.options.map((o, i) => (
          <TouchableOpacity
            key={i}
            style={styles.option}
            onPress={() => { close(); setTimeout(o.onPress, 250) }}
            accessibilityRole="button"
          >
            {o.icon && <Ionicons name={o.icon} size={20} color={o.destructive ? colors.like : colors.white} />}
            <Text style={[styles.optionText, o.destructive && { color: colors.like }]}>{o.label}</Text>
            {o.selected && <Ionicons name="checkmark" size={20} color={colors.accent} />}
          </TouchableOpacity>
        ))}
        <TouchableOpacity style={styles.cancel} onPress={close} accessibilityRole="button">
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    backgroundColor: colors.nightMid, borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 16, paddingTop: 8,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.nightLight, marginBottom: 12 },
  title: { fontSize: 16, fontWeight: '700', color: colors.white, marginBottom: 4 },
  message: { fontSize: 13, color: colors.stone, marginBottom: 8, lineHeight: 19 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.nightLight,
  },
  optionText: { flex: 1, fontSize: 15, color: colors.white },
  cancel: { paddingVertical: 14, alignItems: 'center', marginTop: 6 },
  cancelText: { fontSize: 15, fontWeight: '600', color: colors.stone },
})
