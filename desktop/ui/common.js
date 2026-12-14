// Shared rendering for the three views. Plain functions and template strings; views re-render on every state push.
/* global clique, avatarHTML, avatarOf, agentColor, mountVoice */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// ---- this computer: a Mac or a Windows PC (preload.cjs says which) ---------------------------------------------------
// Its keys (⌘ or Ctrl), its words (this Mac, this PC) and how its paths are written. The page's <html> says it too
// (data-os="mac" or "win"), for the CSS: the fonts, and room for Windows' window buttons in the dashboard's titlebar.
const ON_WINDOWS = window.clique?.platform === 'win32'
// Where this computer shows folders, for "Open in Finder" (empty where there's no way to open one: a page outside the app).
const FOLDER_APP = { darwin: 'Finder', win32: 'Explorer', linux: 'Files' }[window.clique?.platform] ?? ''
const OPEN_FOLDER = `Open in ${FOLDER_APP}`
// A workspace's folder, opened there.
const openFolder = (w) => clique.call('openFolder', w.id).catch((err) => oops(`Couldn't open ${w.name}'s folder`, err))
document.documentElement.dataset.os = ON_WINDOWS ? 'win' : 'mac'
const THIS_COMPUTER = ON_WINDOWS ? 'this PC' : 'this Mac'
const upFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1)

// A shortcut as this computer writes it: ⌥⌘S on a Mac is Ctrl+Alt+S on Windows, ⌘-click is Ctrl+click. The workspaces'
// ⌃1–9 is Alt+1–9 there, since Ctrl+1–5 are the views (⌘1–5 on a Mac).
function keys(mac) {
  if (!ON_WINDOWS) return mac
  const names = { '⌃': 'Alt', '⌘': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' }
  const held = new Set([...mac].filter((c) => names[c]).map((c) => names[c]))
  const rest = [...mac].filter((c) => !names[c]).join('').replace(/^-/, '')
  return [...['Ctrl', 'Alt', 'Shift'].filter((m) => held.has(m)), rest].join('+')
}
// Every shortcut in a hint, as this computer writes them: "Find an agent (⌘F)" is "Find an agent (Ctrl+F)" on Windows.
const keysIn = (text) => (ON_WINDOWS ? String(text).replace(/[⌃⌥⇧⌘]+[^\s),]+/g, keys) : String(text))
// The key CLIque's shortcuts go with: ⌘ on a Mac, Ctrl on Windows (not AltGr, which is Ctrl+Alt there and types letters).
const commandKey = (e) => (ON_WINDOWS ? e.ctrlKey && !e.metaKey && !e.getModifierState?.('AltGraph') : e.metaKey && !e.ctrlKey)
// The workspaces' key: ⌃ on a Mac, Alt on Windows.
const workspaceKey = (e) => (ON_WINDOWS ? e.altKey && !e.ctrlKey && !e.metaKey && !e.getModifierState?.('AltGraph') : e.ctrlKey && !e.metaKey && !e.altKey)

// A path with your home folder as ~, in the separators it was written with: /Users/you/code/app is ~/code/app, and
// C:\Users\you\code\app is ~\code\app. A linked computer's paths shorten the same way, with its own home.
// (Not the folders every account shares: /Users/Shared, C:\Users\Public.)
const HOME_DIR = /^(?:\/Users\/(?!Shared(?:\/|$))[^/]+|\/home\/[^/]+|[A-Za-z]:[\\/]Users[\\/](?!(?:Public|Default|All Users)(?:[\\/]|$))[^\\/]+)(?=[\\/]|$)/i
function tildePath(p) {
  const s = String(p ?? '')
  const home = window.clique?.home || null
  const inHome = home && (ON_WINDOWS ? s.toLowerCase().startsWith(home.toLowerCase()) : s.startsWith(home)) && (s.length === home.length || /[\\/]/.test(s[home.length]))
  return inHome ? `~${s.slice(home.length)}` : s.replace(HOME_DIR, '~')
}
// The same in a field you type in. On Windows it stays written out: CLIque reads ~ only as ~/ (~/code/app), and
// C:\Users\you\code\app is what Windows writes.
const pathField = (p) => (ON_WINDOWS ? String(p ?? '') : tildePath(p))
// A path's folders, split on either separator when it's written the Windows way.
const pathParts = (p) => String(p ?? '').split(/^[A-Za-z]:|\\/.test(String(p ?? '')) ? /[\\/]/ : '/').filter(Boolean)

const svg = (paths, attrs = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${attrs}>${paths}</svg>`

// CLIque's mark: three little mochis in a huddle. Eyes are evenodd holes, so the same shape works as the
// menu bar template icon; each buddy is its own path (.m0 .m1 .m2) so CSS can move them in turn.
// split: each buddy in an <svg> of its own (in a span), stacked into the same picture, so its motion is a transform on an
// HTML element, which the compositor can play (the pill's buddies bob for as long as anyone works).
function markSVG(viewBox = '0 0 24 24', { split = false } = {}) {
  const n = (v) => +v.toFixed(2)
  const hole = (x, y, r) => `M${n(x - r)} ${n(y)}a${r} ${r} 0 1 0 ${n(2 * r)} 0a${r} ${r} 0 1 0 ${n(-2 * r)} 0Z`
  const mochi = (cx, w, h, rc, eye, gap, tilt) => {
    const by = 21, l = cx - w / 2, r = cx + w / 2, t = by - h, ey = by - h * 0.42
    const d = `M${n(l)} ${n(by - rc)}C${n(l)} ${n(by - h * 0.78)} ${n(cx - w * 0.33)} ${n(t)} ${n(cx)} ${n(t)}C${n(cx + w * 0.33)} ${n(t)} ${n(r)} ${n(by - h * 0.78)} ${n(r)} ${n(by - rc)}Q${n(r)} ${by} ${n(r - rc)} ${by}L${n(l + rc)} ${by}Q${n(l)} ${by} ${n(l)} ${n(by - rc)}Z`
    return { d: d + hole(cx - gap, ey, eye) + hole(cx + gap, ey, eye), t: tilt ? `rotate(${tilt} ${cx} ${by})` : '' }
  }
  const buddies = [mochi(3.85, 7.3, 6.6, 2.3, 0.72, 1.3, 4), mochi(12, 9.4, 9.4, 2.8, 1, 1.75, 0), mochi(20.15, 7.3, 6.6, 2.3, 0.72, 1.3, -4)]
  const path = (b, cls = '') => `<path${cls} fill-rule="evenodd"${b.t ? ` transform="${b.t}"` : ''} d="${b.d}"/>`
  if (split) return `<span class="mark marks">${buddies.map((b, i) => `<span class="m${i}"><svg viewBox="${viewBox}" fill="currentColor">${path(b)}</svg></span>`).join('')}</span>`
  return `<svg viewBox="${viewBox}" fill="currentColor" class="mark">${buddies.map((b, i) => path(b, ` class="m${i}"`)).join('')}</svg>`
}

const ICONS = {
  mark: markSVG(),
  // an account: who's signed in (ui/accounts.js)
  user: svg('<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.7-3.6 3.5-5.5 7-5.5s6.3 1.9 7 5.5"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  expand: svg('<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>'),
  shrink: svg('<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7"/>'), // the minimised dock
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>'),
  // notifications: a bell, and a bell asleep (held: paused, or outside your hours)
  bell: svg('<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 21h4"/>'),
  bellZ: svg('<path d="M12.5 5.02A6 6 0 0 0 6 11v5.5l-1.5 2h15l-1.5-2V13"/><path d="M10 21h4"/><path d="M16 3.5h4.5L16 9h4.5"/>'),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  stack: svg('<path d="m12 4 8.5 4.5L12 13 3.5 8.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5"/><path d="m3.5 16.5 8.5 4.5 8.5-4.5"/>'),
  // kept awake: a hot mug
  mug: svg('<path d="M5 9.5h11v5.5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V9.5z"/><path d="M16 11h1.2a2.4 2.4 0 0 1 0 4.8H16"/><path d="M8.5 3.5v2.5M12.5 3.5v2.5"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  auto: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>'),
  braces: svg('<path d="M8.5 4C6.6 4 6 5 6 6.8v2.4C6 10.6 5.2 11.6 4 12c1.2.4 2 1.4 2 2.8v2.4C6 19 6.6 20 8.5 20M15.5 4c1.9 0 2.5 1 2.5 2.8v2.4c0 1.4.8 2.4 2 2.8-1.2.4-2 1.4-2 2.8v2.4c0 1.8-.6 2.8-2.5 2.8"/>'),
  power: svg('<path d="M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0"/>'),
  pin: svg('<path d="M9 3.5h6l-.8 5.8 3.3 3.7h-11l3.3-3.7zM12 13v7.5"/>'),
  memory: svg('<path d="M7 3.5h10a1.5 1.5 0 0 1 1.5 1.5v15.5L12 16.2l-6.5 4.3V5A1.5 1.5 0 0 1 7 3.5z"/>'), // a workspace's memory: a bookmark
  pointer: svg('<path d="M5 3.5l14 6.6-6.1 1.9-1.9 6.1z"/>'),
  gauge: svg('<path d="M4.2 17.5a8.6 8.6 0 1 1 15.6 0"/><path d="M12 14l3.6-4.2"/><circle cx="12" cy="14.2" r="1.3" fill="currentColor" stroke="none"/>'),
  restart: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  up: svg('<path d="M12 19V5M5 12l7-7 7 7"/>', 'stroke-width="2.4"'),
  edit: svg('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4zM13.5 6.5l4 4"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>', 'stroke-width="2.4"'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'stroke-width="2.4"'),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 'stroke-width="2.2"'),
  import: svg('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 15v2.5A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5V15"/>'),
  export: svg('<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 15v2.5A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5V15"/>'),
  task: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="M8 12.2l2.8 2.8L16.2 9.4"/>', 'stroke-width="2"'),
  feature: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.6l2.2 6.3 6.3 2.2-6.3 2.2L12 19.6l-2.2-6.3-6.3-2.2 6.3-2.2z"/></svg>',
  bug: svg('<path d="M8.6 7.6a3.4 3.4 0 0 1 6.8 0"/><rect x="6.6" y="7.6" width="10.8" height="12.4" rx="5.4"/><path d="M12 11v9M3.8 12.6h2.8M17.4 12.6h2.8M4.6 8l2.3 1.6M19.4 8l-2.3 1.6M4.6 18l2.4-1.5M19.4 18 17 16.5"/>'),
  fresh: svg('<path d="M20.2 12a8.2 8.2 0 0 1-12 7.3L3.8 20.4l1.1-4.2A8.2 8.2 0 1 1 20.2 12z"/><path d="M12 8.4l.9 2.7 2.7.9-2.7.9-.9 2.7-.9-2.7-2.7-.9 2.7-.9z" fill="currentColor" stroke-width="1"/>'),
  computers: svg('<rect x="2.5" y="4" width="13" height="9.5" rx="1.8"/><path d="M6 17h6M9 13.5V17"/><rect x="17.5" y="7" width="4.5" height="10" rx="1.2"/>'),
  coin: svg('<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.6c-.4-.9-1.4-1.4-2.5-1.4-1.5 0-2.6.8-2.6 1.9s.9 1.6 2.6 1.9 2.6.8 2.6 1.9-1.1 1.9-2.6 1.9c-1.1 0-2.1-.5-2.5-1.4M12 6.7v1.5m0 7.6v1.5"/>'),
  plane: svg('<path d="M21 3 3 10.4l7.2 2.4L12.6 20 21 3z"/><path d="m10.2 12.8 4.6-4.6"/>'),
  shield: svg('<path d="M12 3 5 6v5.5c0 4.3 3 7.9 7 9.5 4-1.6 7-5.2 7-9.5V6l-7-3z"/><path d="m9 12 2 2 4-4"/>'),
  ask: svg('<path d="M4 12a8 8 0 1 1 3.3 6.5L4 20l1.2-3.7A8 8 0 0 1 4 12z"/><path d="M9.8 9.6a2.3 2.3 0 0 1 4.4.9c0 1.5-2.2 1.9-2.2 3.1M12 16.6v.1"/>'),
  plan: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>'),
  reply: svg('<path d="M9.5 14.5 4 9l5.5-5.5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5V20"/>'),
  subs: svg('<circle cx="5.5" cy="5.5" r="2.5"/><circle cx="18.5" cy="11" r="2.5"/><circle cx="18.5" cy="19" r="2.5"/><path d="M5.5 8v7a4 4 0 0 0 4 4H16M5.5 11H16"/>'),
  thread: svg('<path d="M5 4v6.5A3.5 3.5 0 0 0 8.5 14H19M15 10l4 4-4 4"/>'),
  // right of way: the yield sign, for CLIque deciding who goes first
  yield: svg('<path d="M4.6 5h14.8a1.1 1.1 0 0 1 .95 1.66l-7.4 12.5a1.1 1.1 0 0 1-1.9 0L3.65 6.66A1.1 1.1 0 0 1 4.6 5z"/><path d="M8.6 8.4h6.8L12 14.2z" fill="currentColor" stroke="none" opacity=".35"/>'),
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>', 'stroke-width="2.2"'),
  undo: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', 'stroke-width="2.4"'),
  dash: svg('<path d="M7 12h10"/>', 'stroke-width="2.8"'),
  keyboard: svg('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h1M10.5 10h1M14.5 10h1M6.5 14h11"/>', 'stroke-width="2.2"'),
  sparkles: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10 3.5l1.9 5.4 5.4 1.9-5.4 1.9L10 18.1l-1.9-5.4-5.4-1.9 5.4-1.9z"/><path d="M18.5 13.6l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z"/></svg>',
  folder: svg('<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>'),
  sidebar: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M9.5 4.5v15"/>'),
  chatPanel: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M14.5 4.5v15"/>'),
  chevron: svg('<path d="M9 6l6 6-6 6"/>', 'stroke-width="2.2"'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>', 'stroke-width="2"'),
  desktop: svg('<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M9 20.5h6M12 16.5v4"/>'),
  laptop: svg('<path d="M5 6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5V16H5z"/><path d="M2.5 16h19l-1 2.5a1.5 1.5 0 0 1-1.4 1H4.9a1.5 1.5 0 0 1-1.4-1z"/>'),
  phone: svg('<rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.5 18.5h3"/>'),
  terminal: svg('<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="m7.5 10 3 2.5-3 2.5M13 15.5h3.5"/>'),
  more: svg('<circle cx="5.5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="18.5" cy="12" r="1.2" fill="currentColor"/>'),
  move: svg('<path d="M14 5h5v5M19 5l-7 7"/><path d="M11 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>'),
  grid: svg('<rect x="4" y="4" width="7" height="7" rx="1.8"/><rect x="13" y="4" width="7" height="7" rx="1.8"/><rect x="4" y="13" width="7" height="7" rx="1.8"/><rect x="13" y="13" width="7" height="7" rx="1.8"/>'),
  tiles: svg('<rect x="3.5" y="3.5" width="4.5" height="4.5" rx="1.2"/><rect x="9.75" y="3.5" width="4.5" height="4.5" rx="1.2"/><rect x="16" y="3.5" width="4.5" height="4.5" rx="1.2"/><rect x="3.5" y="9.75" width="4.5" height="4.5" rx="1.2"/><rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1.2"/><rect x="16" y="9.75" width="4.5" height="4.5" rx="1.2"/><rect x="3.5" y="16" width="4.5" height="4.5" rx="1.2"/><rect x="9.75" y="16" width="4.5" height="4.5" rx="1.2"/><rect x="16" y="16" width="4.5" height="4.5" rx="1.2"/>'),
  table: svg('<path d="M4 6h16M4 12h16M4 18h16M9 4v16"/>'),
  focus: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/>'),
  dice: svg('<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/><circle cx="9" cy="15" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/>'),
  brain: svg('<path d="M9 4.5a2.8 2.8 0 0 0-2.8 2.8A3 3 0 0 0 4 10.2a3 3 0 0 0 .9 2.2A3.2 3.2 0 0 0 6.6 18a2.8 2.8 0 0 0 5.4.8V5.6A2.8 2.8 0 0 0 9 4.5zM15 4.5a2.8 2.8 0 0 1 2.8 2.8 3 3 0 0 1 2.2 2.9 3 3 0 0 1-.9 2.2 3.2 3.2 0 0 1-1.7 5.6 2.8 2.8 0 0 1-5.4.8"/>'),
  doc: svg('<path d="M7 3.5h7l4.5 4.5v11A1.5 1.5 0 0 1 17 20.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z"/><path d="M13.5 3.5V8.5h5M9 12.5h6M9 16h6"/>'),
  palette: svg('<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.9 1.4-1.9-.5-1.2.3-2.4 1.6-2.4h1.7a3.8 3.8 0 0 0 3.8-3.8C20.5 7.6 16.7 3.5 12 3.5z"/><circle cx="7.8" cy="11" r="1.2" fill="currentColor"/><circle cx="10.5" cy="7.5" r="1.2" fill="currentColor"/><circle cx="15" cy="7.8" r="1.2" fill="currentColor"/>'),
  // a skill: a stack of sheets, one kind of work each
  skill: svg('<path d="M12 3.8 4 7.9l8 4.1 8-4.1-8-4.1z"/><path d="m4 12.2 8 4.1 8-4.1M4 16.4l8 4.1 8-4.1"/>'),
  chart: svg('<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="6.5" rx="1"/><rect x="10.5" y="6.5" width="3" height="11" rx="1"/><rect x="15.5" y="13.5" width="3" height="4" rx="1"/>'),
  trash: svg('<path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l.8 11.2A2 2 0 0 0 9.3 20h5.4a2 2 0 0 0 2-1.8L17.5 7M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2"/>'),
  crown: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3.5 8.2 8 12l4-6.5 4 6.5 4.5-3.8-1.6 10.3H5.1z"/></svg>',
  snail: svg('<path d="M3 18.5h14.5a3.5 3.5 0 0 0 3.5-3.5V11"/><circle cx="11" cy="12.5" r="5"/><path d="M11 12.5a1.8 1.8 0 1 1 1.8-1.8"/><path d="M19.5 11 18.5 7.5M21.5 11l1-3.5"/>'),
  pause: svg('<rect x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2"/>'),
  stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="6.5" width="11" height="11" rx="2.6"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.3v13.4a1 1 0 0 0 1.5.86l10.6-6.7a1 1 0 0 0 0-1.72L9.5 4.44A1 1 0 0 0 8 5.3z"/></svg>',
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4.9a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.4A7.6 7.6 0 0 0 7 6.4l-2.4-.9-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-.9a7.6 7.6 0 0 0 2.6 1.5l.4 2.4h4l.4-2.4a7.6 7.6 0 0 0 2.6-1.5l2.4.9 2-3.4z"/>'),
  updown: svg('<path d="M8 9.5 12 5.5l4 4M8 14.5l4 4 4-4"/>', 'stroke-width="2.2"'),
  bolt: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13.6 2.5 4.8 13.2c-.4.5 0 1.2.6 1.2H11l-1.2 7.1c-.1.6.7.9 1 .4l8.8-10.7c.4-.5 0-1.2-.6-1.2H13.4l1.2-7.1c.1-.6-.7-.9-1-.4z"/></svg>',
}

// Update el's children to match html without recreating unchanged nodes. Avatars (data-sig) are left alone
// unless their look or mood changed, so their animations don't restart on every status tick.
// Most state pushes change a line or two: html that's the same as what el was last morphed to (and el's children
// still the ones it left) is skipped, except for what morph always puts back, checkboxes' checked state.
// html can also come in parts (see morphParts), so a long list re-reads only the rows that changed. An element is
// always morphed one way or the other (parts remember which html each node came from; a whole-html morph doesn't).
// Anything else that changes what a morph drew (a row's class, a button's text, a chip pressed ahead of the state)
// is put back by the next morph, as it always was: see `outside`. Returns whether it patched anything.
const morphed = new WeakMap() // el -> { html, first, last, count, boxes }
function morph(el, html) {
  watch(el)
  forget(outside?.takeRecords() ?? []) // changed since the last morph, by someone else
  const changed = Array.isArray(html) ? morphParts(el, html) : morphWhole(el, html)
  outside?.takeRecords() // the morph's own changes
  return changed
}

// Changes to a morphed element's insides made outside morph() drop what was cached for everything around them, so the
// next morph patches those nodes again instead of skipping them.
const outside = typeof MutationObserver === 'function' ? new MutationObserver((records) => forget(records)) : null
const watched = new WeakSet()
function watch(el) {
  if (!outside || watched.has(el)) return
  watched.add(el)
  outside.observe(el, { subtree: true, childList: true, attributes: true, characterData: true })
}
function forget(records) {
  for (const r of records) {
    if (r.type === 'attributes' && watched.has(r.target)) continue // a morph never touches the element it fills
    for (let n = r.target; n; n = n.parentNode) {
      partOf.delete(n)
      morphed.delete(n)
    }
  }
}

function morphWhole(el, html) {
  const was = morphed.get(el)
  if (was && was.html === html && was.first === el.firstChild && was.last === el.lastChild && was.count === el.childNodes.length) {
    if (was.boxes) for (const box of el.querySelectorAll('input[type=checkbox]')) box.checked = box.hasAttribute('checked')
    return false
  }
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  patchChildren(el, tpl.content)
  morphed.set(el, { html, first: el.firstChild, last: el.lastChild, count: el.childNodes.length, boxes: Boolean(el.querySelector('input[type=checkbox]')) })
  return true
}

// The same as morphing to the parts' html joined together, part by part. A part is the html of one node, or
// { start, end, slot, parts } for a node (start + end) whose element matching `slot` (the node itself or one inside
// it, written empty) holds parts of its own. A part that's what its node was last patched from isn't parsed
// again, so a push that changes one row of a long list reads and patches that row alone. joinParts() is the html.
const partOf = new WeakMap() // node -> { html, boxes }: the part it was last patched from, and its checkboxes
function morphParts(el, parts) {
  morphed.delete(el)
  let changed = false
  let i = 0
  for (const part of parts) {
    const html = typeof part === 'string' ? part : part.start + part.end
    if (!html) continue
    let o = el.childNodes[i++]
    const was = o && partOf.get(o)
    if (was?.html === html) {
      for (const box of was.boxes) box.checked = box.hasAttribute('checked')
    } else {
      const tpl = document.createElement('template')
      tpl.innerHTML = html
      if (tpl.content.childNodes.length !== 1) throw new Error(`a morph part is one node: ${html.slice(0, 80)}`)
      o = patchNode(el, o, tpl.content.firstChild, part.slot)
      const inner = part.slot && slotOf(o, part.slot)
      const boxes = o.nodeType === Node.ELEMENT_NODE ? [...(o.type === 'checkbox' ? [o] : []), ...o.querySelectorAll('input[type=checkbox]')].filter((b) => !inner?.contains(b)) : []
      partOf.set(o, { html, boxes })
      changed = true
    }
    if (part.slot) changed = morphParts(slotOf(o, part.slot), part.parts) || changed
  }
  while (el.childNodes.length > i) (el.lastChild.remove(), (changed = true))
  return changed
}
const slotOf = (node, slot) => (node.matches(slot) ? node : node.querySelector(slot))
const joinParts = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.start + joinParts(p.parts) + p.end)).join('')

// One node of a morph: patched in place when it's the same kind of node (and the same agent or avatar), replaced
// otherwise. slot: an element (selector) whose children are left as they are, for morphParts to fill.
function patchNode(parent, o, n, slot) {
  if (!o) return parent.appendChild(n)
  const same = o.nodeName === n.nodeName && o.dataset?.sig === n.dataset?.sig && o.dataset?.agent === n.dataset?.agent && o.dataset?.name === n.dataset?.name
  if (!same) return parent.replaceChild(n, o), n
  if (o.nodeType === Node.TEXT_NODE) {
    if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue
    return o
  }
  if (o.nodeType !== Node.ELEMENT_NODE || o.dataset.sig) return o
  for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name)
  for (const { name, value } of [...n.attributes]) if (o.getAttribute(name) !== value) o.setAttribute(name, value)
  if (o.type === 'checkbox') o.checked = n.hasAttribute('checked')
  if (!slot || !n.matches(slot)) patchChildren(o, n, slot)
  return o
}

function patchChildren(parent, next, slot) {
  const olds = [...parent.childNodes]
  const news = [...next.childNodes]
  news.forEach((n, i) => patchNode(parent, olds[i], n, slot))
  for (let i = olds.length - 1; i >= news.length; i--) olds[i].remove()
}

// 42s · 3m 10s · 2h 05m
function duration(ms) {
  const s = Math.round((ms ?? 0) / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return m < 10 ? `${m}m ${s % 60}s` : `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

// Experience: 10 XP per finished task plus 1 per active minute. Level n needs 25·(n-1)² XP.
function levelOf(stats = {}) {
  const xp = (stats.turns ?? 0) * 10 + Math.floor((stats.activeMs ?? 0) / 60000)
  const lv = Math.floor(Math.sqrt(xp / 25)) + 1
  const from = 25 * (lv - 1) ** 2
  const to = 25 * lv ** 2
  return { lv, xp, toNext: to - xp, progress: (xp - from) / (to - from) }
}

// "Claude · opus · high". While its own model is out and it runs on another (core/standin.js): "Claude · opus in place of
// fable · high".
const standInWords = (a) => (a.standIn ? `${a.standIn.model} in place of ${String(a.standIn.for).toLowerCase()}` : '')
const brainLabel = (a, providers = {}) => [providers[a.provider]?.label ?? a.provider, standInWords(a) || a.model || 'default', a.effort, a.fast && 'fast'].filter(Boolean).join(' · ')
// The same without the filler, for tight rows: "Codex · high" (Fast has its own chip).
const brainShort = (a, providers = {}) => [providers[a.provider]?.label ?? a.provider, a.model, a.effort].filter(Boolean).join(' · ')
// Who it is, in one quiet line of plain words: "Claude Opus · High · Fast" on a card, "Opus · High · Fast" on a row
// (short). A model with a plain name is capitalized (opus: Opus); one with a version stays as written (gpt-6-luna).
const EFFORT_WORDS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', minimal: 'Minimal' }
const modelName = (m) => (/^[a-z]+$/.test(m ?? '') ? upFirst(m) : m)
function brainWords(a, providers = {}, { short = false } = {}) {
  const label = providers[a.provider]?.label ?? (a.provider ? upFirst(String(a.provider)) : '')
  // (on a stand-in while its own model is out: "Claude Opus in place of Fable", "Opus" on a row)
  const model = a.standIn ? `${modelName(a.standIn.model)}${short ? '' : ` in place of ${a.standIn.for}`}` : a.model ? modelName(a.model) : ''
  const who = short ? model || label : [label, model].filter(Boolean).join(' ')
  return [who, EFFORT_WORDS[a.effort] ?? (a.effort ? upFirst(String(a.effort)) : ''), a.fast ? 'Fast' : ''].filter(Boolean).join(' · ')
}

const store = {
  get: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch {} },
  remove: (k) => { try { localStorage.removeItem(k) } catch {} },
}
// What a window remembers was kept under crew.… before the app's rename: carried over to clique.…, once.
try {
  if (!localStorage.getItem('clique.carried')) {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('crew.') && localStorage.getItem(`clique.${k.slice(5)}`) === null) localStorage.setItem(`clique.${k.slice(5)}`, localStorage.getItem(k) === 'crew' ? 'clique' : localStorage.getItem(k)) // (a place or a step named crew is named clique now)
    }
    localStorage.setItem('clique.carried', '1')
  }
} catch {}

function ago(ts) {
  const s = (Date.now() - ts) / 1000
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

// An agent whose `clique ask` is waiting on a teammate's answer (core/hub.js question): it isn't working, it's waiting.
const blockedOn = (a) => (a.status === 'working' && a.waitingOn?.length ? a.waitingOn : null)
const waitText = (on) => `waiting on @${on[0].name}${on.length > 1 ? ` +${on.length - 1}` : ''} · ${ago(on[0].since)}`
// Its status as a class (dots, status words): 'blocked' while it waits on a teammate, else its status.
const statusClass = (a) => (blockedOn(a) ? 'blocked' : a.status === 'resting' ? 'idle' : a.status)

function statusText(a) {
  if (blockedOn(a)) return waitText(a.waitingOn)
  switch (a.status) {
    case 'working': return `working · ${ago(a.since)}`
    case 'waiting': return 'needs you'
    case 'idle': return 'idle'
    case 'resting': return 'resting: it starts when it gets work'
    case 'starting': return Date.now() - a.since > 15000 ? 'starting… check its terminal' : 'starting…'
    case 'off': return 'off'
    case 'parked': return 'asleep'
    case 'away': return 'unreachable'
    default: return 'exited'
  }
}

// Its status in a word or two, the way cards, rows and the room say it: Working, Needs your OK, Has a question, Idle.
// ask: the type of the question it has open for you (needsYou), if any.
function statusWord(a, ask) {
  if (!a.on && a.status !== 'parked') return 'Off'
  const on = blockedOn(a)
  if (on) return `Waiting on ${String(on[0].name).split('@')[0]}`
  switch (a.status) {
    case 'working': return 'Working'
    case 'waiting': return ask === 'question' ? 'Has a question' : ask === 'plan' ? 'Has a plan for you' : ask ? 'Needs your OK' : 'Needs you'
    case 'idle': return 'Idle'
    case 'resting': return 'Resting'
    case 'starting': return 'Starting…'
    case 'parked': return 'Asleep'
    case 'away': return 'Unreachable'
    case 'off': return 'Off'
    default: return 'Stopped'
  }
}
// The type of each agent's oldest open question for you: name -> 'permission' | 'question' | 'plan'.
function askTypes(state) {
  const types = new Map()
  for (const e of state.feed ?? []) if (e.kind === 'ask' && !e.answer && !types.has(e.from)) types.set(e.from, e.ask?.type ?? 'permission')
  return types
}

// A chip you just clicked keeps its new value until the state agrees, so a push that was already on its way
// doesn't flip it back for a moment. "name:mode" -> { on, at }
const flips = new Map()
function flipped(name, mode, actual) {
  const f = flips.get(`${name}:${mode}`)
  if (f && f.on !== actual && Date.now() - f.at < 8000) return f.on
  flips.delete(`${name}:${mode}`)
  return actual
}

// YOLO and Fast as chips that toggle in place. Modes that are off only show up when you hover the row.
function modeChips(a) {
  if (a.system) return '' // Q's shell runs clique and asks about the rest: no YOLO for him
  const turn = (on) => `Click to turn ${on ? 'off' : 'on'}`
  const yolo = flipped(a.name, 'yolo', Boolean(a.yolo))
  const yoloTip = a.pending ? 'Restarts with the new YOLO setting as soon as it is free' : `YOLO ${yolo ? 'on' : 'off'}: skip every permission prompt. ${turn(yolo)}`
  // Codex agents only: its fast service tier.
  const on = a.fast === undefined ? undefined : flipped(a.name, 'fast', Boolean(a.fast))
  const fast = on === undefined ? '' : `<button class="mode fast" data-fast="${esc(a.name)}" aria-pressed="${on}" title="Fast ${on ? 'on' : 'off'}: Codex's fast service tier. ${turn(on)}">${ICONS.bolt}</button>`
  return `${fast}<button class="mode yolo" data-yolo="${esc(a.name)}" aria-pressed="${yolo}" title="${yoloTip}">YOLO</button>`
}

function powerSwitch(a) {
  const busy = a.status === 'working' || a.status === 'waiting'
  return `<input type="checkbox" class="switch sm" data-power="${esc(a.name)}" ${busy ? 'data-busy' : ''} ${a.on ? 'checked' : ''} title="${a.on ? 'Turn off (stays off after restarts)' : 'Turn on (resumes its session)'}" aria-label="${esc(`${a.seed ?? a.name.split('@')[0]} on`)}">`
}

// One row per agent: name and status / what it owns / brain and modes, plus what it's doing while it works.
// An agent's name. Which computer it runs on is said once, where the agent is shown (its conversation's header, the
// roster's "On Workstation"), not after every mention of it: it goes with the name only where the name alone could be
// someone else's, another agent in the clique having the same one (Rex here, Rex@workstation). live() keeps the list of
// names said twice. A clone is its original's name with its number: Theo ②.
let sharedNames = new Set()
function noteNames(agents) {
  const count = new Map()
  for (const a of agents ?? []) {
    if (a.cloneOf) continue
    const n = String(a.seed ?? String(a.name).split('@')[0]).toLowerCase()
    count.set(n, (count.get(n) ?? 0) + 1)
  }
  sharedNames = new Set([...count].filter(([, k]) => k > 1).map(([n]) => n))
}
const hostShown = (base) => sharedNames.has(String(base).toLowerCase())
const nameHTML = (a) => `${esc(plainName(a))}${cloneTag(a)}${a.home && hostShown(plainName(a)) ? `<span class="at" title="runs on ${esc(a.homeName)}">@${esc(a.home)}</span>` : ''}`
// A one-letter name reads as an initial, so it's shown as a capital: q is Q (core/system-agent.js). @q stays as typed.
const shownName = (n) => (String(n).length === 1 ? String(n).toUpperCase() : String(n))
const plainName = (a) => shownName(a.cloneOf ? a.cloneOf.split('@')[0] : a.home ? a.seed : a.name)
const cloneTag = (a) => (a.cloneOf ? `<span class="clone-no" title="Clone ${a.clone} of ${esc(a.cloneOf)}: it took a task while ${esc(plainName(a))} was busy">${a.clone}</span>` : '')
// In plain text (tooltips, the ribbon): "Theo 2".
const displayName = (a) => (a.cloneOf ? `${plainName(a)} ${a.clone}` : shownName(a.name))

// ---- clones: an agent busy with one task takes the next on a clone of itself (core/hub.js) -----------

const clonesOf = (agents, a) => agents.filter((x) => x.cloneOf === a.name)
// A clone that has gone keeps its original's face and name in the feed: Theo.2 -> Theo, clone 2.
function cloneGhost(name, byName) {
  const m = String(name).match(/^(.+)\.(\d+)((?:@[\w-]+)?)$/)
  const base = m && byName[m[1] + m[3]]
  if (!base || base.cloneOf) return null
  const avatar = { seed: base.avatar?.seed ?? base.seed ?? base.name, ...base.avatar } // its look comes from the agent's name, not its own
  return { ...base, name, avatar, cloneOf: base.name, clone: Number(m[2]), status: 'off', on: false, activity: '' }
}


// ---- context: how full an agent's conversation is ----------------------------------------------------

// 1.2M, 340k, 900
const tokenCount = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n ?? 0))
// calm: plenty of room. warm: past half, start fresh before unrelated work. hot: compaction is close.
const ctxLevel = (pct) => (pct >= 80 ? 'hot' : pct >= 50 ? 'warm' : 'calm')
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
// $0.42, $3.10, $87, $1,204
const money = (v) => `$${v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString('en-US')}`
// What spend means, wherever it shows: Claude Code's own estimate at API prices, not what a subscription bills.
const SPEND_NOTE = 'Priced as Claude Code prices it in /cost (API rates). On a subscription this measures use, not a bill.'
// What an agent's work has cost: "$87" for Claude, "3.4M tokens" for Codex (which reports tokens, not money).
const spentText = (s, { short = false } = {}) => (s.cost >= 0.005 ? money(s.cost) : s.tokens ? `${tokenCount(s.tokens)} ${short ? 'tok' : 'tokens'}` : '')
const linesText = (s) => (s.linesAdded || s.linesRemoved ? `+${s.linesAdded.toLocaleString('en-US')} −${s.linesRemoved.toLocaleString('en-US')} lines` : '')
// The clique's spend today against what it usually is by this time of day: "$42 today · 18% over usual by now".
function spendLine(sp) {
  if (!sp || !(sp.today >= 0.005 || sp.week >= 0.005)) return ''
  const usual = sp.usual >= 0.005 ? Math.round(((sp.today - sp.usual) / sp.usual) * 100) : null
  const vs = usual === null ? '' : Math.abs(usual) < 5 ? ' · about usual by now' : ` · ${Math.abs(usual)}% ${usual > 0 ? 'over' : 'under'} usual by now`
  return `${money(sp.today)} today${vs}`
}
const spendTip = (sp) => `Today ${money(sp.today)}${sp.usual >= 0.005 ? ` (usually ${money(sp.usual)} by now)` : ''}\nLast 7 days ${money(sp.week)}${sp.weekBefore >= 0.005 ? ` (the 7 before: ${money(sp.weekBefore)})` : ''}\nLast 30 days ${money(sp.month)}\n${SPEND_NOTE}`

