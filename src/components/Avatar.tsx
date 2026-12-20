import { Image } from 'expo-image'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { initialsOf } from '../lib/profiles'
import colors from '../theme/colors'
import { AVATAR_TONES } from '../theme/tokens'

// A person's photo, or their initials on a colour picked from their id so the
// same person always gets the same colour.
export default function Avatar({
  uri,
  name,
  id,
  size = 40,
}: {
  uri?: string | null
  name?: string | null
  id?: string | null
  size?: number
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const seed = (id ?? name ?? '').split('').reduce((n, c) => n + c.charCodeAt(0), 0)
  const tone = AVATAR_TONES[seed % AVATAR_TONES.length]
  const showImage = !!uri && failed !== uri

  return (
    <View style={[styles.frame, { width: size, height: size, borderRadius: size / 2, backgroundColor: tone }]}>
      {showImage ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          onError={() => setFailed(uri)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text style={[styles.initials, { fontSize: Math.max(10, size * 0.36) }]}>{initialsOf(name)}</Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  initials: { fontWeight: '800', color: colors.white },
})
