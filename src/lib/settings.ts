import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useState } from 'react'
import { Platform } from 'react-native'

// Preferences kept on the phone. Account-level choices (profile, privacy)
// live in public.profiles instead, so they follow the user across devices.
export type MapsApp = 'google' | 'apple' | 'waze'
export type JohnteLanguage = 'en' | 'sw' | 'sheng'
export type EventSort = 'soonest' | 'nearest'

export type Settings = {
  mapsApp: MapsApp
  johnteLanguage: JohnteLanguage
  eventSort: EventSort
}

const KEY = 'photomoto.settings.v1'

export const DEFAULT_SETTINGS: Settings = {
  mapsApp: 'google',
  johnteLanguage: 'en',
  eventSort: 'soonest',
}

let current: Settings = DEFAULT_SETTINGS
let loaded: Promise<Settings> | null = null
const listeners = new Set<(s: Settings) => void>()

function sanitize(raw: Partial<Settings>): Settings {
  const s = { ...DEFAULT_SETTINGS, ...raw }
  if (!['google', 'apple', 'waze'].includes(s.mapsApp)) s.mapsApp = 'google'
  if (s.mapsApp === 'apple' && Platform.OS !== 'ios') s.mapsApp = 'google'
  if (!['en', 'sw', 'sheng'].includes(s.johnteLanguage)) s.johnteLanguage = 'en'
  if (!['soonest', 'nearest'].includes(s.eventSort)) s.eventSort = 'soonest'
  return s
}

export function loadSettings(): Promise<Settings> {
  if (!loaded) {
    loaded = AsyncStorage.getItem(KEY)
      .then((raw) => {
        current = sanitize(raw ? JSON.parse(raw) : {})
        listeners.forEach((l) => l(current))
        return current
      })
      .catch(() => current)
  }
  return loaded
}

export function getSettings(): Settings {
  return current
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  current = sanitize({ ...current, ...patch })
  listeners.forEach((l) => l(current))
  await AsyncStorage.setItem(KEY, JSON.stringify(current)).catch(() => {})
}

export function useSettings(): Settings {
  const [s, setS] = useState(current)
  useEffect(() => {
    listeners.add(setS)
    loadSettings()
    return () => { listeners.delete(setS) }
  }, [])
  return s
}
