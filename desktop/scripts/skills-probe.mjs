// Run with electron scripts/skills-probe.mjs [output directory] [base ui directory].
// A throwaway dashboard. No live agent, workspace, or account is opened.
import { app, BrowserWindow, nativeTheme } from 'electron'
import './quiet.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { diffLines } from '../core/diff.js'

const root = path.resolve(import.meta.dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-skills-probe-'))
app.setPath('userData', tmp)
const [out, base] = process.argv.slice(2)
const pause = (n = 250) => new Promise((resolve) => setTimeout(resolve, n))

async function setup(change) {
  const state = window.__cliqueState
  const call = clique.call
  const { skills, sources } = await call('skills')
  const project = '~/Code/storefront'
  const agents = state.agents.filter((a) => !a.cloneOf && !a.home).map((a) => ({ name: a.name, cli: a.provider, cwd: project }))
  const all = [
    { name: 'checkout-flows', from: 'project', description: 'How checkout works, end to end, and where to test it.' },
    { name: 'coupon-rules', from: 'project', description: 'Stacking, expiry and rounding rules for discounts.' },
    ...skills.sort((a, b) => sources.findIndex((s) => s.id === a.from) - sources.findIndex((s) => s.id === b.from)),
    { name: 'ranked-courses', from: 'claude', linked: '/Users/demo/.claude/skills/bundle/skills/ranked-courses', description: 'Add or remove a course from the ranked matchmaking pool and verify the change.' },
    { name: 'design:components', from: 'plugins', description: 'Use the store’s components and design tokens.' },
    { name: 'old-reports', from: 'missing', description: 'Folder missing' },
  ].map((s) => {
    const source = sources.find((x) => x.id === s.from)
    const dir = source?.dir ?? (s.from === 'project' ? project + '/.claude/skills' : '~/.claude/plugins/design/skills')
    const owns = source?.owns ?? (s.from === 'missing' ? [] : ['claude'])
    const auto = agents.filter((a) => owns.includes(a.cli)).map((a) => a.name)
    const given = s.name === 'brand-guide' ? ['Iris', 'Milo'] : s.from === 'missing' ? ['Theo'] : []
    return { ...s, dir: s.from === 'missing' ? null : dir + '/' + s.name, id: s.name, auto, given, changed: Date.now() - 3 * 86400000,
      label: ({ clique: 'Added in CLIque', project: 'This project', plugins: 'Plugins', missing: 'Missing' })[s.from] ?? source?.label }
  })
  const files = (s) => [{ file: 'SKILL.md', text: `---\nname: ${s.name}\ndescription: ${s.description}\n---\n\n# Brand guide\n\nWrite like a friendly shop assistant. Keep sentences short.\nNo exclamation marks.\nBerry is for actions only.\n\n## Words we don’t use\n\n- “Oops!” sounds flippant.\n- “Simply” is never as simple for the reader.\n` },
    { file: 'tone.md', text: '# Tone' }, { file: 'palette.json', text: '{}' }, { file: 'scripts/contrast.js', text: '// contrast', script: true }]
  const last = { agent: 'Iris', task: 5, at: Date.now() - 7200000 }
  const recent = [last, { agent: 'Milo', task: 4, at: last.at - 86400000 }, { agent: 'Iris', at: last.at - 172800000 }]
  const usage = { name: 'brand-guide', count: 23, tasks: 9, previous: 11, agents: { Iris: 17, Milo: 6 }, last, recent, daily: Array.from({ length: 30 }, (_, i) => i < 23 ? Number(i % 5 === 0) : [3, 2, 4, 1, 3, 2, 3][i - 23]) }
  window.eventsSeen = []
  window.demo = { agents, skills: all, projects: [project], drafts: [] }
  clique.call = async (name, ...args) => {
    if (name !== 'skillPage') return call(name, ...args)
    const [, op, arg] = args
    window.eventsSeen.push(op)
    if (op === 'scan') return window.demo
    if (op === 'usage') {
      if (arg.task) return { skills: [{ name: 'brand-guide', count: 2, agents: { Iris: 2 } }, { name: 'checkout-flows', count: 1, agents: { Milo: 1 } }] }
      if (!arg.cached && window.holdCount) return new Promise(() => {})
      return { skills: [usage, { ...usage, name: 'checkout-flows', count: 41 }, { ...usage, name: 'release-notes', count: 4 }] }
    }
    if (op === 'open' && window.failFolder) throw Error(window.failFolder)
    if (op === 'detail' && arg.id === 'ranked-courses') {
      if (window.failFolder) throw Error(window.failFolder)
      const doc = { file: 'SKILL.md', text: '# Ranked courses\n\nCheck the course list and run the matchmaking tests.' }
      const notes = { file: 'notes.md', text: 'Notes about the pool' }
      const other = window.failFile ? [{ file: 'missing.md', error: "This file's link points to something that no longer exists." }] : []
      return { files: [doc, notes, ...other] }
    }
    if (op === 'detail') return { files: files(all.find((s) => s.id === arg.id)), version: '1' }
    if (op === 'pick') return '~/Staging/a11y-checks'
    if (op === 'preview') {
      const s = { name: 'a11y-checks', description: 'Check a screen for contrast, labels and keyboard access, and fix what you find.' }
      return { ...s, files: [{ file: 'SKILL.md', text: 'When a task changes UI, run both scripts against the page. Fix what they flag and report what needs a human check.' }, { file: 'scripts/axe.js', script: true }, { file: 'scripts/report.sh', script: true }] }
    }
    if (op === 'ask') return { working: true, agent: 'Iris' }
    if (op === 'proposal') return { agent: 'Iris', diff: [change], files: files(all[2]) }
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1500, height: 920, show: false, frame: false, paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(root, 'scripts/screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (e) => { if (e.level === 'error') { errors.push(e.message); console.error(e.message) } })
  const js = (body) => win.webContents.executeJavaScript(`(async () => { const q = (s) => document.querySelector(s); ${body} })()`)
  const click = async (sel) => {
    await js(`{ const b=q(${JSON.stringify(sel)}); if(!b) throw Error(${JSON.stringify(sel)}); b.click() }`)
    await pause()
  }
  const shot = async (name, theme) => {
    if (!out) return
    await pause()
    const dir = path.join(out, name === 'sheet' ? 'before' : 'after')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG())
  }
  const change = { file: 'SKILL.md', ...diffLines('Write like a friendly shop assistant.\nNo exclamation marks.\nBerry is for actions only.', 'Write like a friendly shop assistant.\nNo exclamation marks.\nBerry is for actions only. Never use it for headings.\n\nUse the neutral palette for secondary actions.') }
  try {
    for (const theme of ['dark', 'light']) {
      // Otherwise the second theme restores Skills before its demo IPC is installed.
      await win.webContents.session.clearStorageData({ storages: ['localstorage'] })
      nativeTheme.themeSource = theme
      if (base) {
        await win.loadFile(path.resolve(base, 'dashboard.html'))
        await pause(650)
        await click('[data-place=clique]')
        await click('[data-mode=cards]')
        await click('.pcard[data-name="Iris"]')
        await pause(600)
        await click('.ed-tabs [data-tab=skills]')
        await shot('sheet', theme)
      }
      await win.loadFile(path.join(root, 'ui/dashboard.html'))
      await pause(600)
      await js(`await (${setup.toString()})(${JSON.stringify(change)})`)
      await js("goPlace('chat')")
      await click('[data-place=skills]')
      assert.equal(await js("return q('.sp-title h2')?.textContent"), 'checkout-flows')
      await js("document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'/', bubbles:true}))")
      assert.ok(await js("return document.activeElement.matches('.sp-find input')"))
      await js("document.activeElement.blur()")
      assert.ok(await js("return !document.body.textContent.includes('Something went wrong')"))
      await shot('project', theme)
      const linked = '.sp-row[data-id="ranked-courses"]'
      await click(linked)
      assert.equal(await js(`return q('.sp-desc').textContent === q('.sp-row.selected small').textContent`), true)
      assert.ok(await js(`return q('.sp-row.selected .sp-linked') && q('.sp-origin code').title.endsWith('/ranked-courses')`))
      const tooltip = await js("return q('[data-sp=open]').title")
      assert.ok(tooltip.replaceAll('\\', '/').endsWith('ranked-courses/SKILL.md'))
      await shot('linked', theme)
      await click('[data-sp=original]')
      assert.ok(await js("return window.eventsSeen.includes('original')"))
      await click('[data-sp=tab][data-value=Edit]')
      assert.ok(await js(`return !!q('[data-sp=original]') && !!q('[data-sp=open]') && !q('[data-sp=myself]') && !q('.sp-editor') && !q('.sp-dialog[open]')`))
      await shot('linked-edit', theme)
      await click('[data-sp=tab][data-value=Overview]')
      await js("window.failFolder='The linked folder changed. Refresh skills.'")
      await click('[data-sp=open]')
      assert.ok(await js("return q('.sp-right').textContent.includes('The linked folder changed. Refresh skills.') && !q('[data-sp=open]')"))
      await js("window.failFolder='ENOENT'")
      await click('[data-sp=retry]')
      assert.ok(await js("return q('.sp-desc').textContent.includes('matchmaking') && !!q('.sp-person') && !q('.sp-right').textContent.includes('ENOENT')"))
      await js('window.failFolder=false;window.failFile=true')
      await click('[data-sp=retry]')
      assert.ok(await js("return q('.sp-right').textContent.includes('no longer exists')"))
      await click('.sp-card [data-sp=read]')
      assert.ok(await js(`return q('.sp-dialog pre').textContent.includes('Ranked courses') && q('.sp-dialog').textContent.includes("1 file couldn't be shown")`))
      await click('.sp-dialog [data-sp=close]')
      await click('.sp-file [data-value="notes.md"]')
      assert.equal(await js("return q('.sp-dialog pre').textContent"), 'Notes about the pool')
      await click('.sp-dialog [data-sp=close]')
      await js('window.failFile=false')
      await click('[data-sp=retry]')
      assert.ok(await js("return !q('[data-sp=retry]') && !!q('.sp-card')"))
      await click('.sp-row[data-id="brand-guide"]')
      await shot('list', theme)
      await click('[data-sp=grid]')
      assert.ok(await js(`return !!q('.sp-name[data-id="ranked-courses"] .sp-linked')`))
      await click('.sp-box[data-id="release-notes"]')
      assert.equal(await js("return q('.sp-bar').textContent.includes('1 change')"), true)
      assert.equal(await js("return !!q('td .sp-tick')"), true)
      await shot('grid', theme)
      await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}))")
      assert.equal(await js("return document.activeElement.dataset.person"), 'Milo')
      await click('[data-sp=discard]')
      await click('[data-sp=list]')
      await click('[data-for=skills] [data-sp=add]')
      assert.equal(await js("return window.eventsSeen.includes('add')"), false)
      await shot('add', theme)
      await click('.sp-dialog [data-sp=close]')
      await click('.sp-row[data-id="old-reports"]')
      await shot('missing', theme)
      await click('.sp-row[data-id="brand-guide"]')
      await click('[data-sp=tab][data-value=Usage]')
      await shot('usage', theme)
      await click('[data-sp=tab][data-value=Edit]')
      await js(`const box=q('.sp-code textarea'); box.value=box.value.replace('only.', 'only. Never use it for headings.'); box.dispatchEvent(new Event('input',{bubbles:true}))`)
      assert.equal(await js("return !!q('.sp-editor .sp-dot')"), true)
      await shot('edit', theme)
      await click('[data-place=memory]')
      assert.ok(await js("return q('.sp-dialog[open]').textContent.includes('Save your changes')"))
      await click('.sp-dialog [value=Cancel]')
      assert.ok(await js("return q('.sp-code textarea').value.includes('Never use it for headings.')"))
      await click('[data-sp=revert]')
      await click('[data-sp=agent]')
      await js(`const box=q('.sp-request textarea');box.value='Clarify when to use berry.';box.dispatchEvent(new Event('input',{bubbles:true}))`)
      await click('[data-sp=ask]')
      assert.ok(await js("return !!q('.sp-diff .df-file')"))
      await shot('agent', theme)
      await click('[data-sp=drop]')
      await click('.sp-row[data-id="design:components"]')
      assert.ok(await js("return !!q('[data-sp=duplicate]') && !q('.sp-code')"))
      await shot('plugin', theme)
      await click('[data-place=tasks]')
      await click('#pulls-tab')
      assert.ok(await js("return !!q('[data-used]')"))
      await js("q('[data-used]').scrollIntoView({block:'center'})")
      await shot('review', theme)
      await js('window.holdCount=true')
      await click('[data-used]')
      assert.equal(await js("return q('.sp-title h2')?.textContent"), 'brand-guide')
      await shot('counting', theme)
      await js("goPlace('chat')")
      await js('window.demo.skills=[];window.holdCount=false')
      await click('[data-place=skills]')
      assert.ok(await js("return q('.sp-left').textContent.includes('No skills yet')"))
      await shot('empty', theme)
      console.log(theme, 'ok')
    }
    assert.deepEqual(errors, [])
  } catch (e) {
    console.error(e)
    await shot('error', 'debug')
    process.exitCode = 1
  } finally {
    win.destroy()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
    app.exit(process.exitCode ?? 0)
  }
})
