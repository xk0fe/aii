// System typography, berry actions and cool grouped surfaces throughout the phone app.
import { Platform, useColorScheme } from 'react-native'

const light = {
  dark: false,
  wash: '#FFE1ED',
  sidebar: '#EBE9F5',
  bg: '#F3F3F8',
  page: '#FFFFFF', // where you read: the chat
  surface: '#FFFFFF',
  fg: '#1D1C22',
  fg2: '#676571', // the lowest contrast any text you have to read uses
  fg3: '#767480', // icons, placeholders and disabled only
  line: 'rgba(60,60,67,0.14)',
  lineStrong: 'rgba(0,0,0,0.14)',
  fill: 'rgba(120,120,128,0.12)', // secondary buttons, fields, code
  fillPressed: 'rgba(120,120,128,0.2)',
  accent: '#BB1B5B', // selection and links; primary buttons are the brand's
  working: '#1F9D55', // dots
  workingInk: '#1A7F45',
  waiting: '#C62265', // the needs-you dot
  waitingInk: '#AD1956',
  needsTint: 'rgba(198,34,101,0.10)',
  danger: '#D92D20',
  ctxWarm: '#C62265',
  ctxHot: '#D92D20',
  // brand
  brand: '#C62265',
  onBrand: '#FFFFFF',
  brandInk: '#C62265', // brand text
  // older names the screens use, now on the tokens above
  btn: 'rgba(120,120,128,0.12)',
  btnPressed: 'rgba(120,120,128,0.2)',
  card: '#FFFFFF',
  panel: '#F3F3F8',
  field: 'rgba(120,120,128,0.12)',
  codeBg: 'rgba(120,120,128,0.12)',
  track: 'rgba(0,0,0,0.08)',
  link: '#BB1B5B',
  idle: '#767480',
  starting: '#767480',
  blocked: '#767480',
  blockedInk: '#676571',
}

export type Theme = typeof light

const dark: Theme = {
  ...light,
  dark: true,
  wash: '#402539',
  sidebar: '#292733',
  bg: '#19191E',
  page: '#19191E',
  surface: '#292931',
  fg: '#F6F5FA',
  fg2: '#B6B5C0',
  fg3: '#92919B',
  line: 'rgba(84,84,88,0.6)',
  lineStrong: 'rgba(255,255,255,0.16)',
  fill: 'rgba(118,118,128,0.24)',
  fillPressed: 'rgba(118,118,128,0.32)',
  accent: '#FF86B6',
  working: '#3DD68C',
  workingInk: '#3DD68C',
  waiting: '#FF86B6',
  waitingInk: '#FF86B6',
  needsTint: 'rgba(255,134,182,0.14)',
  danger: '#F97066',
  ctxWarm: '#FF86B6',
  ctxHot: '#F97066',
  brandInk: '#FF86B6',
  btn: 'rgba(118,118,128,0.24)',
  btnPressed: 'rgba(118,118,128,0.32)',
  card: '#292931',
  panel: '#19191E',
  field: 'rgba(118,118,128,0.24)',
  codeBg: 'rgba(118,118,128,0.24)',
  track: 'rgba(255,255,255,0.1)',
  link: '#FF86B6',
  idle: '#92919B',
  starting: '#92919B',
  blocked: '#92919B',
  blockedInk: '#B6B5C0',
}

export const themes = { light, dark }

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light
}

// The brand face is bundled (assets/fonts, embedded by the expo-font plugin in app.config.js). A font's PostScript
// name is its family on iOS and its file name on Android: the files are named after it, so one name works on both.
export const fonts = {
  mono: Platform.select({ ios: 'Menlo', default: 'monospace' }),
  brand: 'Fredoka-SemiBold',
  brandBold: 'Fredoka-Bold',
  rounded: Platform.select({ ios: 'ui-rounded', default: undefined }),
}

// iOS's Dynamic Type styles at their default size, nothing else (the system scales them with the reader's setting).
// One display size per screen for the title.
export const type = {
  display: { fontSize: 30, lineHeight: 37, fontWeight: '700', letterSpacing: -0.95 },
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '600' },
  title: { fontSize: 28, lineHeight: 34, fontWeight: '600' },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: '600' },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 17, lineHeight: 22, fontWeight: '400' },
  subhead: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
} as const

// Shapes: controls, cards and rows, sheets.
export const radius = { control: 14, card: 22, sheet: 30 }
