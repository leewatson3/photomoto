import { BlurView } from 'expo-blur'
import type { ReactNode } from 'react'
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import colors from '../theme/colors'

// A frosted, translucent surface. iOS blurs what is behind it; Android gets
// the same tint without the blur, which is costly there in scrolling lists.
export default function Glass({
  children,
  style,
  intensity = 40,
  tint = colors.glass,
}: {
  children?: ReactNode
  style?: StyleProp<ViewStyle>
  intensity?: number
  // Fill colour on top of the blur (and on its own on Android).
  tint?: string
}) {
  if (Platform.OS === 'ios') {
    return (
      <BlurView intensity={intensity} tint="dark" style={[styles.base, style]}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: tint, opacity: 0.6 }]} pointerEvents="none" />
        {children}
      </BlurView>
    )
  }
  return <View style={[styles.base, { backgroundColor: tint }, style]}>{children}</View>
}

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glassBorder,
  },
})