function contextTip(a) {
  const c = a.convo
  if (!c) return ''
  const x = c.context
  const parts = [
    !x ? 'Context: not measured yet'
      : x.limit ? `Context ${x.pct}% of its ${tokenCount(x.limit)} limit: ${tokenCount(x.used)} used (${tokenCount(x.window)} window)`
      : `Context ${x.pct}% full: ${tokenCount(x.used)} of ${tokenCount(x.size)} tokens`,
    `${plural(c.tasks, 'task')} in this conversation`,
  ]
  if (c.compactions) parts.push(`compacted ${c.compactions}× (older details are summaries)`)
  if (c.context?.pct >= 50 || c.compactions) parts.push('a new conversation gives it a clean slate')
  return parts.join(' · ')
}

// A little fuel gauge: the ring fills as the conversation grows and turns amber, then red.
function contextRing(a, { label = true, size = 15 } = {}) {
  const ctx = a.convo?.context
  if (!ctx || !a.on) return ''
  return `<span class="ctx ${ctxLevel(ctx.pct)}${a.convo.compactions ? ' compacted' : ''}" title="${esc(contextTip(a))}" style="--s:${size}px">` +
    `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.6" class="ctx-track"/><circle cx="10" cy="10" r="7.6" class="ctx-fill" pathLength="100" stroke-dasharray="${Math.max(ctx.pct, 3)} 100"/></svg>` +
    `${label ? `<b>${ctx.pct}%</b>` : ''}</span>`
}

// ---- usage limits: how much of its account's 5-hour and weekly windows a provider has used (core/hub.js) ----------

const LIMIT_SHORT = { five_hour: '5h', seven_day: 'week', spend_limit: 'spend' }
const LIMIT_LONG = { five_hour: '5-hour limit', seven_day: 'Weekly limit', spend_limit: 'Spend limit' }
// a window Codex names by its length ("2-hour limit"): "2-hour", and "2-hour limit" on hover
const limitShort = (w) => LIMIT_SHORT[w.id] ?? String(w.label ?? 'limit').replace(/ limit$/, '')
const limitLong = (w) => LIMIT_LONG[w.id] ?? String(w.label ?? 'Limit').replace(/^./, (c) => c.toUpperCase())
// "resets 15:00" today, "resets Thu 09:00" later in the week
function resetsText(ms) {
  const d = new Date(ms)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toDateString() === new Date().toDateString() ? `resets ${time}` : `resets ${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}
// Codex also says what's left of the account's credits
const creditsText = (c) => (!c ? '' : c.unlimited ? '\nUnlimited credits' : c.balance !== undefined ? `\nCredits left: ${Math.round(c.balance).toLocaleString()}` : '')
// Where a window is heading at this pace (core/hub.js paceOf): "runs out Wed 21:00", or "on pace for 82% by then".
const paceText = (w) => (!w.pace ? '' : w.pace.runsOut ? `, runs out ${resetsText(w.pace.runsOut).replace(/^resets /, '')} at this pace` : `, on pace for ${Math.min(w.pace.projected, 100)}% by then`)
// where: a linked computer's name, for its accounts ("Claude account on Workstation")
const usageTip = (u, where) => `${u.label} account${where ? ` on ${where}` : ''}\n${u.windows.map((w) => `${limitLong(w)}: ${w.pct}% used, ${resetsText(w.resetsAt)}${paceText(w)}`).join('\n')}${creditsText(u.credits)}${u.windows.some((w) => w.pace) ? '\n(At the pace since each limit began; the 5-hour one at its pace over the last few minutes.)' : ''}`
// The first window that runs out before it resets, in words for the menu bar: "Week runs out Wed 21:00 at this pace".
function paceWarning(u) {
  const w = u.windows.filter((x) => x.pace?.runsOut).sort((x, y) => x.pace.runsOut - y.pace.runsOut)[0]
  return w ? `${limitLong(w).replace(/ limit$/, '').replace(/^Weekly$/, 'Week')} runs out ${resetsText(w.pace.runsOut).replace(/^resets /, '')} at this pace` : ''
}
// each number turns amber, then red, like the context ring
const limitNums = (u) => u.windows.map((w) => `<b class="${ctxLevel(w.pct)}">${limitShort(w)} ${w.pct}%</b>`).join('<i>·</i>')

// The account's limits in one pill, for the titlebar: "5h 42% · week 61%". With more than one account reporting, each
// shows its fullest window after its name, "Claude 5h 64% · Codex week 5%", and every window is in the tooltip.
function usageChip(state) {
  const all = Object.values(state.usage ?? {}).filter((u) => u.windows?.length)
  if (all.length < 2) return all.map((u) => `<span class="sum usage" title="${esc(usageTip(u))}">${limitNums(u)}</span>`).join('')
  const fullest = (u) => ({ ...u, windows: [[...u.windows].sort((x, y) => y.pct - x.pct)[0]] })
  return `<span class="sum usage" title="${esc(all.map(usageTip).join('\n\n'))}">${all.map((u) => `<span>${esc(u.label)}</span>${limitNums(fullest(u))}`).join('<i>·</i>')}</span>`
}

// The account an agent runs on: its provider's on its own computer, or one you added there (Accounts). An agent on a linked computer runs on that
// computer's account, which reports its limits to us with the rest of that computer's state (Clique.linkedUsage).
function usageOf(a, state) {
  const all = a.home ? state.computers?.links?.find((l) => l.slug === a.home)?.usage : state.usage
  // (a.usage: whose limits it counts against, its provider's own sign-in or one of your accounts: core/accounts.js)
  const u = all?.[a.usage ?? a.provider]
  return u?.windows?.length ? u : null
}

// Every computer's accounts that have a reading: this computer first, then the linked ones in the order they were
// linked. [{ key, name, here, online, accounts: [{ provider, label, windows, … }] }]
function usageByComputer(state) {
  const c = state.computers ?? { me: {}, links: [] }
  const live = (all) => Object.entries(all ?? {}).filter(([, u]) => u?.windows?.length).map(([provider, u]) => ({ provider, ...u }))
  return [
    { key: '', name: c.me?.name || 'This computer', here: true, online: true, accounts: live(state.usage) },
    ...(c.links ?? []).map((l) => ({ key: l.slug, name: l.name, here: false, online: Boolean(l.online), accounts: live(l.usage) })),
  ].filter((m) => m.accounts.length)
}

// Next to an agent's context ring: its account's fullest window ("5h 42%"), all of them on hover.
function limitMark(a, state) {
  const u = a.on && usageOf(a, state)
  const w = u && [...u.windows].sort((x, y) => y.pct - x.pct)[0]
  return w ? `<span class="lim ${ctxLevel(w.pct)}" title="${esc(usageTip(u, a.home && a.homeName))}">${limitShort(w)} ${w.pct}%</span>` : ''
}

// The same as a line, for an agent's sheet: "Claude · 5h 42% · week 61%".
function usageLine(a, state) {
  const u = usageOf(a, state)
  return u ? `<span class="usage-line" title="${esc(usageTip(u, a.home && a.homeName))}">${esc(u.label)}<i>·</i>${limitNums(u)}</span>` : ''
}

// ---- sub-agents: the helpers an agent hands parts of its work to (Claude Code's Agent tool) -----------

const runningSubs = (a) => (a.on ? (a.subs ?? []).filter((s) => !s.ended) : [])
// "general-purpose" is Claude Code's default helper; the rest keep their names (Explore, Plan, code-reviewer…)
const subType = (t) => (t === 'general-purpose' ? 'general' : String(t || 'agent'))
const subsTip = (subs) => subs.map((s) => `${subType(s.type)}${s.description ? `: ${s.description}` : ''}`).join('\n')
// Little dots circling the creature while its sub-agents run, one per sub-agent (up to four).
const orbitHTML = (a) => {
  const n = Math.min(4, runningSubs(a).length)
  return n ? `<span class="orbit" style="--n:${n}" aria-hidden="true">${Array.from({ length: n }, (_, k) => `<i style="--k:${k}"></i>`).join('')}</span>` : ''
}
const subsChip = (a) => {
  const subs = runningSubs(a)
  return subs.length ? `<span class="subs-chip" title="${esc(`${plural(subs.length, 'sub-agent')} working:\n${subsTip(subs)}`)}">${ICONS.subs}${subs.length}</span>` : ''
}

// ---- the clique roster: the sidebar and the menu bar ------------------------------------------------------
// Agents grouped by the computer they run on (once there's more than one), each group in your own order, so a
// row never jumps when an agent changes status. Agents that are off fold into one line at the end of their group.
// Every row is one glance: the creature (at its laptop while working, it wiggles with a "!" when it needs you, sleeps
// when off), the name, and one line of what it's doing. Modes that are on show as small marks; the switches
// for them, and power, appear over the row's end on hover, so nothing shifts.

// [{ key, name, here, online, agents, clones }], this computer first, then linked ones in the order they were
// linked. Clones aren't agents of their own: they go under their agent's row.
function cliqueGroups(state) {
  const c = state.computers ?? { me: {}, links: [] }
  const group = (key, name, online, here = false) => ({ key, name, here, online, agents: [], clones: [] })
  const groups = new Map([['', group('', c.me?.name || 'This computer', true, true)]])
  // the linked computers that have this workspace too
  const ws = state.workspace?.id
  for (const l of c.links ?? []) if (l.spaces?.includes(ws)) groups.set(l.slug, group(l.slug, l.name, Boolean(l.online)))
  for (const a of state.agents) {
    const k = a.home ?? ''
    if (!groups.has(k)) groups.set(k, group(k, a.homeName ?? k, a.status !== 'away'))
    groups.get(k)[a.cloneOf ? 'clones' : 'agents'].push(a)
  }
  return [...groups.values()]
}
// Groups are worth a header once a second computer is linked or runs agents.
const grouped = (groups) => groups.filter((g) => g.agents.length || !g.here).length > 1

// What it's doing, in a few words: its current step while it works, otherwise how it is (ask: its open question's
// type, so "Needs your OK" and "Has a question" read apart).
function rowLine(a, ask) {
  if (!a.on) return { text: 'Off', cls: 'off' }
  if (blockedOn(a)) return { text: statusWord(a), cls: 'blocked' }
  if (a.status === 'working') return { text: a.activity ? activityWords(a.activity) : statusWord(a), cls: 'working' }
  if (a.status === 'waiting') return { text: statusWord(a, ask), cls: 'waiting' }
  if (a.status === 'idle' && runningSubs(a).length) return { text: 'Idle, its helpers are still working', cls: 'idle' }
  return { text: statusWord(a), cls: a.status }
}
// Its sub-agents at work, as the row and card say it: "2 helpers".
const helpersText = (a) => (runningSubs(a).length ? plural(runningSubs(a).length, 'helper') : '')

// What an agent is doing, in plain words. core/hub.js describes a tool call as "Edit · hub.js" or "Bash · npm run e2e";
// this says "Editing hub.js", "Running e2e". For the roster, the menu bar and Needs you.
const urlHost = (url) => {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return ''
  }
}
// clique's own commands (core/adapters.js), then package scripts by their name, then the command itself
function commandWords(cmd) {
  const c = String(cmd).replace(/^(?:cd\s+\S+\s*&&\s*)+/, '').trim()
  const own = c.match(/^clique\s+(ask|send|lease|note|board)\b\s*([\w@.-]*)/)
  if (own) {
    const [, verb, what] = own
    const who = what.split('@')[0] || 'a teammate'
    return { ask: `Asking ${who}`, send: `Handing work to ${who}`, lease: `Booking the ${what || 'shared thing'}`, note: 'Leaving a note for the clique', board: "Reading the clique's notes" }[verb]
  }
  if (/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b/.test(c)) return 'Running the tests'
  const script = c.match(/^(?:(?:npm|pnpm|yarn|bun)\s+run|npx|pnpx|bunx)\s+(.+)/)
  return `Running ${script ? script[1] : c}`
}
const TOOL_WORDS = [
  [/^(edit|multiedit|notebookedit|apply_patch)$/i, (x) => (x ? `Editing ${x}` : 'Editing files')],
  [/^write$/i, (x) => (x ? `Writing ${x}` : 'Writing a file')],
  [/^(read|notebookread|view_image)$/i, (x) => (x ? `Reading ${x}` : 'Reading files')],
  [/^(bash|powershell|shell|exec_command|local_shell|unified_exec)$/i, (x) => (x ? commandWords(x) : 'Running a command')],
  [/^(grep|glob)$/i, (x) => (x ? `Searching for ${x}` : 'Searching the code')],
  [/^webfetch$/i, (x) => `Reading ${urlHost(x) || 'a web page'}`],
  [/^(websearch|web_search)$/i, (x) => (x ? `Searching the web for ${x}` : 'Searching the web')],
  [/^image_gen$/i, (x) => (x ? `Drawing ${x}` : 'Drawing')],
  [/^(agent|task)$/i, (x) => (x ? `Starting a sub-agent: ${x}` : 'Starting a sub-agent')],
  [/^(todowrite|update_plan)$/i, () => 'Planning its next steps'],
  [/^exitplanmode$/i, () => 'Writing up a plan'],
]
function activityWords(text) {
  const m = String(text).match(/^([A-Za-z_][\w-]*)(?:\s*[·:]\s*|\s+|$)([\s\S]*)$/)
  const tool = m && TOOL_WORDS.find(([re]) => re.test(m[1]))
  if (tool) return tool[1](m[2].split('\n')[0].trim())
  const mcp = String(text).match(/^mcp__(.+?)__/)
  return mcp ? `Using ${mcp[1].replace(/_/g, ' ')}` : String(text).replace(/^./, (c) => c.toUpperCase())
}

// Modes that are on, as marks beside the name: YOLO, a quiet tag (Fast is a word in its model line). And what it
// has leased (clique lease), so you can see who's on the simulator.
const modeMarks = (a) =>
  (a.yolo ? '<i class="mark-yolo" title="YOLO: skips every permission prompt">YOLO</i>' : '') +
  (a.holds?.length ? `<i class="mark-holds" title="${esc(`Has ${a.holds.join(', ')} (clique lease): nobody else uses it until it's done`)}">${esc(a.holds.join(', '))}</i>` : '')

// Its clones at work, as their little faces and how many: click to show or fold their rows under it.
function cloneCount(a, clones, open) {
  if (!clones.length) return ''
  const tip = `${plural(clones.length, 'clone')} of ${displayName(a)} at work. Click to ${open ? 'fold them away' : 'see what each is on'}`
  return `<button class="crow-clones ${open ? 'open' : ''}" data-fold="clones:${esc(a.name)}" title="${esc(tip)}" aria-expanded="${open}">${clones.slice(0, 3).map((c) => avatarHTML(c, { size: 16, mood: 'still' })).join('')}<b>${clones.length}</b></button>`
}

// The dot on a creature's shoulder: only where status is the message (working, needing you).
const shoulderDot = (a) => (a.on && a.status === 'waiting' ? '<i class="dot needs"></i>' : a.on && a.status === 'working' && !blockedOn(a) ? '<i class="dot working"></i>' : '')

function cliqueRow(a, { selected = false, drag = false, clones = [], clonesOpen = false, ask, providers } = {}) {
  const line = rowLine(a, ask)
  const later = a.freshPending ? 'new conversation when free' : a.pending ? 'restarts when free' : ''
  const tip = [`${a.name}${a.area ? ` · ${a.area}` : ''}`, statusText(a), later, a.queue ? `${a.queue} queued` : ''].filter(Boolean).join('\n')
  const helpers = helpersText(a)
  return `<div class="crow ${a.on ? a.status : 'off'} ${selected ? 'on' : ''}" data-agent="${esc(a.name)}" ${drag ? 'draggable="true"' : ''} style="--c:${agentColor(a)}" title="${esc(tip)}">
    <span class="crow-av">${avatarHTML(a, { size: 32 })}${shoulderDot(a)}${unreadBadge(a.unread)}</span>
    <span class="crow-main">
      <span class="crow-top"><b>${esc(shownName(a.seed ?? a.name))}</b>${modeMarks(a)}<span class="crow-brain" title="${esc(brainLabel(a, providers))}">${esc(brainWords(a, providers, { short: true }))}</span></span>
      <span class="crow-line ${line.cls}">${cloneCount(a, clones, clonesOpen)}<span class="crow-what">${esc(line.text)}</span>${helpers ? `<span class="crow-meta" title="${esc(`${plural(runningSubs(a).length, 'sub-agent')} working:\n${subsTip(runningSubs(a))}`)}">${helpers}</span>` : ''}</span>
    </span>
    <span class="crow-end">${a.queue && a.on ? `<i class="crow-queue" title="${plural(a.queue, 'message')} queued">${a.queue}</i>` : ''}${later ? `<i class="crow-later" title="${esc(later)}">${a.freshPending ? ICONS.fresh : ICONS.restart}</i>` : ''}</span>
    <span class="crow-acts">${modeChips(a)}${powerSwitch(a)}</span>
  </div>`
}

// Under an agent's row, one slim line per clone: its number, and what it's on. Click it for its terminal.
function cloneRow(c, { selected = false } = {}) {
  const what = c.status === 'working' ? (c.activity ? activityWords(c.activity) : 'Working') : statusText(c)
  return `<div class="clone-line ${c.status} ${selected ? 'on' : ''}" data-clone="${esc(c.name)}" data-agent="${esc(c.name)}" style="--c:${agentColor(c)}" title="${esc(`${displayName(c)}: ${statusText(c)}${c.activity ? ` · ${c.activity}` : ''}. Click for its terminal`)}">
    <span class="clone-av">${avatarHTML(c, { size: 18 })}${unreadBadge(c.unread)}</span>${cloneTag(c)}<span class="clone-what">${esc(what)}</span>${c.queue ? `<i class="crow-queue">${c.queue}</i>` : ''}
  </div>`
}

// A few creatures overlapping, for folded groups: who's in there at a glance.
const faceStack = (agents, n = 5) =>
  `<span class="faces">${agents.slice(0, n).map((a) => avatarHTML(a, { size: 20, mood: 'still' })).join('')}${agents.length > n ? `<i>+${agents.length - n}</i>` : ''}</span>`

// folds: 'group:<key>' for computers you folded away, 'off:<key>' for the off agents you unfolded.
// filter: text to match names and areas (a match shows through any fold). drag: rows can be dragged to another
// computer (the dashboard's sidebar).
function rosterHTML(state, opts) {
  return joinParts(rosterParts(state, opts))
}

// The same, in parts for morph(): a section per computer, each row a part of its own.
function rosterParts(state, { folds = new Set(), selected, filter = '', drag = false } = {}) {
  const q = filter.trim().toLowerCase()
  const match = (a) => !q || `${a.name} ${a.area ?? ''}`.toLowerCase().includes(q)
  const groups = cliqueGroups(state)
  const headed = grouped(groups)
  const asks = askTypes(state)
  const providers = state.providers ?? {}
  const parts = groups.map((g) => {
    const agents = g.agents.filter(match)
    if (q && !agents.length) return null
    if (!headed && !agents.length) return null
    const folded = headed && !q && folds.has(`group:${g.key}`)
    const on = agents.filter((a) => a.on)
    const off = agents.filter((a) => !a.on)
    const offOpen = q || folds.has(`off:${g.key}`)
    const head = headed
      ? `<div class="cgroup-head" data-fold="group:${esc(g.key)}" title="${esc(g.here ? `${g.name}: this computer` : `${g.name}: ${g.online ? 'linked' : 'unreachable, it reconnects on its own'}`)}">
          <span class="chev">${ICONS.chevron}</span><b>${esc(g.name)}</b>${g.here ? `<span class="cg-here">${upFirst(THIS_COMPUTER)}</span>` : ''}${g.online ? '' : '<span class="cg-tag away">offline</span>'}
          <span class="grow"></span>${folded ? faceStack(on.length ? on : agents) : ''}
        </div>`
      : ''
    // its clones fold into a count on its row (and unfold on a click, or when one of them is the one you picked)
    const brood = (a) => g.clones.filter((c) => c.cloneOf === a.name)
    const clonesOpen = (a) => Boolean(q) || folds.has(`clones:${a.name}`) || brood(a).some((c) => c.name === selected)
    const row = (a, extra = {}) => cliqueRow(a, { selected: a.name === selected, drag: drag && headed, ask: asks.get(a.name), providers, ...extra })
    const rows = on.flatMap((a) => [
      row(a, { clones: brood(a), clonesOpen: clonesOpen(a) }),
      ...(clonesOpen(a) ? brood(a).map((c) => cloneRow(c, { selected: c.name === selected })) : []),
    ])
    const offRows = off.length
      ? [`<div class="crow-fold ${offOpen ? 'open' : ''}" data-fold="off:${esc(g.key)}"><span class="chev">${ICONS.chevron}</span><span>${off.length} off</span>${faceStack(off, 4)}</div>`, ...(offOpen ? off.map((a) => row(a)) : [])]
      : []
    const empty = !agents.length ? [`<div class="cgroup-empty">${g.online ? 'No agents here yet' : 'No agents'}</div>`] : []
    return { start: `<section class="cgroup ${folded ? 'folded' : ''} ${g.online ? '' : 'away'}" data-home="${esc(g.key)}">${head}<div class="cgroup-body">`, end: '</div></section>', slot: '.cgroup-body', parts: folded ? [] : [...rows, ...offRows, ...empty] }
  }).filter(Boolean)
  return parts.length ? parts : [`<div class="roster-none">${q ? `No one matches “${esc(filter.trim())}”` : 'No agents yet'}</div>`]
}

// ---- unread: agents' replies you haven't seen yet ------------------------------------------------------
// state.reads (core/hub.js read): up to when you've read each agent, in #general and in each other channel; `since`
// keeps history from before the first run from counting as new. Only replies count: questions, hand-offs and notes
// have their own ways to get your eye.
const readsIn = (e, reads) => (e.channel && e.channel !== 'general' ? reads.channels?.[e.channel] : reads.agents)
// Only in a thread: what the channel leaves out (core/threads.js stamps it).
const inThread = (e) => Boolean(e.thread) && !e.out
const isUnread = (e, reads) => e.kind === 'reply' && e.from !== 'you' && !inThread(e) && Boolean(reads) && e.ts > Math.max(reads.since ?? 0, readsIn(e, reads)?.[e.from] ?? 0)

// ---- channels: #general and the ones you made (core/workspaces.js) ----------------------------------------------
// Which channel a message is shown in: its own, or #general's (none, or one that's been removed).
const channelOf = (e, channels) => (e.channel && channels?.some((c) => c.id === e.channel) ? e.channel : 'general')
const unreadBadge = (n) => (n ? `<span class="unread-badge" title="${plural(n, 'new reply', 'new replies')}">${n > 9 ? '9+' : n}</span>` : '')

// "2 working · 1 needs you" as little pills, for the headers of every view.
// unread: also count new replies (the dashboard's wide titlebar; narrow headers have the pill's badge instead)
// needs: also count who needs you (false where Needs you itself is on screen: the floating chat)
function cliqueSummary(state, { unread = false, needs = true } = {}) {
  const on = state.agents.filter((a) => a.on) // clones too: each one working counts
  const agents = on.filter((a) => !a.cloneOf).length
  const blocked = on.filter((a) => blockedOn(a)).length
  const working = on.filter((a) => a.status === 'working').length - blocked
  const waiting = on.filter((a) => a.status === 'waiting').length
  const pill = (cls, text, dot = cls, tip = '') => `<span class="sum ${cls}" data-sum="${cls}"${tip ? ` title="${tip}"` : ''}>${dot ? `<i class="dot ${dot}"></i>` : ''}${text}</span>`
  if (!state.agents.length) return ''
  if (state.parked) return pill('', 'asleep', 'parked', 'Its agents are stopped until you send a message here')
  if (!on.length) return pill('', 'all off', 'off')
  const fresh = unread ? state.agents.reduce((n, a) => n + (a.unread ?? 0), 0) : 0
  return (working ? pill('working', `${working} working`) : '') + (blocked ? pill('blocked', `${blocked} waiting`, 'blocked', `${plural(blocked, 'agent')} waiting on a teammate's answer`) : '') + (waiting && needs ? pill('waiting', `${waiting} need${waiting > 1 ? '' : 's'} you`) : '') + (working || waiting || blocked ? '' : pill('idle', agents > 1 ? `all ${agents} free` : 'free')) + (fresh ? pill('unread', `${fresh} new`) : '')
}

// What's waiting on you, oldest first: every open question in the chat, whatever its agent is doing now (a sub-agent's
// can outlive its turn), and every agent that needs you without one (it's asking in its terminal). One list for the
// chat's queue, the title bar and the menu bar.
function needsYou(state) {
  const byName = new Map(state.agents.map((a) => [a.name, a]))
  const asks = (state.feed ?? []).filter((e) => e.kind === 'ask' && !e.answer)
  const asking = new Set(asks.map((e) => e.from))
  return [
    ...asks.map((e) => ({ agent: byName.get(e.from) ?? cloneGhost(e.from, Object.fromEntries(byName)) ?? { name: e.from }, ask: e, since: e.ts ?? 0 })),
    ...state.agents.filter((a) => a.on && a.status === 'waiting' && !asking.has(a.name)).map((a) => ({ agent: a, ask: null, since: a.since ?? 0 })),
  ].sort((x, y) => x.since - y.since)
}

// What it's asking, in one line: the question, the command it wants to run, the plan, or that its terminal is waiting.
function needText({ agent, ask }) {
  const q = ask?.ask
  if (!q) return agent.activity ? `Waiting in its terminal · ${activityWords(agent.activity)}` : 'Waiting in its terminal'
  if (q.screen) return q.snapshot ? q.title || 'Waiting in its terminal' : `Asks in its terminal: ${q.say || q.title}`
  if (q.stuck) return q.stuck === 'limit' ? 'Its model ran out' : 'Stopped on an API error'
  if (q.type === 'question') return q.questions?.[0]?.question ?? 'Has a question'
  if (q.type === 'plan') return 'Wants you to approve a plan'
  if (q.trust) return `Asks to trust its folder, ${shortPath(q.detail)}`
  if (q.spend) return q.say ?? 'Checks in before spending more' // the spend check-in (core/hub.js checkIn)
  if (q.app) return `Wants to ${lowerFirst(q.title ?? 'change CLIque')}` // an agent tool: its code is no command
  return q.code ? `Wants to run ${q.code.split('\n')[0]}` : `Wants to use ${q.title ?? 'a tool'}`
}

// ---- workspaces: each project the clique works on, with its own chat, tasks and agents (core/workspaces.js) ----------

// A workspace's color: one of the creatures' (avatar.js), or any CSS color.
const wsColor = (w) => (w?.color ? COLORS[w.color] ?? w.color : null)
const wsInitial = (name) => ([...String(name ?? '').trim()][0] ?? '?').toUpperCase()
// Its tile: its icon (an emoji) or its initial, on its color.
function wsTile(w, { size = 22, cls = '' } = {}) {
  const color = wsColor(w)
  const face = w?.icon ? `<span class="ws-emoji">${esc(w.icon)}</span>` : esc(wsInitial(w?.name))
  return `<span class="ws-tile ${w?.parked ? 'parked' : ''} ${cls}" style="--s:${size}px${color ? `;--w:${esc(color)}` : ''}" aria-hidden="true">${face}</span>`
}
// A folder in a few characters: ~ for your home, and only its last two folders when it's long (in its own separators).
function shortPath(p) {
  const t = tildePath(p)
  const parts = pathParts(t)
  const sep = /^[A-Za-z]:|\\/.test(t) ? '\\' : '/'
  return t.length > 30 && parts.length > 2 ? `…${sep}${parts.slice(-2).join(sep)}` : t
}
// Is there a workspace on screen? (Until you've made your first, there's none.)
const hasWorkspaces = (state) => Boolean(state.workspace)
// Other open workspaces that want you: agents waiting on you, and replies you haven't read.
function elsewhere(state) {
  const others = (state.workspaces ?? []).filter((w) => !w.current && !w.parked)
  return { waiting: others.reduce((n, w) => n + w.waiting, 0), unread: others.reduce((n, w) => n + w.unread, 0), who: others.filter((w) => w.waiting || w.unread) }
}
// A workspace by name, and for one joined from a linked computer, whose it is: "Storefront · Studio", so it isn't taken
// for a Storefront of this computer's own.
function wsLabel(w) {
  return w?.ownerName ? `${w.name} · ${w.ownerName}` : w?.name ?? ''
}
// Device icons are a preference on this desktop. As in cliqueGroups, '' is always this computer, even after a rename.
const DEVICE_ICONS = ['desktop', 'laptop', 'phone', 'terminal', 'stack', 'bolt']
const computerKey = (home) => home === '' ? 'here' : `computer.${home}`
const computerShape = (name) => /book|laptop/i.test(name ?? '') ? 'laptop' : 'desktop'
// One complete emoji, including flags, skin tones and joined sequences. A pasted ❤ gets its emoji presentation back.
function deviceEmoji(text) {
  if (!text) return ''
  const one = /^\p{RGI_Emoji}$/v
  if (one.test(text)) return text
  return one.test(text + '\uFE0F') ? text + '\uFE0F' : ''
}
function deviceChoice(key) {
  const value = store.get(`clique.deviceIcon.${key}`)
  return DEVICE_ICONS.includes(value) ? value : deviceEmoji(value)
}
function saveDeviceChoice(key, value) {
  if (value) store.set(`clique.deviceIcon.${key}`, value)
  else store.remove(`clique.deviceIcon.${key}`)
}
const deviceGlyph = (value) => DEVICE_ICONS.includes(value) ? ICONS[value] : `<i class="device-emoji" aria-hidden="true">${esc(value)}</i>`
// A nearby computer has no home here until it's linked.
const computerIcon = (name, home) => deviceGlyph((home != null && deviceChoice(computerKey(home))) || computerShape(name))
// Linked computers' workspaces not here: the ones you hid (the rest show up on their own), offered to show again, a
// computer that's off greyed.
function joinable(state) {
  return (state.remoteWorkspaces ?? []).filter((r) => !r.joined)
}
// One of those as a menu item (popMenu), its act join:<key>.
function joinItem(r) {
  return { label: `${r.name} · ${r.computerName}`, icon: wsTile({ id: r.key, name: r.name, color: r.color, icon: r.icon }, { size: 18 }), act: `join:${r.key}`, hint: r.online ? 'Show' : 'offline', disabled: !r.online }
}
// "2 need you · 1 working", or "Asleep", for a workspace's line in the switcher.
function wsStatus(w) {
  if (w.parked) return 'Asleep'
  if (w.ownerName && !w.ownerOnline) return `${w.ownerName} is offline`
  const bits = [w.waiting && `${w.waiting} need${w.waiting > 1 ? '' : 's'} you`, w.working && `${w.working} working`, w.unread && plural(w.unread, 'new reply', 'new replies')].filter(Boolean)
  return bits.length ? bits.join(' · ') : !w.agents ? 'No agents yet' : w.on ? `${w.on > 1 ? `all ${w.on}` : w.on} free` : 'All off'
}

// Segmented control: marks the segment that isOn() picks and slides the thumb to it (see .seg in common.css).
// Every child is a segment (a typed value can be one: the sheet's custom context limit). none: nothing may be picked
// (an effort left to the model), and the thumb goes away; otherwise the first is, when isOn() picks none.
function segmented(el, isOn, { none = false } = {}) {
  const segs = [...el.children]
  const found = segs.findIndex(isOn)
  const i = found < 0 && !none ? 0 : found
  segs.forEach((s, j) => {
    s.classList.toggle('on', j === i)
    if (s.matches('button')) s.setAttribute('aria-pressed', String(j === i))
  })
  el.classList.toggle('none', i < 0)
  el.style.setProperty('--n', segs.length)
  if (i >= 0) el.style.setProperty('--i', i)
  // no slide on first paint, only when you switch
  if (!el.classList.contains('ready')) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('ready')))
}

// ---- a place's header (common.css .page-head): a channel, a conversation, Agents, Tasks and Terminals all use it ----
// headTitle is its left end: the place's glyph, its name (and marks after it), one line about it.
function headTitle({ glyph = '', title = '', after = '', sub = '', tip = '' }) {
  return `${glyph ? `<span class="ph-glyph" aria-hidden="true">${glyph}</span>` : ''}<h1 class="ph-name">${title}</h1>${after}<span class="ph-sub"${tip ? ` title="${esc(tip)}"` : ''}>${sub}</span>`
}
// The whole row: id says whose it is (the dashboard shows the open place's), tools sit at the right end.
function pageHead({ id, tools = '', titleHTML, ...title }) {
  return `<header class="page-head" data-for="${esc(id)}"><div class="ph-title">${titleHTML ?? headTitle(title)}</div><div class="ph-tools">${tools}</div></header>`
}

// A place's search: a magnifier in its header that opens into a field where it stands (common.css .hsearch). What you
// type goes to onSearch (after delay ms), which narrows the place and says how many match (a number, or words); × and
// Esc clear it, and leaving it empty closes it. onClose({ keep, escape }): keep, it was closed by a result being picked.
function mountSearch(box, { label, placeholder = label, delay = 0, onSearch, onOpen, onClose }) {
  box.classList.add('hsearch')
  box.setAttribute('role', 'search')
  box.innerHTML = `<button class="icon hs-open" title="${esc(keysIn(`${label} (⌘F)`))}" aria-label="${esc(label)}">${ICONS.search}</button><label class="hs-field field">${ICONS.search}<input type="search" spellcheck="false" autocomplete="off" aria-label="${esc(label)}"><span class="hs-count" aria-live="polite"></span><button class="icon hs-clear" title="Clear" aria-label="Clear the search">${ICONS.close}</button></label>`
  const input = box.querySelector('input')
  const count = box.querySelector('.hs-count')
  let timer = null
  const isOpen = () => box.classList.contains('on')
  function run() {
    clearTimeout(timer)
    const q = input.value.trim() ? input.value : ''
    const n = onSearch(q)
    setCount(q ? n : '')
  }
  // how many match, in the field: a number, or words
  function setCount(n) {
    const said = typeof n === 'number' ? (n ? String(n) : 'none') : (n ?? '')
    if (count.textContent !== said) count.textContent = said
  }
  function open() {
    if (!isOpen()) onOpen?.()
    box.classList.add('on')
    input.placeholder = typeof placeholder === 'function' ? placeholder() : placeholder
    input.focus()
    input.select()
  }
  function close({ keep = false, escape = false } = {}) {
    clearTimeout(timer)
    if (!isOpen() && !input.value) return
    const had = Boolean(input.value.trim())
    input.value = ''
    count.textContent = ''
    box.classList.remove('on', 'typed')
    if (had && !keep) onSearch('')
    onClose?.({ keep, escape })
  }
  box.querySelector('.hs-open').addEventListener('click', open)
  box.querySelector('.hs-clear').addEventListener('mousedown', (e) => e.preventDefault()) // the field keeps the focus
  box.querySelector('.hs-clear').addEventListener('click', () => {
    input.value = ''
    box.classList.remove('typed')
    run()
    input.focus()
  })
  input.addEventListener('input', () => {
    box.classList.toggle('typed', Boolean(input.value))
    clearTimeout(timer)
    if (delay) timer = setTimeout(run, delay)
    else run()
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return void (e.preventDefault(), e.stopPropagation(), close({ escape: true }))
    if (e.key === 'Enter') run()
  })
  input.addEventListener('blur', () => !input.value && setTimeout(() => document.activeElement !== input && !input.value && close(), 150))
  return { open, close, isOpen, setCount, input, get value() { return input.value } }
}

