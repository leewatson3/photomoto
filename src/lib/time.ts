// Timestamps from Supabase.
//
// public.photos.created_at is `timestamp without time zone`, filled by now()
// on a database that runs in UTC, so PostgREST returns it with no zone, e.g.
// "2026-12-19T19:40:05.36". JavaScript's Date reads a zone-less date-time as
// the phone's local time, which put every post 3 hours in the past in Nairobi.
// Treat zone-less values as UTC; values that already carry a zone
// (timestamptz columns, e.g. "…+00:00" or "…Z") are parsed as they are.
const HAS_ZONE = /(Z|[+-]\d{2}(:?\d{2})?)$/i

export function parseDbTime(value: string): Date {
  const iso = value.trim().replace(' ', 'T')
  return new Date(HAS_ZONE.test(iso) ? iso : iso + 'Z')
}

export function timeAgo(value: string, now: number = Date.now()): string {
  const diff = now - parseDbTime(value).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d ago`
  const d = parseDbTime(value)
  return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}`
}

// "10:41 PM" in the phone's time zone.
export function formatClock(value: string): string {
  const d = parseDbTime(value)
  const h = d.getHours()
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
