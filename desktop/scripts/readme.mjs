// Makes every picture in the README (docs/images) from the app as it is now. Run: npm run readme
// It takes the shots the README uses (scripts/screenshots.mjs: the cover, the row of platforms, the four small pictures
// of what CLIque is for, the `readme` scenes and two recordings) on the stage (--frame), in windows small enough to read
// at the width GitHub shows them, the recordings once in each theme, and writes them as WebP. npm run readme -- hero
// tasks takes only those. Needs ffmpeg, cwebp and img2webp on the PATH (brew install ffmpeg webp).
// The two pictures with a phone in them use the phone app's own captures in docs/images/src (mobile/README.md says how
// those are taken); nothing else comes from outside this script.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const images = path.join(root, '..', 'docs', 'images')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-readme-'))

// what the README calls each picture, and (stills) how wide to keep it: twice the width it's shown at, at most
const STILLS = {
  cover: ['cover', 2200], platforms: ['platforms', 1300], 'readme-hero': ['hero', 1900], 'readme-q': ['q', 1800], 'readme-canvas': ['canvas', 1000],
  'readme-embeds': ['embeds', 1000], 'readme-review': ['review', 1800], 'readme-usage': ['usage', 1800], 'readme-machines': ['machines', 1800],
  'readme-computers': ['computers', 1800], 'readme-workspaces': ['workspaces', 1800], 'readme-floating': ['floating', 1000], 'readme-hatch': ['hatch', 1400],
  'readme-phone': ['phone', 1500], 'readme-look': ['look', 1800],
  // four to a row: each is shown about 190 px wide
  'value-team': ['value-team', 480], 'value-computers': ['value-computers', 480], 'value-phone': ['value-phone', 480], 'value-workspaces': ['value-workspaces', 480],
}
const RECORDINGS = { 'first-run': 'first-run', 'tasks-loop': 'tasks' }
const SCENES = ['firstRunGif', 'tasksGif']
// the window each is recorded in: one small enough to read
const WINDOW = {}

const only = process.argv.slice(2).filter((a) => !a.startsWith('-')) // npm run readme -- hero tasks: only those
const wanted = (name) => !only.length || only.includes(name)
// every picture at twice the window's size, as a Retina screen draws it, whatever screens this computer has (a switch
// that works only on Electron's own command line: the script's app.commandLine comes too late)
const shots = (...args) => {
  const run = spawnSync(electron, ['--force-device-scale-factor=2', path.join(root, 'scripts', 'screenshots.mjs'), tmp, ...args], { stdio: 'inherit' })
  if (run.status) process.exitCode = 1
}
const scenes = SCENES.filter((scene, i) => wanted(Object.values(RECORDINGS)[i]))
// the stills: the three pictures drawn for the page, each a shot of its own, and the app's (the readme scene, which
// takes only the ones asked for)
const drawn = ['cover', 'platforms', 'values'].filter((shot) => Object.entries(STILLS).some(([from, [name]]) => wanted(name) && (shot === 'values' ? from.startsWith('value-') : from === shot)))
const app = Object.entries(STILLS).filter(([from, [name]]) => from.startsWith('readme-') && wanted(name)).map(([from]) => from.slice(7))
if (drawn.length || app.length) shots(...drawn, ...(app.length ? ['readme', ...(only.length ? [`--only=${app.join(',')}`] : [])] : []), '--frame')
for (const size of new Set(scenes.map((scene) => WINDOW[scene] ?? '1100x700'))) {
  const these = scenes.filter((scene) => (WINDOW[scene] ?? '1100x700') === size)
  shots(...these, '--frame', `--window=${size}`)
  shots(...these, '--frame', `--window=${size}`, '--dark')
}

fs.mkdirSync(images, { recursive: true })
const made = []
const pngWidth = (file) => fs.readFileSync(file).readUInt32BE(16)
for (const [shot, [name, width]] of Object.entries(STILLS)) {
  for (const theme of ['light', 'dark']) {
    const from = path.join(tmp, `${shot}-${theme}.png`)
    if (!wanted(name) || !fs.existsSync(from)) continue
    const to = path.join(images, `${name}-${theme}.webp`)
    execFileSync('cwebp', ['-quiet', '-q', '86', '-alpha_q', '100', ...(pngWidth(from) > width ? ['-resize', String(width), '0'] : []), from, '-o', to])
    made.push(to)
  }
}
for (const [shot, name] of Object.entries(RECORDINGS)) {
  for (const [theme, file] of [['light', `${shot}.webp`], ['dark', `${shot}-dark.webp`]]) {
    const from = path.join(tmp, file)
    if (!wanted(name) || !fs.existsSync(from)) continue
    const to = path.join(images, `${name}-${theme}.webp`)
    fs.copyFileSync(from, to)
    made.push(to)
  }
}
fs.rmSync(tmp, { recursive: true, force: true })
const size = (file) => `${(fs.statSync(file).size / 1024).toFixed(0).padStart(5)} KB`
for (const file of made) console.log(size(file), path.relative(path.join(root, '..'), file))
console.log(`${made.length} pictures in docs/images${process.exitCode ? ', and a shot failed: see above' : ''}`)
