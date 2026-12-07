// The first run and what it lands on, driven in the real dashboard on a made-up new install (screenshot-preload.cjs
// ?fixture=first-run: nothing starts, ~/.clique is untouched). What it says the app is for: the smaller line under Q's
// in three scenes (a team of agents, a workspace per project), which must not move his line or push the one thing to
// do under the fold, and on #general the three things that make it bigger (your phone, another computer, another
// workspace), each opening its sheet and each gone once it's done. And the two tour steps that point at them.
// Three windows: the smallest the app allows (with the kind of work whose things to ask take the most room), one just
// tall enough for the roomy layout, and a usual one, where the rest is checked.
// Prints ok / FAIL lines and exits 1 when one failed. Run: npm run probe:first-run
// (electron scripts/first-run-probe.mjs [another desktop folder]: the same checks against another checkout's UI.)
import { app, BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const given = process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('first-run-probe.mjs') && a !== '.')
const root = given ? path.resolve(given) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-probe-'))
app.setPath('userData', path.join(tmp, 'userdata'))
let failed = 0
const errors = []
const check = (name, got, want = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`)
}
const leave = (code) => {
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  app.exit(code)
}
setTimeout(() => (console.log('FAIL the probe ran out of time'), leave(1)), 170000) // never left hanging
app.on('window-all-closed', () => {}) // (several windows, one after the other: one closing isn't the end)

const NOTES = {
  role: 'A team of AI agents. You ask, and I get it to whoever should do it.',
  workspace: 'Every project gets a workspace of its own: a folder, its agents and their chat.',
  clique: 'Each has a job. They work side by side, and hand work to each other.',
}

// One first run in a window that size, for that kind of work, from the name to #general. -> the window, on #general,
// and its js().
async function firstRun(width, height, work = 'software') {
  const size = `${width}x${height}`
  const win = new BrowserWindow({ width, height, show: false, paintWhenInitiallyHidden: true, useContentSize: true, frame: false,
    webPreferences: { preload: path.join(root, 'scripts', 'screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
  win.webContents.on('console-message', (e) => e.level === 'error' && errors.push(`${size}: ${e.message}`))
  await win.loadFile(path.join(root, 'ui', 'dashboard.html'), { query: { fixture: 'first-run' } })
  await win.webContents.executeJavaScript('localStorage.clear()')
  win.webContents.reload()
  await new Promise((r) => win.webContents.once('did-finish-load', r))
  const js = (code) => win.webContents.executeJavaScript(`(async () => { const { wait, until, note, top, fits } = window.__p; ${code} })()`)
  await win.webContents.executeJavaScript(`(() => {
    const call = clique.call
    clique.call = (a, ...rest) => (a === 'pickFolder' ? Promise.resolve('~/Projects/storefront') : call(a, ...rest))
    const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms))
    const until = async (sel, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(30)) if (document.querySelector(sel)) return true; throw new Error('never came: ' + sel) }
    const note = () => document.querySelector('.fr-note')?.textContent ?? null
    const top = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().top ?? -1)
    // everything there is to press or read in the scene is on screen
    const fits = () => [...document.querySelectorAll('.fr-ctl button, .fr-ctl .fr-alt, .fr-note')].every((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom <= innerHeight && r.top >= 0 })
    window.__p = { wait, until, note, top, fits }
  })()`)
  const settled = 1800 // past a scene's entrance: his words, the note, then what's under it

  await js("await until('[data-fr=new]'); document.querySelector('[data-fr=new]').click(); await until('.fr[data-step=hello]')")
  // his second line goes on by itself, after long enough to read what's under it: the clock starts once that's all there
  const role = await js(`await until('.fr[data-step=role] .fr-note'); const said = note(); const line = top('.fr-line')
    for (const end = Date.now() + 4000; Date.now() < end && Number(getComputedStyle(document.querySelector('.fr-note')).opacity) < 0.99; ) await wait(20)
    const at = Date.now(); await until('.fr[data-step=work] [data-fr-work=${work}]'); return { said, line, read: Date.now() - at }`)
  check(`${size} "I run your clique." says what a clique is`, role.said, NOTES.role)
  check(`${size} and it can be read: all there for ${role.read} ms before he goes on`, role.read >= 3500 && role.read < 6000)
  const kind = await js(`await wait(${settled}); return { note: note(), line: top('.fr-line'), fits: fits() }`)
  check(`${size} what kind of work: no line under his`, kind.note, null)
  check(`${size} his line is where it was with one under it`, kind.line, role.line)
  check(`${size} every kind of work is on screen`, kind.fits)
  const ws = await js(`document.querySelector('[data-fr-work=${work}]').click(); await until('.fr[data-step=workspace] [data-fr=pick]'); await wait(${settled})
    return { note: note(), line: top('.fr-line'), fits: fits() }`)
  check(`${size} where it lives says what a workspace is`, ws.note, NOTES.workspace)
  check(`${size} his line hasn't moved`, ws.line, role.line)
  check(`${size} the folder, its button and the link line are all on screen`, ws.fits)
  check(`${size} and with a folder chosen`, await js("document.querySelector('[data-fr=pick]').click(); await until('[data-fr-name]'); await wait(500); return fits()"))
  const cl = await js(`document.querySelector('[data-fr=make]').click(); await until('.fr[data-step=clique] [data-fr=bring]'); await wait(${settled}); return { note: note(), fits: fits() }`)
  check(`${size} the clique says how they work`, cl.note, NOTES.clique)
  check(`${size} Start and the line under it are on screen`, cl.fits)
  await js("document.querySelector('[data-fr=bring]').click(); await until('.welcome', 15000); await until('main:not([inert])', 8000); await wait(900)")
  // #general: the welcome whole, Q's head to the last row
  check(`${size} #general's welcome is all on screen, the three included`, await js(`const f = document.querySelector('.stage .feed').getBoundingClientRect(); const w = document.querySelector('.welcome').getBoundingClientRect()
    return { tiles: document.querySelectorAll('.welcome .wl-tile').length, over: Math.max(0, Math.round(f.top - w.top)), under: Math.max(0, Math.round(w.bottom - f.bottom)) }`), { tiles: 3, over: 0, under: 0 })
  return { win, js, size }
}

