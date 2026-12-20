import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import type { ComponentProps, ReactNode } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import colors from '../theme/colors'

// Back button, title and optional actions, for screens outside the tab bar.
export default function ScreenHeader({
  title,
  subtitle,
  right,
  onBack,
}: {
  title: string
  subtitle?: string
  right?: ReactNode
  onBack?: () => void
}) {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/(tabs)')))
  return (
    <View style={[styles.bar, { paddingTop: insets.top + 4 }]}>
      <TouchableOpacity onPress={back} style={styles.iconBtn} accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={24} color={colors.white} />
      </TouchableOpacity>
      <View style={styles.titleWrap}>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      <View style={styles.right}>{right}</View>
    </View>
  )
}

export function HeaderButton({ icon, label, onPress }: {
  icon: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
}) {
  return (
    <TouchableOpacity onPress={onPress} style={styles.iconBtn} accessibilityLabel={label}>
      <Ionicons name={icon} size={22} color={colors.white} />
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 6,
    backgroundColor: colors.night,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.nightLight,
  },
  iconBtn: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  titleWrap: { flex: 1, paddingHorizontal: 4 },
  title: { fontSize: 18, fontWeight: '700', color: colors.white },
  subtitle: { fontSize: 12, color: colors.stone, marginTop: 1 },
  right: { flexDirection: 'row', alignItems: 'center' },
})
