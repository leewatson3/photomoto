import * as Location from 'expo-location'
import { Alert, Linking, Platform } from 'react-native'
import type { MapsApp } from './settings'

export type Coords = { latitude: number; longitude: number }

export type Place = {
  venue: string
  address?: string | null
  latitude?: number | null
  longitude?: number | null
}

function hasCoords(p: Place): p is Place & Coords {
  return typeof p.latitude === 'number' && typeof p.longitude === 'number'
}

function placeQuery(p: Place): string {
  return [p.venue, p.address].filter(Boolean).join(', ')
}

// Turn-by-turn directions in the user's chosen maps app. Google Maps and Waze
// links open the app when it's installed and the website when it isn't.
export function directionsUrl(place: Place, app: MapsApp): string {
  const dest = hasCoords(place) ? `${place.latitude},${place.longitude}` : placeQuery(place)
  const q = encodeURIComponent(dest)
  if (app === 'apple' && Platform.OS === 'ios') return `https://maps.apple.com/?daddr=${q}`
  if (app === 'waze') {
    return hasCoords(place)
      ? `https://waze.com/ul?ll=${q}&navigate=yes`
      : `https://waze.com/ul?q=${q}&navigate=yes`
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=driving`
}

// The spot on a map without starting navigation, e.g. to check a pin.
export function mapUrl(place: Place): string {
  const q = encodeURIComponent(hasCoords(place) ? `${place.latitude},${place.longitude}` : placeQuery(place))
  return `https://www.google.com/maps/search/?api=1&query=${q}`
}

export async function openDirections(place: Place, app: MapsApp): Promise<void> {
  try {
    await Linking.openURL(directionsUrl(place, app))
  } catch {
    Alert.alert('Couldn’t open maps', 'Check that a maps app or a web browser is installed.')
  }
}

export async function openMap(place: Place): Promise<void> {
  try {
    await Linking.openURL(mapUrl(place))
  } catch {
    Alert.alert('Couldn’t open maps', 'Check that a maps app or a web browser is installed.')
  }
}

// Straight-line distance in km.
export function distanceKm(a: Coords, b: Coords): number {
  const R = 6371
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.latitude - a.latitude)
  const dLon = toRad(b.longitude - a.longitude)
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(100, Math.round(km * 10) * 100)} m away`
  if (km < 10) return `${km.toFixed(1)} km away`
  return `${Math.round(km)} km away`
}

async function ensurePermission(): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync()
  if (current.granted) return true
  if (!current.canAskAgain) return false
  const asked = await Location.requestForegroundPermissionsAsync()
  return asked.granted
}

// Where the phone is now, or null if the user said no or it can't be found.
export async function currentCoords(): Promise<Coords | null> {
  try {
    if (!(await ensurePermission())) return null
    const last = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60 * 1000 })
    const pos = last ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
    return { latitude: pos.coords.latitude, longitude: pos.coords.longitude }
  } catch {
    return null
  }
}

// Same, but always a fresh, accurate fix: for pinning a venue on the spot.
export async function preciseCoords(): Promise<Coords | null> {
  try {
    if (!(await ensurePermission())) return null
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
    return { latitude: pos.coords.latitude, longitude: pos.coords.longitude }
  } catch {
    return null
  }
}

// Address text to coordinates, using the phone's own geocoder (no API key).
export async function geocode(address: string): Promise<Coords | null> {
  try {
    await ensurePermission()
    const results = await Location.geocodeAsync(address)
    const first = results[0]
    return first ? { latitude: first.latitude, longitude: first.longitude } : null
  } catch {
    return null
  }
}

// Coordinates to a short readable address, best effort.
export async function reverseGeocode(c: Coords): Promise<string | null> {
  try {
    const [r] = await Location.reverseGeocodeAsync(c)
    if (!r) return null
    return [r.name, r.street, r.district ?? r.subregion, r.city].filter(Boolean)
      .filter((v, i, all) => all.indexOf(v) === i).join(', ') || null
  } catch {
    return null
  }
}

function validCoords(lat: number, lng: number): Coords | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { latitude: lat, longitude: lng }
}

function coordsInText(text: string): Coords | null {
  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, // place data: most precise
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/, // map centre
    /[?&](?:q|query|ll|destination|daddr)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i,
    /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/, // bare "lat, lng"
  ]
  for (const p of patterns) {
    const m = p.exec(text)
    if (m) {
      const c = validCoords(Number(m[1]), Number(m[2]))
      if (c) return c
    }
  }
  return null
}

// Coordinates from a Google Maps link (full or maps.app.goo.gl short link) or
// a "lat, lng" pair, as copied from Google Maps' Share button.
export async function coordsFromMapsLink(input: string): Promise<Coords | null> {
  const text = input.trim()
  const direct = coordsInText(text)
  if (direct) return direct
  if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]+\/maps)/i.test(text)) return null
  try {
    // Short links redirect to the full URL, which has the coordinates.
    const res = await fetch(text, { method: 'GET' })
    const fromUrl = coordsInText(res.url)
    if (fromUrl) return fromUrl
    const body = await res.text()
    return coordsInText(body.slice(0, 200000))
  } catch {
    return null
  }
}
