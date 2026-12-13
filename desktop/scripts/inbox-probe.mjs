// Exercise the work and review inboxes in the real dashboard. Optional evidence:
// electron scripts/inbox-probe.mjs [output directory] [previous desktop directory]
import { app, BrowserWindow, nativeTheme } from 'electron'
import './quiet.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const [out, base] = process.argv.slice(2)
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'clique-merge-')))
const pause = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms))

function fixtures() {
  const s = window.__cliqueState
  const get = (id) => s.tasks.tickets.find((t) => t.id === id)
  const t = get(5)
  const origin = { id: 'a', title: 'Storefront polish', mine: true }
  const repo = 'github.com/example/storefront'
  const url = 'https://' + repo + '/pull/241'
  const ref = { repo, number: 241, url, sha: 'abc', base: 'main', branch: 'desktop/appearance',
    methods: ['squash', 'merge'], method: 'squash', checks: 'passed' }
  t.shown.forEach((f, i) => { f.name = i ? 'After.png' : 'Before.png' })
  Object.assign(t, { origin, reviewPulls: [{ name: 'example/storefront', number: 241, url }], repoRef: ref })
  get(4).origin = origin
  const report = { ...get(4), key: '30', id: 30, origin: null, fixer: 'June', owner: 'June', title: 'Release notes for version 1.2', fix: 'Drafted the release notes for the store.' }
  const a = s.agents.find((a) => a.name === 'Ada')
  Object.assign(a, { activity: 'Running tests for discount codes', status: 'working', ticket: 7, since: Date.now() - 360000 })
  Object.assign(get(7), { timed: true, created: Date.now() - 450000,
    moves: [{ to: 'fixing', at: Date.now() - 380000 }], time: { spans: [{ w: 'Ada', k: 'work', at: Date.now() - 360000, ms: 360000 }] } })
  s.tasks.tickets = [t, get(4), report, get(7), get(6), get(3)]
  if (!s.workspace) s.workspace = { name: 'Storefront', id: 'store' }
  window.deliveries = []
  const call = clique.call
  const emit = window.emitTasks = () => window.__cliqueEmit('state', s)
  clique.call = async (act, ws, op, arg) => {
    if (act === 'skillPage' && op === 'usage') return { skills: [{ name: 'brand-guide', agents: { Milo: 2 }, count: 2 }] }
    if (act === 'task' && ws === 'reviewPull') return { state: 'OPEN', pictures: [],
      files: ['settings/Appearance.tsx', 'app/theme.ts', 'styles/tokens.css'].map((file) => ({ file, added: 29, removed: 6, hunks: [] })),
      checks: ['Settings', 'Windows', 'Mac'].map((name) => ({ name, status: 'passed', ms: 2700 })) }
    if (act === 'task' && ws === 'accept') {
      get(Number(op)).status = 'done'
      emit()
      return
    }
    if (act === 'task' && ws === 'reviewFeedback') {
      window.deliveries.push([ws, op, arg])
      get(Number(op)).status = 'fixing'
      emit()
      return
    }
    if (act !== 'repository') return call(act, ws, op, arg)
    if (op === 'publicFeedback') {
      if (!window.retry) throw new Error('Offline')
      window.deliveries.push([op, arg.as, arg.note])
      get(31).status = 'fixing'
    }
    if (op === 'refresh') return { incomplete: !!window.offline, items: [{ ...ref, title: t.title, project: 'example/storefront', host: 'github.com', ticket: 5, key: repo + '#241',
      author: 'Milo', body: t.fix, updated: t.updated, files: 3, added: 87, removed: 18 }], repos: [{ id: repo, name: 'example/storefront' }], issues: [] }
    if (op === 'merge') t.merge = { state: 'merging', until: Date.now() + 5000, progress: 'Merging #241…' }
    emit()
  }
  emit()
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1410, height: 964, show: false, frame: false, paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(root, 'scripts/screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message) })
  const js = (body) => win.webContents.executeJavaScript(`(() => { const q = (sel) => document.querySelector(sel); ${body} })()`)
  const click = async (sel) => { assert.ok(await js(`return !!q('${sel}')`), sel); await js(`q('${sel}').click()`); await pause() }
  try {
    for (const before of base ? [true, false] : [false]) for (const theme of ['dark', 'light']) {
      nativeTheme.themeSource = theme
      const shot = async (name) => {
        if (!out) return
        const dir = path.resolve(out, before ? 'before' : 'after')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG())
      }
      await win.loadFile(path.resolve(before ? base : root, 'ui/dashboard.html'))
      await pause(600)
      await js(`(${fixtures.toString()})(${before})`)
      await click('[data-place=tasks]')
      await pause(400)
      await shot('tasks')
      await click('[data-pulls]')
      if (before) {
        await click('[data-pr=refresh]')
        await shot('requests')
        continue
      }
      await click('[data-start]')
      await pause(450)
      await shot('inbox')
      assert.match(await js("return q('.ib-facts').textContent"), /brand-guide/)
      await click('[data-rv-toggle=checks]')
      await shot('facts')
      await click('[data-rv-toggle=checks]')
      await click('[data-ib=feedback]')
      const write = async (note) => js(`const b = q('[data-rv-note]'); b.value = ${JSON.stringify(note)}; b.dispatchEvent(new Event('input',{bubbles:true}))`)
      await write('Please check the contrast of the order history page in dark mode.')
      await shot('feedback')
      await click('[data-ib=save]')
      await click('[data-ib=feedback]')
      await write('Include a case for discounts that expire at midnight.')
      await click('[data-ib=save]')
      await click('[data-ib-batch]')
      await shot('batch')
      await click('[data-later]')
      await click('[data-rv=accept]')
      await pause(300)
      assert.match(await js("return q('.rv-scroll').textContent"), /Send your feedback/)
      await shot('pending')
      await click('[data-ib-batch]')
      await click('[data-return="0"]')
      await click('[data-ib=cancel]')
      await js("window.offline = true")
      await click('[data-board-menu]')
      await click('.tk-pop [data-i="4"]')
      await shot('offline')
      assert.ok(await js("return !!q('[data-ib=retry]')"))
      await js("const s = window.__cliqueState; s.tasks.tickets = [s.tasks.tickets[0]]; window.offline = false; emitTasks()")
      await click('[data-ib=retry]')
      await click('.rv [data-mg=accept]')
      await shot('cleared')
      assert.match(await js("return q('.rv-scroll').textContent"), /All reviewed/)
      await js(`const s = window.__cliqueState
        const t = s.tasks.tickets[0]
        const common = { ...t, merge: null, reviewPulls: [], shown: [], origin: null, images: [] }
        s.tasks.tickets = [
          { ...common, id: 32, key: '32', repoRef: null },
          { ...common, id: 31, key: '31', by: 'clique', owner: null, fixer: null, mirrored: true,
            repoRef: { ...t.repoRef, requested: true, author: 'developer', account: 'reviewer' } },
          { ...common, id: 33, key: '33', by: 'other', repoRef: null }]
        emitTasks()`)
      await pause()
      assert.equal(await js("return q('#pulls-tab b').textContent"), '2')
      await click('[data-ib-mine]')
      assert.equal(await js("return q('#pulls-tab b').textContent"), '3')
      await click('[data-ib-mine]')
      await click('[data-rv-open="32"]')
      await click('[data-ib=feedback]')
      await write('Private')
      await click('[data-ib=save]')
      await click('[data-ib=feedback]')
      assert.match(await js("return q('.ib-editor').textContent"), /Posts publicly on PR #241 as reviewer/)
      await click('[data-ib=picker]')
      assert.ok(await js("return !!q('.ib-editor select')"))
      await click('[data-ib=cancel]')
      await click('[data-ib=feedback]')
      await write('Public')
      await click('[data-ib=save]')
      await click('[data-ib-batch]')
      assert.equal(await js("return q('.ib-sheet [data-send]').textContent"), 'Send 2 comments (1 public)')
      await click('.ib-sheet [data-send]')
      assert.equal(await js("return q('.ib-sheet [data-send]').textContent"), 'Send 1 comment (1 public)')
      await js('window.retry = true')
      await click('.ib-sheet [data-send]')
      assert.deepEqual(await js('return window.deliveries'), [['reviewFeedback','32','Private'],['publicFeedback','reviewer','Public']])
      await js('localStorage.clear()')
      console.log(theme + ' ok')
    }
    assert.deepEqual(errors, [])
    app.exit(0)
  } catch (err) {
    console.error(err, errors)
    if (out) fs.writeFileSync(path.resolve(out, 'debug.png'), (await win.webContents.capturePage()).toPNG())
    app.exit(1)
  }
})
