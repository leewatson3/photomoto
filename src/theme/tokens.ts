import { Platform } from 'react-native'

// Soft pink → periwinkle → gold, for the logo, the Shoot button and rings.
export const IRIDESCENT = ['#FF9AD5', '#9DB4FF', '#FFD98A'] as const

// Light serif for the wordmark and large titles; system fonts, no download.
export const SERIF = Platform.select({ ios: 'Georgia', android: 'serif', default: 'serif' })

export const RADIUS = { card: 28, tile: 18, pill: 999 } as const

// Room the floating tab bar takes at the bottom of each tab screen.
export const TAB_BAR_SPACE = 104

// Soft drop shadow for floating surfaces.
export const SHADOW = Platform.select({
  ios: { shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 18, shadowOffset: { width: 0, height: 10 } },
  default: { elevation: 12 },
})

// Muted, cool avatar backgrounds (white initials stay readable on each).
export const AVATAR_TONES = ['#3B4170', '#2D5550', '#5A3F6B', '#5C4A2E', '#2F4766', '#5E3446'] as const
