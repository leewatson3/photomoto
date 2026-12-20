// PhotoMoto palette: near-black with layered glass, white type, grey
// secondary text, a cool blue-violet accent and iridescent highlights
// (see theme/tokens.ts). Warm orange is kept only for LIVE badges.
const colors = {
  night: '#0A0A0C', // app background
  nightMid: '#16161A', // cards, inputs
  nightLight: '#2A2A30', // borders, raised elements
  stone: '#8E8E96', // secondary text
  dust: '#F2F2F5',
  dustMid: '#E2E2E8',
  white: '#FFFFFF',
  green: '#34C759',

  accent: '#5B68F2', // buttons, links, selection (white text passes AA)
  accentSoft: 'rgba(91,104,242,0.18)',
  live: '#FF5A36', // LIVE pill only

  glass: 'rgba(22,22,26,0.55)', // translucent surface over photos
  glassLight: 'rgba(255,255,255,0.08)', // translucent surface over the background
  glassBorder: 'rgba(255,255,255,0.12)',
}

export default colors
