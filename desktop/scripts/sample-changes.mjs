// What the demo clique's tasks changed (scripts/screenshot-preload.cjs has the tasks): each file as it was and as the
// task left it, run through the real diff (core/diff.js), in the shape the hub answers task('changes') with
// (core/changes.js). The screenshots and the review probe serve it to the page; the numbers the demo tasks carry
// (time.lines) are these files', which test/changes.test.js checks.
import { diffLines } from '../core/diff.js'

const APPEARANCE_WAS = `import { Section, Row } from '../ui/Section'
import { useAccount } from '../app/account'
import { FontSize } from './FontSize'

export function Appearance() {
  const account = useAccount()

  return (
    <Section title="Appearance">
      <Row label="Text size" hint="Applies to every page">
        <FontSize value={account.fontSize} onChange={account.setFontSize} />
      </Row>
      <Row label="Accent colour">
        <Swatches value={account.accent} onChange={account.setAccent} />
      </Row>
    </Section>
  )
}

function Swatches({ value, onChange }) {
  const colours = ['#2fd3a6', '#3987e5', '#e87ba4', '#eda100']
  return (
    <div className="swatches" style={{ background: '#ffffff' }}>
      {colours.map((c) => (
        <button key={c} aria-pressed={c === value} style={{ background: c }} onClick={() => onChange(c)} />
      ))}
    </div>
  )
}
`
const APPEARANCE_IS = `import { Section, Row } from '../ui/Section'
import { useAccount } from '../app/account'
import { useTheme } from '../app/theme'
import { FontSize } from './FontSize'
import { ThemeSwitch } from './ThemeSwitch'

export function Appearance() {
  const account = useAccount()
  const { choice, setChoice } = useTheme()

  return (
    <Section title="Appearance">
      <Row label="Theme" hint="System follows your computer">
        <ThemeSwitch value={choice} onChange={setChoice} />
      </Row>
      <Row label="Text size" hint="Applies to every page">
        <FontSize value={account.fontSize} onChange={account.setFontSize} />
      </Row>
      <Row label="Accent colour">
        <Swatches value={account.accent} onChange={account.setAccent} />
      </Row>
    </Section>
  )
}

function Swatches({ value, onChange }) {
  const colours = ['#2fd3a6', '#3987e5', '#e87ba4', '#eda100']
  return (
    <div className="swatches">
      {colours.map((c) => (
        <button key={c} aria-pressed={c === value} style={{ background: c }} onClick={() => onChange(c)} />
      ))}
    </div>
  )
}
`
const TOKENS_WAS = `:root {
  --page: #ffffff;
  --ink: #1c1c1c;
  --ink-2: #6b6b6b;
  --line: rgba(0, 0, 0, .08);
  --card: #fafaf9;
  --accent: #2fd3a6;
}

.swatches {
  display: flex;
  gap: 8px;
  padding: 8px;
  border-radius: 10px;
}
`
const TOKENS_IS = `:root {
  --page: #ffffff;
  --ink: #1c1c1c;
  --ink-2: #6b6b6b;
  --line: rgba(0, 0, 0, .08);
  --card: #fafaf9;
  --accent: #2fd3a6;
}

:root[data-theme='dark'] {
  --page: #161616;
  --ink: #ededed;
  --ink-2: #a0a0a0;
  --line: rgba(255, 255, 255, .1);
  --card: #1e1e1e;
}

.swatches {
  display: flex;
  gap: 8px;
  padding: 8px;
  border-radius: 10px;
  background: var(--card);
}
`
const SWITCH_IS = `import { Segmented } from '../ui/Segmented'

const CHOICES = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

export function ThemeSwitch({ value, onChange }) {
  return <Segmented options={CHOICES} value={value} onChange={onChange} label="Theme" />
}
`
const THEME_WAS = `import { createContext, useContext } from 'react'

const Theme = createContext({ theme: 'light' })

export const useTheme = () => useContext(Theme)

export function ThemeProvider({ children }) {
  return <Theme.Provider value={{ theme: 'light' }}>{children}</Theme.Provider>
}
`
const THEME_IS = `import { createContext, useContext, useEffect, useState } from 'react'
import { loadPreferences, savePreferences } from '../api/preferences'

const Theme = createContext({ theme: 'light', choice: 'system', setChoice: () => {} })
const system = () => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

export const useTheme = () => useContext(Theme)

export function ThemeProvider({ children }) {
  const [choice, setChoice] = useState('system')
  const [seen, setSeen] = useState(system())
  const theme = choice === 'system' ? seen : choice

  useEffect(() => void loadPreferences().then((p) => setChoice(p.theme ?? 'system')), [])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const follow = () => setSeen(system())
    media.addEventListener('change', follow)
    return () => media.removeEventListener('change', follow)
  }, [])
  useEffect(() => void (document.documentElement.dataset.theme = theme), [theme])

  const pick = (next) => {
    setChoice(next)
    savePreferences({ theme: next })
  }
  return <Theme.Provider value={{ theme, choice, setChoice: pick }}>{children}</Theme.Provider>
}
`
const SPEC_IS = `import { test, expect } from '@playwright/test'

test('settings follow the system theme until one is picked', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/settings/appearance')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await page.getByRole('radio', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('the choice is remembered', async ({ page }) => {
  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: 'Dark' }).click()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked()
})
`
const PREFS_WAS = `import { get, put } from './http'

const DEFAULTS = { fontSize: 'medium', accent: '#2fd3a6' }

export async function loadPreferences() {
  return { ...DEFAULTS, ...(await get('/me/preferences')) }
}

export function savePreferences(patch) {
  return put('/me/preferences', patch)
}
`
const PREFS_IS = `import { get, put } from './http'

const THEMES = ['system', 'light', 'dark']
const DEFAULTS = { fontSize: 'medium', accent: '#2fd3a6', theme: 'system' }

export async function loadPreferences() {
  return { ...DEFAULTS, ...(await get('/me/preferences')) }
}

export function savePreferences(patch) {
  if (patch.theme && !THEMES.includes(patch.theme)) throw new Error(\`unknown theme: \${patch.theme}\`)
  return put('/me/preferences', patch)
}
`
const TOTALS_WAS = `import { round } from './money'

export function total(lines) {
  let sum = 0
  for (const line of lines) {
    sum += round(line.price * line.quantity)
  }
  return sum
}
`
const TOTALS_IS = `import { round } from './money'

// Rounded once, on the whole: rounding each line first drifts by a cent every few items.
export function total(lines) {
  let sum = 0
  for (const line of lines) {
    sum += line.price * line.quantity
  }
  return round(sum)
}
`
const TOTALS_TEST_WAS = `import { test, expect } from 'vitest'
import { total } from './totals'

test('one item', () => {
  expect(total([{ price: 2.5, quantity: 1 }])).toBe(2.5)
})
`
const TOTALS_TEST_IS = `import { test, expect } from 'vitest'
import { total } from './totals'

test('one item', () => {
  expect(total([{ price: 2.5, quantity: 1 }])).toBe(2.5)
})

test('three items at 0.335 each come to 1.01, not 1.02', () => {
  expect(total([{ price: 0.335, quantity: 3 }])).toBe(1.01)
})
`

