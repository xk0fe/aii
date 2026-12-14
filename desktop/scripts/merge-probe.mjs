// Drive both review surfaces in the real dashboard. Optional evidence:
// electron scripts/merge-probe.mjs [output directory] [previous desktop directory]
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

function fixtures(before) {
  const s = window.__cliqueState
  const t = window.targetTask = s.tasks.tickets.find((t) => t.id === 5)
  const repo = 'github.com/xk0fe/aii'
  const url = 'https://' + repo + '/pull/164'
  t.shown = []
  t.images = []
  t.reviewPulls = [{ name: 'xk0fe/aii', number: 164, url }]
  t.repoRef = { repo, number: 164, url, sha: '781ea14c92', base: 'main', branch: 'feat/settings-theme',
    methods: ['squash', 'merge', 'rebase'], method: 'squash', checks: 'passed' }
  const p = { ...t.repoRef, title: t.title, project: 'xk0fe/aii', host: 'github.com', ticket: t.id, key: repo + '#164',
    author: 'xk0fe', body: t.fix + '\n\n## Verification\n' + t.checked, updated: t.updated, files: 3, added: 69, removed: 5 }
  const call = clique.call
  window.renderTask = () => window.__cliqueEmit('state', s)
  window.writes = []
  window.confirm = (text) => {
    if (!before) throw new Error('unexpected confirmation')
    // capturePage cannot capture a native sheet. Display the exact intercepted prompt in a test dialog.
    const d = document.createElement('dialog')
    d.style.cssText = 'font: 14px/1.6 system-ui; border: 1px solid var(--line); background: var(--surface); color: var(--fg); white-space:pre-wrap; border-radius:12px; padding:24px; box-shadow:0 8px 32px #0003'
    d.textContent = text + '\n\n'
    d.insertAdjacentHTML('beforeend', '<button class="btn">Cancel</button> <button class="btn primary">OK</button>')
    document.body.append(d)
    d.showModal()
    return false
  }
  clique.call = async (act, ws, op, arg) => {
    if (act === 'task' && ws === 'reviewPull') return { state: t.status === 'done' ? 'MERGED' : 'OPEN', pictures: [],
      files: ['settings/Appearance.tsx', 'app/theme.ts', 'styles/tokens.css'].map((file) => ({ file, added: 9, removed: 1 })),
      checks: t.repoRef.checks === 'failed' ? t.repoRef.failed.map((name) => ({ name, status: 'failed' }))
        : t.repoRef.checks === 'pending' ? t.repoRef.running.map((name) => ({ name, status: 'running' }))
        : [{ name: 'Settings', status: 'passed' }, { name: 'Windows', status: 'passed' }] }
    if (act !== 'repository') return call(act, ws, op, arg)
    if (op === 'refresh') return { items: [p], repos: [{ id: repo, name: 'xk0fe/aii' }], issues: [], viewers: { 'github.com': 'xk0fe' } }
    if (op === 'resolution') return [
      { file: 'app/theme.ts', hunks: [{ a: 17, b: 17, lines: [['-', 'const mode = system'], ['+', 'const mode = saved ?? system']] }] },
      { file: 'app/settings.ts', hunks: [{ a: 21, b: 21, lines: [['-', 'apply(system)'], ['+', 'apply(mode)']] }] },
    ]
    if (before) throw new Error("The gh account in use, demo-reader, can read xk0fe/aii but can't change it. Switch to one that can (gh auth switch --user xk0fe).")
    writes.push({ op, arg })
    if (op === 'method') t.repoRef.method = arg.method
    if (op === 'merge') t.merge = { state: 'merging', until: Date.now() + 5000, progress: 'Merging #164…' }
    if (op === 'undo') delete t.merge
    renderTask()
    return t.merge
  }
  renderTask()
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
      await click('[data-pulls]')
      if (!before) {
        await click('[data-board-menu]')
        await click('.tk-pop [data-i="3"]')
      }
      await click('[data-pr=refresh]')
      await pause(260)
      if (before) {
        await click('[data-pr=merge]')
        assert.match(await js("return q('dialog[open]').textContent"), /Squash and merge/)
        await shot('confirmation')
        await js("q('dialog[open]').close(); window.confirm = () => true")
        await click('[data-pr=merge]')
        await shot('auth')
        continue
      }
      assert.equal(await js("return q('[data-pr=merge]').textContent"), 'Accept and merge')
      await shot('pulls')
      await click('#tasks-tab')
      await click('#pulls-tab')
      await click('.ib-row[data-rv-open="5"]')
      await click('.rv .mg-menu summary')
      await shot('methods')
      await click('.rv [data-method=rebase]')
      assert.equal(await js('return writes.at(-1).arg.method'), 'rebase')
      await js("targetTask.updated++; targetTask.repoRef.method = 'squash'; Object.assign(targetTask.repoRef, { checks:'failed', failed:['lint','test (windows)'] }); renderTask()")
      await click('.rv [data-mg=accept]')
      await shot('failed')
      assert.match(await js("return q('.rv .mg-strip').textContent"), /2 checks failed/)
      await js("targetTask.updated++; Object.assign(targetTask.repoRef,{ checks:'pending',failed:[],running:['lint','Windows','Mac'] }); renderTask()")
      await click('.rv [data-mg=accept]')
      await shot('pending')
      assert.equal(await js('return writes.length'), 1)
      await click('.rv [data-mg=auto]')
      assert.equal(await js('return writes.at(-1).arg.auto'), true)
      assert.equal(await js("return q('.ib-row[aria-current=true]').dataset.rvOpen"), '4')
      await shot('next')
      await click('.rv .mg-line [data-mg=undo]')
      assert.equal(await js("return q('#pulls-tab b').textContent"), '2')
      await click('.ib-row[data-rv-open="5"]')
      await js("targetTask.updated++; Object.assign(targetTask.repoRef, {checks:'passed', running: []}); renderTask()")
      await js("targetTask.merge = { state: 'needs', reason: 'undoInterrupted', message: 'Nothing was sent to GitHub. PR #164 is still open.' }; renderTask()")
      await pause()
      assert.match(await js("return q('.rv .mg-card h3').textContent"), /closed during Undo/)
      await shot('undo-interrupted')
      await click('.rv .mg-card [data-mg=review]')
      assert.ok(await js("return !!q('.rv #rv-more')"))
      await click('.rv .mg-card [data-mg=accept]')
      assert.ok(await js("return targetTask.merge.until > Date.now()"))
      await click('.rv .mg-line [data-mg=undo]')
      await click('.ib-row[data-rv-open="5"]')
      for (const [reason, message, files] of [
        ['access', 'None of your GitHub accounts can change xk0fe/aii. Tried demo-reader and xk0fe: both can only read.'],
        ['conflict', 'It conflicts with main in 5 files, and Milo couldn’t resolve it.', ['app/theme.ts', 'app/settings.ts', 'app/shell.ts', 'styles/app.css', 'styles/settings.css']],
        ['resolution', 'Milo resolved conflicts in 2 files. Check the fix before it merges.'],
      ]) {
        await js(`targetTask.merge = ${JSON.stringify({ state: 'needs', reason, message, files })}; renderTask()`)
        await pause()
        assert.equal(await js("return q('.rv .mg-card h3').textContent"), "Couldn't merge #164")
        await shot(reason)
        if (reason === 'conflict') {
          assert.equal(await js("return q('.mg-files summary').textContent"), '+2 more')
          await click('.mg-files summary')
          assert.equal(await js("return [...document.querySelectorAll('.mg-files code')].filter(el => el.offsetWidth).length"), 5)
        }
        if (reason === 'access') {
          await js(`clique.onGithubTerminal = (fn) => { window.terminalEvent = fn; return () => {} }
            clique.githubLogin = (action) => { if (action === 'start') terminalEvent('data','Finish signing in') }`)
          await click('.rv [data-mg=login]')
          assert.ok(await js("return !!q('.mg-login .xterm')"))
          assert.match(await js("return q('.mg-login p').textContent"), /active one for gh in your other terminals/)
          await shot('login')
          await js("terminalEvent('exit', 0)")
          await pause()
          assert.equal(await js('return writes.at(-1).op'), 'merge')
          await click('.rv .mg-line [data-mg=undo]')
          await click('.ib-row[data-rv-open="5"]')
        }
      }
      assert.equal(await js("return document.querySelectorAll('.rv [data-resolution]').length"), 2)
      await js("Object.assign(targetTask,{status:'done',updated:Date.now()-120000,merge:{state:'landed',at:Date.now()-120000,method:'squash',account:'xk0fe'}});targetTask.repoRef.closed = true;renderTask()")
      await pause()
      await click('[data-ib=history]')
      assert.match(await js("return q('.rv-groups').textContent"), /Merged · squash · as xk0fe/)
      await shot('landed')
      await js(`const s = window.__cliqueState
        s.tasks.tickets = [targetTask]
        targetTask.repoRef.closed = false
        targetTask.status = 'check'
        delete targetTask.merge
        renderTask()`)
      await pause()
      await click('.rv [data-mg=accept]')
      assert.match(await js("return q('.rv .rv-scroll').textContent"), /All reviewed\s+1 merging/)
      assert.equal(await js("return q('#pulls-tab b').textContent"), '0')
      await click('.rv .mg-line [data-mg=undo]')
      assert.equal(await js("return q('#pulls-tab b').textContent"), '1')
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
