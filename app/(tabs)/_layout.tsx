import { Ionicons } from '@expo/vector-icons'
import type { Session } from '@supabase/supabase-js'
import { Tabs, useRouter, type Href } from 'expo-router'
import * as Notifications from 'expo-notifications'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native'
import { initialsOf, loadProfile } from '../../src/lib/profiles'
import { registerForPush, urlFromResponse } from '../../src/lib/push'
import { supabase } from '../../src/lib/supabase'
import GlassTabBar from '../../src/components/GlassTabBar'
import PhotoImage from '../../src/components/PhotoImage'
import LoginScreen from '../../src/screens/LoginScreen'
import colors from '../../src/theme/colors'
import { SERIF, TAB_BAR_SPACE } from '../../src/theme/tokens'

export default function TabLayout() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [initials, setInitials] = useState('?')
  const [avatar, setAvatar] = useState<string | null>(null)
  const router = useRouter()
  const userId = session?.user.id ?? null

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
    })
    return () => subscription.unsubscribe()
  }, [])

  // The header button shows the profile photo, or initials until there is one.
  useEffect(() => {
    if (!userId) return
    let alive = true
    loadProfile(userId).then((p) => {
      if (!alive) return
      setInitials(initialsOf(p?.display_name || session?.user.user_metadata?.full_name))
      setAvatar(p?.avatar_url ?? null)
    })
    return () => { alive = false }
  }, [userId, session])

  // Signed in: make sure this phone can get notifications.
  useEffect(() => {
    if (userId) registerForPush()
  }, [userId])

  // A tapped notification opens its screen (also when it launched the app).
  const response = Notifications.useLastNotificationResponse()
  const handled = useRef<string | null>(null)
  useEffect(() => {
    const url = urlFromResponse(response)
    const id = response?.notification.request.identifier ?? null
    if (!userId || !url || !id || handled.current === id) return
    handled.current = id
    router.push(url as Href)
  }, [response, userId, router])

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.night, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color={colors.white} />
      </View>
    )
  }

  if (!session) {
    return <LoginScreen onLogin={() => {}} />
  }

  return (
    <Tabs
      tabBar={(props) => <GlassTabBar {...props} />}
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: colors.night },
        headerShadowVisible: false,
        headerTintColor: colors.white,
        headerTitleStyle: {
          fontFamily: SERIF,
          fontSize: 22,
          fontWeight: 'normal',
          color: colors.white,
        },
        // Keep content clear of the floating tab bar.
        sceneStyle: { backgroundColor: colors.night, paddingBottom: TAB_BAR_SPACE },
        headerRight: () => (
          <TouchableOpacity
            onPress={() => router.push('/(tabs)/profile')}
            style={{
              width: 36,
              height: 36,
              borderRadius: 12,
              backgroundColor: colors.nightLight,
              borderWidth: 1,
              borderColor: colors.glassBorder,
              alignItems: 'center',
              justifyContent: 'center',
              marginRight: 16,
              overflow: 'hidden',
            }}
            accessibilityLabel="Your profile"
          >
            {avatar
              ? <PhotoImage uri={avatar} style={{ width: 36, height: 36 }} iconSize={14} />
              : <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.white }}>{initials}</Text>}
          </TouchableOpacity>
        ),
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'PhotoMoto',
          tabBarLabel: 'Feed',
          // The feed draws its own header and runs under the tab bar.
          headerShown: false,
          sceneStyle: { backgroundColor: colors.night },
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="images-outline" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="camera"
        options={{
          title: 'Shoot',
          tabBarLabel: 'Shoot',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="camera-outline" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: 'Events',
          tabBarLabel: 'Events',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="ticket-outline" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="swipe"
        options={{
          title: 'Review',
          tabBarLabel: 'Review',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="heart-outline" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          href: null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="johnte"
        options={{
          title: 'Johnte AI',
          href: null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="sparkles-outline" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="sell"
        options={{
          title: 'Sell tickets',
          href: null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="pricetags-outline" size={size} color={color as string} />
          ),
        }}
      />
      <Tabs.Screen
        name="highlights"
        options={{
          title: 'Highlights',
          href: null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="star-outline" size={size} color={color as string} />
          ),
        }}
      />
    </Tabs>
  )
}