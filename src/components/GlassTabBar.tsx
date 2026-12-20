import { Ionicons } from '@expo/vector-icons'
import { LinearGradient } from 'expo-linear-gradient'
import type { Tabs } from 'expo-router'
import type { ComponentProps } from 'react'
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import colors from '../theme/colors'
import { IRIDESCENT, RADIUS, SHADOW } from '../theme/tokens'
import Glass from './Glass'

type IconName = ComponentProps<typeof Ionicons>['name']
type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0]

// The tabs shown, in order; the middle one is the raised Shoot button.
const ITEMS: { route: string; label: string; icon: IconName; active: IconName }[] = [
  { route: 'index', label: 'Feed', icon: 'home-outline', active: 'home' },
  { route: 'explore', label: 'Events', icon: 'ticket-outline', active: 'ticket' },
  { route: 'camera', label: 'Shoot', icon: 'camera-outline', active: 'camera' },
  { route: 'swipe', label: 'Review', icon: 'heart-outline', active: 'heart' },
  { route: 'profile', label: 'Profile', icon: 'person-outline', active: 'person' },
]
const CENTER = 'camera'
// Without a real blur (Android, web) see-through text behind it looks messy, so it is solid there.
const BAR_TINT = Platform.OS === 'ios' ? 'rgba(28,28,34,0.7)' : 'rgb(24,24,30)'

// A floating, frosted pill with thin line icons.
export default function GlassTabBar({ state, emitter, navigateToTab }: TabBarProps) {
  const insets = useSafeAreaInsets()
  const current = state.routes[state.index]?.name

  function go(routeName: string) {
    const route = state.routes.find((r) => r.name === routeName)
    if (!route) return
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
    if (current !== routeName && !event.defaultPrevented) navigateToTab(route.key)
  }

  return (
    <View style={[styles.wrap, { bottom: Math.max(insets.bottom, 12) }]} pointerEvents="box-none">
      <Glass style={styles.bar} intensity={60} tint={BAR_TINT}>
        {ITEMS.map((item) => {
          const focused = current === item.route
          if (item.route === CENTER) {
            return (
              <TouchableOpacity key={item.route} onPress={() => go(item.route)} style={styles.centerHit}
                accessibilityRole="button" accessibilityLabel={item.label}>
                <LinearGradient colors={IRIDESCENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.centerBtn}>
                  <Ionicons name="camera" size={24} color={colors.night} />
                </LinearGradient>
              </TouchableOpacity>
            )
          }
          return (
            <TouchableOpacity key={item.route} onPress={() => go(item.route)} style={styles.item}
              accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={item.label}>
              <Ionicons name={focused ? item.active : item.icon} size={23}
                color={focused ? colors.white : 'rgba(255,255,255,0.55)'} />
              <View style={[styles.dot, focused && styles.dotOn]} />
            </TouchableOpacity>
          )
        })}
      </Glass>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 20, right: 20, alignItems: 'center' },
  bar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around',
    width: '100%', maxWidth: 420, height: 66, borderRadius: RADIUS.pill, paddingHorizontal: 8, ...SHADOW,
  },
  item: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', gap: 5 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: 'transparent' },
  dotOn: { backgroundColor: colors.white },
  centerHit: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerBtn: {
    width: 52, height: 52, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center',
    shadowColor: IRIDESCENT[1], shadowOpacity: 0.8, shadowRadius: 14, shadowOffset: { width: 0, height: 0 },
    elevation: 10,
  },
})
