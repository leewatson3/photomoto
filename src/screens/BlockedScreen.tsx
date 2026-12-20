import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Avatar from '../components/Avatar'
import ScreenHeader from '../components/ScreenHeader'
import { loadBlockedIds, loadProfiles, unblockUser, type Profile } from '../lib/profiles'
import colors from '../theme/colors'

export default function BlockedScreen() {
  const [people, setPeople] = useState<{ id: string; profile: Profile | null }[] | null>(null)

  const load = useCallback(async () => {
    const ids = [...(await loadBlockedIds())]
    const profiles = await loadProfiles(ids)
    setPeople(ids.map((id) => ({ id, profile: profiles.get(id) ?? null })))
  }, [])

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function unblock(id: string, name: string) {
    Alert.alert(`Unblock ${name}?`, 'They’ll be able to message you again, depending on your privacy settings.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unblock', onPress: async () => {
          if (await unblockUser(id)) setPeople((list) => (list ?? []).filter((p) => p.id !== id))
          else Alert.alert('Couldn’t unblock', 'Please try again.')
        },
      },
    ])
  }

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <ScreenHeader title="Blocked people" />
      {people === null ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : (
        <FlatList
          data={people}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ padding: 16, flexGrow: 1 }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="shield-checkmark-outline" size={44} color={colors.nightLight} />
              <Text style={styles.emptyText}>You haven’t blocked anyone. Block someone from their profile or a message.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const name = item.profile?.display_name || 'PhotoMoto user'
            return (
              <View style={styles.row}>
                <Avatar uri={item.profile?.avatar_url} name={name} id={item.id} size={44} />
                <Text style={styles.name} numberOfLines={1}>{name}</Text>
                <TouchableOpacity style={styles.btn} onPress={() => unblock(item.id, name)}>
                  <Text style={styles.btnText}>Unblock</Text>
                </TouchableOpacity>
              </View>
            )
          }}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.night },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  name: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.white },
  btn: { backgroundColor: colors.nightLight, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  btnText: { fontSize: 13, fontWeight: '700', color: colors.white },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  emptyText: { fontSize: 14, color: colors.stone, textAlign: 'center', lineHeight: 20 },
})