// ---- motion: one vocabulary for the whole app, the same as common.css's --out, --in, --move and --t-* ----
// out: arriving or settling. in: leaving (always quicker than arriving). move: travelling between two places.
const EASE = { out: 'cubic-bezier(.22, 1, .36, 1)', in: 'cubic-bezier(.4, 0, 1, 1)', move: 'cubic-bezier(.32, .72, 0, 1)' }
const DUR = { quick: 150, pop: 160, leave: 120, move: 260 }
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// A layout change, made smooth: whatever it moves glides from where it was to where it lands, as a transform (on the
// compositor), instead of the layout itself being animated frame by frame. Animating a panel's width or a fold's
// height lays out and repaints everything around it on every frame, and a grid of cards jumps between column counts
// on the way; here the layout changes once and the pictures move. targets: the elements that may move (a list, or a
// function that finds them, asked before and after the change; never one inside another). appear: elements that
// weren't there before fade in (to their own opacity: a dimmed row stays dimmed). Returns what change() returns.
const glides = new WeakMap() // element -> its running glide
function glide(targets, change, { duration = DUR.move, easing = EASE.move, appear = false } = {}) {
  if (reduceMotion()) return change()
  const find = () => [...(typeof targets === 'function' ? targets() : targets)]
  const before = new Map()
  for (const el of find()) {
    const r = el.getBoundingClientRect() // mid-glide, where it's drawn right now: a second change picks up from there
    if (r.width || r.height) before.set(el, r)
  }
  for (const el of before.keys()) glides.get(el)?.cancel()
  const out = change()
  const seen = (r) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth
  for (const el of find()) {
    const now = el.getBoundingClientRect()
    if (!now.width && !now.height) continue
    const was = before.get(el)
    if (!was) {
      if (appear && seen(now)) el.animate([{ offset: 0, opacity: 0, transform: 'translateY(-4px)' }], { duration: DUR.move, easing: EASE.out, delay: 60, fill: 'backwards' })
      continue
    }
    const dx = was.left - now.left
    const dy = was.top - now.top
    if ((Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) || (!seen(was) && !seen(now))) continue
    // one that changes rows in a grid (it moves across and down) would fly over its neighbours: it fades in where it
    // lands instead, while the ones that stay in their row slide along it
    const jumps = Math.abs(dx) > now.width / 2 && Math.abs(dy) > now.height / 2
    const anim = jumps
      ? el.animate([{ offset: 0, opacity: 0, transform: 'scale(.97)' }], { duration, easing: EASE.out, delay: 40, fill: 'backwards' })
      : el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration, easing })
    glides.set(el, anim)
    anim.finished.then(() => glides.get(el) === anim && glides.delete(el), () => {})
  }
  return out
}

// Replays an avatar's one-shot animation (cheer, pop), then lets it go back to breathing.
function bounce(av, cls = 'cheer') {
  if (!av) return
  av.classList.remove(cls)
  void av.offsetWidth
  av.classList.add(cls)
  av.addEventListener('animationend', () => av.classList.remove(cls), { once: true })
}

// A little burst of confetti from an element: a few sparkles in one color, or a big multicolor one.
function burst(el, { count = 7, color, spread = 26 } = {}) {
  const r = el.getBoundingClientRect()
  if (!r.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const party = ['#ff5aa8', '#ffc61f', '#3db8ff', '#72d63a', '#8b5cf6', '#ff8a1f']
  const b = document.createElement('span')
  b.className = 'burst'
  b.style.left = `${r.left + r.width / 2}px`
  b.style.top = `${r.top + r.height * 0.4}px`
  b.innerHTML = Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.6
    const d = spread * (0.75 + Math.random() * 0.6)
    return `<i style="--x:${(Math.cos(angle) * d).toFixed(1)}px;--y:${(Math.sin(angle) * d - 8).toFixed(1)}px;--r:${Math.round(Math.random() * 540)}deg;--b:${color ?? party[i % party.length]}"></i>`
  }).join('')
  document.body.append(b)
  setTimeout(() => b.remove(), 900)
}

// Finished a task: the creature jumps and a few sparkles pop. Levelled up: real confetti.
// Remembers what each view (root) last showed, so it only celebrates changes it saw happen.
const celebrated = new WeakMap()
const burstAt = new Map() // agent name -> when its last burst played, so two views of it don't both throw one
function celebrate(root, agents) {
  const last = celebrated.get(root)
  const now = new Map(agents.map((a) => [a.name, { status: a.status, lv: levelOf(a.stats).lv }]))
  celebrated.set(root, now)
  if (!last) return
  for (const a of agents) {
    const was = last.get(a.name)
    if (!was) continue
    const levelUp = now.get(a.name).lv > was.lv
    if (!levelUp && !(was.status === 'working' && a.status === 'idle')) continue
    const av = root.querySelector(`[data-agent="${CSS.escape(a.name)}"] .av, [data-name="${CSS.escape(a.name)}"] .av`)
    if (!av || !av.getClientRects().length) continue // a hidden view remembers, but doesn't save the party for later
    bounce(av)
    if (Date.now() - (burstAt.get(a.name) ?? 0) < 1500) continue
    burstAt.set(a.name, Date.now())
    burst(av, levelUp ? { count: 18, spread: 52 } : { color: agentColor(a) })
  }
}

// A click on a link in rendered Markdown opens it in your browser: the page itself never navigates (main.js stops it),
// so a list that shows Markdown calls this first in its click handler. True when the click was on a link.
function openLink(ev) {
  const link = ev.target.closest('a[href]')
  if (!link) return false
  ev.preventDefault()
  clique.call('openUrl', link.href).catch((err) => oops('Couldn’t open that link', err))
  return true
}

// Just enough Markdown for agent replies: code, bold/italic/strike, headings, lists, quotes and links.
// The text is escaped first, so whatever an agent writes can't inject HTML.
// The feed redraws every message whenever one arrives, so each text is converted once.
const mdDone = new Map()
let mentionRoster = null
let mentionRevision = 0
function messageHTML(src, id, plain) {
  const text = String(src ?? '')
  const key = (plain ? 'p' : 'm') + (id ?? '') + ':' + text
  let html = mdDone.get(key)
  if (html === undefined) {
    if (mdDone.size > 1000) mdDone.clear()
    html = plain ? esc(text) : renderMarkdown(text)
    if (mentionRoster) html = mentionHTML(html, mentionRoster, plain)
    mdDone.set(key, html)
  }
  return html
}
function md(src, id) { return messageHTML(src, id, false) }
function mentionText(text) { return messageHTML(text, null, true) }

// Match before stripping formatting. A summary mustn't turn a code span, a link
// label or a file_name into prose, or lowercase a cue at the start of a report.
function mentionSummary(source, fallback) {
  if (!mentionRoster?.possible(source)) return esc(fallback)
  const key = 'summary:' + source
  if (mdDone.has(key)) return mdDone.get(key)
  const html = md(source)
  if (!html.includes('class="mention"')) return esc(fallback)
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  function words(node) {
    if (node.nodeType === 3) return esc(node.data)
    if (node.matches?.('button.mention')) return node.outerHTML
    if (node.nodeName === 'PRE') return '[code] '
    const space = /^(P|LI|BR|DIV|TD|TH|H[1-6])$/.test(node.nodeName) ? ' ' : ''
    return [...node.childNodes].map(words).join('') + space
  }
  const out = words(tpl.content).trim()
  mdDone.set(key, out)
  return out
}

function renderMarkdown(src) {
  const blocks = []
  // a ```canvas block is drawn as a board (canvas.js); one with nothing to draw stays code
  const board = (lang, code) => (lang === 'canvas' && typeof canvasBoard === 'function' ? canvasBoard(code) : null)
  const text = esc(src).replace(/```([\w-]*)\n?([\s\S]*?)```/g, (_, lang, code) => `\u0000${blocks.push(board(lang, code) ?? `<pre><button class="copy" data-copy title="Copy">${ICONS.copy}</button><code>${code.replace(/\n$/, '')}</code></pre>`) - 1}\u0000`)
  const inline = (line) => {
    const codes = []
    return line
      .replace(/`([^`]+)`/g, (_, c) => `\u0001${codes.push(c) - 1}\u0001`)
      .replace(/\*\*(?=\S)(.+?)\*\*/g, '<b>$1</b>')
      .replace(/__(?=\S)(.+?)__/g, '<b>$1</b>')
      .replace(/(^|[\s(])[*_](?=\S)([^*_]+?)[*_](?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
      .replace(/~~(.+?)~~/g, '<s>$1</s>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,!?:;])/g, '$1<a href="$2">$2</a>')
      .replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${codes[i]}</code>`)
  }
  let html = ''
  let list = null
  let para = []
  const flush = () => {
    if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`
    para = []
  }
  const close = () => {
    if (list) html += `</${list}>`
    list = null
  }
  // an ordered list starts at its first number, so "4000. That's the port." doesn't read as "1."
  const item = (tag, body, start = 1) => {
    flush()
    if (list !== tag) {
      close()
      html += `<${tag}${start !== 1 ? ` start="${start}"` : ''}>`
      list = tag
    }
    html += `<li>${inline(body)}</li>`
  }
  // GFM tables: a pipe row, then a --- delimiter row with the same column count, then rows until a blank line.
  // `\|` keeps a literal pipe inside a cell.
  const cells = (row) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
  const isRule = (row) => row.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(row)
  const isRow = (row) => row.includes('|') && row.trim() && !/^\s*\u0000\d+\u0000\s*$/.test(row)
  const table = (head, rule, rows) => {
    const align = rule.map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''))
    const tr = (row, tag) => `<tr>${align.map((a, i) => `<${tag}${a ? ` style="text-align:${a}"` : ''}>${inline(row[i] ?? '')}</${tag}>`).join('')}</tr>`
    return `<div class="tbl"><table><thead>${tr(head, 'th')}</thead>${rows.length ? `<tbody>${rows.map((r) => tr(r, 'td')).join('')}</tbody>` : ''}</table></div>`
  }
  const lines = text.split('\n')
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]
    let m
    if (isRow(line) && isRule(lines[n + 1] ?? '') && cells(line).length === cells(lines[n + 1]).length) {
      flush()
      close()
      const rule = cells(lines[n + 1])
      const rows = []
      n += 1
      while (isRow(lines[n + 1] ?? '')) rows.push(cells(lines[++n]))
      html += table(cells(line), rule, rows)
    } else if (/^\s*\u0000\d+\u0000\s*$/.test(line)) (flush(), close(), (html += line.trim()))
    else if ((m = line.match(/^(#{1,4})\s+(.*)/))) (flush(), close(), (html += `<h4>${inline(m[2])}</h4>`))
    else if ((m = line.match(/^\s*[-*•]\s+(.*)/))) item('ul', m[1])
    else if ((m = line.match(/^\s*(\d{1,9})[.)]\s+(.*)/))) item('ol', m[2], Number(m[1]))
    else if ((m = line.match(/^&#62;\s?(.*)/))) (flush(), close(), (html += `<blockquote>${inline(m[1])}</blockquote>`))
    else if (!line.trim()) (flush(), close())
    else (close(), para.push(line))
  }
  flush()
  close()
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i])
}

// A message that waits for a busy agent says so. One of yours is also where you send it without waiting (Send now:
// core/hub.js sendNow, and the listener at the end of this file). "up next": you said so, and its terminal can't take it
// yet (a question is up in it).
const queuedTag = (e) => {
  const tag = `<span class="tag"${e.now ? ' title="It goes in as soon as its terminal can take it"' : ''}>${e.now ? 'up next' : 'queued'}</span>`
  if (e.from !== 'you' || e.kind !== 'msg') return tag
  // (of one sent to several, only the agents it still waits for)
  const who = (e.queuedTo ?? [e.to]).filter(Boolean).map((n) => String(n).split('@')[0])
  const names = who.length > 2 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who.join(' and ')
  // a new conversation or a task can't join the turn the agent is in; nor can one that's already been told to
  const join = !e.fresh && e.ticket === undefined && !e.now
  return `${tag}<button type="button" class="tag go" data-send-now="${esc((e.queuedIds ?? [e.id]).join(' '))}" data-who="${esc(names)}"${who.length > 1 ? ' data-many' : ''}${join ? ' data-join' : ''} aria-haspopup="menu" title="${esc(`It waits until ${names || 'the agent'} ${who.length > 1 ? 'have' : 'has'} finished. Send now doesn't wait`)}">Send now</button>`
}

// Steps written in a run, as a question often comes (an agent's question is one line, with no room for a list): "Sign-in
// setup. (1) Open the console. (2) Create a project. Where are you?" is the words before, each step, and the closing
// question on its own. The numbers count up from 1, as "(1)", "1)" or "1.", two or more of them, after a lead-in that
// has ended. null for anything else, and the words stay as written: "Should I (1) rebase or (2) merge?" is one
// sentence, "options (1) and (2)" names things, and "PR no. 1. Then no. 2." ends two sentences with a number.
// (The phone has its own copy, mobile/src/ui/md.ts; both are tested against shared/ask-steps.json.)
const RUN_MARKS = [/(?<=^|\s)\((\d{1,2})\)(?=\s+\S)/g, /(?<=^|\s)(\d{1,2})\)(?=\s+\S)/g, /(?<=^|[.:;!?]["')\]]?\s)(\d{1,2})\.(?=\s+\S)/g]
const RUN_JOINS = /^(and|or|andor|nor|to|through|vs|versus|then|plus|&|и|или|либо|und|oder|y|o|u|e|et|ou)?$/iu
const RUN_ENDS = /[.:;!?…—–-]["'”’)\]*_]*$/ // a sentence or a lead-in has ended here
function runInList(text) {
  const line = String(text ?? '')
  const probe = line.replace(/`[^`]*`/g, (code) => 'x'.repeat(code.length)) // a number inside `code` is code
  // a ")" that closes a bracket, as in "(see step 2)" or "(1 of 2)", is not the ")" of a step's "2)"
  const closes = new Set()
  for (let i = 0, open = 0; i < probe.length; i++) {
    if (probe[i] === '(') open++
    else if (probe[i] === ')' && open) {
      open--
      closes.add(i)
    }
  }
  let best = null
  for (const [form, mark] of RUN_MARKS.entries()) {
    const all = [...probe.matchAll(mark)].map((m) => ({ n: Number(m[1]), at: m.index, end: m.index + m[0].length })).filter((m) => form !== 1 || !closes.has(m.end - 1))
    let found = null
    for (const first of all.filter((m) => m.n === 1)) {
      const before = line.slice(0, first.at).trim()
      // "1." only after a colon or a dash: after a full stop, the "1." of "PR no. 1." would read as a step
      if (before && !(form === 2 ? /[:—–-]["'”’)\]*_]*$/ : RUN_ENDS).test(before)) continue
      const upFrom = (ended) => {
        const run = [first]
        for (const m of all) if (m.at > run[run.length - 1].at && m.n === run.length + 1 && (!ended || RUN_ENDS.test(probe.slice(0, m.at).trimEnd()))) run.push(m)
        return run
      }
      // a step may name the next one, "(1) Create it; skip (2) if you have one. (2) Enable billing.": the numbers that
      // follow a finished sentence are the steps, when they count as far
      const [ended, any] = [upFrom(true), upFrom(false)]
      const run = ended.length >= any.length ? ended : any
      const items = run.map((m, k) => line.slice(m.end, run[k + 1]?.at ?? line.length).trim())
      if (run.length < 2 || items.some((x) => RUN_JOINS.test(x.replace(/[^\p{L}\p{N}&]+/gu, '')))) continue
      // of two that count as far, the first is the list: what comes after it talks about its steps
      if (run.length > (found?.items.length ?? 0)) found = { before, items, after: '', at: first.at }
    }
    // written two ways, "1) Read: (1) intro (2) body. 2) Reply.", the list that starts first holds the other
    if (found && found.at < (best?.at ?? Infinity)) best = found
  }
  if (!best) return null
  // the questions the steps lead up to are not the last step's
  const items = [...best.items]
  let after = ''
  for (let m; (m = items[items.length - 1].match(/^([\s\S]*[.!?…]["'”’)\]*_]*)\s+([*_"'“‘(¿¡]*\p{Lu}(?:[^.!?]|[.!?](?=\S))*\?[*_"'”’)]*)$/u)); ) {
    items[items.length - 1] = m[1]
    after = after ? `${m[2]} ${after}` : m[2]
  }
  return { before: best.before, items, after }
}

// A question with steps written in a run somewhere in it, as what to show, line by line: [{ text }, { steps }, { text }].
// null when it has none, and the question is shown as it always was. Code and a list its agent wrote are left alone.
function askBlocks(text) {
  const blocks = []
  let fenced = false
  let found = false
  for (const line of String(text ?? '').split('\n')) {
    const fence = (line.match(/```|~~~/g) ?? []).length
    if (fence % 2) fenced = !fenced
    const run = fenced || fence || /^\s*[-*+•]\s/.test(line) ? null : runInList(line)
    if (run && !/^\d{1,3}[.)]\s/.test(run.before)) {
      found = true
      blocks.push(...[run.before && { text: run.before }, { steps: run.items }, run.after && { text: run.after }].filter(Boolean))
    } else if (line.trim()) blocks.push({ text: line.trim() })
  }
  return found ? blocks : null
}
// ...and those as HTML: plain words, nothing in them read as Markdown ("*.md and *.json" stays as asked)
const askHTML = (blocks) => blocks.map((b) => (b.steps ? `<ol>${b.steps.map((x) => `<li>${mentionText(x)}</li>`).join('')}</ol>` : `<p>${mentionText(b.text)}</p>`)).join('')
// A question's words where it stands in full: as they always were, or with its steps as a list. after: a line that
// follows them ("And 2 more questions.").
const askWords = (text, after = '') => {
  const blocks = askBlocks(text)
  return blocks ? askHTML(after ? [...blocks, { text: after }] : blocks) : mentionText(after ? `${text} ${after}` : text)
}

// One line of a message, for "replying to" quotes.
const snippet = (text) => String(text ?? '').replace(/```canvas\n([\s\S]*?)```/g, (_, board) => `[canvas${typeof canvasTitle === 'function' && canvasTitle(board) ? `: ${canvasTitle(board)}` : ''}]`).replace(/```[\s\S]*?```/g, '[code]').replace(/^[\s|:-]*-[\s|:-]*$/gm, '').replace(/[*_`#>~|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90)

// The hub stores a message you send to several agents once per recipient, each with its own delivery,
// and stamps every copy with the same sendId. The feed shows it once, at its first visible copy,
// addressed to all of them. Hand-offs between agents stay separate: each one is approved or dropped on
// its own. `as` maps every feed id to the entry that shows it.
const mergeSends = (feed) => {
  const shown = []
  const as = {}
  const bySend = {}
  for (const e of feed) {
    const lead = e.from === 'you' && e.sendId ? bySend[e.sendId] : undefined
    if (lead) {
      if (e.queued) (lead.queued = true), lead.queuedIds.push(e.id), lead.queuedTo.push(e.to), (lead.now &&= Boolean(e.now))
      if (e.reactions?.length) lead.reactions = [...(lead.reactions ?? []), ...e.reactions] // each copy's agent reacted to its own
      as[e.id] = lead
      continue
    }
    // (queuedIds, queuedTo: the copies still waiting and the agents they wait for, for Send now; now: every one of them
    // is to go in first chance)
    const x = e.from === 'you' && e.sendId ? (bySend[e.sendId] = { ...e, queuedIds: e.queued ? [e.id] : [], queuedTo: e.queued ? [e.to] : [], now: e.queued ? Boolean(e.now) : true }) : e
    shown.push(x)
    as[e.id] = x
  }
  return { shown, as }
}

// Q (core/system-agent.js), when he can take what you send: everyone's chat goes to him. Otherwise Auto picks.
const systemAgentOf = (agents) => agents?.find((a) => a.system && a.on && !['stopped', 'off', 'away'].includes(a.status))

// ---- conversations: the chat with one agent --------------------------------------------------------------
// Pick an agent (its face or name in the feed, its creature on the To line or in the pill) and the chat becomes
// your conversation with it. Everything you send there goes to it, plus anyone you @mention. The target the
// composer aims at is the conversation: 'auto' and 'task' are everyone's chat.
const isConvo = (target) => Boolean(target) && target !== 'auto' && target !== 'task'
// An agent and its clones are one conversation: a message to Theo that a clone took says to: 'Theo.2'.
const familyOf = (name) => String(name ?? '').replace(/\.\d+(?=@|$)/, '')
// What belongs in its conversation: what you and it said to each other, its questions, the hand-offs it made or
// got, what happened to its tasks (filed for it, triaged to it, sent to it, done by it), and its own events (a new
// conversation, a move). name: its family name.
function inConvo(e, name) {
  const its = (n) => Boolean(n) && familyOf(n) === name
  if (e.kind === 'task' || e.kind === 'bug') return its(e.from) || its(e.owner) || ((e.act === 'triaged' || e.act === 'fixing') && its(e.text))
  return its(e.from) || its(e.to) || (e.cc ?? []).some(its) || (e.about ?? []).some(its) // (about: who a line of CLIque's is about, "You stopped Ada")
}

// ---- Stop: end the turn an agent is in (core/hub.js stopTurns). It stays on; nothing is turned off. ----------------
// An agent has a.canStop while it's in a turn that can be stopped. Stop is shown only then, never greyed out.
// Who Stop stops in a place: in a conversation, its agent and its clones; in a channel, everyone at work on something
// said there; in everyone's chat (the floating one), everyone at work.
function stoppableIn(agents, { convo, channel, channels = [] } = {}) {
  const able = (agents ?? []).filter((a) => a.on && a.canStop)
  if (convo) return able.filter((a) => familyOf(a.name) === familyOf(convo))
  if (channel) return able.filter((a) => (channels.some((c) => c.id === a.channel) ? a.channel : 'general') === channel)
  return able
}
const stopNames = (list) => andList(list.map((a) => displayName(a)))
function stopNow(names, { channel } = {}) {
  names = [].concat(names).filter(Boolean)
  if (!names.length) return
  clique.call('stop', names, channel ? { channel } : {}).catch((err) => oops(`Couldn't stop ${names.length > 1 ? 'them' : names[0].split('@')[0]}`, err))
}
// A Stop button anywhere: data-stop="ada" (several names with commas), data-stop-channel for the line in the chat.
// Before anything else hears the click (a row that opens a terminal, a card that opens a profile).
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-stop]')
  if (!b) return
  e.preventDefault()
  e.stopPropagation()
  stopNow(b.dataset.stop.split(','), { channel: b.dataset.stopChannel })
}, true)
// The small Stop on an agent's row, card or tile: a square in a quiet button. '' when it has no turn to stop.
const stopButton = (a, cls = '') => (a.on && a.canStop ? `<button type="button" class="stop-btn ${cls}" data-stop="${esc(a.name)}" title="${esc(`Stop ${displayName(a)}: end what it's doing now. It stays on`)}" aria-label="${esc(`Stop ${displayName(a)}`)}">${ICONS.stop}</button>` : '')

// Its header: back to everyone, who you're talking to and what it's doing (this line is where its status is said: it
// has no line of its own under the messages), and the computer it runs on, said once here. What came in from the others
// meanwhile is a dot on the way back (berry when someone needs you), counted in its tooltip. Its creature opens its
// terminal.
function convoHead(a, { elsewhere = 0, alert = false } = {}) {
  const line = rowLine(a)
  const back = [elsewhere && plural(elsewhere, 'new reply', 'new replies'), alert && 'someone needs you'].filter(Boolean).join(', ')
  const where = a.home ? `<span class="ch-where"> · ${esc(a.homeName ?? a.home)}</span>` : ''
  return `<button class="ch-back${alert ? ' alert' : elsewhere ? ' fresh' : ''}" data-convo-back title="Back to everyone${back ? ` (${back})` : ''}" aria-label="Back to everyone${back ? `: ${back}` : ''}">${ICONS.back}</button>
    <button class="ch-face" data-convo-term style="--c:${agentColor(a)}" title="Open ${esc(displayName(a))}'s terminal" aria-label="Open ${esc(displayName(a))}'s terminal">${avatarHTML(a, { size: 30 })}${orbitHTML(a)}</button>
    <span class="ch-who" title="${esc([a.area, a.cloneOf && `a clone of ${a.cloneOf}`].filter(Boolean).join(' · '))}"><b>${esc(plainName(a))}${cloneTag(a)}</b><span class="ch-line ${line.cls}">${mentionText(line.text)}${where}</span></span>`
}

// The header in a view: set() with the composer's target, render() with each state.
function mountConvoHead(el, { onBack, onTerminal }) {
  let target = null
  let state = null
  const draw = () => {
    // a clone that has just gone: its agent, until the composer moves the conversation over
    const a = isConvo(target) && (state?.agents.find((x) => x.name === target) ?? state?.agents.find((x) => x.name === familyOf(target)))
    el.parentElement.classList.toggle('in-convo', Boolean(a))
    if (!a) return morph(el, '')
    const others = state.agents.filter((x) => familyOf(x.name) !== familyOf(target))
    morph(el, convoHead(a, { elsewhere: others.reduce((n, x) => n + (x.unread ?? 0), 0), alert: others.some((x) => x.on && x.status === 'waiting') }))
  }
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-convo-back]')) onBack()
    else if (e.target.closest('[data-convo-term]')) onTerminal(target)
  })
  return {
    set(next) {
      target = next
      draw()
    },
    render(next) {
      state = next
      draw()
    },
  }
}

// What the feed shows: the last `limit` entries after merging, and their HTML. Replies to any copy of a
// merged send link to the copy that's shown.
// reads: what you've read (state.reads); divider: the message the "New" line goes above.
// only: which entries to show (an agent's conversation); quotes and "replied" links still reach the rest.
// here: the agent whose conversation it is, so its own name isn't a link to where you already are.
// An answer that went back to the agent that asked (core/hub.js respond) is the reply already in the feed: it isn't
// shown twice, the reply says where it went instead (backTo). A reply that answered several hand-offs at once (they
// came in together) threads to each of them.
// queued: open questions live in the chat's Needs you queue (mountFeed), so the feed only points at them.
// face: the creatures' size beside their messages. rows: everyone down the left like a group chat, you included (the
// dashboard); otherwise yours sit on the right (the floating chat).
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()
// The line where a day starts: "Today", "Yesterday", "Mon, Nov 2", with the year when it isn't this one.
function dayLabel(ts, now = Date.now()) {
  if (sameDay(ts, now)) return 'Today'
  const before = new Date(now)
  before.setDate(before.getDate() - 1)
  if (sameDay(ts, before.getTime())) return 'Yesterday'
  const d = new Date(ts)
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) })
}

const feedView = (feed, agents, open, limit, drafts = new Map(), { reads, divider, only, here, queued = false, face = 28, rows = false, channels = [], channel = null, threads = false, threadSeen, work } = {}) => {
  const merged = mergeSends(feed)
  const visible = merged.shown.filter((e) => !e.answers)
  const picked = only ? visible.filter(only) : visible
  const shown = sameEvents(threads ? withThreadCards(picked, feed, merged.as, agents, threadSeen, work) : picked)
  const as = merged.as
  // the last `limit` entries, plus questions still waiting for you from before them
  const items = [...shown.slice(0, -limit).filter((e) => e.kind === 'ask' && !e.answer), ...shown.slice(-limit)]
  const waiting = new Set(agents.flatMap((a) => (a.waitingOn ?? []).map((w) => w.id)).filter(Boolean))
  const ctx = { byName: Object.fromEntries(agents.map((a) => [a.name, a])), byId: as, repliesTo: {}, backTo: {}, waiting, open, drafts, reads, here, queued, face, rows, channels, channel }
  for (const e of feed) {
    if (e.answers) {
      if (e.reply) ctx.backTo[e.reply] = { to: e.to, queued: e.queued }
      continue
    }
    if (threads && inThread(e)) continue // "replied" points at what's in the channel with it
    for (const id of [e.re, ...(e.also ?? [])].filter(Boolean)) (ctx.repliesTo[as[id]?.id ?? id] ??= []).push(e)
    if (e.ask && e.answered?.reply && !ctx.backTo[e.answered.reply]) ctx.backTo[e.answered.reply] = { to: e.from }
  }
  const line = '<div class="new-line" aria-label="New replies"><span>New</span></div>'
  const day = (e, prev) => (prev && sameDay(prev.ts, e.ts) ? '' : `<div class="day-line"><span>${esc(dayLabel(e.ts))}</span></div>`)
  return { items, as, html: () => items.map((e, i) => day(e, items[i - 1]) + ((e.ids ?? [e.id]).includes(divider) ? line : '') + feedItem(e, items[i - 1], ctx)).join('') }
}

// ---- threads (core/threads.js): what agents say to each other, under the message that led to it ---------------------
// The channel shows a thread as one card, where its first line would be. `threadSeen(id)`: how far you'd read when you last
// had it open (the time of its newest line: it has news once there's a newer one); undefined if you never have.
const threadKey = (id, as) => as[id]?.id ?? id
const busyOn = (a) => a.status === 'working' || a.status === 'waiting'
function withThreadCards(list, feed, as, agents, threadSeen, work) {
  const lines = new Map()
  for (const e of feed) {
    if (!e.thread || e.answers) continue
    const key = threadKey(e.thread, as)
    if (!lines.has(key)) lines.set(key, [])
    lines.get(key).push(e)
  }
  const done = new Set()
  const out = []
  for (const e of list) {
    if (!inThread(e)) {
      out.push(e)
      continue
    }
    const key = threadKey(e.thread, as)
    const item = work?.forThread(e.thread)
    if (done.has(item ?? key)) continue
    done.add(item ?? key)
    const all = lines.get(key) ?? [e]
    const onlyIn = all.filter(inThread)
    const hidden = onlyIn.filter((x) => !x.echo).length ? onlyIn.filter((x) => !x.echo) : onlyIn
    const people = [...new Set(all.flatMap((x) => [x.from, x.to]).filter((n) => n && n !== 'you').map(familyOf))]
    const opener = familyOf(e.from)
    // someone's question that came out to you, with nobody saying anything to it since
    const asking = all.findLast((x, i) => x.asks && !all.slice(i + 1).some((y) => familyOf(y.from) === familyOf(x.from) || familyOf(y.to) === familyOf(x.from)))
    const working = agents.filter((a) => busyOn(a) && a.thread && threadKey(a.thread, as) === key)
    const had = threadSeen?.(key)
    const latest = hidden.at(-1)
    out.push({
      kind: 'thread', id: `t-${key}`, thread: key, from: opener, ts: e.ts, channel: e.channel, opener, others: people.filter((n) => n !== opener), n: hidden.length,
      span: (all.at(-1)?.ts ?? e.ts) - e.ts, asking: asking?.from, working: working.length > 0, latest,
      fresh: had !== undefined && (latest?.ts ?? 0) > had,
      work: item,
      sig: `${item ? JSON.stringify([item.key, item.title, item.group, item.label, item.lines.length]) : ''}|${hidden.length}|${asking?.id ?? ''}|${working.map((a) => a.name)}|${latest?.id ?? ''}|${had ?? ''}`,
    })
  }
  return out
}

function threadCard(t, ctx) {
  const agent = (n) => ctx.byName[n] ?? cloneGhost(n, ctx.byName) ?? { name: n }
  const say = (n) => esc(agent(n).seed ?? displayName(agent(n)))
  if (t.work) {
    const { title, key, group, label, people, lines } = t.work
    return `<button type="button" class="thread-card work-card" id="m-${esc(t.id)}" data-open-work="${esc(key)}">
      <span class="tc-faces">${faceStack(people.map(agent), 4)}</span>
      <span class="tc-text"><b class="tc-title">${esc(title)}</b>
      <span class="tc-sub"><span class="work-status" data-group="${group}">${esc(label)}</span> · ${esc(plural(lines.length, 'message'))}</span></span>
      <span class="tc-chev">${ICONS.chevron}</span></button>`
  }
  const title = t.others.length ? `<b>${say(t.opener)}</b> opened a thread with <b>${esc(nameList(t.others.map((n) => agent(n).seed ?? displayName(agent(n)))))}</b>` : `<b>${say(t.opener)}</b>'s thread`
  const sub = t.asking
    ? `<span class="tc-asks">${say(familyOf(t.asking))} is asking you something</span>`
    : t.working && t.latest
    ? `<span class="typing"><i></i><i></i><i></i></span><span class="tc-latest"><b>${say(familyOf(t.latest.from))}</b> ${esc(t.latest.gist ?? snippet(t.latest.text))}</span>`
    : `${esc(plural(t.n, 'message'))}${t.span >= 60000 ? ` · ${esc(duration(t.span))}` : ''}`
  return `<button type="button" class="thread-card${t.asking ? ' asks' : ''}${t.fresh ? ' fresh' : ''}" id="m-${esc(t.id)}" data-thread="${esc(t.thread)}" title="Open the thread">
    <span class="tc-faces">${faceStack([t.opener, ...t.others].map(agent), 4)}</span>
    <span class="tc-text"><span class="tc-title">${title}</span><span class="tc-sub">${sub}</span></span>
    ${t.fresh ? '<i class="tc-news" aria-label="New messages"></i>' : ''}<span class="tc-chev">${ICONS.chevron}</span></button>`
}

// How far you've read each thread, per workspace: only ones you've opened (the newest 200). Kept in this window's
// storage, which the floating chat shares.
const threadReads = {
  key: (ws) => `clique.threads.${ws ?? ''}`,
  all(ws) {
    try {
      return JSON.parse(store.get(threadReads.key(ws)) ?? '{}')
    } catch {
      return {}
    }
  },
  set(ws, id, n) {
    const all = threadReads.all(ws)
    delete all[id]
    all[id] = n
    store.set(threadReads.key(ws), JSON.stringify(Object.fromEntries(Object.entries(all).slice(-200))))
  },
}

