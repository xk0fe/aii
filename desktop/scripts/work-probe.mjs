// Run with electron scripts/work-probe.mjs from desktop. The dashboard loads
// its demonstration state in an isolated profile without starting any agents.
import { app, BrowserWindow, nativeTheme } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-work-view-'))
process.env.CLIQUE_HOME = path.join(temp, 'home')
app.setPath('userData', path.join(temp, 'profile'))
const errors = []
const root = process.cwd()
const output = process.env.CLIQUE_PROBE_OUTPUT
const before = process.argv.includes('--before')
app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark'
  const win = new BrowserWindow({ width: 1280, height: 868, show: false, frame: false, webPreferences: {
    preload: path.join(root, 'scripts', 'screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false,
  } })
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message) })
  const js = (s) => win.webContents.executeJavaScript(`(async () => {
    const q = (sel) => document.querySelector(sel), click = (sel) => q(sel).click()
    const demo = window.__cliqueState, emit = () => window.__cliqueEmit('state',demo)
    ${s}
  })()`)
  async function shot(name) {
    await wait(450)
    assert.deepEqual(errors, [])
    if (output) {
      const screen = await win.webContents.capturePage()
      fs.writeFileSync(path.join(output, name + '.png'), screen.toPNG())
    }
  }
  await win.loadFile(path.join(root, 'ui', 'dashboard.html'), { query: { fixture: 'threads' } })
  await wait(700)
  assert.deepEqual(errors, [])
  await js(`
    demo.tasks.tickets = demo.tasks.tickets.filter(t => [1,3,4,6,9].includes(t.id))
    Object.assign(demo.tasks.tickets.find(t => t.id === 4), {
      messages:['c0'], title:'Preview coupon discounts', fix:'Checkout now shows the discount before you apply a code. All 38 checkout tests passed.',
      updated:Date.now()-21*60000, owner:'Ada', fixer:'Ada'
    })
    Object.assign(demo.agents.find(a => a.name === 'Theo'), {status:'working',onTask:6,activity:'Running the checkout tests'})
    emit()
  `)
  await wait(550)
  if (before) return shot('work-before')
  await shot('work-after')
  assert.equal(await js("return q('[data-side=work]').innerText.includes('2')"), true)
  await js("click('[data-open-work=\"task/4\"]')")
  await shot('work-detail')
  assert.equal(await js("return q('.work-view h1').textContent"), 'Preview coupon discounts')
  await js("click('[data-do=expand]')")
  assert.equal(await js("return document.querySelectorAll('.work-line').length"), 10)
  await js("click('[data-do=task]')")
  assert.equal(await js("return place"), 'tasks')
  await js("click('[data-work=\"request//d0\"]'); click('[data-do=jump]')")
  await wait(250)
  assert.equal(await js("return place === 'dm' && composer.target() === demo.feed.find(e => e.id === 'd3').from"), true)
  await js("click('[data-side=messages]')")
  assert.equal(await js("return q('.roster').clientWidth > 0"), true)
  await js("click('[data-side=work]'); click('[data-work=\"request//e0\"]')")
  await js(`Object.assign(demo.agents.find(a => a.name === 'June'), {status:'idle',thread:null})
    demo.feed.push({ id:'test-result',from:'Iris',kind:'reply',thread:'e0',out:true,ts:Date.now(),text:'Ready to review.' })
    emit()`)
  await wait(100)
  await js("click('[data-do=mark]')")
  assert.equal(await js("return q('.work-meta .work-status').dataset.group"), 'reviewed')
  await js(`demo.feed.push({id:'new',from:'Iris',kind:'reply',out:true,thread:'e0',ts:Date.now(),text:'Added a link back to the shop and checked keyboard navigation.'}); emit()`)
  await wait(100)
  assert.equal(await js("return q('.work-meta .work-status').dataset.group"), 'attention')
  win.setSize(980, 560)
  nativeTheme.themeSource = 'light'
  await shot('work-compact')
  assert.ok(await js("return q('.work-view article').getBoundingClientRect().left - q('.work-view').getBoundingClientRect().left >= 16"))
  assert.equal(await js("return ['.side','.work-list','.work-view'].every(s=>q(s).scrollWidth<=q(s).clientWidth)"),true)
  await js(`const call = clique.call
    clique.call = async (method, ws, id, ...args) => {
      if (method !== 'trackMessage') return call(method,ws,id,...args)
      const t = demo.tasks.tickets.find(t => t.id === 9)
      t.messages = [id]
      setTimeout(emit, 10)
      return t.id
    }
    click('[data-do=track]')`)
  await wait(200)
  assert.equal(await js("return q('.work-row[aria-current=true]')?.dataset.work"), 'task/9')
  assert.equal(await js("return q('.work-meta .work-status').textContent"), 'To do')
  assert.deepEqual(errors, [])
  console.log('Work sidebar, task conversation, review, navigation, new replies and compact layout passed')
}).catch((err) => {
  console.error(err, errors)
  process.exitCode = 1
}).finally(() => {
  fs.rmSync(temp, { recursive: true, force: true })
  app.exit(process.exitCode || 0)
})
