import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg'
import { IRIDESCENT } from '../theme/tokens'

// The PhotoMoto mark: a four-point sparkle in the iridescent gradient.
export default function IridescentStar({ size = 22 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Defs>
        <LinearGradient id="pm-iri" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={IRIDESCENT[0]} />
          <Stop offset="0.5" stopColor={IRIDESCENT[1]} />
          <Stop offset="1" stopColor={IRIDESCENT[2]} />
        </LinearGradient>
      </Defs>
      <Path
        d="M12 0 C12.9 6.6 17.4 11.1 24 12 C17.4 12.9 12.9 17.4 12 24 C11.1 17.4 6.6 12.9 0 12 C6.6 11.1 11.1 6.6 12 0 Z"
        fill="url(#pm-iri)"
      />
    </Svg>
  )
}