// A thread, opened: beside the chat in the window, over it in the floating chat. Every line says who to whom, in its
// agent's own first sentence; a click opens the whole message. What you write here stays in the thread, and goes to the
// agent you asked in the first place (or whoever started it) plus anyone you @mention.
//   onClose(): it closed. onSeen(): a thread was read, so the cards can drop their dot. onAgent(name): a face or name.
//   onCard(id): a question card in it, which is answered where it is in the chat.
function mountThread(el, { onClose, onSeen, onAgent, onCard } = {}) {
  el.classList.add('thread-pane', 'hidden')
  el.setAttribute('aria-label', 'Thread')
  el.innerHTML = `<header class="thread-top"><span class="thread-glyph">${ICONS.thread}</span><b class="thread-title">Thread</b><span class="thread-sub"></span><button type="button" class="icon thread-x" title="Close (Esc)" aria-label="Close the thread">${ICONS.close}</button></header>
    <div class="thread-list"></div>
    <div class="composer thread-reply"><div class="input"><textarea rows="1" aria-label="Reply in the thread"></textarea><div class="input-bar"><span class="grow"></span><button type="button" class="send" disabled title="Send (Enter)" aria-label="Send">${ICONS.up}</button></div></div><div class="hint"></div></div>`
  const [, list, reply] = el.children
  const sub = el.querySelector('.thread-sub')
  const ta = el.querySelector('textarea')
  const send = el.querySelector('.send')
  const hint = el.querySelector('.hint')
  let key = null
  let state = null
  let drawn = ''
  let root = null
  let lines = []
  let pinned = true
  let sending = false
  let shownIn = null // the workspace of what's open: another's has none of its threads
  const drafts = new Map() // thread -> what you'd typed there, for when you come back to it
  const open = new Set()
  const agents = () => state?.agents ?? []
  const mentions = mountMentions(ta, { agents, box: el.querySelector('.input'), heading: () => 'Mention: they get it too' })
  // who it goes to: whoever you asked, or whoever started it, or (what it hung off has gone from the chat) the last to speak
  const target = () => (root ? (root.from === 'you' ? root.to : root.from) : (lines.findLast((e) => e.from !== 'you' && e.kind !== 'rule')?.from ?? ''))
  const atEnd = () => list.scrollHeight - list.scrollTop - list.clientHeight < 40
  list.addEventListener('scroll', () => (pinned = atEnd()), { passive: true })
  const rowsOf = (s) => {
    const { as } = mergeSends(s.feed)
    // (a send to several agents is one message: its first copy)
    const all = s.feed.filter((e) => !e.answers && as[e.id]?.id === e.id && e.id !== key && e.thread && threadKey(e.thread, as) === key)
    return { as, all, root: as[key] ?? null }
  }
  const rowHTML = (e, echoes) => {
    const byName = Object.fromEntries(agents().map((a) => [a.name, a]))
    const agent = (n) => byName[n] ?? cloneGhost(n, byName) ?? { name: n }
    const name = (n) => (n === 'you' ? 'You' : `<span class="who" data-agent="${esc(n)}" style="--c:${agentColor(agent(n))}">${esc(shownName(agent(n).seed ?? displayName(agent(n))))}</span>`)
    const time = new Date(e.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    if (e.kind === 'rule') return ruleLine(e, name, time)
    const face = e.from === 'you' ? YOU_FACE : `<span class="face" data-agent="${esc(e.from)}">${avatarHTML(agent(e.from), { size: 22, mood: 'still' })}</span>`
    const to = e.kind === 'msg' && e.to && e.from !== 'you' ? ` <span class="to">to ${name(e.to)}</span>` : ''
    const verb = e.kind === 'note' ? ' <span class="to">shared a note</span>' : e.kind === 'ask' ? ` <span class="to">${e.ask?.spend ? 'checks in' : 'asks you'}</span>` : ''
    const tags = [e.held && !e.dropped && 'waiting for your OK', e.paused && 'held for the check-in', e.dropped && (e.stopped ? 'not delivered' : 'dropped'), e.asks && 'asks you'].filter(Boolean).map((w) => `<span class="tag">${esc(w)}</span>`).join('') + (e.queued ? queuedTag(e) : '')
    const head = `<div class="tr-head">${name(e.from)}${to}${verb}${tags}<time>${time}</time></div>`
    if (e.kind === 'ask') return `<div class="thread-row card" id="tr-${esc(e.id)}" data-card="${esc(e.id)}">${face}<div class="tr-main">${head}<div class="tr-line">${esc(needText({ agent: agent(e.from), ask: e }))}</div></div><span class="tr-chev">${ICONS.chevron}</span></div>`
    const line = e.gist ?? snippet(e.text)
    const whole = e.from === 'you' || open.has(e.id)
    const more = e.from !== 'you' && (line !== String(e.text ?? '').trim() || echoes.length)
    const pics = ownHTML(e)
    // what an agent attached (clique attach): pictures, a recording, a page, any file (ui/files.js)
    const files = typeof filesHTML === 'function' ? filesHTML(e) : ''
    const body = whole ? `${pics}<div class="tr-full bubble open">${md(e.text)}</div>${files}${echoes.map((x) => `<div class="tr-echo"><span>Also said</span><div class="bubble open">${md(x.text)}</div></div>`).join('')}` : `${pics}<div class="tr-line">${esc(line)}</div>${files}`
    return `<div class="thread-row${more ? ' opens' : ''}${whole ? ' open' : ''}" id="tr-${esc(e.id)}" data-row="${esc(e.id)}"${more ? ` tabindex="0" role="button" aria-expanded="${whole}"` : ''}>${face}<div class="tr-main">${head}${body}${reactsHTML(e, agent)}</div><span class="tr-chev">${more ? ICONS.chevron : ''}</span></div>`
  }
  const draw = (force = false) => {
    if (!key || !state) return
    const { all, root: first } = rowsOf(state)
    root = first
    const shown = all.filter((e) => !e.echo)
    const echoes = (id) => all.filter((e) => e.echo === id)
    lines = root ? [root, ...shown] : shown
    const hidden = all.filter((e) => inThread(e) && !e.echo).length
    const people = [...new Set(lines.flatMap((e) => [e.from, e.to]).filter((n) => n && n !== 'you').map(familyOf))]
    const subText = `${plural(hidden, 'message')}${people.length ? ` · ${nameList(people)}` : ''}`
    if (sub.textContent !== subText) sub.textContent = subText
    const who = target()
    const hintText = who ? `Reply to ${familyOf(who)}, in the thread` : 'Reply in the thread'
    if (ta.placeholder !== hintText) ta.placeholder = hintText
    reply.classList.toggle('hidden', !who)
    const next = JSON.stringify([mentionRevision, lines.map((e) => [e.id, e.queued, e.now, e.held, e.paused, e.dropped, e.answer ? 1 : 0, e.asks, open.has(e.id), echoes(e.id).length, reactsSig(e), filesSig(e), e.canvas?.rev]), agents().map((a) => [a.name, a.avatar]).length])
    if (next !== drawn || force) {
      drawn = next
      const top = list.scrollTop
      const live = typeof fxHold === 'function' ? fxHold(list) : null
      list.innerHTML = lines.length ? lines.map((e) => rowHTML(e, echoes(e.id))).join('') : '<div class="empty empty-state small"><b>Nothing here any more</b><span>This thread is older than what the chat keeps.</span></div>'
      live?.()
      if (typeof canvasHold === 'function') canvasHold(list) // (a board that was up doesn't draw itself again: canvas.js)
      if (pinned) list.scrollTop = list.scrollHeight
      else list.scrollTop = top
    }
    // read while it's on screen: the floating chat closed with a thread open has read nothing
    const newest = all.at(-1)?.ts ?? 0
    if (el.offsetParent && (threadReads.all(shownIn)[key] ?? -1) < newest) {
      threadReads.set(shownIn, key, newest)
      onSeen?.()
    }
  }
  const api = {
    open(id, at) {
      const { as } = mergeSends(state?.feed ?? [])
      const next = threadKey(id, as)
      const same = next === key
      key = next
      if (!same) {
        open.clear()
        drawn = ''
        ta.value = drafts.get(key) ?? ''
        hint.textContent = ''
        hint.classList.remove('error')
        send.disabled = !ta.value.trim()
        ta.style.height = ''
        pinned = true
      }
      el.classList.remove('hidden')
      // a line that only repeats a hand-off is shown under that hand-off
      const landing = at && (state?.feed ?? []).find((e) => e.id === at)
      const row = landing?.echo ?? at
      if (row) open.add(row)
      draw(true)
      if (row) {
        pinned = false
        const line = document.getElementById(`tr-${row}`)
        line?.scrollIntoView({ block: 'center' })
        line?.classList.remove('flash')
        if (line) (void line.offsetWidth, line.classList.add('flash'))
      }
      if (!same) ta.focus({ preventScroll: true })
    },
    close() {
      if (!key) return
      key = null
      root = null
      lines = []
      el.classList.add('hidden')
      mentions.close?.()
      onClose?.()
    },
    isOpen: () => Boolean(key),
    id: () => key,
    render(next) {
      state = next
      const ws = next.workspace?.id ?? next.workspace
      if (key && shownIn !== ws) api.close() // another workspace on screen: this thread isn't there
      shownIn = ws
      draw()
    },
  }
  el.querySelector('.thread-x').addEventListener('click', () => api.close())
  list.addEventListener('click', (ev) => {
    if (openLink(ev)) return
    const pic = ev.target.closest('[data-open]')
    if (pic) return clique.call('openFile', pic.dataset.open)
    if (reactClick(ev)) return
    const who = ev.target.closest('[data-agent]')
    if (who) return onAgent?.(who.dataset.agent)
    const card = ev.target.closest('[data-card]')
    if (card) return onCard?.(card.dataset.card)
    const row = ev.target.closest('.thread-row.opens')
    if (!row || getSelection().toString()) return
    const id = row.dataset.row
    open[open.has(id) ? 'delete' : 'add'](id)
    draw(true)
  })
  list.addEventListener('keydown', (ev) => {
    if ((ev.key !== 'Enter' && ev.key !== ' ') || !ev.target.matches?.('.thread-row.opens')) return
    ev.preventDefault()
    ev.target.click()
  })
  const submit = async () => {
    const text = ta.value.trim()
    if (!text || sending || !key) return
    sending = true
    send.disabled = true
    hint.textContent = ''
    hint.classList.remove('error')
    try {
      const last = lines.at(-1) ?? root
      const channel = root?.channel
      const who = target()
      if (!who) throw new Error('nobody left in this thread to send it to')
      await clique.call('send', who, text, [], { ...(last && { re: last.id }), thread: key, ...(channel && { channel }) })
      drafts.delete(key)
      ta.value = ''
      ta.style.height = ''
      pinned = true
    } catch (e) {
      hint.textContent = errorLine(e)
      hint.classList.add('error')
    } finally {
      sending = false
      send.disabled = !ta.value.trim()
    }
  }
  ta.addEventListener('input', () => {
    ta.style.height = 'auto'
    ta.style.height = `${ta.scrollHeight}px`
    send.disabled = !ta.value.trim()
    if (ta.value) drafts.set(key, ta.value)
    else drafts.delete(key)
    if (hint.classList.contains('error')) (hint.textContent = ''), hint.classList.remove('error')
  })
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      submit()
    }
  })
  send.addEventListener('click', submit)
  reply.addEventListener('mousedown', (e) => {
    if (e.target.closest('button, textarea')) return
    e.preventDefault()
    ta.focus()
  })
  // A file dropped on a thread stays out of the chat's own message box, hidden under it in the floating chat.
  for (const type of ['dragover', 'drop']) {
    el.addEventListener(type, (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (type !== 'drop') return
      hint.textContent = "A thread can't take images yet: send it in the chat"
      hint.classList.add('error')
    })
  }
  // Esc closes it, before anything behind it hears (the floating chat closes on Esc too), unless a mention list is up
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !key || e.isComposing || e.defaultPrevented) return
    if (document.activeElement !== document.body && !el.contains(document.activeElement)) return
    if (mentions.open?.()) return
    e.preventDefault()
    e.stopPropagation()
    api.close()
  }, true)
  return api
}

// An empty channel: what it's for, and who its agents are. Its brief is what they're told with their first message here.
function channelIntro(c, agents) {
  const who = c.members ? agents.filter((a) => !a.cloneOf && c.members.includes(a.name)) : agents.filter((a) => !a.cloneOf)
  return `<div class="empty empty-state small ch-intro"><span class="ch-intro-mark" aria-hidden="true">#</span><b>This is the start of #${esc(c.name)}</b>
    ${c.brief ? `<p class="ch-brief">${esc(c.brief)}</p><span>Each agent reads this brief with its first message here, and again if you change it.</span>` : '<span>Give it a brief (⋯ › Edit channel) to tell its agents how to work here.</span>'}
    ${who.length ? `<span class="ch-who">${faceStack(who, 5)}${c.members ? esc(nameList(who.map((a) => a.seed ?? a.name))) : 'Everyone in this workspace'}</span>` : ''}</div>`
}
// "Ada", "Ada and Iris", "Ada, Iris and June", "Ada, Iris and 3 others"
const nameList = (list) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} others` : list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '')

// ---- tasks (ui/tasks.js) in the chat -------------------------------------------------------------------

// "Fix the coupon field @milo" -> the task and who it's for (an agent's name, typed as @name anywhere).
function ownerIn(text, agents) {
  const names = new Map(agents.map((a) => [String(a.name).toLowerCase(), a.name]))
  for (const m of String(text).matchAll(/(^|\s)@([\w-]+(?:@[\w-]+)?)\b/g)) {
    const name = names.get(m[2].toLowerCase())
    if (name) return { owner: name, text: (text.slice(0, m.index) + m[1] + text.slice(m.index + m[0].length)).replace(/\s{2,}/g, ' ').trim() }
  }
  return { owner: null, text: String(text).trim() }
}

// What happened to a task, as one line in the feed. Click it to open the task. (Entries from when the board
// was Bugs have kind 'bug' and no type.)
const typeOf = (e) => e.type ?? 'bug'
const TACV_ACTS = {
  filed: (e, who) => `${e.from === 'you' ? 'You' : who(e.from)} ${typeOf(e) === 'bug' ? 'reported' : 'added'}`,
  triaged: (e, who) => `${who(e.from)} triaged${e.text ? ` it for ${who(e.text)}` : ''}`,
  fixing: (e, who) => `went to ${who(e.text)}`,
  fixed: (e, who) => `${who(e.from)} ${typeOf(e) === 'bug' ? 'fixed' : 'finished'}`,
  note: (e, who) => `${who(e.from)} noted on`,
  done: (e) => (typeOf(e) === 'bug' ? 'checked: works ✓' : 'accepted ✓'),
  reopened: () => 'reopened',
  dup: (e) => `is the same as ${esc(e.text)}`,
}

function taskEvent(e, who) {
  // a bulk action on the board: one line for all of them ("You closed 23 tasks"), which opens the board
  if (e.act === 'bulk') {
    return `<div class="task-ev type-task act-bulk" id="m-${e.id}" data-ticket="" title="Open Tasks">
      <span class="task-ev-icon">${ICONS.task}</span><span class="task-ev-line">${e.from === 'you' ? 'You' : who(e.from)} ${esc(e.text)}</span>
    </div>`
  }
  const key = String(e.ticket)
  const type = typeOf(e)
  const act = TACV_ACTS[e.act]?.(e, who) ?? esc(e.act)
  const tail = (e.act === 'fixed' || e.act === 'note') && e.text ? `<span class="task-ev-text">${mentionSummary(e.text, snippet(e.text))}</span>` : ''
  const lead = e.act === 'filed' || e.act === 'triaged' || e.act === 'fixed' || e.act === 'note'
  return `<div class="task-ev type-${esc(type)} act-${esc(e.act)}" id="m-${e.id}" data-ticket="${esc(key)}" title="Open #${esc(key)}">
    <span class="task-ev-icon">${ICONS[type] ?? ICONS.task}</span>
    <span class="task-ev-line">${lead ? `${act} <b>#${esc(key.split('@')[0])}</b>` : `<b>#${esc(key.split('@')[0])}</b> ${act}`} <span class="task-ev-title">${esc(e.title)}</span></span>${tail}
  </div>`
}

// ---- reactions: one emoji on a message in place of a written "got it" (core/hub.js react) ----
// A pill under the message for each emoji, with the little faces of the agents who put it there (and how many, when
// several did). Yours is inked. Click one to add yours or take it off; hover a message for the handy ones.
const REACT_HANDY = ['👍', '✅', '👀', '❤️', '🎉'] // the first five of shared/protocol.js HANDY_REACTIONS
const REACT_SHOWN = 4
// [{ emoji, by: [names], said: { name: words } }], in the order each emoji first landed (shared/protocol.js reactionGroups)
function reactionGroups(list) {
  const groups = []
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || typeof r.emoji !== 'string' || !r.emoji || typeof r.by !== 'string' || !r.by) continue
    let g = groups.find((x) => x.emoji === r.emoji)
    if (!g) groups.push((g = { emoji: r.emoji, by: [], said: {} }))
    if (g.by.includes(r.by)) continue
    g.by.push(r.by)
    if (typeof r.said === 'string' && r.said) g.said[r.by] = r.said
  }
  return groups
}
// what the redraw keys take in, so a reaction that lands (or goes) redraws the message it's on
const reactsSig = (e) => (e.reactions?.length ? e.reactions.map((r) => `${r.by}${r.emoji}${r.said ? 1 : ''}`).join('') : '')
// ...and its files: whether each can be shown here (one on a linked computer that couldn't send it, now can: ui/files.js)
const filesSig = (e) => (e.files?.length ? e.files.map((f) => (f.path ? 'f' : 'a')).join('') : '')
function reactsHTML(e, agent) {
  const groups = reactionGroups(e.reactions)
  if (!groups.length) return ''
  const nameOf = (n) => (n === 'you' ? 'You' : shownName(agent(n).seed ?? displayName(agent(n))))
  const pill = (g) => {
    const mine = g.by.includes('you')
    const faces = g.by.filter((n) => n !== 'you').slice(0, 3).map((n) => `<i class="react-face">${avatarHTML(agent(n), { size: 16, mood: 'still' })}</i>`).join('')
    const words = g.by.filter((n) => g.said[n]).map((n) => `${nameOf(n)}: “${g.said[n]}”`)
    const tip = [`${andList(g.by.map(nameOf))} reacted ${g.emoji}`, ...words, mine ? 'Click to take yours off' : ''].filter(Boolean).join('\n')
    return `<button type="button" class="react${mine ? ' mine' : ''}" data-react="${esc(g.emoji)}" data-on="${esc(e.id)}" aria-pressed="${mine}" title="${esc(tip)}"><span class="react-emoji">${esc(g.emoji)}</span>${faces}${g.by.length > 1 ? `<b>${g.by.length}</b>` : ''}</button>`
  }
  const more = groups.length - REACT_SHOWN
  const rest = more > 0 ? `<span class="react react-more" title="${esc(groups.slice(REACT_SHOWN).map((g) => `${g.emoji} ${andList(g.by.map(nameOf))}`).join('\n'))}">+${more}</span>` : ''
  return `<div class="reacts" role="group" aria-label="Reactions">${groups.slice(0, REACT_SHOWN).map(pill).join('')}${rest}</div>`
}
// hover a message: the handy ones, one click each
const reactTools = (id) => `<span class="react-picks">${REACT_HANDY.map((r) => `<button type="button" class="msg-tool react-pick" data-react="${r}" data-on="${esc(id)}" title="React ${r}" aria-label="React ${r}">${r}</button>`).join('')}</span><i class="msg-tools-sep"></i>`
// a click on a pill or a handy one: yours goes on, or comes off (the hub's answer redraws it)
function reactClick(ev) {
  const b = ev.target.closest('[data-react][data-on]')
  if (!b) return false
  Promise.resolve(clique.call('react', b.dataset.on, b.dataset.react)).catch(() => {})
  return true
}

const YOU_FACE = '<span class="you-av" aria-hidden="true">You</span>'
// One of your scheduled messages (ui/schedules.js) looks like any message of yours, with a small clock by its time.
const scheduledTag = (e) => {
  if (!e.scheduled || e.from !== 'you') return ''
  const due = e.scheduled.late ? new Date(e.scheduled.late).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
  return `<span class="tag sched" title="${esc(due ? `A scheduled message. It was due at ${due}, and went out late: CLIque was closed or this computer was asleep` : 'A scheduled message: CLIque sent it for you')}">${ICONS.clock}${due ? `scheduled for ${esc(due)}, sent late` : 'scheduled'}</span>`
}

function feedItem(e, prev, ctx) {
  if (e.kind === 'thread') return threadCard(e, ctx)
  const { byName, byId, repliesTo, open } = ctx
  const agent = (n) => byName[n] ?? cloneGhost(n, byName) ?? { name: n }
  const tint = (n) => (n === 'you' ? 'var(--accent)' : agentColor(agent(n)))
  // (an agent on another computer: its name alone, unless another agent has that name too: nameHTML)
  const bare = (n) => (hostShown(String(n).split('@')[0]) ? n : String(n).split('@')[0])
  const at = (n) => (agent(n).cloneOf ? `${esc(plainName(agent(n)))}${cloneTag(agent(n))}` : esc(bare(n)))
  // the agent whose conversation this is: its name is plain text here (a link would lead where you already are)
  const here = (n) => (n === ctx.here ? ' here' : '')
  const who = (n) => (n === 'you' ? 'you' : `<span class="who${here(n)}" data-agent="${esc(n)}" style="--c:${agentColor(agent(n))}">@${at(n)}</span>`)
  // In captions an agent goes by its plain name, like a group chat.
  const label = (n) => {
    if (agent(n).cloneOf) return nameHTML(agent(n))
    const [base, home] = String(n).split('@')
    return `${esc(shownName(base))}${home && hostShown(base) ? `<span class="at">@${esc(home)}</span>` : ''}`
  }
  const name = (n) => (n === 'you' ? 'You' : `<span class="who${here(n)}" data-agent="${esc(n)}" style="--c:${agentColor(agent(n))}">${label(n)}</span>`)
  const time = new Date(e.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const repeat = prev && prev.kind === e.kind && prev.from === e.from && prev.to === e.to && !prev.auto === !e.auto && e.ts - prev.ts < 120000 && !e.re && sameDay(prev.ts, e.ts)
  // a message from a channel, shown somewhere that isn't that channel (an agent's conversation, the floating chat)
  const from = channelOf(e, ctx.channels)
  const where = from !== 'general' && from !== ctx.channel ? `<span class="tag ch" title="${esc(`Said in #${ctx.channels.find((c) => c.id === from).name}`)}">#${esc(ctx.channels.find((c) => c.id === from).name)}</span>` : ''
  // an agent's canvas (a ```canvas block, ui/canvas.js) says so by its name, and under it who else drew on it
  const drawn = e.from !== 'you' && typeof canvasBoard === 'function' && /```canvas\n/.test(e.text ?? '')
  const hands = drawn ? [...new Set(e.canvas?.by ?? [])].filter((n) => n !== e.from) : []
  const tags = (drawn ? '<span class="via-tool">via canvas</span>' : '') + where + (ctx.waiting.has(e.id) ? `<span class="tag wait" title="${esc(`@${e.from} is waiting for the answer: it goes ahead of everything else @${e.to} has queued`)}">waiting</span>` : e.queued ? queuedTag(e) : '') + (e.held ? '<span class="tag">needs your OK</span>' : '') + (e.paused ? '<span class="tag" title="Held by the spend check-in. It goes on when you say Keep going.">held for the check-in</span>' : '') + (e.stopped ? `<span class="tag" title="${esc(`You stopped ${e.to ? e.to.split('@')[0] : 'it'} before this was delivered. Send it again if you still want it`)}">not delivered</span>` : '') + (e.via === 'terminal' ? '<span class="tag">in terminal</span>' : '') + scheduledTag(e)
  const cont = repeat && !tags ? ' cont' : '' // stacks under the message before it, without its own caption
  const pics = ownHTML(e)
  // what an agent attached (clique attach): pictures, a recording, a page, any file (ui/files.js)
  const files = typeof filesHTML === 'function' ? filesHTML(e) : ''
  // A reply quotes the message it answers, with a bar in the quoted sender's color; click to jump back to it.
  const orig = e.re && byId[e.re]
  const quoted = orig?.ticket !== undefined ? `#${String(orig.ticket).split('@')[0]} ${orig.title ?? ''}` : snippet(orig?.text) || (orig?.files?.length ? `Attached ${orig.files[0].name}` : '')
  const quote = orig ? `<button class="quote" data-jump="${orig.id}" style="--qc:${tint(orig.from)}" title="Jump to the message this answers">${ICONS.reply}<b>${orig.from === 'you' ? 'You' : label(orig.from)}</b><span>${esc(quoted)}</span></button>` : ''
  // ...and a message you sent links forward to the agents' replies.
  const answers = repliesTo[e.id] ?? []
  // a teammate's question (clique ask) says who answered and how long it took, or why no answer came
  const done = e.ask && e.answered
  const replied = done
    ? `<button class="replied answered${done.why ? ' none' : ''}" ${done.reply ? `data-jump="${done.reply}"` : ''} title="${done.reply ? 'Jump to the answer' : ''}">${done.why ? ICONS.dash : ICONS.check}<span>@${at(done.by)} ${done.why ? esc(done.why) : `answered in ${duration(done.at - e.ts)}`}</span></button>`
    : answers.length
    ? `<button class="replied" data-jump="${answers[0].id}" title="Jump to the reply">${ICONS.thread}<span>${[...new Set(answers.map((r) => (r.from === 'you' ? 'You' : `@${at(r.from)}`)))].join(', ')} ${answers.some((r) => r.kind === 'reply' || r.from === 'you') ? 'replied' : answers.some((r) => r.kind === 'ask' && !r.ask?.spend) ? 'has a question' : answers.some((r) => r.kind === 'ask') ? 'checks in' : 'handed it on'}</span></button>`
    : ''
  const text = md(e.text, e.id)
  // what agents say to each other stays out of the way of what's for you: it folds sooner, in a quieter colour
  const between = e.from !== 'you' && e.kind !== 'reply' && e.kind !== 'ask'
  const bubble = `${quote}${pics}<div class="bubble ${open.has(e.id) ? 'open' : ''}${between ? ' between' : ''}${e.empty ? ' wordless' : ''}" data-id="${e.id}">${text}${hands.length ? `<div class="canvas-by">with ${andList(hands.map(name))}</div>` : ''}</div>${files}`
  const cap = (html) => (cont ? '' : `<div class="cap">${html}${tags}<span class="time">${time}</span></div>`)
  // hover a message for its tools: Reply (the chat's message box then answers it), and Remember (it goes in the
  // workspace's memory, in a few words: rememberBox)
  // (not on a linked computer's line, id@that-computer: that workspace's memory is kept there)
  const keep = e.text && !String(e.id).includes('@') ? `<button class="msg-tool" data-remember="${e.id}" title="Remember: keep it in this workspace's memory, for every conversation here" aria-label="Remember">${ICONS.memory}</button>` : ''
  const track = !e.tracked && e.text && !String(e.id).includes('@') && ['msg', 'reply', 'note'].includes(e.kind)
    ? `<button class="msg-tool" data-track="${esc(e.id)}" title="Track as a task" aria-label="Track as a task" aria-haspopup="menu">${ICONS.task}</button>` : ''
  const tools = `<div class="msg-tools">${reactTools(e.id)}<button class="msg-tool" data-reply="${e.id}" title="Reply to this message">${ICONS.reply}<span>Reply</span></button>${track}${keep}</div>`
  // reactions sit under the message, on one line with "… replied" when there is one
  const reacts = reactsHTML(e, agent)
  const tracked = e.tracked ? `<button type="button" class="replied tracked" data-ticket="${esc(e.tracked)}" title="Open the task">${ICONS.task}Task #${esc(e.tracked)}</button>` : ''
  const under = reacts || tracked ? `<div class="under">${tracked}${reacts}${replied}</div>` : replied
  const fresh = isUnread(e, ctx.reads)
  const seen = e.kind === 'reply' ? ` data-from="${esc(e.from)}" data-ts="${e.ts}"${e.channel ? ` data-channel="${esc(e.channel)}"` : ''}` : ''
  // Agents talk with their little face next to the bubble, like a group chat.
  const said = (cls, capHTML, rest = '', body = bubble, withTools = true) =>
    `<div class="item said ${cls}${cont}${fresh ? ' unread' : ''}" id="m-${e.id}" style="--c:${agentColor(agent(e.from))}" title="${time}"${seen}><span class="face${here(e.from)}" data-agent="${esc(e.from)}">${cont ? '' : avatarHTML(agent(e.from), { size: ctx.face, mood: 'still' })}</span><div class="stack">${cap(capHTML)}${body}${rest}${under}</div>${withTools ? tools : ''}</div>`

  // sent to the clique with nobody named: Auto chose who took it, not you
  const toLine = (names) => `${e.auto ? 'Auto picked' : 'to'} ${names.map(who).join(' ')}`
  const toWhom = (names) => (ctx.here && names.every((n) => familyOf(n) === familyOf(ctx.here)) ? '' : `<span class="to">${toLine(names)}</span>`)
  const mine = (cls, body) => `<div class="item said mine ${cls}${cont}" id="m-${e.id}" title="${time}"><span class="face">${cont ? '' : YOU_FACE}</span><div class="stack">${cap(`<span class="you">You</span>${toWhom(e.cc ?? [e.to])}`)}${body}${under}</div>${withTools(cls)}</div>`
  const withTools = (cls) => (cls.includes('ticket') ? '' : tools)

  // the quiet lines (tasks, right of way, CLIque's own) name agents plainly, as captions do
  if (e.kind === 'task' || e.kind === 'bug') return taskEvent(e, name)
  // a new conversation starts: a line across the feed, so what came before is visibly "before"
  if (e.kind === 'event' && e.fresh) return `<div class="fresh-ev" id="m-${e.id}" title="${time}"><span>${ICONS.fresh}${name(e.from)} ${esc(e.text)}</span></div>`
  if (e.kind === 'event') return eventLine(e, name, time, (n) => Boolean(byName[n] ?? cloneGhost(n, byName)))
  // a bug sent to an agent (to fix, or to triage): the ticket, not the whole brief
  if (e.ticket !== undefined && e.from === 'you') {
    const key = String(e.ticket)
    const why = e.triage ? '<span class="tag">to triage</span>' : e.fresh ? '<span class="tag fresh">new conversation</span>' : ''
    if (ctx.rows) return mine('ticket-msg', `${why ? `<div class="ticket-why">${why}</div>` : ''}<button class="bubble ticket-bubble" data-ticket="${esc(key)}" data-id="${e.id}"><span class="tb-icon">${ICONS[e.type ?? 'bug'] ?? ICONS.task}</span><b>#${esc(key.split('@')[0])}</b> ${esc(e.title ?? '')}</button>`)
    return `<div class="item me ticket-msg" id="m-${e.id}" title="${time}"><div class="cap">to ${who(e.to)}${why}${tags}<span class="time">${time}</span></div>
      <button class="bubble ticket-bubble" data-ticket="${esc(key)}" data-id="${e.id}"><span class="tb-icon">${ICONS[e.type ?? 'bug'] ?? ICONS.task}</span><b>#${esc(key.split('@')[0])}</b> ${esc(e.title ?? '')}</button>${replied}</div>`
  }
  if (e.kind === 'note') return said('note', `${name(e.from)} <span>shared a note</span>`)
  if (e.kind === 'rule') return ruleLine(e, name, time)
  if (e.kind === 'reply') {
    // an answer to a teammate's question: it went back to that teammate by itself
    const back = ctx.backTo[e.id]
    const went = back ? `<span class="tag back" style="--c:${tint(back.to)}" title="${esc(`This answer went back to @${back.to}${back.queued ? ', for its next turn' : ', straight into what it was doing'}`)}">${ICONS.reply}@${at(back.to)}</span>` : ''
    const asks = e.asks ? '<span class="tag asks">asks you</span>' : ''
    return said(e.subs?.length ? 'with-subs' : '', `${name(e.from)}${went}${asks}`, subsUsed(e, open))
  }
  if (e.kind === 'ask') {
    const verb = e.ask?.spend ? 'checks in' : { permission: 'needs your OK', question: 'asks', plan: 'has a plan for you' }[e.ask?.type] ?? 'asks'
    // still open, it's in Needs you above the message box, and only there: once answered, it's here as it went
    if (!e.answer && ctx.queued) return ''
    return said(`ask ${e.answer ? 'answered' : 'open'}`, `${name(e.from)} <span>${verb}</span>`, '', `${quote}${askCard(e, ctx.drafts.get(e.id))}`, false)
  }
  if (e.from === 'you' && ctx.rows) return mine('', bubble)
  if (e.from === 'you') return `<div class="item me${cont}" id="m-${e.id}" title="${time}">${cap(toLine(e.cc ?? [e.to]))}${bubble}${under}${tools}</div>`
  const actions = e.held
    ? `<div class="actions"><button class="btn primary" data-act="approve" data-id="${e.id}">Send it</button><button class="btn" data-act="drop" data-id="${e.id}">Drop</button></div>`
    : ''
  if (e.ask) return said(`handoff question ${e.dropped ? 'dropped' : ''}`, `${name(e.from)} <span class="verb">asks</span> ${name(e.to)}`, actions)
  if (e.held) return said(`handoff ${e.dropped ? 'dropped' : ''}`, `${name(e.from)}<span class="via" title="handed off to">${ICONS.arrow}</span>${name(e.to)}`, actions)
  // A hand-off is between agents: one line saying who passed what to whom, its brief folded under it until you open it.
  // (Passing on your request, it doesn't quote it back to you: it says it's yours.) In the conversation of the one it
  // went to, that's who it's with already.
  const yours = orig?.from === 'you'
  const toThem = ctx.here && familyOf(e.to) === familyOf(ctx.here)
  const what = toThem ? `passed on ${yours ? 'your request' : 'work'}` : `passed ${yours ? 'your request' : 'work'} to ${name(e.to)}`
  const unfolded = open.has(`ho:${e.id}`)
  // (the line opens it, the names in it open their conversations)
  return `<div class="item handoff folded${unfolded ? ' open' : ''}${e.dropped ? ' dropped' : ''}" id="m-${e.id}" style="--c:${agentColor(agent(e.from))}" title="${time}">
    <div class="ho-line" data-unfold="${e.id}"><span class="ho-face">${avatarHTML(agent(e.from), { size: 20, mood: 'still' })}</span><span class="ho-who">${name(e.from)} ${what}</span><span class="ho-gist">${esc(snippet(e.text))}</span>${tags}<button type="button" class="ho-open" data-unfold="${e.id}" aria-expanded="${unfolded}" aria-label="${unfolded ? 'Fold the brief away' : 'Show the brief'}">${ICONS.chevron}</button></div>
    <div class="ho-body"><div class="bubble" data-id="${e.id}">${text}</div>${files}${under}</div>${tools}</div>`
}