// task -> [file as the review lists it, as it was (null: not there), as the task left it]
export const SAMPLE_CHANGES = {
  5: [
    ['settings/Appearance.tsx', APPEARANCE_WAS, APPEARANCE_IS],
    ['styles/tokens.css', TOKENS_WAS, TOKENS_IS],
    ['settings/ThemeSwitch.tsx', null, SWITCH_IS],
    ['app/theme.ts', THEME_WAS, THEME_IS],
    ['tests/appearance.spec.ts', null, SPEC_IS],
    ['api/preferences.ts', PREFS_WAS, PREFS_IS],
  ],
  4: [
    ['cart/totals.ts', TOTALS_WAS, TOTALS_IS],
    ['cart/totals.test.ts', TOTALS_TEST_WAS, TOTALS_TEST_IS],
  ],
}

// A demo task's files, each with what came and went in it.
export function sampleFilesOf(key) {
  return (SAMPLE_CHANGES[String(key)] ?? []).map(([file, was, is]) => {
    const d = diffLines(was, is)
    return { file, state: was === null ? 'new' : is === null ? 'gone' : d.hunks.length ? 'changed' : 'same', added: d.added, removed: d.removed, hunks: d.hunks }
  })
}

// What the hub answers task('changes', key) with, for a demo task.
export const sampleChanges = (key) => ({ files: sampleFilesOf(key), more: 0 })

// ...and what its task carries of them: { file: [added, removed] } (ticket.time.lines).
export const sampleLines = (key) => Object.fromEntries(sampleFilesOf(key).map((f) => [f.file, [f.added, f.removed]]))
