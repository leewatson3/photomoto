import { Platform } from 'react-native'

// Warm-to-purple sunset: story rings, the logo, the Shoot button, primary buttons.
export const SUNSET = ['#FFB547', '#FF6B5B', '#E8407B', '#8B5CF6'] as const
// Cooler blend for secondary highlights.
export const AURORA = ['#4CA8FF', '#8B5CF6', '#E8407B'] as const

// Light serif for the wordmark and large titles; system fonts, no download.
export const SERIF = Platform.select({ ios: 'Georgia', android: 'serif', default: 'serif' })

export const RADIUS = { card: 24, tile: 18, pill: 999 } as const

// Room the floating tab bar takes at the bottom of each tab screen.
export const TAB_BAR_SPACE = 104

// Soft drop shadow for floating surfaces.
export const SHADOW = Platform.select({
  ios: { shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 18, shadowOffset: { width: 0, height: 10 } },
  default: { elevation: 12 },
})

// Colourful avatar backgrounds, deep enough for white initials.
export const AVATAR_TONES = ['#C2306A', '#7047D6', '#D9503B', '#14967A', '#2F7FD6', '#C27B1F'] as const