// ---- right of way (core/hub.js question, lease, decline): CLIque deciding who goes first ----------------------------
// One quiet line in the chat each time CLIque steps in, saying who was stopped from what and why. Hover it for the rule.
const RULES = {
  loop: {
    text: (e, who) => {
      const via = (e.line ?? []).slice(1, -1)
      return `${who(e.to)} is waiting on ${who(e.from)}${via.length ? ` through ${via.map(who).join(', ')}` : ''}, so ${who(e.from)} answers first instead of ${via.length ? `asking ${who(e.to)}` : 'asking back'}`
    },
    tip: 'Right of way: whoever is being waited on never waits on its waiter, so two agents can never end up waiting on each other.',
  },
  back: {
    text: (e, who) => `${who(e.to)} is waiting on ${who(e.from)}'s answer, so ${who(e.from)} answers instead of handing it back`,
    tip: "Right of way: work can't go back to an agent that's waiting on your answer. The answer goes back to it by itself.",
  },
  file: {
    text: (e, who) => `${who(e.from)} left <b class="rule-file">${esc(e.file)}</b> to ${who(e.to)}${e.in ? ` in ${esc(e.in)}` : ''}, who's editing it`,
    tip: "Right of way: one agent edits a file at a time. It's free again once the agent editing it finishes its turn.",
  },
  lease: {
    text: (e, who) => `${who(e.from)} waited for <b class="rule-file">${esc(e.thing)}</b>: ${who(e.to)}${e.in ? ` in ${esc(e.in)}` : ''} is using it`,
    tip: "Right of way: one agent uses a simulator, a device or a port at a time (clique lease). It's free again once the agent using it gives it back or finishes its turn.",
  },
  decline: {
    text: (e, who) => `<b>#${esc(String(e.ticket).split('@')[0])}</b> ${e.to ? `went to ${who(e.to)}: ${who(e.from)} declined it` : `is back on To do: ${who(e.from)} declined it, and no one else's area fits`}` + (e.text ? `<span class="rule-why">“${esc(snippet(e.text))}”</span>` : ''),
    tip: "Right of way: a task never sits with an owner that said no. It goes to the next agent whose area it is, or back to you.",
  },
}
// ---- CLIque's own lines in the chat (kind 'event') ----
// One look for all of them, like a group chat's system lines: an icon where the faces go, the words beside it, wrapping
// under themselves. The icon says what it's about (by the hub's words, so lines from before say it too), berry when it
// needs you. Agents go by their plain names; CLIque's own lines have its mark and start with a capital (they used to
// follow "@clique").
const EVENT_ICONS = [
  [/^you stopped /, 'stop'],
  [/^(exited|quit\b|failed to start|can't start)|still running for a workspace|left (a|\d+) process/, 'power'],
  [/^woke up/, 'sun'],
  [/^went to sleep/, 'moon'],
  [/API error|couldn't resume/, 'restart'],
  [/^ran out of (?!room)|^goes on with \S+ while |^is back on /, 'brain'], // a model that ran out (core/standin.js)
  [/\bmoved to\b|^moved\b|^picked up /, 'move'],
  [/conversation|context limit|compacted/, 'fresh'],
  [/#\d+/, 'task'],
  [/\bcost\b/, 'chart'],
  [/another app already uses it/, 'keyboard'],
  [/terminal/, 'terminal'],
]
const eventIcon = (e) => (e.limit ? 'gauge' : e.spend ? 'coin' : e.schedule ? 'clock' : e.memory ? 'memory' : e.app ? 'mark' : EVENT_ICONS.find(([re]) => re.test(e.text))?.[1] ?? (e.from === 'clique' ? 'mark' : null))
// "Rex", "Rex and Noor", "Rex, Noor and Ada", "Rex, Noor and 3 others" (names as HTML)
const andList = (list) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} others` : list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '')

// name(n): an agent's name as the chat shows it; known(n): whether n is one of the clique (an @name in the words). A linked
// computer's line (its id ends in @that-computer, see Clique.snapshot) names its own agents: its @ada is ada@that-computer
// here, and its @ada@this-computer is our ada.
function eventLine(e, name, time, known) {
  const icon = eventIcon(e)
  const there = String(e.id).split('@')[1]
  const whose = (n) => (!there ? n : !n.includes('@') ? `${n}@${there}` : known(n) ? n : n.split('@')[0])
  const words = e.from === 'clique' ? e.text.charAt(0).toUpperCase() + e.text.slice(1) : e.text
  const text = esc(words)
    .replace(/@([\w-]+(?:\.\d+)?(?:@[\w-]+)?)/g, (m, n) => (known(whose(n)) ? name(whose(n)) : m))
    .replace(/ \((code \d+)\)$/, ' <span class="ev-quiet">($1)</span>')
  const who = e.from === 'clique' ? '' : `${andList((e.group ?? [e.from]).map(name))} `
  // a change to a canvas up the chat leads back to it
  // something kept in the workspace's memory: Forget takes it out again, until it's gone
  const kept = e.memory && !there ? (e.forgot ? ' <span class="ev-quiet">(forgotten since)</span>' : ` <button class="link ev-jump" data-forget="${esc(e.memory)}" title="Take it out of this workspace's memory">Forget</button>`) : ''
  const body = e.limit ? limitLine(e.limit) : `${who}${text}${e.canvasOf ? ` <button class="link ev-jump" data-jump="${esc(e.canvasOf)}">Show</button>` : ''}${kept}`
  return `<div class="event${e.alert ? ' alert' : ''}" id="m-${e.id}" title="${time}"><span class="ev-icon">${icon ? ICONS[icon] : '<i class="ev-dot"></i>'}</span><div class="ev-text">${body}</div></div>`
}

// A usage window, as its line has it (core/hub.js warnUsage): whose and which, how full, and when it resets, or runs out
// first at this pace. A line from before the reset says it reset.
function limitLine(l) {
  const at = (ms) => resetsText(ms).replace(/^resets /, '')
  const live = l.resetsAt > Date.now()
  const resets = live ? `resets ${at(l.resetsAt)}` : `reset ${at(l.resetsAt)}`
  const sub = l.runsOut && live ? `<span class="ev-warn">Runs out ${at(l.runsOut)} at this pace</span> · ${resets}` : resets.replace(/^./, (c) => c.toUpperCase())
  return `<div class="ev-limit"><span class="ev-what">${esc(l.label)}'s ${esc(l.name)}</span><i class="ev-bar"><i style="width:${Math.min(100, Math.max(l.pct, 3))}%"></i></i><b class="ev-pct">${l.pct}%</b></div><div class="ev-sub">${sub}</div>`
}

// Agents saying the same thing together (two exits as CLIque quits) make one line: "Rex and Noor exited (code 143)".
// It keeps the first one's id, and the rest in ids (the New line can be at any of them).
function sameEvents(list) {
  const out = []
  for (const e of list) {
    const last = out.at(-1)
    const joins = e.kind === 'event' && last?.kind === 'event' && !e.fresh && !last.fresh && !e.limit && !last.limit && e.from !== 'clique' && last.from !== 'clique' &&
      e.text === last.text && !e.alert === !last.alert && e.channel === last.channel && e.ts - (last.until ?? last.ts) < 60000 && !(last.group ?? [last.from]).includes(e.from)
    if (joins) out[out.length - 1] = { ...last, group: [...(last.group ?? [last.from]), e.from], ids: [...(last.ids ?? [last.id]), e.id], until: e.ts }
    else out.push(e)
  }
  return out
}

function ruleLine(e, who, time) {
  const r = RULES[e.rule]
  if (!r) return ''
  const open = e.ticket !== undefined ? ` data-ticket="${esc(String(e.ticket))}"` : ''
  return `<div class="rule-ev${open ? ' link' : ''}" id="m-${e.id}"${open} title="${esc(`${r.tip}\n${time}`)}"><span class="rule-icon">${ICONS.yield}</span><span class="rule-text">${r.text(e, who)}</span></div>`
}

// An agent's question as a card you answer right in the chat (see hub.ask): a permission prompt, its own
// multiple-choice questions, or a plan to approve. Answered, it folds into a line saying what happened.
// draft: what you've picked or typed so far, kept across re-renders.
// Shared by the IDE queue and Vibe. Vibe supplies a workspace-qualified delivery function.
function bindAnswers(el, entry, drafts, sending, deliver, queue) {
  // ---- answering a question card (see askCard) ----
  const draftOf = (id) => (drafts.has(id) ? drafts.get(id) : drafts.set(id, {}).get(id))
  const answersOf = (e, d) =>
    Object.fromEntries(e.ask.questions.map((x, qi) => [x.question, d.other?.[qi]?.trim() || (x.multiSelect ? (d.picks?.[qi] ?? []) : d.picks?.[qi]?.[0])]).filter(([, v]) => v?.length))
  const syncSend = (card) => {
    const e = entry(card.dataset.ask)
    const send = card.querySelector('[data-answer="send"]')
    if (send) send.disabled = Object.keys(answersOf(e, draftOf(e.id))).length < e.ask.questions.length
  }
  const answer = async (card, reply) => {
    const id = card.dataset.ask
    if (sending.has(id)) return
    sending.add(id)
    card.classList.add('sending')
    card.querySelector('.ask-error').textContent = ''
    try {
      await deliver(id, reply)
      drafts.delete(id)
    } catch (err) {
      const now = el.querySelector(`[data-ask="${CSS.escape(id)}"]`) ?? card // it may have been re-rendered meanwhile
      now.classList.remove('sending')
      const box = now.querySelector('.ask-error')
      if (box) box.textContent = errorLine(err)
    } finally {
      sending.delete(id)
    }
  }
  const answerFrom = (card, how, i) => {
    const e = card && entry(card.dataset.ask)
    if (!e || e.answer) return
    const d = draftOf(e.id)
    if (how === 'allow') return answer(card, { allow: true })
    if (how === 'always') return answer(card, { allow: true, always: Number(i) })
    if (how === 'deny') return answer(card, { allow: false, note: d.note ?? '' })
    if (how === 'terminal') return answer(card, { terminal: true })
    if (how === 'send') return answer(card, { answers: answersOf(e, d) })
  }
  // One question with one answer: a tap sends it. Otherwise taps pick (several, for "pick any") until Send.
  const choose = (button) => {
    const card = button.closest('[data-ask]')
    const e = entry(card.dataset.ask)
    const qi = Number(button.dataset.pick)
    const x = e.ask.questions[qi]
    const label = button.dataset.label
    if (e.ask.questions.length === 1 && !x.multiSelect) return answer(card, { answers: { [x.question]: label } })
    const d = draftOf(e.id)
    d.picks ??= {}
    const now = new Set(d.picks[qi] ?? [])
    if (x.multiSelect) now.has(label) ? now.delete(label) : now.add(label)
    else (now.clear(), now.add(label))
    d.picks[qi] = [...now]
    for (const b of card.querySelectorAll(`[data-pick="${qi}"]`)) b.classList.toggle('on', now.has(b.dataset.label))
    syncSend(card)
  }
  el.addEventListener('input', (ev) => {
    const card = ev.target.closest('[data-ask]')
    if (!card) return
    const d = draftOf(card.dataset.ask)
    if ('note' in ev.target.dataset) d.note = ev.target.value
    if ('other' in ev.target.dataset) (d.other ??= {})[ev.target.dataset.other] = ev.target.value
    syncSend(card)
  })
  // in Needs you, a number picks that option (from its card's buttons; its text field takes the number as text)
  el.addEventListener('keydown', (ev) => {
    if (!/^[1-9]$/.test(ev.key) || ev.metaKey || ev.ctrlKey || ev.altKey || !(queue ?? el).contains(ev.target) || ev.target.matches('input, textarea')) return
    const options = queue ? queue.querySelectorAll('.nq-item.open .ask-option') : ev.target.closest('.vb-question')?.querySelectorAll('.ask-option')
    const option = options?.[Number(ev.key) - 1]
    if (!option) return
    ev.preventDefault()
    option.click()
  })
  el.addEventListener('keydown', (ev) => {
    const card = ev.target.closest('[data-ask]')
    if (!card || ev.key !== 'Enter' || ev.isComposing) return
    const e = entry(card.dataset.ask)
    if ('note' in ev.target.dataset && ev.target.value.trim()) answerFrom(card, 'deny') // "no, and here's what to do instead"
    else if ('other' in ev.target.dataset && ev.target.value.trim()) {
      if (e.ask.questions.length === 1) answer(card, { answers: { [e.ask.questions[0].question]: ev.target.value.trim() } })
      else syncSend(card)
    } else return
    ev.preventDefault()
  })

  return { choose, answerFrom }
}

function askCard(e, draft = {}, { queue = false } = {}) {
  const q = e.ask ?? {}
  const name = esc(String(e.from).split('@')[0].replace(/\.(\d+)$/, ' $1')) // a clone, Theo.2: "Theo 2"
  // an agent tool (clique app, core/tools.js) is about CLIque itself: its mark, not a tool's shield
  const icon = q.app ? ICONS.mark : ICONS[{ permission: 'shield', question: 'ask', plan: 'plan' }[q.type] ?? 'ask']
  if (e.answer) return `<div class="ask-card done" data-ask="${e.id}">${askSummary(q, e.answer)}</div>`
  // (a one-line command is said in the creature's own words above the card in Needs you: sayLine)
  const code = q.code ? `<pre class="ask-code${String(q.code).trim().includes('\n') ? '' : ' one'}"><code>${esc(q.code)}</code></pre>` : ''
  // in Needs you, each option has its number: press it to pick it
  const key = (oi) => (queue && oi < 9 ? `<kbd class="ask-key">${oi + 1}</kbd>` : '')
  const note = (placeholder) => `<input class="ask-note" data-note value="${esc(draft.note ?? '')}" placeholder="${placeholder}" spellcheck="false">`
  // in the queue its terminal is the icon beside its name; a Codex agent's prompt is handed over from here. An agent
  // tool's is answered only here: its terminal is just waiting.
  const elsewhere = q.app ? '' : e.cli === 'codex' && !q.trust
    ? `<button class="ask-elsewhere" data-answer="terminal" title="${name} shows its own prompt once you hand it over">Answer in its terminal instead</button>`
    : queue ? '' : '<span class="ask-elsewhere">or answer in its terminal</span>'
  // What its CLI asks in its terminal, read off its screen (core/hub.js screenCard): the question as it stands there and
  // its choices, a tap each (CLIque picks it in the terminal for you); with no menu up, what its terminal shows, with
  // Enter, Esc and a line to type into it. Stopped on an error or a limit (stuck): the ways on. Answered here only.
  if (q.screen || q.stuck) {
    const x = q.questions?.[0] ?? { question: '', options: [] }
    const said = q.screen ? `<pre class="ask-screen">${esc(x.question)}</pre>` : `<div class="ask-detail ask-stuck">${esc(x.question)}</div>`
    return `<div class="ask-card one${q.screen ? ' screen' : ''}" data-ask="${e.id}">
      <div class="ask-q">
        ${q.screen ? `<div class="ask-head"><span class="ask-chip">${q.snapshot ? 'Its terminal' : 'In its terminal'}</span></div>` : ''}${said}
        <div class="ask-options">${x.options.map((o, oi) => `<button class="ask-option" data-pick="0" data-label="${esc(o.label)}">${key(oi)}<b>${esc(o.label)}</b>${o.description ? `<span>${esc(o.description)}</span>` : ''}</button>`).join('')}</div>
        ${q.snapshot ? `<input class="ask-other" data-other="0" value="${esc(draft.other?.[0] ?? '')}" placeholder="Or type something into it, then Enter" spellcheck="false">` : ''}
      </div>
      <div class="ask-error"></div>
    </div>`
  }
  if (q.type === 'question') {
    const picked = (qi, label) => [].concat(draft.picks?.[qi] ?? []).includes(label)
    const ready = q.questions.every((x, qi) => draft.other?.[qi]?.trim() || [].concat(draft.picks?.[qi] ?? []).length)
    const quick = q.questions.length === 1 && !q.questions[0].multiSelect // one tap answers
    return `<div class="ask-card${q.questions.length === 1 ? ' one' : ''}" data-ask="${e.id}">${q.questions.map((x, qi) => `
      <div class="ask-q">
        <div class="ask-head">${x.header ? `<span class="ask-chip">${esc(x.header)}</span>` : ''}${x.multiSelect ? '<span class="ask-multi">pick any</span>' : ''}</div>
        <div class="ask-question ask-words">${askWords(x.question)}</div>
        <div class="ask-options">${x.options.map((o, oi) => `<button class="ask-option ${picked(qi, o.label) ? 'on' : ''}" data-pick="${qi}" data-label="${esc(o.label)}">${q.questions.length === 1 ? key(oi) : ''}<b>${esc(o.label)}</b>${o.description ? `<span>${esc(o.description)}</span>` : ''}</button>`).join('')}</div>
        <input class="ask-other" data-other="${qi}" value="${esc(draft.other?.[qi] ?? '')}" placeholder="${queue && q.questions.length === 1 ? `Or tell ${name} something else` : 'Something else'}" spellcheck="false">
      </div>`).join('')}
      ${quick && !elsewhere ? '' : `<div class="ask-actions">${quick ? '' : `<button class="btn primary" data-answer="send" ${ready ? '' : 'disabled'}>Send ${q.questions.length > 1 ? 'answers' : 'answer'}</button>`}${elsewhere}</div>`}
      <div class="ask-error"></div>
    </div>`
  }
  // the spend check-in (core/hub.js checkIn): who has spent how much since you last spoke. Its title says it; under it,
  // each one's part and how long it took. In the queue its creature has just said the title in its own words.
  if (q.spend) {
    const s = q.spend
    const part = (n) => `${esc(shownName(String(n).split('@')[0]))} ${meterText(s.unit, s.by?.[n] ?? 0)}`
    const took = spanWords((e.ts ?? Date.now()) - s.since)
    const parts = s.who?.length > 1 ? `${s.who.map(part).join(' · ')} · in ${took}` : `In ${took}`
    const more = s.at ? `Allows another ${meterText(s.unit, s.at)}, then asks again` : ''
    return `<div class="ask-card spend" data-ask="${e.id}">
      <div class="ask-title">${ICONS.coin}<span>${mentionText(q.title)}</span></div>
      <div class="ask-detail ask-parts">${parts}</div>
      <div class="ask-detail">${mentionText(q.detail ?? '')}</div>
      <div class="ask-actions"><button class="btn primary" data-answer="allow" title="${esc(more)}">Keep going</button><button class="btn deny" data-answer="deny" title="Drops what is waiting and interrupts the turns still running">Stop</button></div>
      <div class="ask-error"></div>
    </div>`
  }
  // a CLI's "do you trust this folder?" (core/hub.js trustCard): CLIque picks your answer in its terminal for you
  if (q.trust) {
    const cli = { claude: 'Claude Code', codex: 'Codex' }[e.cli] ?? 'It'
    return `<div class="ask-card trust" data-ask="${e.id}">
      <div class="ask-title">${ICONS.folder}<span>${mentionText(q.title)}</span></div>
      <div class="ask-detail ask-path" title="${esc(q.detail)}">${esc(shortPath(q.detail))}</div>
      <div class="ask-actions"><button class="btn primary" data-answer="allow" title="${cli} can then read, edit and run files there">Trust</button><button class="btn deny" data-answer="deny" title="${cli} quits, and ${name} stays stopped until you start it again">Don't trust</button>${elsewhere}</div>
      <div class="ask-error"></div>
    </div>`
  }
  if (q.type === 'plan') {
    return `<div class="ask-card" data-ask="${e.id}">
      <div class="ask-title">${icon}<span>Plan</span></div>
      <div class="ask-plan">${md(q.plan)}</div>
      <div class="ask-actions"><button class="btn primary" data-answer="allow">Approve plan</button><button class="btn" data-answer="deny">Keep planning</button>${elsewhere}</div>
      ${note(`What should ${name} change?`)}
      <div class="ask-error"></div>
    </div>`
  }
  // the ways to allow it for good fold into one menu: Always allow ⌄
  const always = q.always?.length ? `<button class="btn has-menu" data-always="${esc(e.id)}" title="Allow, and don't ask again" aria-haspopup="menu">Always allow${ICONS.chevron}</button>` : ''
  return `<div class="ask-card" data-ask="${e.id}">
    <div class="ask-title">${icon}<span>${mentionText(q.title ?? 'Use a tool')}</span></div>
    ${code}${q.detail ? `<div class="ask-detail">${mentionText(q.detail)}</div>` : ''}
    <div class="ask-actions"><button class="btn primary" data-answer="allow">Allow</button><button class="btn deny" data-answer="deny">Deny</button>${always}</div>
    ${note(`Or tell ${name} what to do instead`)}
    ${elsewhere ? `<div class="ask-foot">${elsewhere}</div>` : ''}
    <div class="ask-error"></div>
  </div>`
}

// What a creature says when it asks you, in its own words: "Can I run npm run build?", the question itself, "I have a
// plan. Can I go ahead?". The plain title stays on the card under it, for scanning. HTML (a command is code).
const lowerFirst = (s) => String(s).charAt(0).toLowerCase() + String(s).slice(1)
// under a minute, 42 min, 1 h 5 min
const spanWords = (ms) => {
  const m = Math.round(ms / 60000)
  return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}
// What a provider's meter reads (core/providers.js), in its unit: "$5.40" for dollars, "5.2M tokens" for tokens...
const meterText = (unit, v) => (unit === 'usd' ? `$${Number(v).toFixed(2)}` : `${tokenCount(Math.round(v))} tokens`)
// ...and a value you pick, as a choice reads: "$5", "$2.50", "5M"
const meterPick = (unit, v) => (unit === 'usd' ? `$${Number.isInteger(v) ? v : Number(v).toFixed(2)}` : tokenCount(v))
// The spend check-in for one provider, in a few words: "After $5, asks you", "After 5M tokens, tells you", "Off"
const checkInSays = (state, id) => {
  const unit = state.providers?.[id]?.meter?.unit
  const at = state.checkIn?.at?.[id]
  return !unit || !at ? 'Off' : `After ${meterPick(unit, at)}${unit === 'tokens' ? ' tokens' : ''}, ${state.checkIn.then === 'tell' ? 'tells you' : 'asks you'}`
}
function sayLine({ agent, ask }) {
  const q = ask?.ask
  if (!q) return agent.activity ? `I need you in my terminal. I was ${esc(lowerFirst(activityWords(agent.activity)))}.` : 'I need you in my terminal.'
  if (q.screen || q.stuck) return esc(q.say || q.title || 'My terminal asks something.')
  if (q.type === 'question') {
    const first = q.questions?.[0]?.question ?? 'I have a question for you.'
    // (steps written in a run are said as the list they are, and the line about the rest stands after them: askWords)
    return askWords(first, q.questions?.length > 1 ? `And ${plural(q.questions.length - 1, 'more question')}.` : '')
  }
  if (q.type === 'plan') return 'I have a plan. Can I go ahead?'
  if (q.say) return mentionText(q.say) // an agent tool says it in its own words: "Can I add a #design channel?"
  if (q.code) return `Can I run <code>${esc(q.code.split('\n')[0].trim())}</code>?`
  const title = String(q.title ?? '').trim()
  return /^(run|edit|write|read|use|open|fetch|create|delete|change|search|move|install|make|add|remove|update|start|stop|send|call)\b/i.test(title) ? `Can I ${esc(lowerFirst(title))}?` : 'Can I go ahead?'
}

// The chat's Needs you (see mountFeed): docked above the message box, one at a time, the oldest first. The creature holds
// up its sign (or its question) and asks in its own words; its card is under them, answered right there, its options
// numbered for the keyboard. "1 of 3" and ‹ › step through the rest. One asking in its terminal opens that.
const NEED_VERBS = { permission: 'needs your OK', question: 'asks', plan: 'has a plan for you' }
function needsHTML(needs, expanded, drafts = new Map()) {
  const i = Math.max(0, needs.findIndex((n) => (n.ask?.id ?? `term:${n.agent.name}`) === expanded))
  const n = needs[i]
  const { agent: a, ask } = n
  const type = ask?.ask?.type
  const verb = ask ? (ask.ask?.spend ? 'checks in' : ask.ask?.stuck ? 'is stopped' : NEED_VERBS[type] ?? 'needs your OK') : 'is waiting in its terminal'
  const face = `<span class="nq-face">${avatarHTML(a, { size: 52, mood: 'waiting', pose: type === 'question' ? 'question' : 'sign', poseMin: 48 })}</span>`
  const since = n.since || Date.now()
  const step = needs.length > 1
    ? `<span class="nq-step"><button type="button" class="icon" data-needs-step="-1" title="The one before" aria-label="The one before">${ICONS.back}</button><span>${i + 1} of ${needs.length}</span><button type="button" class="icon nq-next" data-needs-step="1" title="The next one" aria-label="The next one">${ICONS.back}</button></span>`
    : ''
  const who = `<div class="nq-who"><b>${nameHTML(a)}</b><span class="nq-verb">${verb} · <span class="nq-ago" data-since="${since}">${ago(since)}</span></span>${step}</div>`
  const say = `<div class="nq-say${type === 'question' ? ' ask-words' : ''}">${sayLine(n)}</div>`
  const body = ask ? askCard(ask, drafts.get(ask.id), { queue: true }) : `<div class="ask-actions"><button class="btn primary" data-needs-term="${esc(a.name)}">Open its terminal</button></div>`
  return `<article class="nq-item open" ${ask ? `data-need="${esc(ask.id)}"` : ''} style="--c:${agentColor(a)}">${face}<div class="nq-main">${who}${say}${body}</div></article>`
}

// An answered card, in one line or two.
function askSummary(q, a) {
  const what = q.type === 'question' && !q.screen ? '' : `<span class="ask-what">${esc(q.type === 'plan' ? 'the plan' : q.trust ? shortPath(q.detail) : q.title ?? '')}</span>`
  const mark = (cls, icon) => `<span class="ask-mark ${cls}">${ICONS[icon]}</span>`
  if (q.spend) {
    const at = meterText(q.spend.unit, a.used ?? q.spend.used ?? 0)
    const so = q.spend.who?.length > 1 ? 'they' : 'it'
    if (a.stale) return `${mark('', 'dash')}<span>${a.done ? 'The work finished before you answered' : 'No longer waiting'}</span><span class="ask-what">${at}</span>`
    if (!a.allow) return `${mark('no', 'close')}<span>Stopped</span><span class="ask-what">at ${at}</span>`
    return `${mark('ok', 'check')}<span>${a.spoke ? `You spoke, so ${so} kept going` : a.off ? `Check-in switched off, so ${so} kept going` : 'Kept going'}</span><span class="ask-what">past ${at}</span>`
  }
  if (a.stopped) return `${mark('', 'stop')}<span>Stopped before you answered</span>${what}`
  if (a.stale) return `${mark('', 'dash')}<span>No longer waiting</span>${what}`
  if (a.by === 'terminal') return `${mark('', 'keyboard')}<span>${a.handedOver ? 'Handed to its terminal' : 'Answered in the terminal'}</span>${what}`
  if (a.by === 'cli') return `${mark('no', 'close')}<span>Claude Code said no${a.why ? ` (${esc(a.why)})` : ''}</span>${what}`
  // a choice picked in its terminal for you, a key pressed there, or what you typed into it; the way on after a stop
  if (q.screen || q.stuck) {
    const said = String(Object.values(a.answers ?? {})[0] ?? '')
    const typed = q.snapshot && said !== 'Press Enter' && said !== 'Press Esc'
    return `${mark('ok', 'check')}<span>${typed ? `Typed “${esc(said)}”` : esc(said)}</span>${what}`
  }
  // the question as it was asked (its steps still a list: askBlocks), and your answer right after its last words
  if (q.type === 'question') return Object.entries(a.answers ?? {}).map(([k, v]) => `<div class="ask-answer">${mark('ok', 'check')}<div class="ask-asked ask-words">${askHTML(askBlocks(k) ?? [{ text: k }])}<b>${esc(v)}</b></div></div>`).join('')
  if (q.type === 'plan') return a.allow ? `${mark('ok', 'check')}<span>Plan approved</span>` : `${mark('', 'undo')}<span>Keep planning${a.note ? `: “${esc(a.note)}”` : ''}</span>`
  if (q.trust) return a.allow ? `${mark('ok', 'check')}<span>Trusted</span>${what}` : `${mark('no', 'close')}<span>Not trusted</span>${what}`
  if (a.failed) return `${mark('no', 'close')}<span>Allowed, but it didn't work: ${esc(a.failed)}</span>${what}`
  if (a.allow) return `${mark('ok', 'check')}<span>Allowed${a.always ? ` · ${esc(a.always)}` : ''}</span>${what}`
  return `${mark('no', 'close')}<span>Said no${a.note ? `: “${esc(a.note)}”` : ''}</span>${what}`
}

// Who's on it right now, under the last message: one slim line per busy agent with what it's doing, and an
// orange Answer button when it needs you. asks: agent -> its open question's id, so the line can point at the
// card instead of the terminal.
// With a big clique the line would push the chat off screen, so it shows the agents waiting on you first, then
// who's working, up to three, and folds the rest into one line of faces (click it for all of them).
const TYPING_ROWS = 3
function typingHTML(agents, asks, opts) {
  return joinParts(typingParts(agents, asks, opts))
}

// The same, in parts for morph(): each row, and each one's sub-agents, a part of its own.
// clique: everyone, to draw the teammates a line mentions (the one an agent is waiting on, the ones waiting on it).
// queue: the chat has a Needs you queue, so agents waiting on you are there instead, and with a busy clique only the
// first few at work show (the roster has everyone).
// cards: questions are cards in the conversation, answered there (the dashboard), so an agent waiting on one of them
// has no line of its own; one asking in its terminal still has.
// quiet: the agent whose line is said elsewhere (its conversation's header): only its helpers show here.
function typingParts(agents, asks = new Map(), { all = false, clique = agents, queue = false, cards = false, quiet = null, threads = null } = {}) {
  const active = agents.filter((a) => a.on && (a.status === 'working' || a.status === 'waiting' || a.subs?.length || (a.cloneOf && a.status === 'starting'))) // a new clone shows up right away
    .filter((a) => !queue || a.status !== 'waiting')
    .filter((a) => !cards || a.status !== 'waiting' || !asks.get(a.name))
  const ordered = [...active.filter((a) => a.status === 'waiting'), ...active.filter((a) => blockedOn(a)), ...active.filter((a) => a.status !== 'waiting' && !blockedOn(a))]
  const many = ordered.length > TYPING_ROWS + 1
  const shown = many && !all ? ordered.slice(0, TYPING_ROWS) : ordered
  const rest = many && !all ? ordered.slice(TYPING_ROWS) : []
  const byName = Object.fromEntries(clique.map((x) => [x.name, x]))
  const someone = (n) => byName[n] ?? cloneGhost(n, byName) ?? { name: n }
  const rows = shown.flatMap((a) => {
    if (quiet && a.name === quiet) return [subTree(a, many ? 2 : 4)]
    const on = blockedOn(a)
    if (on) return [waitRow(a, on, someone), subTree(a, many ? 2 : 4)]
    const card = a.status === 'waiting' && asks.get(a.name)
    const waiting = a.status === 'waiting'
    const starting = a.cloneOf && a.status === 'starting'
    const busy = waiting || a.status === 'working' || starting
    const what = waiting ? (card ? 'is waiting for your answer' : 'needs you in its terminal') : starting ? 'starting up to take it…' : busy ? (a.activity ? activityWords(a.activity) : 'working…') : 'free, its sub-agents are still working'
    // at work: the dots, which make way for Stop while the pointer is on the line (the same slot: nothing moves)
    const dots = '<span class="typing"><i></i><i></i><i></i></span>'
    const end = waiting ? `<span class="tr-go">${card ? `Answer${ICONS.up}` : 'Open'}</span>` : busy ? (a.canStop ? `<span class="tr-end">${dots}${stopButton(a, 'tr-stop')}</span>` : dots) : ''
    const inThreadNow = !card && a.status === 'working' && threads?.(a.thread)
    return [`<div class="typing-row ${a.status}"${inThreadNow ? ` data-thread="${esc(inThreadNow)}"` : ''} ${card ? `data-jump="${card}"` : `data-agent="${esc(a.name)}"`} style="--c:${agentColor(a)}" title="${card ? 'Jump to the question' : inThreadNow ? 'Open the thread it’s working in' : waiting ? 'Open its terminal to answer' : 'Open its terminal'}">
    <span class="face">${avatarHTML(a, { size: 22 })}${orbitHTML(a)}</span><span class="tr-name">${nameHTML(a)}</span><span class="tr-what ${busy ? '' : 'quiet'}">${esc(what)}</span>${owedChip(a, someone)}${end}</div>`, subTree(a, many ? 2 : 4)]
  })
  const waitingLeft = rest.filter((a) => a.status === 'waiting').length
  const what = [waitingLeft && `${waitingLeft} more need${waitingLeft > 1 ? '' : 's'} you`, rest.length - waitingLeft && `${rest.length - waitingLeft} more at work`].filter(Boolean).join(' · ')
  const more = queue ? '' : rest.length
    ? `<div class="typing-row typing-more" data-typing="all" title="Show everyone at work">${faceStack(rest, 6)}<span class="tr-what quiet">${what}</span><span class="chev">${ICONS.chevron}</span></div>`
    : many ? `<div class="typing-row typing-more open" data-typing="less"><span class="tr-what quiet">Show fewer</span><span class="chev">${ICONS.chevron}</span></div>` : ''
  return [...rows, more].filter(Boolean)
}

// An agent waiting on a teammate's answer (its `clique ask`): who it's waiting on, what it asked, and for how long. It
// rests instead of typing, in the calm color of waiting rather than the orange of "needs you". Click for its question.
function waitRow(a, on, someone) {
  const w = on[0]
  const them = someone(w.name)
  const more = on.length > 1 ? `<span class="tr-more">+${on.length - 1}</span>` : ''
  const tip = `${displayName(a)} asked @${w.name}${w.text ? `: “${w.text}”` : ''}\nIt's waiting for the answer, which goes ahead of everything else @${w.name} has queued. Click for the question`
  return `<div class="typing-row blocked" ${w.id ? `data-jump="${esc(w.id)}"` : `data-agent="${esc(a.name)}"`} style="--c:${agentColor(a)}" title="${esc(tip)}">
    <span class="face">${avatarHTML(a, { size: 22 })}${orbitHTML(a)}</span><span class="tr-name">${nameHTML(a)}</span>
    <span class="tr-what tr-wait"><span>waiting on</span><span class="tr-on" style="--c:${agentColor(them)}">${avatarHTML(them, { size: 16, mood: 'still' })}<b>${nameHTML(them)}</b></span>${more}${w.text ? `<span class="tr-q">${esc(w.text)}</span>` : ''}</span>
    <span class="tr-time">${duration(Date.now() - w.since)}</span></div>`
}

// On the line of an agent someone is waiting on: their faces, so you can see whose answer holds up whom.
function owedChip(a, someone) {
  const waiting = (a.owes ?? []).filter((o) => o.waiting)
  if (!waiting.length) return ''
  const names = waiting.map((o) => `@${o.name}`).join(', ')
  return `<span class="tr-owed" title="${esc(`${names} ${waiting.length > 1 ? 'are' : 'is'} waiting on ${displayName(a)}'s answer, so ${waiting.length > 1 ? 'their questions go' : 'its question goes'} first`)}">${waiting.slice(0, 3).map((o) => avatarHTML(someone(o.name), { size: 14, mood: 'still' })).join('')}<span>${waiting.length > 1 ? `${waiting.length} wait` : 'waits'}</span></span>`
}

// Its sub-agents at work, folded into one line under its own: how many, and what each is on ("2 helpers: find every
// place totals are computed and run the test suite"). Each one's step, how many steps and how long are in its tooltip.
// Click for its terminal. (cap: kept for the callers; the line is one line however many there are)
function subTree(a, cap = 4) {
  const running = (a.subs ?? []).filter((s) => !s.ended)
  if (!running.length) return ''
  const look = { ...a, avatar: avatarOf(a), status: 'working' } // its helpers are little copies of it
  const faces = running.slice(0, 3).map((s) => avatarHTML({ ...look, name: `${a.name}·${s.id}` }, { size: 14, mood: 'still' })).join('')
  const jobs = running.map((s) => lowerFirst(s.description || 'a sub-agent'))
  const tip = running.map((s) => `${s.description || 'Sub-agent'} (${subType(s.type)})\n${s.activity || 'starting…'}${s.tools ? ` · ${plural(s.tools, 'step')}` : ''} · ${duration(Date.now() - s.started)}`).join('\n\n')
  return `<div class="sub-tree" style="--c:${agentColor(a)}" data-agent="${esc(a.name)}" title="${esc(`${tip}\n\nClick for its terminal`)}"><span class="sub-faces">${faces}</span><span class="sub-jobs"><b>${plural(running.length, 'helper')}:</b> ${esc(andList(jobs))}</span></div>`
}

// Under a reply: the sub-agents it used for that turn, folded into one line until you open it.
function subsUsed(e, open) {
  if (!e.subs?.length) return ''
  const running = e.subs.filter((s) => s.running).length
  return `<details class="subs-used" data-subs="${e.id}" ${open.has(`subs:${e.id}`) ? 'open' : ''}><summary>${ICONS.subs}<span>Used ${plural(e.subs.length, 'sub-agent')}${running ? ` · ${running} still working` : ''}</span></summary>
    <div class="subs-list">${e.subs.map((s) => `<div class="subs-item ${s.running ? 'running' : ''}"><span class="sub-kind">${esc(subType(s.type))}</span><span class="sub-job">${esc(s.description || 'sub-agent')}</span><span class="sub-meta">${s.tools ? `${plural(s.tools, 'step')} · ` : ''}${duration(s.ms)}${s.running ? ' · working' : ''}</span></div>`).join('')}</div></details>`
}

// onAgent: an agent's line under the feed (who's at work) was clicked, for your conversation with it. onTerminal: Open
// its terminal, for one waiting on you there. onConvo: an agent's face or name in a message was, for your conversation
// with it. onLeave: a jump goes to a message outside the
// conversation on screen, or the agent you're talking to was clicked again, so the chat goes back to everyone's.
// ---- searching the chat ----
// What a feed entry says, for a search: its words, its task's title, a question's options, a command it asked to run,
// and who sent it and to whom.
function searchText(e) {
  const q = e.ask ?? {}
  return [e.text, e.title, e.from, e.to, ...(e.cc ?? []), e.limit && `${e.limit.label}'s ${e.limit.name}`, q.title, q.code, q.detail, q.plan, ...(q.questions ?? []).flatMap((x) => [x.question, x.header, ...(x.options ?? []).flatMap((o) => [o.label, o.description])])]
    .filter(Boolean).join(' ').toLowerCase()
}
// Every word typed, wherever it is in the entry, in any order.
const searchWords = (query) => String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
// Wraps each word found in what's on screen in <mark>: in a message's text, a task's line, a question and its options.
function markWords(root, words) {
  if (!words.length) return
  const source = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const has = new RegExp(source, 'i') // without g: test() keeps no place between nodes
  const re = new RegExp(source, 'gi')
  for (const box of root.querySelectorAll('.bubble, .task-ev-line, .task-ev-text, .ask-question, .ask-option, .ask-title, .ask-code, .ticket-bubble, .event')) {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    const texts = []
    while (walk.nextNode()) if (has.test(walk.currentNode.nodeValue)) texts.push(walk.currentNode)
    for (const t of texts) {
      const frag = document.createDocumentFragment()
      let at = 0
      for (const m of t.nodeValue.matchAll(re)) {
        frag.append(t.nodeValue.slice(at, m.index), Object.assign(document.createElement('mark'), { textContent: m[0] }))
        at = m.index + m[0].length
      }
      frag.append(t.nodeValue.slice(at))
      t.replaceWith(frag)
    }
  }
}

// inline: questions are cards where they were asked, answered there, rather than in a Needs you queue pinned above the
// messages (the dashboard; the floating chat keeps the queue). face: the creatures' size beside their messages.
// onFound: a search result was clicked, so the search is over and the chat shows that message where it was.
// welcome(): what everyone's chat shows while it has no messages at all (the dashboard's first steps), or nothing.
// onChannel(id): a jump to a message in another channel (the dashboard opens that channel).
function mountFeed(el, { onAgent, onTerminal = onAgent, onConvo = onAgent, onLeave, onChannel, onReply, onThread, onTicket = (key) => clique.call('dashboard', `task:${key}`), onFound, welcome, work, limit = 200, inline = false, face = 28, headSays = false } = {}) {
  const open = new Set()
  const seen = new Set()
  const reacted = new Set() // `${id}|${by}|${emoji}`: the reactions already drawn, so only a new one pops
  const drafts = new Map() // question card id -> { picks: { qi: [labels] }, other: { qi: text }, note }
  let typingAll = false // the who's-on-it line, unfolded
  const sending = new Set() // cards whose answer is on its way: one answer each, even with a held Enter
  let shown = new Map() // id -> feed entry on screen
  let key = ''
  let last = null // the state last drawn, to redraw when the "New" line goes
  let first = true
  // Pinned while you're at the bottom: new messages, typing rows and folding long bubbles keep it there.
  // Scrolled up, nothing moves under you: a re-render puts the message you were reading back where it was, and a
  // button leads back down, counting what came in below.
  let pinned = true
  let gliding = false
  let missed = 0 // messages that came in while you were scrolled up
  let jumpTo = null // the message a quote is gliding to: a re-render aims the glide again rather than holding still
  let jumpTimer = null
  let talkingTo = null // the agent whose conversation this is (the composer's target), or null for everyone's
  let convo = null // ...and its family: the agent, for a clone
  let aim = null // the message to show once a conversation opens (the one you pressed Reply on)
  let words = [] // a search: only the messages with every one of these words, the words marked
  let channel = null // the channel shown (its id), outside a conversation; null: every channel at once (the floating chat)
  let space = null // ...and the workspace it's in (each workspace has its own #general)
  let channels = [] // the workspace's channels: { id, name, brief, members }
  // what's shown: the conversation's messages in every channel, or else the channel's
  const inView = (e) => (convo ? inConvo(e, convo) : !channel || channelOf(e, channels) === channel)
  const atEnd = () => el.scrollHeight - el.scrollTop - el.clientHeight < 60
  const pin = (smooth = false) => {
    const top = el.scrollHeight - el.clientHeight
    if (!pinned || Math.abs(top - el.scrollTop) < 1) return
    gliding = smooth
    el.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' })
  }
  const settle = () => {
    pinned = atEnd()
    if (pinned) missed = 0
    drawLatest()
  }
  // A smooth glide fires scroll events on the way down; judge where you are once it (or your own scroll) ends.
  // So does a jump to a quoted message: near the bottom its first steps would otherwise count as "at the end".
  el.addEventListener('scroll', () => gliding || jumpTo || settle(), { passive: true })
  // your own scrolling takes over from a jump, and from a channel opening where you were (spots)
  el.addEventListener('wheel', () => ((jumpTo = null), (settling = 0)), { passive: true })
  el.addEventListener('scrollend', () => {
    gliding = false
    jumpTo = null
    settle()
    keepSpot()
  })
  // Needs you sits last, docked above the message box while the messages scroll over it: one question at a time, the
  // oldest first, its card answered right there through the same handlers as the feed's.
  el.innerHTML = `<div class="feed-list"></div><div class="feed-list typing-list"></div><section class="needs-queue hidden" aria-label="Needs you"></section>
    <div class="feed-latest"><button type="button" title="Jump to the latest messages">${ICONS.up}<span></span></button></div>`
  const [list, typing, queue, latest] = el.children
  let queued = new Map() // id -> an open question in the queue (it may be outside what the feed shows)
  let expanded = null // the one shown: its question's id (or term:<name>, one asking in its terminal), the oldest until you step
  let needsNow = [] // what's waiting, oldest first (needsYou)
  let drawnNeed = null // the one drawn last, so the next one rises in as it takes its place
  let queueKey = ''
  const needKey = (n) => n.ask?.id ?? `term:${n.agent.name}`
  // ‹ › in its corner: the one before or after it
  const stepNeeds = (by) => {
    const i = needsNow.findIndex((n) => needKey(n) === expanded)
    const next = needsNow[(i + by + needsNow.length) % needsNow.length]
    if (!next) return
    expanded = needKey(next)
    if (last) api.render(last)
    queue.querySelector('.ask-card :is(button, input):not(:disabled), [data-needs-term]')?.focus({ preventScroll: true })
  }
  let alwaysMenu = null // { id, menu }: the open Always allow menu, and whose question it's for
  const entry = (id) => shown.get(id) ?? queued.get(id)
  // the title bar's "need you", a terminal's Answer, or a question's line in the feed: open it in the queue
  const showNeeds = (id) => {
    if (inline) {
      // the card itself: the one asked for, else the oldest open one in what's shown
      const card = id ?? [...shown.values()].find((e) => e.kind === 'ask' && !e.answer)?.id
      if (!card || !shown.has(card)) return
      jump(card)
      el.querySelector(`[data-ask="${CSS.escape(card)}"] :is(button, input):not(:disabled)`)?.focus({ preventScroll: true })
      return
    }
    if (id && queued.has(id)) expanded = id
    if (last) api.render(last)
    if (queue.classList.contains('hidden')) return
    const open = queue.querySelector('.nq-item.open')
    ;(open?.querySelector('.ask-card :is(button, input):not(:disabled)') ?? open?.querySelector('button') ?? queue.querySelector('.nq-go'))?.focus({ preventScroll: true })
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) queue.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.02)' }, { transform: 'scale(1)' }], { duration: DUR.move + 100, easing: EASE.out })
  }
  document.addEventListener('clique:needs', (ev) => {
    if (!el.isConnected) return
    const name = ev.detail?.name
    showNeeds(name ? [...(inline ? shown : queued).values()].find((e) => e.kind === 'ask' && !e.answer && e.from === name)?.id : null)
  })
  const count = latest.querySelector('span')
  // runs on every scroll event, so it only touches the DOM when something changed
  const drawLatest = () => {
    const on = !pinned && (missed > 0 || el.scrollHeight - el.scrollTop - el.clientHeight > 160)
    latest.classList.toggle('on', on)
    if (!on) return // the count stays on it as it fades away
    const words = missed ? `${missed} new` : ''
    if (count.textContent !== words) count.textContent = words
  }
  const toLatest = () => {
    pinned = true
    missed = 0
    drawLatest()
    pin(true)
  }
  latest.querySelector('button').addEventListener('click', toLatest)
  latest.querySelector('button').addEventListener('mousedown', (ev) => ev.preventDefault()) // keep focus in the message box
  // measured in layout pixels: the floating panel opens from 94% scale, and its rects are scaled with it
  const scaleOf = () => el.getBoundingClientRect().height / el.offsetHeight || 1
  // The messages at the top of what you're reading, and how far each sits from the feed's top edge. A few, in
  // case the first one is gone after the re-render (the oldest drop off as new ones come in).
  const readingAt = () => {
    const top = el.getBoundingClientRect().top
    const scale = scaleOf()
    const at = []
    for (const it of list.children) {
      if (!it.id) continue
      const r = it.getBoundingClientRect()
      if (r.bottom > top) at.push({ id: it.id, y: (r.top - top) / scale })
      if (at.length === 4) break
    }
    return at
  }
  // -> whether one of them is still there to keep in its place
  const keepReading = (at) => {
    const it = at.map((x) => ({ ...x, el: document.getElementById(x.id) })).find((x) => x.el && list.contains(x.el))
    const by = it ? (it.el.getBoundingClientRect().top - el.getBoundingClientRect().top) / scaleOf() - it.y : 0
    if (Math.abs(by) >= 0.5) el.scrollTop += by
    return Boolean(it)
  }
  // Where you are in each channel, so coming back to one (from another channel, a conversation or another place) is
  // coming back there: at its end, with the last message you'd seen in it, or else the messages you were reading,
  // where they sat. Kept as you scroll and as you leave; not while it's off screen, a search, or on its way to a quote.
  // Just after one opens there, its own scrolling isn't where you are: the layout around it may still be changing (a
  // conversation's terminal leaving the side as you come back), and the dashboard aims again once it has.
  const spots = new Map() // `${workspace}#${channel}` -> { end: element id | null } or { at: readingAt() }
  const spotKey = () => (!convo && channel ? `${space}#${channel}` : null)
  let settling = 0 // until then
  const keepSpot = () => {
    const k = spotKey()
    if (!k || !last || words.length || jumpTo || Date.now() < settling || !showing()) return
    let end = list.lastElementChild
    while (end && !end.id) end = end.previousElementSibling
    spots.set(k, pinned ? { end: end?.id ?? null } : { at: readingAt() })
  }
  // the first reply you haven't read; after `after` (the last one you'd seen) when that's still there
  const firstUnread = (after) => {
    const all = [...list.querySelectorAll('.item.unread')]
    const from = after && document.getElementById(after)
    return from && list.contains(from) ? all.find((u) => from.compareDocumentPosition(u) & Node.DOCUMENT_POSITION_FOLLOWING) : all[0]
  }
  const glideTo = (target) => {
    clearTimeout(jumpTimer)
    // in case it was already in view and nothing scrolled (no scrollend): judge where you are now
    jumpTimer = setTimeout(() => ((jumpTo = null), settle(), pin(true)), 2000)
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  // the queue covers the bottom of the feed while it's up: scrolling to a message keeps clear of it (scroll-padding)
  const over = () => (queue.classList.contains('hidden') ? 0 : queue.offsetHeight)
  new ResizeObserver(() => el.style.setProperty('--needs-h', `${over()}px`)).observe(queue)
  // where a message sits in the feed's content, to tell whether a re-render moved it
  const placeOf = (id) => {
    const it = document.getElementById(id)
    return it && list.contains(it) ? it.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop : null
  }
  // a line on screen by its id, or the line it joined (sameEvents: "Ada and Milo exited" is Ada's line)
  const lineOf = (id) => el.querySelector(`#m-${CSS.escape(id)}`) ?? el.querySelector(`#m-${CSS.escape([...shown.values()].find((e) => e.ids?.includes(id))?.id ?? '')}`)
  const jump = (id) => {
    // a question still open isn't in the feed: it's in Needs you
    if (!lineOf(id) && queued.has(id) && !inline) return showNeeds(id)
    let target = lineOf(id)
    // a line in a thread: the thread, there
    const threaded = !target && last?.feed.find((e) => e.id === id && inThread(e))
    if (threaded && onThread) {
      if (convo) onLeave?.()
      return onThread(threaded.thread, id)
    }
    // a quote, a "replied" link or an Answer pointing outside this conversation, or into another channel: the channel
    // it was said in, if that shows it
    const home = !target && (!convo || onLeave) && homeOf(id)
    if (home) {
      if (convo) onLeave()
      if (channel && home !== channel) onChannel?.(home)
      target = lineOf(id)
    }
    if (!target) return
    jumpTo = target.id
    pinned = false // on the way up: new messages mustn't pull it back down
    glideTo(target)
    target.classList.remove('flash')
    void target.offsetWidth // restart the flash animation
    target.classList.add('flash')
  }
  // a reply's sub-agent list stays open across re-renders ('toggle' doesn't bubble, so catch it on the way down)
  el.addEventListener('toggle', (ev) => {
    const d = ev.target.closest?.('details[data-subs]')
    if (d) open[d.open ? 'add' : 'delete'](`subs:${d.dataset.subs}`)
  }, true)
  el.addEventListener('click', (ev) => {
    // searching, a click on a result (not on its buttons, links or names) shows it where it was in the chat
    const hit = words.length && !ev.target.closest('button, a, input, textarea, summary, [data-agent], [data-ticket], .ask-card') && ev.target.closest('[id^="m-"]')
    if (hit) {
      api.search('')
      onFound?.()
      return jump(hit.id.slice(2))
    }
    if (openLink(ev)) return
    // a hand-off's line: its brief, opened under it or folded away again (and kept so across re-renders)
    const unfold = !ev.target.closest('[data-agent], .tag.go') && ev.target.closest('[data-unfold]')
    if (unfold) {
      const on = !open.has(`ho:${unfold.dataset.unfold}`)
      open[on ? 'add' : 'delete'](`ho:${unfold.dataset.unfold}`)
      const item = unfold.closest('.item')
      item?.classList.toggle('open', on)
      item?.querySelector('.ho-open')?.setAttribute('aria-expanded', String(on))
      measure()
      return settle()
    }
    const step = ev.target.closest('[data-needs-step]')
    if (step) return stepNeeds(Number(step.dataset.needsStep))
    const opener = ev.target.closest('[data-needs-open]')
    if (opener) return showNeeds(opener.dataset.needsOpen)
    const term = ev.target.closest('[data-needs-term]')
    if (term) return onTerminal?.(term.dataset.needsTerm)
    const pointer = ev.target.closest('[data-needs]')
    if (pointer) return showNeeds(pointer.dataset.needs)
    const fold = ev.target.closest('[data-typing]')
    if (fold) {
      typingAll = fold.dataset.typing === 'all'
      return last && api.render(last)
    }
    const request = ev.target.closest('[data-open-work]')
    if (request && work) return work.open(request.dataset.openWork)
    const thread = ev.target.closest('[data-thread]')
    if (thread && onThread) return onThread(thread.dataset.thread)
    const to = ev.target.closest('[data-jump]')
    if (to) return jump(to.dataset.jump)
    if (reactClick(ev)) return
    const track = ev.target.closest('[data-track]')
    if (track) {
      const ws = last.workspace
      const open = (last.tasks?.tickets ?? []).filter((t) => !t.home && t.status !== 'done').sort((a, b) => b.updated - a.updated)
      return popMenu(track, [
        { act: 'new', icon: ICONS.plus, label: 'Create task from message' },
        ...(open.length ? ['-', { head: 'Link to an open task' }, ...open.map((t) => ({ act: t.key, label: `#${t.id} ${t.title}`, icon: ICONS.task }))] : []),
      ], async (key) => {
        try {
          const id = await clique.call('trackMessage', ws, track.dataset.track, key === 'new' ? null : key)
          if (last.workspace === ws) notify(`Linked to task #${id}`)
        } catch (err) { oops('Couldn’t track this message', err) }
      })
    }
    const keep = ev.target.closest('[data-remember]')
    if (keep) return rememberBox(keep, shown.get(keep.dataset.remember) ?? entry(keep.dataset.remember))
    const forget = ev.target.closest('[data-forget]')
    if (forget) {
      forget.disabled = true
      return Promise.resolve(clique.call('memory', 'forget', null, forget.dataset.forget)).catch((x) => oops("Couldn't forget it", x)).finally(() => (forget.disabled = false))
    }
    const re = ev.target.closest('[data-reply]')
    if (re) {
      // replying to one agent opens its conversation (see the composer's replyTo), with this message in view
      aim = re.dataset.reply
      onReply?.(shown.get(re.dataset.reply))
      aim = null
      return
    }
    const pick = ev.target.closest('[data-pick]')
    if (pick) return choose(pick)
    // Always allow ⌄: its ways to allow it for good, in a menu
    const always = ev.target.closest('[data-always]')
    if (always) {
      const id = always.dataset.always
      const e = entry(id)
      if (!e?.ask?.always?.length || e.answer) return
      alwaysMenu = { id, menu: popMenu(always, e.ask.always.map((s) => ({ label: s.label, icon: ICONS.check, act: String(s.i) })), (i) => answerFrom(el.querySelector(`[data-ask="${CSS.escape(id)}"]`) ?? always.closest('[data-ask]'), 'always', i)) }
      return
    }
    const ans = ev.target.closest('[data-answer]')
    if (ans) return answerFrom(ans.closest('[data-ask]'), ans.dataset.answer, ans.dataset.i)
    const bug = ev.target.closest('[data-ticket]')
    if (bug && !ev.target.closest('.who')) return onTicket?.(bug.dataset.ticket)
    // an agent at work (its line under the feed), a face or name in a message: your conversation with it
    const agent = ev.target.closest('[data-agent]')
    if (agent && agent.closest('.typing-list')) return onAgent?.(agent.dataset.agent)
    // (the clique itself, in its notices, isn't anyone to talk to). The one you're talking to, clicked again, lets
    // go of it: back to everyone's.
    if (agent && agent.dataset.agent === talkingTo) return onLeave?.()
    if (agent) return !last?.agents.some((a) => a.name === familyOf(agent.dataset.agent) || a.name === agent.dataset.agent) || onConvo?.(agent.dataset.agent)
    const act = ev.target.closest('[data-act]')
    if (act) return clique.call(act.dataset.act, act.dataset.id)
    const pic = ev.target.closest('[data-open]')
    if (pic) return clique.call('openFile', pic.dataset.open)
    const copy = ev.target.closest('[data-copy]')
    if (copy) {
      clique.call('copy', copy.nextElementSibling.textContent)
      copy.innerHTML = ICONS.check
      copy.classList.add('done')
      return setTimeout(() => {
        copy.innerHTML = ICONS.copy
        copy.classList.remove('done')
      }, 1500)
    }
    const more = ev.target.closest('[data-more]')
    if (more) return toggle(el.querySelector(`.bubble[data-id="${CSS.escape(more.dataset.more)}"]`))
    const bubble = ev.target.closest('.bubble.long')
    if (bubble && !getSelection().toString()) toggle(bubble)
  })
  const { choose, answerFrom } = bindAnswers(el, entry, drafts, sending, (id, reply) => clique.call('answer', id, reply), queue)

  const toggle = (bubble) => {
    if (!bubble) return
    bubble.classList.toggle('open')
    open[open.has(bubble.dataset.id) ? 'delete' : 'add'](bubble.dataset.id)
    measure()
    settle() // opened at the end, you're reading it now: the next message mustn't pull you past it
  }
  // Long messages fold with a fade and a "Show more" button. Measured whenever the feed is visible and changes
  // size (a hidden chat panel has no layout, so it's measured again when it opens).
  // All the measuring first, then all the changes: measuring after each change would lay the feed out again per bubble.
  const measure = () => {
    const bubbles = [...el.querySelectorAll('.bubble')].filter((b) => b.offsetParent)
    // what's between agents folds to five lines, once that hides more than a line
    // (a canvas is never cut in half: a message that carries one shows whole, see .bubble:has(.canvas))
    const long = bubbles.map((b) => !b.querySelector('.canvas') && b.scrollHeight > parseFloat(getComputedStyle(b).fontSize) * (b.classList.contains('between') ? 9 : 22) + 4)
    bubbles.forEach((b, i) => {
      b.classList.toggle('long', long[i])
      let more = b.nextElementSibling?.matches('.more') ? b.nextElementSibling : null
      if (long[i] && !more) {
        b.insertAdjacentHTML('afterend', `<button class="more" data-more="${b.dataset.id}"></button>`)
        more = b.nextElementSibling
      }
      if (!long[i]) more?.remove()
      else more.textContent = b.classList.contains('open') ? 'Show less' : 'Show more'
    })
  }
  new ResizeObserver(() => {
    measure()
    if (revealing && showing()) {
      if (!revealing.until || Date.now() < revealing.until) return reveal(revealing.id)
      revealing = null
    }
    pin()
  }).observe(el)
  // ---- unread: a reply counts as read once it has been on screen for a moment while this window has focus ----
  const onScreen = new Map() // element id -> { from, ts, channel } of unread replies at least 60% visible
  let readTimer = null
  const markSeen = () => {
    if (!onScreen.size || !document.hasFocus() || document.hidden || !el.offsetParent) return
    const seenUpTo = {}
    // each reply is read in its own channel: 'ada#review', 'ada#general'
    for (const v of onScreen.values()) seenUpTo[`${v.from}#${v.channel || 'general'}`] = Math.max(seenUpTo[`${v.from}#${v.channel || 'general'}`] ?? 0, v.ts)
    clique.call('read', seenUpTo, last?.workspace).catch(() => {})
  }
  const soon = () => {
    clearTimeout(readTimer)
    if (onScreen.size) readTimer = setTimeout(markSeen, 900)
  }
  const watch = new IntersectionObserver((entries) => {
    for (const x of entries) {
      if (x.isIntersecting) onScreen.set(x.target.id, { from: x.target.dataset.from, ts: Number(x.target.dataset.ts), channel: x.target.dataset.channel })
      else onScreen.delete(x.target.id)
    }
    soon()
  }, { root: el, threshold: 0.6 })
  addEventListener('focus', soon)
  document.addEventListener('visibilitychange', soon)
  // The "New" line stays above the first reply that was unread until a few seconds after you've caught up, so
  // you can see where the new ones began even though looking at them reads them.
  let divider = null
  let dividerTimer = null

  const emptyHTML = (agents) => {
    const a = convo && (agents.find((x) => x.name === talkingTo) ?? agents.find((x) => x.name === convo))
    if (words.length) return `<div class="empty empty-state small">${ICONS.search}<b>Nothing matches</b><span>No message${a ? ` with ${esc(displayName(a))}` : ''} has ${words.length > 1 ? 'all of those words' : 'that word'}.</span></div>`
    const c = !a && channel && channel !== 'general' && channels.find((x) => x.id === channel)
    if (c) return channelIntro(c, agents)
    if (!a && welcome?.()) return welcome()
    if (!a) return `<div class="empty empty-state small">${ICONS.mark}<b>No messages yet</b><span>Tasks, hand-offs and replies show up here.</span></div>`
    const n = esc(plainName(a))
    return `<div class="empty empty-state small convo-empty">${avatarHTML(a, { size: 56 })}<b>You and ${esc(displayName(a))}</b><span>What you send here goes to ${n}${a.on ? '' : ` once it's back on`}. @mention someone to bring them in too.</span></div>`
  }
  // Where a conversation opens: at the message you pressed Reply on, else at its first reply you haven't read,
  // else at the end. A channel you've been in opens where you were (spots): the messages you were reading, or its
  // end, unless replies came in after the last one you'd seen there (the first of those). A chat that's hidden (the
  // floating panel closed, the dashboard's put away) can't scroll, so it waits until it shows, and keeps aiming
  // while it grows in (the panel's open animation, the column sliding out).
  let revealing = null // { id, until }
  const showing = () => Boolean(el.offsetParent) && el.clientWidth > 120 && getComputedStyle(el).visibility !== 'hidden'
  const reveal = (id = aim) => {
    if (!showing()) return void (revealing = { id, until: 0 })
    if (revealing && !revealing.until) revealing.until = Date.now() + 450
    const spot = id ? null : spots.get(spotKey())
    if (spot) settling = Date.now() + 450
    if (spot?.at && keepReading(spot.at)) return void ((jumpTo = null), settle())
    const it = (id && list.querySelector(`#m-${CSS.escape(id)}`)) || firstUnread(spot?.end)
    if (!it) return void ((pinned = true), pin(), settle())
    jumpTo = null
    const scale = scaleOf()
    const top = (it.getBoundingClientRect().top - el.getBoundingClientRect().top) / scale
    const room = el.clientHeight - over() // (Needs you covers the bottom of it)
    el.scrollTop += top - (id ? Math.max(40, (room - it.offsetHeight) / 2) : 40)
    settle()
  }
  // the channel whose chat shows this message (each keeps its last `limit`), so a link out of a conversation or across
  // channels lands; null when none does
  const homeOf = (id) => {
    if (!last) return null
    const lead = mergeSends(last.feed).as[id]
    if (!lead) return null
    const home = channelOf(lead, channels)
    const there = feedView(last.feed, last.agents, open, limit, drafts, { only: channel ? (e) => channelOf(e, channels) === home : null }).items.some((e) => (e.ids ?? [e.id]).includes(lead.id))
    return there ? home : null
  }
  const only = () => {
    if (!words.length) return inView
    return (e) => inView(e) && words.every((w) => searchText(e).includes(w))
  }

  // Needs you, redrawn only when who's waiting (or which question is open) changes, keeping what you're typing
  // into its card.
  const drawQueue = (feed, agents) => {
    const needs = needsYou({ feed, agents })
    needsNow = needs
    queued = new Map(needs.filter((n) => n.ask).map((n) => [n.ask.id, n.ask]))
    if (!needs.some((n) => needKey(n) === expanded)) expanded = needs[0] ? needKey(needs[0]) : null
    // a question answered elsewhere (or gone) takes its open Always allow menu with it
    if (alwaysMenu && (!queued.has(alwaysMenu.id) || queued.get(alwaysMenu.id).answer)) (alwaysMenu.menu.close(), (alwaysMenu = null))
    const next = JSON.stringify([mentionRevision, expanded, needs.map((n) => [n.agent.name, n.agent.activity, n.agent.avatar, n.ask?.id])])
    // how long each one has waited ticks in place, without a redraw
    for (const t of queue.querySelectorAll('.nq-ago[data-since]')) {
      const now = ago(Number(t.dataset.since))
      if (t.textContent !== now) t.textContent = now
    }
    if (next === queueKey) return
    queueKey = next
    const active = queue.contains(document.activeElement) && document.activeElement.closest('[data-ask]') ? document.activeElement : null
    const keep = active && { id: active.closest('[data-ask]').dataset.ask, field: 'note' in active.dataset ? '[data-note]' : `[data-other="${active.dataset.other}"]`, from: active.selectionStart, to: active.selectionEnd }
    queue.classList.toggle('hidden', !needs.length)
    queue.innerHTML = needs.length ? needsHTML(needs, expanded, drafts) : ''
    if (typeof canvasHold === 'function') canvasHold(queue)
    // answered (or stepped past), the next one rises into its place
    if (expanded && drawnNeed && expanded !== drawnNeed && !reduceMotion()) queue.querySelector('.nq-item')?.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: DUR.move + 80, easing: EASE.out })
    drawnNeed = expanded
    for (const id of sending) queue.querySelector(`[data-ask="${CSS.escape(id)}"]`)?.classList.add('sending')
    const back = keep && queue.querySelector(`[data-ask="${CSS.escape(keep.id)}"] ${keep.field}`)
    if (back) (back.focus({ preventScroll: true }), back.setSelectionRange(keep.from, keep.to))
  }
  const api = {
    jump,
    toLatest,
    reveal,
    refresh: () => last && api.render(last),
    // Show the conversation with this agent (null or 'auto': everyone's). The feed slides over, from the right
    // into a conversation and from the left back out of one, and starts fresh: no "came in below" count, nothing
    // popping in as new.
    // Search what's shown (everyone's chat, or this conversation): only the messages with every word, newest at the
    // bottom, the words marked. '' ends it. -> how many match.
    search(query) {
      const next = searchWords(query)
      if (next.join(' ') === words.join(' ')) return shown.size
      words = next
      key = ''
      pinned = true
      missed = 0
      jumpTo = null
      first = true // nothing pops in as new: it's the same chat, narrowed
      if (last) api.render(last)
      pin()
      return words.length ? shown.size : 0
    },
    searching: () => words.length > 0,
    // Show this channel's messages (outside a conversation), of workspace ws. Like opening another chat: no "came in
    // below" count, nothing popping in as new, where you were in it, else at its first unread reply or its end.
    setChannel(id, ws = space) {
      if (id === channel) return void (space = ws)
      keepSpot() // the one you're leaving
      channel = id
      space = ws
      words = []
      key = ''
      divider = null
      clearTimeout(dividerTimer)
      dividerTimer = null
      pinned = true
      missed = 0
      jumpTo = null
      typingAll = false
      first = true
      revealing = null
      if (!last || convo) return
      api.render(last)
      reveal(null)
    },
    channel: () => channel,
    setConvo(target) {
      const next = isConvo(target) ? target : null
      if (next === talkingTo) return
      keepSpot() // the channel you're leaving, if it's one
      const was = convo
      words = [] // another conversation: the search was this one's
      talkingTo = next
      convo = next && familyOf(next)
      key = ''
      if (convo === was) return void (last && api.render(last)) // Theo to its clone Theo.2: the same conversation
      divider = null
      clearTimeout(dividerTimer)
      dividerTimer = null
      pinned = true
      missed = 0
      jumpTo = null
      typingAll = false
      first = true
      revealing = null
      if (!last) return
      api.render(last)
      const id = aim
      reveal(id)
      if (!showing()) return
      // once more after this frame's layout: the header and the reply you're writing take some of its height
      requestAnimationFrame(() => talkingTo === next && !jumpTo && reveal(id))
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) el.animate([{ opacity: 0, transform: `translateX(${convo ? 14 : -14}px)` }, { opacity: 1, transform: 'none' }], { duration: DUR.move, easing: EASE.out })
    },
    render({ feed, agents, reads, workspace: w, channels: chans, tasks }) {
      const workspace = typeof w === 'string' ? w : w?.id // a redraw of the last state passes its id
      // another workspace's chat: what was on screen of the last one was read there, or not at all
      if (last && last.workspace !== workspace) (onScreen.clear(), clearTimeout(readTimer))
      channels = chans ?? []
      const unread = feed.filter((e) => isUnread(e, reads) && inView(e))
      if (unread.length) {
        clearTimeout(dividerTimer)
        dividerTimer = null
        if (!divider || !feed.some((e) => e.id === divider)) divider = unread[0].id
      } else if (divider && !dividerTimer) dividerTimer = setTimeout(() => ((divider = null), (key = ''), api.render(last)), 4000)
      last = { feed, agents, reads, workspace, channels: chans, tasks }
      const tracked = new Map()
      for (const t of tasks?.tickets ?? []) for (const id of t.messages ?? []) tracked.set(id, t.key)
      const taskKeys = new Set((tasks?.tickets ?? []).map((t) => t.key))
      const deliveries = new Map(feed.filter((e) => e.kind === 'msg' && taskKeys.has(String(e.ticket))).map((e) => [e.id, String(e.ticket)]))
      if (tracked.size || deliveries.size) feed = feed.map((e) => {
        const task = tracked.get(e.id) ?? (e.kind === 'reply' && deliveries.get(e.re))
        return task ? { ...e, tracked: task } : e
      })
      // in a channel, threads are a card each. A conversation with one agent shows all of its lines, and a search finds any.
      const threads = !convo && !words.length
      const readTo = threads ? threadReads.all(workspace) : null
      const view = feedView(feed, agents, open, limit, drafts, { reads, divider: words.length ? null : divider, only: only(), here: talkingTo, queued: !inline, face, rows: inline, channels, channel: convo ? null : channel, threads, work, threadSeen: (id) => readTo?.[id] })
      shown = new Map(view.items.map((e) => [e.id, e]))
      // (a line others joined, sameEvents, counts them; a usage line turns to "reset" once its window has; a canvas
      // someone drew on is changed in place, core/hub.js canvas)
      let next = view.items.map((e) => e.id + (e.tracked ?? '') + (e.sig ?? '') + (e.queued ? 'q' : '') + (e.now ? 'n' : '') + (e.queuedIds?.length ?? '') + (e.held ? 'h' : '') + (e.paused ? 'p' : '') + (e.dropped ? 'd' : '') + (e.answer ? 'a' : '') + (isUnread(e, reads) ? 'u' : '') + (e.ids?.length ?? '') + (e.limit?.resetsAt <= Date.now() ? 'r' : '') + (e.canvas ? `c${e.canvas.rev}` : '') + (e.forgot ? 'f' : '') + reactsSig(e) + filesSig(e)).join() + JSON.stringify(agents.map((a) => [a.name, a.avatar])) + divider + words.join(' ') + JSON.stringify(channels.map((c) => [c.id, c.name, c.brief])) + new Date().toDateString()
      const asks = new Map(view.items.filter((e) => e.kind === 'ask' && !e.answer).map((e) => [e.from, e.id]))
      // in a conversation, only its agent (and its clones) at work
      // searching, who's at work right now isn't part of the results
      // in a channel, the agents at work on something said there
      const atWork = convo ? agents.filter((a) => familyOf(a.name) === convo) : channel ? agents.filter((a) => (channels.some((c) => c.id === a.channel) ? a.channel : 'general') === channel) : agents
      const hasCard = new Set(view.items.filter((e) => e.kind === 'thread').map((e) => e.thread))
      // (headSays: a conversation's header says what its agent is doing, so it has no line of its own here)
      const busy = words.length ? [] : typingParts(atWork, asks, { all: typingAll, clique: agents, queue: !inline, cards: inline, quiet: headSays ? convo : null, threads: (id) => (id && hasCard.has(threadKey(id, view.as)) ? threadKey(id, view.as) : null) })
      next += ':' + mentionRevision
      let added = false
      if (!view.items.length) next += busy.length ? ':busy' : `:empty:${agents.find((a) => a.name === talkingTo)?.on}:${!convo && !words.length && (!channel || channel === 'general') ? welcome?.() ?? '' : ''}` // the empty-feed hint shows only when nobody's busy
      if (next !== key) {
        key = next
        // a re-render mustn't take away what you're typing into a question card
        const active = list.contains(document.activeElement) && document.activeElement.closest('[data-ask]') ? document.activeElement : null
        const keep = active && { id: active.closest('[data-ask]').dataset.ask, field: 'note' in active.dataset ? '[data-note]' : `[data-other="${active.dataset.other}"]`, from: active.selectionStart, to: active.selectionEnd }
        const reading = pinned || first || jumpTo ? null : readingAt()
        const aimedAt = jumpTo && placeOf(jumpTo)
        // (a recording that's playing, a page that's running: carried over as they are, ui/files.js)
        const live = typeof fxHold === 'function' ? fxHold(list) : null
        const profile = mentionRoster?.hold?.(list)
        list.innerHTML = view.items.length || busy.length ? view.html() : emptyHTML(agents)
        profile?.()
        live?.()
        // a board already on screen stays drawn (or goes on drawing) instead of starting over with every rebuild (canvas.js)
        if (typeof canvasHold === 'function') canvasHold(list)
        markWords(list, words)
        // New messages pop in; the ones already on screen stay put.
        for (const e of view.items) {
          if (seen.has(e.id)) continue
          seen.add(e.id)
          if (first) continue
          list.querySelector(`#m-${CSS.escape(e.id)}`)?.classList.add('enter')
          added = true
          if (!pinned && e.from !== 'you' && e.kind !== 'event') missed++
        }
        // a reaction that just landed pops once; the ones already there stay put
        for (const e of view.items) {
          for (const r of e.reactions ?? []) {
            const k = `${e.id}|${r.by}|${r.emoji}`
            if (reacted.has(k)) continue
            reacted.add(k)
            if (first) continue
            list.querySelector(`#m-${CSS.escape(e.id)} .react[data-react="${CSS.escape(r.emoji)}"]`)?.classList.add('pop')
            added = true // following the chat, the line it adds glides in as a new message does, instead of snapping
          }
        }
        for (const id of sending) list.querySelector(`[data-ask="${CSS.escape(id)}"]`)?.classList.add('sending')
        watch.disconnect()
        onScreen.clear()
        for (const item of list.querySelectorAll('.item.unread')) watch.observe(item)
        const back = keep && list.querySelector(`[data-ask="${CSS.escape(keep.id)}"] ${keep.field}`)
        if (back) (back.focus({ preventScroll: true }), back.setSelectionRange(keep.from, keep.to))
        measure()
        if (jumpTo) {
          const now = placeOf(jumpTo)
          if (now != null && Math.abs(now - aimedAt) >= 1) glideTo(document.getElementById(jumpTo))
        } else if (reading) keepReading(reading)
      }
      morph(typing, busy)
      if (!inline) drawQueue(feed, agents)
      pin(added)
      drawLatest()
      first = false
    },
  }
  return api
}

