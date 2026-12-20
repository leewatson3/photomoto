import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { useState } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import colors from '../theme/colors'

// A post photo from Supabase Storage. expo-image keeps decoded images in
// memory and files on disk, so scrolling back or reopening a screen doesn't
// download them again. Shows a plain image icon when there is no photo or it
// fails to load.
export default function PhotoImage({
  uri,
  recyclingKey,
  style,
  iconSize = 48,
  backgroundColor = colors.nightMid,
  onAspect,
}: {
  uri: string | null | undefined
  // Pass the post id when used inside a list so recycled rows don't flash
  // the previous row's photo.
  recyclingKey?: string
  style?: StyleProp<ViewStyle>
  iconSize?: number
  backgroundColor?: string
  // Reports the photo's width / height once it loads, so a frame can match it.
  onAspect?: (aspect: number) => void
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null)
  const showImage = !!uri && failedUri !== uri

  return (
    <View style={[styles.frame, { backgroundColor }, style]}>
      {showImage ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={150}
          recyclingKey={recyclingKey}
          onError={() => setFailedUri(uri)}
          onLoad={onAspect ? (e) => {
            const { width, height } = e.source
            if (width > 0 && height > 0) onAspect(width / height)
          } : undefined}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Ionicons name="image-outline" size={iconSize} color="rgba(255,255,255,0.45)" />
      )}
    </View>
  )
}

// Warm the cache for photos the user is about to see.
export function prefetchPhotos(uris: (string | null | undefined)[]) {
  const list = uris.filter((u): u is string => !!u)
  if (list.length > 0) Image.prefetch(list, 'memory-disk').catch(() => {})
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
