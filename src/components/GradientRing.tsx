import { LinearGradient } from 'expo-linear-gradient'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import colors from '../theme/colors'
import { SUNSET } from '../theme/tokens'

// A round avatar inside a sunset-gradient ring, like a story bubble.
// `seen` swaps the gradient for a quiet grey ring.
export default function GradientRing({
  size,
  ring = 2.5,
  gap = 2.5,
  seen = false,
  children,
}: {
  size: number // outer diameter
  ring?: number
  gap?: number
  seen?: boolean
  children: ReactNode
}) {
  const inner = size - 2 * (ring + gap)
  const ringStyle = { width: size, height: size, borderRadius: size / 2, padding: ring }
  const body = (
    <View style={[styles.gap, { borderRadius: (size - 2 * ring) / 2, padding: gap }]}>
      <View style={[styles.inner, { width: inner, height: inner, borderRadius: inner / 2 }]}>{children}</View>
    </View>
  )
  if (seen) return <View style={[ringStyle, { backgroundColor: colors.nightLight }]}>{body}</View>
  return (
    <LinearGradient colors={SUNSET} start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }} style={ringStyle}>
      {body}
    </LinearGradient>
  )
}

const styles = StyleSheet.create({
  gap: { flex: 1, backgroundColor: colors.night },
  inner: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
})
