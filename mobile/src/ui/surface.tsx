// A faint wash behind headers and a local pool of colour behind profile portraits.
// SVG keeps the same gradient and transparent edges on both native renderers.
import { StyleSheet } from 'react-native'
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg'

import { useTheme } from './theme'

export function Wash({ color, height }: { color?: string; height: number | string }) {
  const t = useTheme()
  return (
    <Svg width="100%" height={height} style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
      <Defs>
        {color ? (
          <RadialGradient id="wash" cx="50%" cy="58%" rx="50%" ry="42%">
            <Stop offset="0" stopColor={color} stopOpacity={0.24} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        ) : (
          <LinearGradient id="wash" x1="0%" y1="0%" x2="15%" y2="100%">
            <Stop offset="0" stopColor={t.wash} />
            <Stop offset="1" stopColor={t.bg} />
          </LinearGradient>
        )}
      </Defs>
      <Rect width="100%" height="100%" fill="url(#wash)" />
    </Svg>
  )
}
