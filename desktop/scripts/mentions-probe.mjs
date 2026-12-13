// electron scripts/mentions-probe.mjs [output directory] [base ui directory]
// Isolated dashboard using the screenshot preload. Never starts a real agent.
import { app, BrowserWindow, nativeTheme } from 'electron'
import './quiet.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-mentions-probe-'))
app.setPath('userData', tmp)
const [out, base] = process.argv.slice(2)
const pause = (n = 250) => new Promise((resolve) => setTimeout(resolve, n))

function setup() {
  const s = window.__cliqueState
  const ago = (mins) => Date.now() - mins * 60000
  const [ada, milo, iris, theo, june, rex] = s.agents
  s.agents = [
    { ...milo, name: 'q', area: 'Coordinator', status: 'idle', activity: '', avatar: { ...ada.avatar, color: 'pink', hat: 'none' } },
    { ...iris, name: 'uma', area: 'Product design', since: ago(3) },
    { ...ada, name: 'perf', area: 'Performance and profiling', activity: 'Measuring task review time', since: ago(6) },
    { ...june, name: 'dex', area: 'Desktop app development', stats: { ...june.stats, last: ago(12) } },
    { ...rex, name: 'rex@workstation', homeName: 'Workstation', seed: 'rex', status: 'working', area: 'Code review', since: ago(4) },
  ]
  s.mentionAgents = [{ ...theo, name: 'ada', workspaceName: 'Docs site', workspaceId: 'docs', on: false, status: 'off' }]
  s.tasks.tickets = [['uma', 21, 'Tests page'], ['perf', 20, 'Skills page'], ['dex', 16, 'Switch between Tasks and Pull requests']].map(([owner, id, title]) =>
    ({ ...s.tasks.tickets[0], title, id, key: String(id), owner, fixer: owner, status: id === 16 ? 'done' : 'fixing' }))
  s.feed = [
    `Uma has your additions for the Skills page (#20): editing in two modes, usage analytics, and skills shown on tasks. She'll update the design and spec, then hand it to dex.

- **Editing:** manual, or agentic (prompt an agent, review the diff, confirm).
- **Usage:** last used, count, trend and which agents.
- **On tasks:** each task shows which skills it used.
- **No extra cost:** I wrote down your constraint that tracking must add no tokens and no slowdown. Perf is checking whether usage can be read for free from existing logs and transcripts after the fact. When dex builds it, perf measures tokens and speed before and after, so you get numbers instead of a promise.`,
    `Uma has finished the Skills page (#20) mockups, but this version doesn't mention the editing, usage analytics or task-skill links you just asked for. Say so if they should be in it. It's not specced or built yet. The canvas is private until you share it.

- **Gap:** the app doesn't read skills from the project folder or from Claude Code plugins yet. The spec will ask dex to add both.
- **Your call:** in the list view, the per-agent switches wait for a Save. Each change restarts that agent when it's next free, so collecting them means one restart instead of several. Instant switches would feel quicker. Uma suggests Save.

OK the design or tell her what to change, and she writes dex's spec. She's now on the Tests page (#21) mockups.`,
    'The perf numbers are in. Perf is checking the logs. Ask @perf for the breakdown, Rex for a review or @ada for the docs.',
  ].map((text, i) => ({ id: 'sample' + i, from: 'q', to: 'you', kind: 'reply', ts: ago(14 - i * 6), text }))
  window.__cliqueEmit('state', s)
  if (typeof goPlace === 'function') goPlace('chat')
  else setOpen(true)
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1330, height: 920, show: false, frame: false, paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(root, 'scripts/screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (e) => { if (e.level === 'error') { errors.push(e.message); console.error(e.message) } })
  const js = (body) => win.webContents.executeJavaScript(`(async () => {
    const q = (s) => document.querySelector(s), card = q('#mention-profile'), s = window.__cliqueState
    const chip = (a) => [...document.querySelectorAll('button.mention')].find((b) => b.dataset.agent === a && b.getClientRects().length)
    const key = (key, shiftKey = false) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }))
    const pointer = (target, type) => target.dispatchEvent(new PointerEvent('pointer' + type, {bubbles: true}))
    ;${body}
  })()`)
  const shot = async (name, theme, before = false) => {
    if (!out) return
    await pause()
    const dir = path.join(out, before ? 'before' : 'after')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG())
  }
  const load = async (dir) => {
    await win.loadFile(path.resolve(dir, 'dashboard.html'))
    await pause(600)
    await js(`(${setup.toString()})()`)
    await pause(450)
  }
  try {
    for (const theme of ['dark', 'light']) {
      nativeTheme.themeSource = theme
      if (base) {
        await load(base)
        await shot('chat', theme, true)
      }
      await load(path.join(root, 'ui'))
      await shot('chat', theme)
      assert.equal(await js("return chip('perf')?.outerHTML.includes('aria-haspopup=\"dialog\"')"), true)
      assert.equal(await js("return chip('perf').textContent"), '@perf')
      const source = 'Ask **Uma**, [dex](https://dex.dev), `dex`, https://example.com/?q=uma and ~/dex. When *Perf* builds it.\n\n```sh\numa @dex\n```'
      assert.equal(await js(`const t=document.createElement('template'); t.innerHTML=md(${JSON.stringify(source)}); return [...t.content.querySelectorAll('.mention')].map(b=>b.textContent).join(' ')`), '@uma @perf')
      const report = 'Perf is checking `dex`, [uma](https://example.com) and @dex.'
      assert.equal(await js(`const t=document.createElement('template'); t.innerHTML=rvReport(${JSON.stringify(report)}).line; return [...t.content.querySelectorAll('.mention')].map(b=>b.textContent).join(' ')`), '@perf @dex')
      assert.ok(await js(`return askWords('Can Uma ask dex?').includes('data-agent="dex"')`))
      assert.ok(await js(`return vibeQuestion({ p:s, e:{from:'q', held:true, text:'Ask dex'}, key:'ask',ts:Date.now() }).includes('data-agent="dex"')`))
      await js("s.agents.find(a=>a.name==='dex').mention='at'; window.__cliqueEmit('state',s)")
      assert.ok(await js("return !chip('dex')"))
      await js("delete s.agents.find(a=>a.name==='dex').mention; window.__cliqueEmit('state',s)")
      assert.ok(await js("return !!chip('dex')"))
      for (const [agent, status, button] of [['perf','working','Terminal'], ['uma','waiting','Answer'], ['dex','free','Message'], ['rex@workstation','working','Watch'], ['ada','off','Turn on']]) {
        await js(`chip('${agent}').scrollIntoView({block:'nearest'}); pointer(chip('${agent}'), 'over')`)
        await pause(150)
        assert.equal(await js('return !!card'), false)
        await pause(210)
        assert.equal(await js('return card?.dataset.status'), status, agent)
        assert.ok(await js(`return card.innerText.includes('${button}')`))
        assert.ok(await js('const r=card.getBoundingClientRect(); return r.left>=8 && r.right<=innerWidth-8 && r.top>=8 && r.bottom<=innerHeight-8'))
        await shot(agent.split('@')[0], theme)
        await js(`pointer(chip('${agent}'), 'out'); pointer(card, 'over')`)
        await pause(200)
        await js("pointer(card, 'out')")
        await pause(70)
        assert.ok(await js('return !!card'))
        await pause(150)
        assert.ok(await js('return !card'))
      }
      if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach()
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
      await pause(1200)
      await js("chip('perf').focus()")
      assert.ok(await js("return card?.id === chip('perf').getAttribute('aria-describedby')"))
      await shot('keyboard', theme)
      await js("key('Tab')")
      assert.ok(await js('return card.contains(document.activeElement)'))
      await js("key('Tab',true)")
      assert.ok(await js("return !card && document.activeElement===chip('perf')"))
      await js("chip('dex').focus(); key('Escape')")
      assert.ok(await js("return !card && document.activeElement===chip('dex')"))
      await js("chip('perf').focus(); s.agents.find(a=>a.name==='perf').status='idle'; s.feed.push({...s.feed[0], id:'update', text:'All done.'}); window.__cliqueEmit('state',s)")
      await pause()
      assert.equal(await js('return card?.dataset.status'), 'free')
      await js("key('Enter')")
      assert.equal(await js('return composer.target()'), 'perf')
      await js("goPlace('chat'); edit('perf')")
      await pause(600)
      assert.equal(await js("return q('[data-k=mention]').value"), 'cue')
      await js("q('[data-k=mention]').scrollIntoView({block:'center'})")
      await shot('setting', theme)
      win.webContents.debugger.detach()
      console.log(theme, 'ok')
    }
    await load(path.join(root, 'ui'))
    await js("chip('perf').dispatchEvent(new MouseEvent('click', {bubbles:true, shiftKey:true}))")
    assert.ok(await js("return composer.target()==='perf' && docked()"))
    await js(`goPlace('chat')
      s.mentionAgents.push({...s.mentionAgents[0],name:'June',on:true,status:'idle'})
      s.feed.push({...s.feed[0], id:'cross', text:'Ask @June about the docs.'})
      window.__cliqueEmit('state', s)
      chip('June').click()`)
    await pause(950)
    assert.equal(await js("return composer.target()"), 'June')
    assert.equal(await js("return q('.mention-back button').textContent"), 'Back to Storefront')
    await js("q('.mention-back button').click()")
    await pause(950)
    assert.equal(await js("return s.workspace.id"), 'storefront')
    win.setContentSize(520, 800)
    await win.loadFile(path.join(root,'ui/overlay.html'))
    await pause(600)
    await js(`(${setup.toString()})()`)
    await pause(500)
    await js("chip('dex').click()")
    assert.equal(await js('return composer.target()'), 'dex')
    console.log('terminal, workspace switch, Back and floating chat ok')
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