app.whenReady().then(async () => {
  try {
    ;(await firstRun(980, 560, 'design')).win.destroy()
    ;(await firstRun(1280, 722)).win.destroy()
    const { js, size } = await firstRun(1100, 700)
    const tiles = "[...document.querySelectorAll('.welcome .wl-tile')].map((b) => b.dataset.welcome)"
    check(`${size} #general offers what makes it bigger`, await js(`return ${tiles}`), ['phone', 'computer', 'workspace'])
    check(`${size} on one line, under who works here`, await js(`const t = [...document.querySelectorAll('.wl-tile')].map((b) => Math.round(b.getBoundingClientRect().top))
      return new Set(t).size === 1 && t[0] > document.querySelector('.wl-meta').getBoundingClientRect().bottom`))
    check(`${size} and nothing of it hangs over the chat's edge`, await js(`const f = document.querySelector('.stage .feed').getBoundingClientRect()
      return [...document.querySelectorAll('.wl-tile')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= f.left && r.right <= f.right && r.bottom <= f.bottom })`))

    // Q's tour says where the same three are, in the window a first run leaves: one workspace, no rail
    const lit = (words, sel) => js(`for (let i = 0; i < 14 && !document.querySelector('.tour-say')?.textContent.includes(${JSON.stringify(words)}); i++) { document.querySelector('[data-tour=next]')?.click(); await wait(420) }
      const h = document.querySelector('.tour-hole').getBoundingClientRect(); const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect()
      return document.querySelector('.tour-say')?.textContent.includes(${JSON.stringify(words)}) && Math.abs(h.left - (r.left - 6)) < 2 && Math.abs(h.top - (r.top - 6)) < 2 && Math.abs(h.width - (r.width + 12)) < 2`)
    await js('startTour(); await wait(500)')
    check('the tour lights the workspace’s name (not the + beside it) for workspaces', await lit('Each project is a workspace', '.side-ws .ws-switch'))
    check('and Settings for computers and the phone', await lit('Settings has Computers', '.side-more'))
    check('the tour ends', await js("for (let i = 0; i < 3 && !document.querySelector('.tour').hidden; i++) { document.querySelector('[data-tour=next]').click(); await wait(420) } return document.querySelector('.tour').hidden"))

    // each tile opens its sheet
    const open = (key) => js(`document.querySelector('.wl-tile[data-welcome=${key}]').click(); await wait(600)
      const d = document.querySelector('dialog[open]'); return { sheet: d?.id ?? null, pairing: Boolean(d?.classList.contains('pairing')), code: Boolean(d?.classList.contains('pairing') && d.querySelector('.pair-view svg')) }`)
    const shut = () => js("document.querySelector('dialog[open]')?.close(); await wait(300)")
    check('Add your phone opens Computers on the code to scan', await open('phone'), { sheet: 'link', pairing: true, code: true })
    check('and Cancel there is back in the chat, not on a list you never opened', await js("document.querySelector('[data-pair-close]').click(); await wait(400); return document.querySelector('dialog[open]') === null"))
    check('Add a phone from the list still goes back to the list', await js(`document.querySelector('.wl-tile[data-welcome=computer]').click(); await wait(500); document.querySelector('#link [data-phone-add]').click(); await wait(500)
      document.querySelector('[data-pair-close]').click(); await wait(400); const d = document.querySelector('dialog[open]'); return { sheet: d?.id ?? null, pairing: Boolean(d?.classList.contains('pairing')) }`), { sheet: 'link', pairing: false })
    await shut()
    check('Link another computer opens Computers', await open('computer'), { sheet: 'link', pairing: false, code: false })
    await shut()
    check('Add a workspace opens the new workspace sheet', await open('workspace'), { sheet: 'ws', pairing: false, code: false })
    await shut()

    // each is gone once it's done, and the welcome itself stays
    const after = (change) => js(`const s = window.__cliqueState; ${change}; window.__cliqueEmit('state', s); await wait(400)
      return { welcome: Boolean(document.querySelector('.welcome')), tiles: ${tiles} }`)
    check('a paired phone: the phone tile goes', await after("s.computers.phones.devices.push({ id: 'p9', name: 'iPhone', platform: 'ios', app: '1.0.0', paired: Date.now(), seen: Date.now(), online: true })"), { welcome: true, tiles: ['computer', 'workspace'] })
    check('a computer that linked to this one, away just now: not offered again', await after('s.computers.me.share = true'), { welcome: true, tiles: ['workspace'] })
    check('a linked computer: the same', await after("s.computers.me.share = false; s.computers.links.push({ slug: 'workstation', name: 'Workstation', online: true, agents: [], usage: {} })"), { welcome: true, tiles: ['workspace'] })
    check('a second workspace: nothing is left to offer', await after("s.workspaces = [...s.workspaces, { ...s.workspaces[0], id: 'docs', name: 'Docs', current: false }]"), { welcome: true, tiles: [] })
    check('and the row itself is gone', await js("return document.querySelector('.welcome .wl-more') === null"))
    check('no errors on the page', errors, [])
  } catch (x) {
    failed++
    console.log(`FAIL ${x.message}`)
  }
  leave(failed ? 1 : 0)
})