// A file on disk as a URL an <img> can load: /Users/you/a b.png, C:\Users\you\a.png (drive letter kept, backslashes as
// slashes) and \\server\share\a.png (the server as the URL's host). Every folder's name is escaped (spaces, #, %).
function fileURL(p) {
  const s = String(p ?? '').replace(/^\\\\[?.]\\UNC\\/i, '\\\\').replace(/^\\\\[?.]\\(?=[A-Za-z]:)/, '') // \\?\C:\… is C:\…, \\?\UNC\… is \\…
  // One of a linked computer's files (they're kept in CLIque's cache of them): through clique-file://, which brings it
  // from its computer as it's shown or played, so it never shows as broken while it's on its way (core/linkfiles.js).
  const cache = typeof clique !== 'undefined' && clique.cache
  if (cache && (s.startsWith(`${cache}/`) || s.startsWith(`${cache}\\`))) return `clique-file://f/?p=${encodeURIComponent(s)}`
  const enc = (parts) => parts.map(encodeURIComponent).join('/')
  const unc = /^[\\/]{2}([^\\/]+)[\\/](.*)$/.exec(s)
  if (unc) return `file://${unc[1]}/${enc(unc[2].split(/[\\/]/))}`
  const drive = /^([A-Za-z]):[\\/]?(.*)$/.exec(s)
  if (drive) return `file:///${drive[1].toUpperCase()}:/${enc(drive[2].split(/[\\/]/))}`
  return `file://${enc(s.split('/'))}`
}
// Where a dropped file or folder is on disk ('' when it isn't one, or the page has no way to tell).
const pathOf = (file) => {
  try {
    return (file && clique.pathOf?.(file)) || ''
  } catch {
    return ''
  }
}
// Paths put in a message, in backticks so a space can't split one and the feed shows them as code.
const pathRefs = (paths) => paths.map((p) => `\`${p}\``).join(' ')
// text put in at the cursor (start..end, a selection it replaces), a space either side when it would touch a word
function insertAt(value, start, end, text) {
  const before = value.slice(0, start)
  const after = value.slice(end)
  const piece = `${before && !/\s$/.test(before) ? ' ' : ''}${text}${/^\s/.test(after) ? '' : ' '}`
  return { value: before + piece + after, caret: before.length + piece.length }
}
const isImage = (f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type)
// What you attached to a message, over what it says: pictures that open in the viewer and a card for any other file
// (ui/files.js); on a page without it, the pictures and the other files' names, which open in the system's own app.
const ownHTML = (e) =>
  !e.images?.length ? ''
  : typeof fxPics === 'function' ? fxPics(e)
  : `<div class="pics">${e.images.map((p) => (isPicture(p) ? `<img src="${fileURL(p)}" data-open="${esc(p)}" alt="" title="Open image">` : `<button type="button" class="thumb doc" data-open="${esc(p)}" title="Open">${ICONS.doc}<b>${esc(attachedName(p))}</b></button>`)).join('')}</div>`
