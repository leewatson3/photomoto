import AsyncStorage from '@react-native-async-storage/async-storage'
import { createClient } from '@supabase/supabase-js'
import { AppState, Platform } from 'react-native'

const SUPABASE_URL = 'https://lvhpjfgmqlehdqcqvbft.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx2aHBqZmdtcWxlaGRxY3F2YmZ0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM4NjgyMzUsImV4cCI6MjA4OTQ0NDIzNX0.XLu-J3PqZpNW2aXB9E6Kq65nDM4xg248Xi_7MU4J6Io'

// Keep the login on the phone so people stay signed in between launches.
// On web (static export) the default browser storage is used instead.
const isNative = Platform.OS !== 'web'

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    ...(isNative ? { storage: AsyncStorage } : {}),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
})

// Refresh the session only while the app is open, as Supabase recommends for
// React Native.
if (isNative) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh()
    else supabase.auth.stopAutoRefresh()
  })
}
