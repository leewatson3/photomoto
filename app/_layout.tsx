import { useColorScheme } from '@/hooks/use-color-scheme'
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import 'react-native-reanimated'
import { SheetHost } from '../src/components/Sheet'
import { loadSettings } from '../src/lib/settings'

export const unstable_settings = {
  anchor: '(tabs)',
}

// Read saved preferences (maps app, Johnte's language, event sort) once at startup.
loadSettings()

// Screens outside the tab bar draw their own headers.
const PUSHED = [
  'gate/[eventId]',
  'my-tickets',
  'event/[id]/index',
  'event/[id]/chat',
  'checkout/[eventId]',
  'messages/index',
  'messages/[threadId]',
  'user/[id]',
  'settings/index',
  'settings/profile',
  'settings/blocked',
  'sell/[eventId]',
]

export default function RootLayout() {
  const colorScheme = useColorScheme()
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
          {PUSHED.map((name) => (
            <Stack.Screen key={name} name={name} options={{ headerShown: false }} />
          ))}
        </Stack>
        <SheetHost />
        <StatusBar style="auto" />
      </ThemeProvider>
    </GestureHandlerRootView>
  )
}