// What you attached, by where it's kept: a picture shows as itself, any other file by its name.
const isPicture = (p) => /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(String(p ?? ''))
// The name a file you attached had: it's kept as <day>-<8 hex>_<name> (core/hub.js saveFile), and one attached on a
// linked computer is here as <20 hex>_<name> (core/linkfiles.js place).
const attachedName = (p) => String(p ?? '').split(/[\\/]/).pop().replace(/^(?:\d{4}-\d\d-\d\d-[0-9a-f]{8}[-_]|[0-9a-f]{20}_)(?=.)/, '')
// The biggest file that's attached (core/hub.js OWN_MAX): it's copied whole.
const ATTACH_MAX = 20 * 1024 * 1024

// What a prompt takes along: paste files, drop them, or pick them with the button. Each is copied into
// ~/.clique/attachments and reaches the agent as a file path it can open: a picture shows as a thumbnail, any other
// file (a document, a log, a recording) as its name. What can't be attached (a folder, a file over 20 MB, one that can't
// be read) isn't refused where the message can point at it: onPaths gets its path, so the agent finds it itself, and
// `why` when that needs saying. only: 'images' takes pictures alone (an agent's reference images).
function mountAttach({ zone, field, tray, button, onChange, onPaths, onError, only }) {
  let paths = []
  const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true, ...(only === 'images' && { accept: 'image/png,image/jpeg,image/gif,image/webp' }) })
  button.after(picker)
  const draw = (notify = true) => {
    tray.innerHTML = paths.map((p, i) => {
      const rm = `<button type="button" data-rm="${i}" title="Remove">×</button>`
      if (isPicture(p)) return `<span class="thumb"><img src="${fileURL(p)}" data-open="${esc(p)}" alt="">${rm}</span>`
      const name = attachedName(p)
      return `<span class="thumb doc" data-open="${esc(p)}" title="${esc(name)}">${ICONS.doc}<b>${esc(name)}</b>${rm}</span>`
    }).join('')
    tray.classList.toggle('hidden', !paths.length)
    if (notify) onChange?.([...paths])
  }
  const add = async (files, folders = []) => {
    let refs = [] // what goes in as its path
    let said = [] // ...and why, for a file (a folder's path needs no words)
    let no = [] // what doesn't go at all
    // because: what went wrong, a sentence of its own, said when the file doesn't go in at all
    const pointAt = (f, why, { quiet = false, because = '' } = {}) => {
      const p = onPaths && pathOf(f)
      if (!p) return no.push(because ? `${why}. ${because}` : why)
      refs.push(p)
      if (!quiet) said.push(`${why}: its path is in the message instead`)
    }
    const tell = () => {
      if (refs.length) onPaths(refs, said[0] ?? '')
      if (no.length) onError?.(no[0])
      ;[refs, said, no] = [[], [], []]
    }
    const name = (f) => f.name || 'That file'
    for (const f of folders) pointAt(f, "A folder can't be attached here: add the files in it", { quiet: true })
    const save = []
    for (const f of files) {
      if (only === 'images' && !isImage(f)) no.push('Only PNG, JPEG, GIF and WebP images')
      else if (f.size > ATTACH_MAX) pointAt(f, `${name(f)} is over 20 MB`)
      else save.push(f)
    }
    // what's known without reading a file is said now, while the cursor is where it was dropped: a path isn't kept
    // waiting for the files beside it to be saved (you may be in another conversation by then)
    tell()
    if (!save.length) return
    for (const f of save) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer())
        paths.push(await (isImage(f) ? clique.call('saveImage', f.name, f.type, bytes) : clique.call('saveFile', f.name, bytes)))
      } catch (e) {
        pointAt(f, `${name(f)} couldn't be attached`, { because: errorLine(e) })
      }
    }
    tell()
    draw()
  }
  const dragging = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files')
  zone.addEventListener('dragover', (e) => {
    if (!dragging(e)) return
    e.preventDefault()
    zone.classList.add('dropping')
  })
  zone.addEventListener('dragleave', (e) => zone.contains(e.relatedTarget) || zone.classList.remove('dropping'))
  zone.addEventListener('drop', (e) => {
    zone.classList.remove('dropping')
    if (!dragging(e)) return
    e.preventDefault()
    // what's a folder can only be read during the drop
    const dropped = [...e.dataTransfer.items].filter((it) => it.kind === 'file').map((it) => ({ file: it.getAsFile(), folder: Boolean(it.webkitGetAsEntry?.()?.isDirectory) })).filter((d) => d.file)
    add(dropped.filter((d) => !d.folder).map((d) => d.file), dropped.filter((d) => d.folder).map((d) => d.file))
  })
  // a screenshot from the clipboard, or files copied in Finder or Explorer
  field.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => only !== 'images' || isImage(f))
    if (!files.length) return
    e.preventDefault()
    add(files)
  })
  button.addEventListener('click', () => picker.click())
  picker.addEventListener('change', () => {
    add([...picker.files])
    picker.value = ''
  })
  tray.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]')
    if (rm) {
      paths.splice(Number(rm.dataset.rm), 1)
      return draw()
    }
    const pic = e.target.closest('[data-open]')
    if (pic) clique.call('openFile', pic.dataset.open)
  })
  draw(false)
  return {
    get: () => [...paths],
    set: (list, notify = true) => {
      paths = [...(list ?? [])]
      draw(notify)
    },
  }
}

// @mentions, like Slack or Discord: type @ and the clique pops up, filtered as you type (name first, then area).
// ↑↓ move, Enter or Tab picks, Esc closes; a click picks too. Picking writes the agent's full name (rex@workstation
// for one on another computer) and a space. Agents that are off are listed but can't be picked: a message to one
// would be refused. field: the textarea. box: what the list lines up with. place: 'above' or 'below' it.
// Register it before the field's own keydown (Enter to send), so a pick doesn't also send.
// place: 'above' or 'below' the box, or a function that says which each time it opens.
function mountMentions(field, { agents, box = field, place = 'above', heading = () => 'Agents' }) {
  const list = document.createElement('div')
  list.className = 'mentions hidden'
  list.setAttribute('role', 'listbox')
  document.body.append(list)
  let items = []
  let active = 0
  let at = null // the "@query" being typed: { start, end, q }
  // "@jo" right before the cursor, at the start or after a space or bracket; not in an email, not in `code`
  const find = () => {
    if (field.selectionStart !== field.selectionEnd) return null
    const before = field.value.slice(0, field.selectionStart)
    const m = before.match(/(?:^|[\s([{,;])@([\w-]*(?:@[\w-]*)?)$/)
    if (!m) return null
    if (((before.slice(before.lastIndexOf('\n') + 1).match(/`/g)) ?? []).length % 2) return null
    return { start: before.length - m[1].length - 1, end: before.length, q: m[1].toLowerCase() }
  }
  // the start of its name first; from two letters on, anywhere in its name, then a word in its area
  const rank = (a, q) => {
    if (!q) return 0
    const n = String(a.name).toLowerCase()
    if (n.startsWith(q) || String(a.seed ?? '').toLowerCase().startsWith(q)) return 0
    if (q.length < 2) return -1
    if (n.includes(q)) return 1
    return String(a.area ?? '').toLowerCase().split(/[^a-z0-9]+/).some((w) => w.startsWith(q)) ? 2 : -1
  }
  const label = (a, q) => {
    const [base, home] = String(a.name).split('@')
    const hit = q && base.toLowerCase().startsWith(q.split('@')[0]) ? q.split('@')[0].length : 0
    return `<mark>${esc(base.slice(0, hit))}</mark>${esc(base.slice(hit))}${home ? `<span class="at">@${esc(home)}</span>` : ''}`
  }
  const row = (a, i) =>
    `<div class="mn-item ${i === active ? 'on' : ''} ${i < 0 ? 'off' : ''}" ${i >= 0 ? `data-i="${i}" id="mn-${i}"` : ''} role="option" aria-selected="${i === active}" style="--c:${agentColor(a)}">${avatarHTML(a, { size: 24 })}<span class="mn-name">${label(a, at.q)}</span><span class="mn-area">${esc(a.area ?? '')}</span><span class="mn-state ${i < 0 ? 'off' : a.status}">${esc(i < 0 ? 'off' : statusText(a))}</span></div>`
  const close = () => {
    at = null
    list.classList.add('hidden')
  }
  const place_ = () => {
    const r = box.getBoundingClientRect()
    const above = (typeof place === 'function' ? place() : place) === 'above'
    Object.assign(list.style, { left: `${r.left}px`, width: `${r.width}px` })
    list.classList.toggle('up', above)
    if (above) Object.assign(list.style, { top: '', bottom: `${innerHeight - r.top + 6}px`, maxHeight: `${Math.max(140, r.top - 14)}px` })
    else Object.assign(list.style, { bottom: '', top: `${r.bottom + 6}px`, maxHeight: `${Math.max(140, innerHeight - r.bottom - 14)}px` })
  }
  const draw = () => {
    const was = at?.q
    at = find()
    if (!at) return close()
    const all = agents().filter((a) => !a.cloneOf) // agents, not their clones: @theo reaches whichever of them is free
    items = all.map((a, i) => [rank(a, at.q), i, a]).filter(([r, , a]) => r >= 0 && a.on).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([, , a]) => a)
    const off = all.filter((a) => !a.on && rank(a, at.q) >= 0)
    if (!items.length && !off.length) return close()
    if (at.q !== was) active = 0
    active = Math.min(active, Math.max(0, items.length - 1))
    list.innerHTML = `<div class="mn-head"><span>${esc(heading())}</span><span class="mn-keys"><kbd>↑</kbd><kbd>↓</kbd><kbd>⏎</kbd><span>to pick</span></span></div>
      <div class="mn-list">${items.map(row).join('')}${off.length ? `<div class="mn-sep">Off · turn them on to message them</div>${off.map((a) => row(a, -1)).join('')}` : ''}</div>`
    place_()
    list.classList.remove('hidden')
    list.querySelector('.mn-item.on')?.scrollIntoView({ block: 'nearest' })
  }
  const highlight = () => {
    for (const el of list.querySelectorAll('[data-i]')) {
      const on = Number(el.dataset.i) === active
      el.classList.toggle('on', on)
      el.setAttribute('aria-selected', String(on))
    }
    list.querySelector('.mn-item.on')?.scrollIntoView({ block: 'nearest' })
  }
  const pick = (i) => {
    const a = items[i]
    if (!a || !at) return
    const after = field.value.slice(at.end)
    const text = `@${a.name}${/^\s/.test(after) ? '' : ' '}`
    field.value = field.value.slice(0, at.start) + text + after
    const caret = at.start + text.length
    field.focus()
    field.setSelectionRange(caret, caret)
    close()
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }
  field.addEventListener('keydown', (e) => {
    if (!at || e.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step && items.length) (active = (active + step + items.length) % items.length), highlight()
    else if ((e.key === 'Enter' || e.key === 'Tab') && items.length && !e.shiftKey) pick(active)
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopImmediatePropagation() // the field's own Enter (send) and the window's Esc (close) stay out of it
  })
  field.addEventListener('input', draw)
  field.addEventListener('click', draw)
  field.addEventListener('keyup', (e) => ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && draw())
  field.addEventListener('blur', () => setTimeout(() => document.activeElement !== field && close(), 100))
  list.addEventListener('mousedown', (e) => {
    e.preventDefault() // keep the cursor in the field
    const it = e.target.closest('[data-i]')
    if (it) pick(Number(it.dataset.i))
  })
  list.addEventListener('mousemove', (e) => {
    const it = e.target.closest('[data-i]')
    if (it && Number(it.dataset.i) !== active) (active = Number(it.dataset.i)), highlight()
  })
  addEventListener('resize', close)
  return { close, open: () => Boolean(at) }
}

// What counts as an @mention: the hub's rule (addressees in core/hub.js), so the box colors exactly what will be
// delivered. Not one: @words glued to something (a@b.com, @types/node, @milo's), code in backticks, @you/@any/@clique.
const MENTION = /(?<![\w.@/'-])@([\w-]+(?:@[\w-]+)?)(?![\w@/'-]|\.\w)/g
const NOT_NAMES = new Set(['you', 'any', 'clique', 'auto'])
// code spans blanked out, same length, so positions still line up with the text
const proseOf = (text) => String(text).replace(/```[\s\S]*?```/g, (m) => ' '.repeat(m.length)).replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length))
// @iris is the Iris here, or the only Iris on a linked computer (as the hub resolves it)
function mentioned(name, agents) {
  const n = name.toLowerCase()
  const low = (s) => String(s ?? '').toLowerCase() // names are matched whatever their case, as you'd type them
  const exact = agents.find((a) => low(a.name) === n)
  if (exact || n.includes('@')) return exact
  const there = agents.filter((a) => low(a.seed) === n)
  return there.length === 1 ? there[0] : undefined
}

// Mentions in color, right in the message box. A textarea can't color part of its text, so a copy of the text
// sits under it (same font, padding and wrapping) with each @mention painted in its agent's color, and the
// textarea's own letters are transparent (the caret and selection stay). A name nobody on the clique has gets a red
// underline and one that's off an amber one, since the hub would refuse the send; the name still being typed
// stays plain. strict(): whether unknown names matter here (a task's @owner doesn't refuse anything).
function mountInk(field, { agents, strict = () => true }) {
  const ink = document.createElement('div')
  ink.className = 'ink'
  ink.setAttribute('aria-hidden', 'true')
  field.before(ink)
  field.classList.add('inked')
  if (getComputedStyle(field.parentElement).position === 'static') field.parentElement.style.position = 'relative'
  const cs = getComputedStyle(field)
  for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textTransform', 'textIndent', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'wordBreak', 'overflowWrap']) ink.style[k] = cs[k]
  const place = () => {
    Object.assign(ink.style, { left: `${field.offsetLeft}px`, top: `${field.offsetTop}px`, width: `${field.offsetWidth}px`, height: `${field.offsetHeight}px` })
    // a scrollbar in the field narrows its text: narrow the copy the same, so lines break in the same places
    const bar = field.offsetWidth - field.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)
    ink.style.paddingRight = `${parseFloat(cs.paddingRight) + Math.max(0, bar)}px`
    ink.scrollTop = field.scrollTop
  }
  let painted = null
  // quiet: a state push, which only matters when it changes what's painted (the field's size has its own observer)
  const paint = ({ quiet = false } = {}) => {
    const text = field.value
    const caret = document.activeElement === field ? field.selectionEnd : -1
    const clique = agents()
    let html = ''
    let last = 0
    for (const m of proseOf(text).matchAll(MENTION)) {
      if (NOT_NAMES.has(m[1].toLowerCase())) continue
      const end = m.index + m[0].length
      const a = mentioned(m[1], clique)
      const cls = a ? (a.on ? 'ok' : 'off') : end !== caret && strict() && clique.length ? 'unknown' : ''
      if (!cls) continue
      html += `${esc(text.slice(last, m.index))}<span class="mention ${cls}"${a ? ` style="--c:${agentColor(a)}"` : ''}>${esc(text.slice(m.index, end))}</span>`
      last = end
    }
    // a trailing newline only gets its line in the copy if something follows it
    const next = `${html}${esc(text.slice(last))}​`
    if (quiet && next === painted) return
    painted = next
    ink.innerHTML = next
    place()
  }
  field.addEventListener('input', () => paint())
  field.addEventListener('scroll', () => (ink.scrollTop = field.scrollTop), { passive: true })
  for (const ev of ['keyup', 'click', 'focus', 'blur']) field.addEventListener(ev, () => paint())
  // the field moves when something appears above it in its box (a reply preview, thumbnails)
  const moved = new ResizeObserver(place)
  moved.observe(field)
  moved.observe(field.parentElement)
  paint()
  return { paint }
}

// Going from one conversation's message box to another's (mountComposer swapKeys). A draft: { text, images, reply,
// follow }. mine: what the box holds as you leave. there: what you'd left where you're going, if anything.
// Looking elsewhere (the sidebar, a face on a message), yours waits where you wrote it and the one there comes back.
// move: you changed who it's for on the To line, so what you wrote goes there with you, its images too, under
// anything you'd left there. The message it answered stays behind: that's part of the conversation you left.
// everyone: where you're going is everyone's chat (a channel, on Auto or Task). There, the thread you were in decides
// who gets what you send next. A message that moves in is for who the To line says, so it leaves that thread, as
// picking Auto does when you're already there. (In an agent's conversation a waiting quote only quotes: it stays.)
// Returns { box, behind, moved }: what the box holds now, what waits where you were (null: nothing), and whether
// what you wrote came along.
function draftSwap(mine, there, { move = false, everyone = false } = {}) {
  const moved = move && Boolean(mine.text.trim() || mine.images.length)
  const waiting = there?.text?.trim() ? `${there.text.replace(/\s+$/, '')}\n` : ''
  const thread = !(moved && everyone)
  const box = {
    text: moved ? `${waiting}${mine.text}` : there?.text ?? '',
    images: [...(there?.images ?? []), ...(moved ? mine.images : [])],
    reply: (thread && there?.reply) || null,
    follow: (thread && there?.follow) || null,
  }
  const behind = moved ? { text: '', images: [], reply: mine.reply, follow: mine.follow } : mine
  return { box, behind: behind.text.trim() || behind.images.length || behind.reply ? behind : null, moved }
}

// onTarget(target): who it's aimed at changed (an agent's name opens your conversation with it; see isConvo).
// onDictate: the dictation hotkey is about to start, so the box should be on screen.
// onLater(button, draft): the clock beside Send was pressed (ui/schedules.js): what the box holds, to send later or on
// a repeat. draft: { text, images, to, channel, clear() }. Without it there's no clock.
// onSent: a message or a task went through. popups: where the @names list opens, 'above' (as ever) or 'below' the box.
// stops: whether the empty box's send button may be Stop right now (not where the chat it would stop isn't in view).
function mountComposer(el, { vibe, dropZone = el, onSend, onTarget, onDictate, onLater, onSent, popups = 'above', stops = () => true } = {}) {
  el.classList.add('composer')
  // The bar is +, the mic and Send. Who it goes to is said once: the conversation's header, or the box's own words
  // ("Message #general"). What's less common (images, a task, a new conversation, later, someone else) is in +, and a
  // mode that's on shows as a chip you can take off (Task ×, New conversation ×).
  el.innerHTML = `<div class="input">
      <div class="reply-to hidden"></div>
      <div class="thumbs hidden"></div>
      <textarea rows="1"></textarea>
      <div class="input-bar">
        <button class="attach" title="Files, a task, a new conversation, send later… (paste or drop files; a folder, or a file over 20 MB, goes in as its path)" aria-label="More ways to send" aria-haspopup="menu">${ICONS.plus}</button><button class="attach-pick" hidden tabindex="-1"></button>
        <span class="chips to-line" role="group" aria-label="Sending as"></span>
        <span class="grow"></span>
        <button class="mic" aria-label="Dictate"></button>
        <button class="send" disabled title="Send (Enter)" aria-label="Send">${ICONS.up}</button>
      </div>
    </div>
    <div class="hint"></div>
    <div class="rail-tip" aria-hidden="true"></div>`
  const chips = el.querySelector('.chips')
  const ta = el.querySelector('textarea')
  const send = el.querySelector('.send')
  const hint = el.querySelector('.hint')
  const tip = el.querySelector('.rail-tip')
  // Task mode lasts while you're adding tasks, not across launches: Auto again next time.
  let target = vibe ? 'auto' : store.get('clique.target') || 'auto'
  if (target === 'task' || target === 'bug') target = 'auto'
  // New conversation: the task starts with a clean slate instead of joining everything the agent did before.
  let fresh = !vibe && store.get('clique.fresh') === '1'
  let agents = []
  let feed = []
  let channel = null // the channel it says things in: { id, name, members, ws } (the dashboard's); null: #general, as before
  let channels = []
  // Stop: with nothing written and someone at work in the place that's open, the send button stops them instead. The
  // same button in the same spot; with the first character it's Send again.
  let stopping = [] // who it would stop
  let lastSend = 0 // when you last pressed Send
  const drawSend = () => {
    const empty = !ta.value.trim() && !attach?.get().length
    const who = empty && !voice?.busy() && stops() ? stoppableIn(agents, { convo: isConvo(target) ? target : null, channel: channel?.id, channels }) : []
    const mode = who.length ? 'stop' : 'send'
    stopping = who.map((a) => a.name)
    send.disabled = empty && !who.length
    const label = mode === 'stop' ? `Stop ${stopNames(who)}` : 'Send'
    const sig = `${mode}:${label}`
    if (send.dataset.sig === sig) return
    send.dataset.sig = sig
    send.dataset.mode = mode
    send.classList.toggle('stop', mode === 'stop')
    send.innerHTML = mode === 'stop' ? ICONS.stop : ICONS.up
    send.title = mode === 'stop' ? `${label}: end what ${who.length > 1 ? "they're" : "it's"} doing now. ${who.length > 1 ? 'They stay' : 'It stays'} on` : keysIn("Send (Enter)\n⌘Enter: send now. A busy agent gets it in what it's doing, instead of after")
    send.setAttribute('aria-label', label)
  }
  // Replying: to a message in the feed (its Reply button), and then staying in that thread, each message answering
  // the newest one in it. A message sent into a new conversation starts a thread too, so what you send next goes
  // on in that conversation. Esc, ×, or picking someone on the To line leaves it.
  // In an agent's conversation a reply only quotes: it goes to that agent, and what you send next does anyway.
  let reply = null // { to: [names], id, from, text, ids: thread ids it answers, freshConvo }
  let follow = null // just sent: { at, to } until the next state shows the message, which the thread then answers
  const replyBox = el.querySelector('.reply-to')
  const quoteOf = (e) => (e.ticket !== undefined ? `#${String(e.ticket).split('@')[0]} ${e.title ?? ''}` : snippet(e.text))
  const short = (n) => String(n).split('@')[0]
  const listed = (names) => (names.length > 2 ? `${names.slice(0, -1).map(short).join(', ')} and ${short(names.at(-1))}` : names.map(short).join(' and '))
  const nameOf = (n) => short(n).replace(/\.(\d+)$/, ' $1') // a clone, Theo.2: "Theo 2"
  const replyTo = (e) => {
    if (!e || !['reply', 'handoff', 'note', 'msg', 'task'].includes(e.kind) || e.ticket !== undefined && e.from !== 'you') return
    const to = e.from === 'you' ? [...(e.cc ?? [e.to])] : [e.from]
    // One agent's message, or yours to one agent: answer it in your conversation with that agent, so the thread
    // and everything after it stay with the one you're talking to. One of yours to several stays in everyone's.
    if (!isConvo(target) && to.length === 1) setTarget(to[0], { carry: true })
    reply = { to, id: e.id, from: e.from, text: quoteOf(e) }
    follow = null
    draw()
    ta.focus()
  }
  const stopReply = () => {
    if (!reply && !follow) return false
    reply = null
    follow = null
    draw()
    return true
  }
  // the thread moves on: what you just sent, then the newest answer to it
  const advance = () => {
    if (follow) {
      const mine = feed.findLast((e) => e.from === 'you' && e.kind === 'msg' && e.ts >= follow.at - 1500 && (!follow.to || (e.cc ?? [e.to]).some((n) => follow.to.includes(n))))
      if (mine) {
        reply = { to: [...(mine.cc ?? [mine.to])], id: mine.id, from: 'you', text: quoteOf(mine), freshConvo: Boolean(mine.fresh) || Boolean(reply?.freshConvo && follow.to) }
        follow = null
      } else if (Date.now() - follow.at > 20000) follow = null
    }
    if (!reply || isConvo(target)) return
    const copies = (e) => (e.sendId ? feed.filter((x) => x.sendId === e.sendId).map((x) => x.id) : [e.id])
    for (let ids = copies(reply), next; (next = feed.findLast((e) => ids.includes(e.re) && ['reply', 'handoff', 'msg'].includes(e.kind) && e.id !== reply.id)); ids = copies(next)) {
      reply = { ...reply, id: next.id, from: next.from, text: quoteOf(next) }
    }
  }
  const drawReply = () => {
    replyBox.classList.toggle('hidden', !reply)
    if (!reply) return
    const color = reply.from === 'you' ? 'var(--accent)' : agentColor(agents.find((a) => a.name === reply.from) ?? { name: reply.from })
    const others = reply.to.filter((n) => n !== reply.from)
    // in a conversation: what it answers, and (quoting someone else) who it still goes to
    const head = isConvo(target)
      ? reply.from === 'you' ? 'Following up on your message'
        : familyOf(reply.from) === familyOf(target) ? `Replying to ${esc(nameOf(reply.from))}`
        : `Quoting ${esc(nameOf(reply.from))}<span> · it goes to ${esc(nameOf(target))}</span>`
      : reply.from === 'you'
        ? `Continuing ${reply.freshConvo ? 'the new conversation ' : ''}with ${esc(listed(reply.to))}`
        : `Replying to ${esc(short(reply.from))}${others.length ? `<span> · also to ${esc(listed(others))}</span>` : ''}`
    replyBox.style.setProperty('--qc', color)
    morph(replyBox, `<span class="rt-icon">${ICONS.reply}</span><span class="rt-text"><b>${head}</b><span class="rt-quote">${reply.from === 'you' ? 'You: ' : ''}${esc(reply.text)}</span></span><button class="rt-close" data-stop-reply title="Stop replying (Esc)" aria-label="Stop replying">${ICONS.close}</button>`)
  }
  replyBox.addEventListener('click', (e) => e.target.closest('[data-stop-reply]') && (stopReply(), ta.focus()))
  const attach = mountAttach({
    zone: dropZone,
    field: ta,
    tray: el.querySelector('.thumbs'),
    button: el.querySelector('.attach-pick'), // (+ opens its menu; Attach files there opens the file picker)
    onChange: () => autosize(),
    onPaths: (paths, why) => {
      const put = insertAt(ta.value, ta.selectionStart, ta.selectionEnd, pathRefs(paths))
      ta.value = put.value
      ta.focus()
      ta.setSelectionRange(put.caret, put.caret)
      ta.dispatchEvent(new Event('input')) // sized, inked and checked for task mode like typing
      if (why) say(why) // a file that went in as its path, not attached: why (after the input event, which clears the line)
    },
    onError: (msg) => say(msg, true),
  })

  // `task: …`, `bug: …` or `feature: …` (or /task…) adds to the Tasks board whatever chip is picked.
  const TACV_PREFIX = /^\s*(?:(task|bug|feature):|\/(task|bug|feature)\b)\s*/i
  const kindIn = (text) => {
    if (vibe) return null
    const m = String(text).match(TACV_PREFIX)
    return m ? (m[1] ?? m[2]).toLowerCase() : target === 'task' ? 'task' : null
  }
  // + > Send to someone else: Auto (or Q), Task, and everyone who's on
  const pickTo = (at) => {
    const sys = systemAgentOf(agents)
    const on = agents.filter((a) => a.on && (!a.cloneOf || a.name === target) && !a.system)
    popMenu(at, [
      sys ? { label: displayName(sys), icon: avatarHTML(sys, { size: 18, mood: 'still' }), act: 'auto', hint: 'runs the clique' } : { label: 'Auto', icon: ICONS.sparkles, act: 'auto', hint: 'picks by area' },
      { label: 'Task', icon: ICONS.task, act: 'task', hint: 'adds to the board' },
      ...(on.length ? ['-', { head: 'Send to' }] : []),
      ...on.map((a) => ({ label: displayName(a), icon: avatarHTML(a, { size: 18, mood: 'still' }), act: a.name, hint: `${statusText(a)}${a.unread ? ` · ${plural(a.unread, 'new reply', 'new replies')}` : ''}` })),
    ], (to) => {
      if (draftKey(to) === draftKey(target)) stopReply()
      setTarget(to, { move: true }) // the message you're writing is for them now: it goes to their conversation with you
      ta.focus()
    })
  }
  let told // the target onTarget last heard about
  const draw = () => {
    // a clone you were talking to has gone: its original, who it was a copy of. One that's off keeps its
    // conversation, to read; it takes messages again once it's back on.
    // One that moved to another computer goes by name@computer now: the same conversation, if there's just one.
    const known = (n) => agents.some((a) => a.name === n)
    const moved = (n) => {
      const base = familyOf(n).split('@')[0]
      const same = agents.filter((a) => !a.cloneOf && a.name.split('@')[0] === base)
      return same.length === 1 ? same[0].name : null
    }
    if (isConvo(target) && agents.length && !known(target)) {
      const next = known(familyOf(target)) ? familyOf(target) : (moved(target) ?? 'auto')
      if (draftKey(next) !== draftKey(target)) swapDraft(next) // renamed or removed: what you were writing to it stays its
      target = next
    }
    const off = isConvo(target) && agents.find((a) => a.name === target)?.on === false
    const task = Boolean(kindIn(ta.value))
    // only a mode that's on: Task ×, New conversation × (click to take it off)
    const changed = morph(chips, [
      target === 'task' ? `<button class="chip token on" data-to="task" title="Adding tasks to the board, @name assigns one. Click to send messages again" aria-label="Stop adding tasks">${ICONS.task}<span>Task</span>${ICONS.close}</button>` : '',
      fresh && !task ? `<button class="chip token on" data-fresh-off title="It starts a new conversation, with a clean slate. Click to keep the one it's in" aria-label="Don't start a new conversation">${ICONS.fresh}<span>New conversation</span>${ICONS.close}</button>` : '',
    ].filter(Boolean))
    if (changed) fitRail() // the same chips at the same width fit the same way
    el.classList.toggle('task-mode', task)
    drawReply()
    const who = nameOf(target)
    ta.placeholder = vibe ? vibe.placeholder(ta.value) : task ? (isConvo(target) ? `Add a task for ${short(familyOf(target))}… @name gives it to someone else` : 'Add a task… @name assigns it')
      : off ? `${who} is off. Turn it on to message it`
      : reply ? `Reply to ${isConvo(target) ? who : listed(reply.to)}…`
      : target === 'auto' && systemAgentOf(agents) ? (fresh ? `New conversation with ${displayName(systemAgentOf(agents))}…` : channel ? `Message #${channel.name}` : 'Message the clique')
      : target === 'auto' ? (fresh ? 'New conversation…' : channel ? `Message #${channel.name}` : 'Message the clique')
      : fresh ? `New conversation with ${who}…` : `Message ${who}…`
    drawSend()
    if (target !== told) onTarget?.((told = target))
  }
  // Names while they fit on the line, faces only once they don't (the same for every chip, so picking one never
  // moves the others), then Auto and Task as icons; past that the line scrolls, with a fade where it continues.
  const railEnd = () => chips.classList.toggle('at-end', chips.scrollLeft + chips.clientWidth >= chips.scrollWidth - 2)
  const fitRail = () => {
    if (!chips.clientWidth) return
    const over = () => chips.scrollWidth > chips.clientWidth + 1
    chips.classList.remove('compact', 'tight')
    if (over()) chips.classList.add('compact')
    if (over()) chips.classList.add('tight')
    chips.classList.toggle('overflow', over())
    railEnd()
  }
  const autosize = () => {
    if (vibe) ta.placeholder = vibe.placeholder(ta.value)
    ta.style.height = 'auto'
    ta.style.height = `${ta.scrollHeight}px`
    ta.style.overflowY = ta.scrollHeight > 160 ? 'auto' : 'hidden'
    drawSend()
    ink?.paint() // dictation and sending change the text without an input event
  }
  const say = (text, error = false) => {
    hint.textContent = text
    hint.className = `hint ${error ? 'error' : ''}`
    clearTimeout(say.timer)
    // A rejected send (e.g. an @name that isn't a teammate) stays up until the draft is edited.
    if (!error) say.timer = setTimeout(() => (hint.textContent = ''), 4000)
  }
  // Each conversation keeps its own draft: what you typed, its images, and what you were replying to. Going to
  // another one puts yours aside and brings back the one you left there. (Auto and Task are both everyone's.)
  // carry: you pressed Reply on its message, so what you're typing comes along, unless it has a draft of its own.
  // move: you changed who it's for on the To line (the picker, the Task switch), so the message goes where it's going:
  // what you wrote and its images are in the box there, under anything you'd left there (draftSwap). Not one that's
  // on its way already (sent, or being filed as a task, and not back yet): that one stays where it was sent from, as
  // when you look elsewhere, or it would still be in the box once it has gone.
  // Each channel keeps its own too, in its workspace.
  const drafts = new Map() // 'all', 'workspace#channel' or an agent's name -> { text, images, reply, follow }
  const draftKey = (t) => (isConvo(t) ? t : channel ? `${channel.ws ?? ''}#${channel.id}` : 'all')
  let going = 0 // messages on their way (see submit)
  const swapDraft = (next, how) => swapKeys(draftKey(target), draftKey(next), { ...how, everyone: !isConvo(next) })
  const swapKeys = (mineKey, nextKey, { carry = false, move = false, everyone = false } = {}) => {
    if (voice?.busy()) return // dictating: the words keep coming into the box
    const mine = { text: ta.value, images: attach.get(), reply, follow }
    const there = drafts.get(nextKey)
    drafts.delete(nextKey)
    if (carry && !there) return void ((reply = null), (follow = null))
    const { box, behind, moved } = draftSwap(mine, there, { move: move && !going, everyone })
    if (behind) drafts.set(mineKey, behind)
    ta.value = box.text // (the same text keeps the cursor where it was)
    attach.set(box.images)
    reply = box.reply
    follow = box.follow
    if (hint.classList.contains('error')) say('') // that was about the message where it was
    autosize()
    if (moved && box.text !== mine.text) ta.scrollTop = ta.scrollHeight // under a draft that waited: its end, where the cursor is
  }
  const setTarget = (name, how) => {
    if (draftKey(name) !== draftKey(target)) swapDraft(name, how)
    target = name
    // Task is a mode of everyone's chat: next time it opens on everyone's
    store.set('clique.target', name === 'task' ? 'auto' : name)
    draw()
  }
  // now: sent with ⌘Enter. An agent that's busy gets it typed into the turn it's in, instead of after it (core/hub.js sendNow).
  const submit = async ({ now = false } = {}) => {
    if (voice?.busy()) return voice.stop({ send: true }) // sends once the last words are in
    const text = ta.value.trim()
    const images = attach.get()
    if (!text && !images.length) return
    onSend?.()
    // The chip stays a recipient; the hub adds any @mentions to it.
    const to = target === 'auto' ? undefined : target
    const sentAt = Date.now()
    const sentFrom = draftKey(target) // you may be in another conversation by the time it's sent
    going += 1 // (until it's back: the To line doesn't take a message along that has gone already)
    try {
      const kind = kindIn(text)
      const talking = isConvo(target)
      if (vibe) {
        await vibe.send(text, images)
        if (draftKey(target) === sentFrom && ta.value.trim() !== text) return
      } else if (kind) {
        // in a conversation, a task is for that agent unless it @names someone else
        const { owner, text: what } = ownerIn(text.replace(TACV_PREFIX, ''), agents.filter((a) => !a.cloneOf))
        const forWhom = owner ?? (talking ? familyOf(target) : null)
        say((await clique.call('task', 'file', null, { text: what, images, kind, ...(forWhom && { owner: forWhom }) })).trim())
      }
      else {
        say((await clique.call('send', reply && !talking ? reply.to.join(',') : to, text, images, { fresh, ...(reply && { re: reply.id }), ...(!talking && channel && { channel: channel.id }), ...(now && !fresh && { now: true }) })).trim().split('\n').join(' · '))
        // New conversation is for one message: what you send next goes on in that conversation, as a reply. In an
        // agent's conversation it does anyway, so the quote just goes.
        if (draftKey(target) !== sentFrom) drafts.delete(sentFrom)
        else if (talking) reply = null
        else if (fresh || reply) follow = { at: sentAt, to: reply?.to ?? (to ? [to] : null) }
        if (fresh) (fresh = false), store.set('clique.fresh', '0')
        draw()
      }
      if (draftKey(target) !== sentFrom) return void (drafts.delete(sentFrom), onSent?.())
      ta.value = ''
      attach.set([])
      autosize()
      onSent?.()
    } catch (e) {
      say(errorLine(e), true)
    } finally {
      going -= 1
    }
  }

  chips.addEventListener('click', (e) => {
    if (e.target.closest('[data-fresh-off]')) return void (setFresh(false), ta.focus())
    const menu = e.target.closest('[data-pick-to]')
    if (menu) return (tip.classList.remove('on'), pickTo(menu))
    const picked = e.target.closest('[data-to]')
    if (!picked) return
    // the agent (or Task) you're on, clicked again, lets go of it: back to Auto, everyone's messages
    if (picked.dataset.to === target && target !== 'auto') setTarget('auto')
    else {
      // the one you're in leaves the thread; another conversation keeps it for when you're back
      if (draftKey(picked.dataset.to) === draftKey(target)) stopReply()
      setTarget(picked.dataset.to, { move: true }) // Task, from an agent's conversation: what you wrote there is the task
    }
    tip.classList.remove('on')
    ta.focus()
  })
  new ResizeObserver(fitRail).observe(chips)
  chips.addEventListener('scroll', () => (railEnd(), tip.classList.remove('on')), { passive: true })
  chips.addEventListener('wheel', (e) => {
    if (!chips.classList.contains('overflow') || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
    chips.scrollLeft += e.deltaY
    e.preventDefault()
  }, { passive: false })
  chips.addEventListener('pointerover', (e) => {
    const c = e.target.closest('[data-tip]')
    if (!c) return
    tip.innerHTML = `${esc(c.dataset.tip)}<small>${esc(c.dataset.sub)}</small>`
    const r = c.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    const half = tip.offsetWidth / 2
    tip.style.left = `${Math.min(Math.max(r.left - box.left + r.width / 2, half + 6), box.width - half - 6)}px`
    tip.style.top = `${r.top - box.top - 5}px`
    tip.classList.add('on')
  })
  chips.addEventListener('pointerleave', () => tip.classList.remove('on'))
  // the whole box is the text field: a click on its empty parts puts the cursor in
  el.querySelector('.input').addEventListener('mousedown', (e) => {
    if (e.target.closest('button, textarea, .thumbs')) return
    e.preventDefault()
    ta.focus()
  })
  ta.addEventListener('input', () => {
    autosize()
    if (hint.classList.contains('error')) say('')
    if (el.classList.contains('task-mode') !== Boolean(kindIn(ta.value))) draw()
  })
  const setFresh = (on) => {
    fresh = on
    store.set('clique.fresh', fresh ? '1' : '0')
    draw()
  }
  // +: the ways to send that aren't every message's
  const plus = el.querySelector('.attach')
  if (vibe) {
    plus.title = 'Attach files'
    plus.setAttribute('aria-label', plus.title)
    plus.removeAttribute('aria-haspopup')
    plus.addEventListener('click', () => el.querySelector('.attach-pick').click())
  } else plus.addEventListener('click', () => popMenu(plus, [
    { label: 'Attach files', icon: ICONS.import, act: 'images', hint: 'or paste or drop them' },
    { label: 'Add a task', icon: ICONS.task, act: 'task', on: target === 'task', hint: 'to the Tasks board' },
    ...(target === 'task' ? [] : [{ label: 'New conversation', icon: ICONS.fresh, act: 'fresh', on: fresh, hint: 'a clean slate' }]),
    ...(onLater ? [{ label: 'Send later', icon: ICONS.clock, act: 'later', hint: 'or on a repeat' }] : []),
    '-',
    { label: 'Send to someone else', icon: ICONS.arrow, act: 'to' },
  ], (act) => {
    if (act === 'images') return el.querySelector('.attach-pick').click()
    if (act === 'task') return (setTarget(target === 'task' ? 'auto' : 'task', { move: true }), ta.focus())
    if (act === 'fresh') return (setFresh(!fresh), ta.focus())
    if (act === 'later') return sendLater(plus)
    if (act === 'to') return pickTo(plus)
  }))
  // mentions in their agent's color as you type
  const ink = mountInk(ta, { agents: () => agents, strict: () => !el.classList.contains('task-mode') })
  // @name opens the clique list; in task mode a mention assigns the task
  const mentions = mountMentions(ta, { agents: () => agents, box: el.querySelector('.input'), place: popups, heading: () => vibe ? 'Start with @name to message someone' : (el.classList.contains('task-mode') ? 'Assign to' : 'Mention: they get it too') })
  // The box is as tall as its text at the width it has now. A conversation that opens with a terminal beside it is
  // narrower than the channel, so a message that came along from there (or waited here) wraps onto more lines.
  // (On the next frame: resizing the field from here would call its other watchers again within this one.)
  // Hidden (another place is open, the floating chat is closed), it has no width and nothing to fit to: a draft that
  // came back meanwhile is fitted once it's on screen again, whatever width that is.
  let fitted = 0
  new ResizeObserver(() => {
    const w = ta.clientWidth
    if (w === fitted) return
    fitted = w
    if (w) requestAnimationFrame(autosize)
  }).observe(ta)
  ta.addEventListener('keydown', (e) => {
    if (voice?.key(e)) return
    if (e.key === 'Escape' && !e.isComposing && stopReply()) return void (e.preventDefault(), e.stopPropagation())
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      submit({ now: commandKey(e) })
    }
  })
  send.addEventListener('click', () => {
    // (dictating: it sends what you said, whatever it showed when you started)
    if (send.dataset.mode !== 'stop' || voice?.busy()) return void ((lastSend = Date.now()), submit())
    // (it turned into Stop under the pointer as your message went: the second click of a double click isn't a stop)
    if (Date.now() - lastSend < 600) return
    stopNow(stopping, { channel: isConvo(target) ? undefined : channel?.id })
  })
  // Send later: what the box holds now, who it's for and the channel it's said in, as Send would send it (a reply's
  // thread and New conversation don't carry over: a scheduled message starts on its own).
  const sendLater = (anchor) => {
    const talking = isConvo(target)
    const from = draftKey(target)
    const held = { text: ta.value.trim(), images: attach.get() }
    onLater(anchor, {
      ...held,
      to: reply && !talking ? reply.to.join(',') : target === 'auto' || target === 'task' ? '' : target,
      channel: !talking && channel ? channel.id : null,
      // scheduled: the box is empty again. If you've moved on to another conversation, it's that draft that goes, and
      // the box too when the message came along with you (the To line)
      clear: () => {
        if (draftKey(target) !== from) {
          drafts.delete(from)
          if (ta.value.trim() !== held.text || attach.get().join('\n') !== held.images.join('\n')) return
        }
        ta.value = ''
        attach.set([])
        autosize()
        say('')
      },
    })
  }
  // Dictation (ui/voice.js): the mic button fills in the message as you talk.
  const voice = typeof mountVoice === 'function' && clique.onVoice ? mountVoice({ composer: el, textarea: ta, button: el.querySelector('.mic'), changed: autosize, submit, reveal: onDictate }) : null
  if (!voice) el.querySelector('.mic').remove()
  draw()

  return {
    render(state) {
      agents = state.agents
      feed = state.feed ?? []
      channels = state.channels ?? []
      advance()
      draw()
      ink.paint({ quiet: true }) // someone switched on, off, or joined
    },
    setTarget,
    target: () => target,
    // The channel it says things in. What you were writing in the last one stays there for when you're back.
    setChannel(c) {
      const before = draftKey(target)
      channel = c
      if (draftKey(target) !== before) {
        if (vibe && voice?.busy()) voice.cancel()
        swapKeys(before, draftKey(target))
      }
      draw()
    },
    // an agent renamed: the draft you put aside for it goes with it
    moveDraft(from, to) {
      if (!drafts.has(from) || drafts.has(to)) return
      drafts.set(to, drafts.get(from))
      drafts.delete(from)
    },
    replyTo,
    stopReply,
    focus: () => ta.focus(),
    // something to send, written for you (a first message to pick) into an empty box: yours to change, or to send as it is
    setText(text) {
      if (ta.value.trim()) return ta.focus() // (not over what you've started writing)
      ta.value = text
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      ta.focus()
      ta.setSelectionRange(text.length, text.length)
    },
    // true when it stopped a dictation (so Esc can stop that first, and close things on the next press)
    stopVoice: () => Boolean(voice?.busy() && (voice.stop(), true)),
    dictating: () => Boolean(voice?.busy()),
  }
}

// ---- notes at the bottom of the window, and what went wrong --------------------------------------------------------

// A note for something that happened out of view, or didn't work: it fades after a few seconds (later while the pointer
// is on it). detail: the technical text behind it, for its Copy details button.
function notify(text, { warn = false, detail = '' } = {}) {
  let el = document.querySelector('.toast')
  if (!el) {
    el = Object.assign(document.createElement('div'), { className: 'toast' })
    el.setAttribute('role', 'status')
    el.setAttribute('aria-live', 'polite')
    document.body.append(el)
  }
  const fade = (ms) => {
    clearTimeout(el.timer)
    el.timer = setTimeout(() => el.classList.remove('show'), ms)
  }
  if (!el.wired) {
    el.wired = true
    // the pointer on Copy details holds the note (only the button takes the pointer)
    el.addEventListener('pointerover', (e) => e.target.closest('[data-toast-copy]') && clearTimeout(el.timer))
    el.addEventListener('pointerout', (e) => e.target.closest('[data-toast-copy]') && el.classList.contains('show') && fade(2500))
    el.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-toast-copy]')
      if (!btn) return
      await clique.call('copy', el.detail).catch(() => {})
      btn.textContent = 'Copied'
    })
  }
  el.detail = detail
  el.innerHTML = `<span>${esc(text)}</span>${detail ? '<button type="button" data-toast-copy>Copy details</button>' : ''}`
  el.className = `toast show ${warn ? 'warn' : ''} ${detail ? 'has-detail' : ''}`
  fade(detail ? 9000 : warn ? 7000 : 4200)
}

// What an error from main.js says, as a sentence for the screen, or '' when it's for a bug report. The ones CLIque throws
// on purpose say why ("Workstation is unreachable right now", "\"iris\" already exists"); a crash or a file system error
// (ENOENT, "Cannot read properties of undefined", an unknown action) doesn't mean anything to you. Node's error codes
// are named one by one: a computer called EMILY-PC is unreachable for a reason you can read. So are the network's own
// words ("fetch failed", "socket hang up") and bare addresses, which say nothing you can act on.
const ERROR_CODES = 'ENOENT|EACCES|EPERM|EEXIST|EISDIR|ENOTDIR|ENOTEMPTY|EBUSY|EMFILE|ENFILE|ENOSPC|EROFS|EINVAL|EAGAIN|EPIPE|EPROTO|EADDRINUSE|EADDRNOTAVAIL|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|ERR_[A-Z_]+'
const TECHNICAL = new RegExp(String.raw`\b(?:${ERROR_CODES}|[A-Z][a-zA-Z]*Error|errno|syscall)\b|Cannot (?:read|set) propert|is not (?:a function|defined|iterable)|Unexpected (?:token|end)|unknown \w* ?action|\bundefined\b|\bnull\b|^\s*at \S|fetch failed|socket hang up|\b\d{1,3}(?:\.\d{1,3}){3}\b`)
function errorReason(err) {
  const text = String(err?.message ?? err ?? '').replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '').trim()
  if (!text || TECHNICAL.test(text)) return ''
  const plain = text.replace(/\s*\((?:try: )?clique \w[^)]*\)/g, '') // the CLI's hints, for agents
  return `${plain.charAt(0).toUpperCase()}${plain.slice(1)}${/[.!?]$/.test(plain) ? '' : '.'}`
}
// Something you asked for didn't work: what (e.g. "Couldn't park Website"), then why, or what to do when the reason is a
// technical one. The error itself is behind Copy details, and in CLIque's log (main.js) when it's technical.
function oops(what, err, todo = 'Try again in a moment.') {
  const raw = String(err?.message ?? err ?? '')
  const why = errorReason(err)
  if (!why && raw) clique.call('log', `${what}: ${raw}`).catch(() => {})
  notify(`${what}. ${why || todo}`, { warn: true, detail: raw })
}
// The same for a line shown in place, under what didn't work (a sheet's error line): the reason, or else what to do.
function errorLine(err, todo = 'Something went wrong. Try again in a moment.') {
  const why = errorReason(err)
  if (!why) clique.call('log', String(err?.message ?? err ?? '')).catch(() => {})
  return why || todo
}

// Send now, beside "queued" on a message of yours (queuedTag), wherever the chat shows it: the dashboard, an agent's
// conversation, a thread, the floating chat. Two ways not to wait for a busy agent (core/hub.js sendNow): into what it's
// doing, where it reads the message at its next step, or stop that and send. A new conversation or a task only has the
// second: it has no part in the turn the agent is in.
document.addEventListener('click', (e) => {
  const btn = e.target.closest?.('[data-send-now]')
  if (!btn) return
  const ids = btn.dataset.sendNow.split(' ').filter(Boolean)
  const many = 'many' in btn.dataset
  popMenu(btn, [
    { head: `${btn.dataset.who || 'It'} ${many ? 'are' : 'is'} busy` },
    ...('join' in btn.dataset ? [{ label: 'Send now', icon: ICONS.up, act: 'join', hint: many ? 'read at their next step' : 'read at its next step' }] : []),
    { label: 'Stop and send', icon: ICONS.stop, act: 'stop', hint: many ? "ends what they're doing" : "ends what it's doing" },
  ], (act) => Promise.all(ids.map((id) => clique.call('sendNow', id, { stop: act === 'stop' }))).catch((err) => {
    // (a linked computer on an older CLIque has no Send now: say that, not the name of the call it doesn't know)
    const old = /isn't available over CLIque Link/.test(String(err?.message ?? err))
    oops("Couldn't send it now", old ? new Error(`${btn.dataset.who || 'It'} runs on a computer with an older CLIque. Update CLIque there, or type the message in its terminal`) : err, 'It may have gone in already.')
  }))
})

// Agent rows appear on several views; these listeners handle their mode chips and on/off switch.
// A chip flips right away and the next state push confirms it.
document.addEventListener('click', (e) => {
  const chip = e.target.closest?.('.mode[data-yolo], .mode[data-fast]')
  if (!chip) return
  const on = chip.getAttribute('aria-pressed') !== 'true'
  const [name, mode] = chip.dataset.yolo ? [chip.dataset.yolo, 'yolo'] : [chip.dataset.fast, 'fast']
  chip.setAttribute('aria-pressed', String(on))
  flips.set(`${name}:${mode}`, { on, at: Date.now() })
  clique.call('update', name, mode === 'yolo' ? { yolo: on } : { tier: on ? 'fast' : 'default' }).catch((err) => {
    flips.delete(`${name}:${mode}`)
    chip.setAttribute('aria-pressed', String(!on))
    oops(`Couldn't change ${name.split('@')[0]}`, err)
  })
})
document.addEventListener('change', (e) => {
  const { power } = e.target.dataset ?? {}
  if (!power) return
  if (!e.target.checked && 'busy' in e.target.dataset && !confirm(`${power} is in the middle of something. Turn it off anyway?`)) {
    e.target.checked = true
    return
  }
  clique.call('update', power, { off: !e.target.checked })
})

// Theme button: Auto (follow the system's) → Light → Dark. Saved in config.json, applied to every window.
const THEMES = { system: ['auto', `Theme: follows ${ON_WINDOWS ? 'Windows' : 'macOS'}`], light: ['sun', 'Theme: light'], dark: ['moon', 'Theme: dark'] }
const NEXT_THEME = { system: 'light', light: 'dark', dark: 'system' }
function themeButton(btn) {
  let theme = 'system'
  let drawn = false
  btn.addEventListener('click', () => clique.call('theme', NEXT_THEME[theme]).catch((err) => oops('Couldn’t change the theme', err)))
  return (next) => {
    if (drawn && (next ?? 'system') === theme) return // every state push asks; redrawn only when it changes
    drawn = true
    theme = next ?? 'system'
    const [icon, label] = THEMES[theme]
    btn.innerHTML = ICONS[icon]
    btn.title = `${label} (click for ${NEXT_THEME[theme] === 'system' ? 'auto' : NEXT_THEME[theme]})`
  }
}

// This app's own rows for a settings menu (the dashboard's ⋯, the popover's gear), from state.app: Open at login where
// CLIque can (an installed one), and updates: Check for updates…, or Restart to update once one is here. appPick does
// what was picked.
function appItems(state) {
  const app = state.app
  if (!app) return []
  const u = app.update
  const update = !u ? []
    : u.phase === 'ready' && u.next ? [{ label: 'Restart to update', icon: ICONS.up, act: 'app:restart', hint: u.next.version }]
      : u.phase === 'restarting' ? [] // (the note says so; no greyed-out row)
        : [{ label: 'Check for updates…', icon: ICONS.up, act: 'app:check', hint: u.phase === 'downloading' && u.next ? `getting ${u.next.version}` : app.version }]
  const login = app.login ? [{ label: 'Open at login', icon: ICONS.power, act: 'app:login', hint: app.login.on ? 'On' : 'Off' }] : []
  return login.length || update.length ? ['-', ...login, ...update] : []
}
// Experiments, for the popover's gear menu and the dashboard's settings, from state.app.chat: the floating chat following
// the mouse (a buddy by the pointer that opens where it is, core/follow.js) instead of the pill you put somewhere, and the
// minimised dock (the pill shrunk to the mark and a beat that moves while agents work, ui/overlay.html .mini).
// experiments(state) says which there are to offer; experimentItems are the menu's rows, ticked in its icon column;
// experimentPick does what was picked, and says which keys reach the chat once it follows the pointer.
function experiments(state) {
  const chat = state.app?.chat
  if (!chat?.at) return null
  const keys = chat.keys ?? {}
  const mouse = chat.at === 'mouse'
  // (both shortcuts taken by another app: under the mouse there'd be no way in, so it isn't offered)
  return { mouse: mouse || Boolean(keys.chat || keys.message) ? mouse : null, mini: Boolean(chat.mini), miniApplies: !mouse }
}
function experimentItems(state) {
  const x = experiments(state)
  if (!x) return []
  const tick = (on) => (on ? ICONS.check : undefined)
  return ['-', { head: 'Experiments' },
    ...(x.mouse === null ? [] : [{ label: 'Follow the mouse', act: 'exp:mouse', icon: tick(x.mouse) }]),
    { label: 'Minimised dock', act: 'exp:mini', icon: tick(x.mini && x.miniApplies), disabled: !x.miniApplies, hint: x.miniApplies ? '' : 'not while following' }]
}
function experimentPick(act, state, on = null) {
  if (!act.startsWith('exp:')) return
  const x = experiments(state)
  if (!x) return
  if (act === 'exp:mouse') {
    const mouse = on ?? !x.mouse
    if (mouse === x.mouse) return
    const k = state.app?.chat?.keys ?? {}
    const keysSay = [k.message && `${k.message} to talk or type a message`, k.chat && `${k.chat} for the chat`].filter(Boolean).join(', ')
    clique.call('chatAt', mouse ? 'mouse' : 'sticky').then(() => mouse && notify(`Your clique follows the pointer now${keysSay ? `: ${keysSay}` : ''}.`), (err) => oops('Couldn’t change that', err))
  }
  if (act === 'exp:mini') clique.call('pillMini', on ?? !x.mini).catch((err) => oops('Couldn’t change that', err))
}
function appPick(act, state) {
  if (act === 'app:login') clique.call('openAtLogin', !state.app.login.on).catch((err) => oops('Couldn’t change that', err))
  if (act === 'app:check') clique.call('appUpdate', 'check').catch((err) => oops('Couldn’t check for updates', err))
  if (act === 'app:restart') clique.call('appUpdate', 'restart', null).catch((err) => oops('Couldn’t restart', err))
}

// ---- notifications: when CLIque may interrupt you (core/notify.js; state.notify) -----------------------------------

// A time as this computer writes it ("8:00", "8:00 AM"), with the day when it isn't today ("Tue 8:00").
function notifyTime(ms, now = Date.now()) {
  const d = new Date(ms)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
}
// 'HH:MM' the same way
const notifyClock = (hhmm) => new Date(2026, 0, 1, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3))).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
// What's being kept meanwhile, for a tooltip: "3 are held: you get one summary at 8:00."
function notifyHeld(n) {
  if (!n?.quiet) return ''
  const then = n.until == null ? 'when you turn them back on' : `at ${notifyTime(n.until)}`
  return n.held ? `${n.held} ${n.held === 1 ? 'is' : 'are'} held: you get one summary ${then}.` : `Anything that comes up is held, and you get one summary ${then}.`
}
// Pause notifications, from the menu bar's popover and the dashboard's Notifications sheet: for an hour, until tomorrow
// morning, until you turn them back on. Paused: turn them back on, or pick another length.
function pauseMenu(at, n, { schedule = null } = {}) {
  const until = n?.why === 'pause' ? n.pause?.until : undefined
  const set = (pause) => clique.call('notifications', { pause }).catch((err) => oops('Couldn’t change notifications', err))
  return popMenu(at, [
    ...(n?.why === 'pause' ? [{ label: 'Turn notifications back on', icon: ICONS.bell, act: 'off' }, '-'] : []),
    { head: 'Pause notifications' },
    { label: 'For 1 hour', icon: ICONS.bellZ, act: 'hour' },
    { label: 'Until tomorrow morning', icon: ICONS.bellZ, act: 'morning', hint: n?.morning ? notifyTime(n.morning) : '', on: until != null && until === n?.morning },
    { label: 'Until I turn them back on', icon: ICONS.bellZ, act: 'manual', on: until === null },
    ...(schedule ? ['-', { label: 'Schedule…', icon: ICONS.clock, act: 'schedule' }] : []),
  ], (act) => (act === 'schedule' ? schedule() : set(act)))
}

// A small pop-up menu (right-click on an agent, the More button): items are { label, icon, act, danger, hint,
// disabled } or '-' for a line. Picks call onPick(act). Closes on a pick, Esc, a click elsewhere or a scroll.
let openMenu = null

// Remember on a message: what to keep of it, in the workspace's memory (core/memory.js). A memory is one fact, so the
// box starts with the message's words up to that length, cut where a sentence ends, to say in fewer if need be. Enter
// keeps it, Esc or a press outside lets it go. It closes any menu, and a menu closes it.
const REMEMBER_MAX = 300 // (core/memory.js ITEM_MAX)
function rememberStart(text) {
  // (only Markdown's own marks go: code blocks, a heading's or a quote's mark at a line's start, bold, backticks. A word
  // like NODE_ENV, C# or a > b stays as written)
  const words = String(text ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/^[ \t]{0,3}(?:#{1,6}|>)[ \t]+/gm, '').replace(/\*\*|__(?=\S)|(?<=\S)__/g, '').replace(/`([^`\n]*)`/g, '$1').replace(/\s+/g, ' ').trim()
  if (words.length <= REMEMBER_MAX) return words
  const head = words.slice(0, REMEMBER_MAX)
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '))
  return end > 40 ? head.slice(0, end + 1) : head.slice(0, head.lastIndexOf(' ') > 40 ? head.lastIndexOf(' ') : REMEMBER_MAX)
}
function rememberBox(at, e) {
  if (!e?.text) return
  openMenu?.close()
  const el = document.createElement('div')
  el.className = 'remember-box' // (a menu's look, not its rows: .menu would make its buttons menu items)
  el.setAttribute('role', 'dialog')
  el.setAttribute('aria-label', 'Remember')
  el.innerHTML = `<div class="rb-head">${ICONS.memory}<b>Remember</b><small>for every conversation here</small></div>
    <textarea class="field" rows="3" maxlength="2000" spellcheck="true" aria-label="What to remember"></textarea>
    <p class="rb-err" role="alert"></p>
    <div class="rb-foot"><small class="rb-count"></small><span class="grow"></span><button type="button" class="btn sm" data-rb-cancel>Cancel</button><button type="button" class="btn sm primary" data-rb-keep>Remember</button></div>`
  ;(at.closest('dialog[open]') || document.body).append(el)
  const ta = el.querySelector('textarea')
  const count = el.querySelector('.rb-count')
  const err = el.querySelector('.rb-err')
  const keepBtn = el.querySelector('[data-rb-keep]')
  ta.value = rememberStart(e.text)
  const sync = () => {
    const n = ta.value.replace(/\s+/g, ' ').trim().length
    count.textContent = `${n} / ${REMEMBER_MAX}`
    count.classList.toggle('over', n > REMEMBER_MAX)
    keepBtn.disabled = !n || n > REMEMBER_MAX
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`
  }
  const r = at.getBoundingClientRect()
  const place = () => {
    const w = el.offsetWidth
    const h = el.offsetHeight
    const up = r.bottom + 4 + h > innerHeight - 8
    el.classList.toggle('up', up)
    el.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`
    el.style.top = `${up ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`
  }
  sync()
  place()
  ta.focus()
  ta.setSelectionRange(ta.value.length, ta.value.length)
  const close = () => {
    if (el.classList.contains('leaving')) return
    el.classList.add('leaving')
    el.inert = true
    if (reduceMotion()) el.remove()
    else el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.leave, easing: EASE.in, fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove())
    removeEventListener('pointerdown', outside, true)
    removeEventListener('keydown', esc, true)
    removeEventListener('blur', close)
    if (openMenu?.el === el) openMenu = null
  }
  const outside = (x) => !el.contains(x.target) && close()
  // (first, like a menu's: what's under it, a sheet or a conversation, doesn't close on the same Esc)
  const esc = (k) => k.key === 'Escape' && (k.preventDefault(), k.stopPropagation(), close())
  const keep = async () => {
    if (keepBtn.disabled) return
    keepBtn.disabled = true
    err.textContent = ''
    try {
      await clique.call('memory', 'remember', null, { text: ta.value, msg: e.id })
      close()
    } catch (x) {
      // (closed meanwhile, the window left: said where it can be seen)
      if (!el.isConnected || el.classList.contains('leaving')) return oops("Couldn't remember it", x)
      err.textContent = errorLine(x)
      keepBtn.disabled = false
      place()
    }
  }
  ta.addEventListener('input', () => (sync(), (err.textContent = '')))
  // Enter in the words keeps them (on a button, Enter is that button's)
  ta.addEventListener('keydown', (k) => k.key === 'Enter' && !k.shiftKey && !k.isComposing && (k.preventDefault(), keep()))
  el.addEventListener('click', (c) => {
    if (c.target.closest('[data-rb-cancel]')) close()
    if (c.target.closest('[data-rb-keep]')) keep()
  })
  setTimeout(() => {
    addEventListener('pointerdown', outside, true)
    addEventListener('keydown', esc, true)
    addEventListener('blur', close)
  })
  openMenu = { el, close }
  return openMenu
}
function popMenu(at, items, onPick) {
  openMenu?.close()
  // what it was opened from: a scroll that moves that closes it, the chat scrolling to a new message doesn't
  const from = at instanceof Element ? at : document.elementFromPoint(at.x, at.y)
  const el = document.createElement('div')
  el.className = 'menu'
  el.setAttribute('role', 'menu')
  el.innerHTML = items.map((it) => (it === '-' ? '<hr>' : it.head ? `<div class="menu-head">${esc(it.head)}</div>`
    : `<button role="menuitem" class="${[it.danger && 'danger', it.on && 'on'].filter(Boolean).join(' ')}" data-menu-act="${esc(it.act)}" ${it.disabled ? 'disabled' : ''}>${it.icon ?? '<i></i>'}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}${it.on ? `<i class="check">${ICONS.check}</i>` : ''}</button>`)).join('')
  // inside a modal dialog it has to be in the dialog too, or the dialog's top layer would cover it
  ;((at instanceof Element && at.closest('dialog[open]')) || document.body).append(el)
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y }
  const w = el.offsetWidth
  const h = el.offsetHeight
  const up = r.bottom + 4 + h > innerHeight - 8 // no room under it: it opens upwards, growing from its anchor either way
  el.classList.toggle('up', up)
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`
  el.style.top = `${up ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`
  const close = () => {
    if (el.classList.contains('leaving')) return // closed again (a pick, then the state push it caused): one fade
    // it fades away, quicker than it came, and takes no more clicks, keys or focus while it does (as if it were gone)
    el.classList.add('leaving')
    el.removeAttribute('role')
    if (el.contains(document.activeElement)) document.activeElement.blur()
    el.inert = true
    if (reduceMotion()) el.remove()
    else el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.leave, easing: EASE.in, fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove())
    removeEventListener('pointerdown', outside, true)
    removeEventListener('keydown', key, true)
    removeEventListener('blur', close)
    document.removeEventListener('scroll', scrolled, true)
    if (openMenu?.el === el) openMenu = null
  }
  const outside = (e) => !el.contains(e.target) && close()
  const scrolled = (e) => (e.target === document || (from && e.target.contains?.(from))) && close()
  const key = (e) => {
    if (e.key === 'Escape') return void (e.preventDefault(), e.stopPropagation(), close())
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const all = [...el.querySelectorAll('button:not(:disabled)')]
    const i = all.indexOf(document.activeElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-menu-act]')
    if (!b || el.classList.contains('leaving')) return
    close()
    onPick(b.dataset.menuAct)
  })
  setTimeout(() => {
    addEventListener('pointerdown', outside, true)
    addEventListener('keydown', key, true)
    addEventListener('blur', close)
    document.addEventListener('scroll', scrolled, true)
  })
  openMenu = { el, close }
  return openMenu
}

// Every view: fetch state once, then re-render on pushes and every 15s so "working · 3m" stays fresh.
async function live(render) {
  // every view gets each agent's count of unread replies as a.unread
  // (and which names two agents share, so only those carry their computer: nameHTML)
  const counted = (s) => {
    const n = {}
    for (const e of s.feed ?? []) if (isUnread(e, s.reads)) n[e.from] = (n[e.from] ?? 0) + 1
    for (const a of s.agents) a.unread = n[a.name] ?? 0
    noteNames(s.agents)
    return s
  }
  let state = counted(await clique.call('state'))
  render(state)
  clique.onState((next) => render((state = counted(next))))
  setInterval(() => render(state), 15000)
  return (next) => render((state = counted(next)))
}
