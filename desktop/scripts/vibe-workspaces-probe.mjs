// electron scripts/vibe-workspaces-probe.mjs [output directory] [base ui directory]
// Real windows against the offline screenshot preload, with no running agents.
import { app, BrowserWindow, nativeTheme } from 'electron'
import './quiet.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { vibeFixture } from './vibe-fixture.mjs'

const [out, base] = process.argv.slice(2)
const root = path.join(import.meta.dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-vibe-ws-'))
app.setPath('userData', tmp)
const pause = (ms = 220) => new Promise((resolve) => setTimeout(resolve, ms))

function setup() {
  const s = window.__cliqueState
  const [shop, docs, prices] = s.vibe.projects
  const mobile = { ...structuredClone(prices), id:'mobile', name:'Mobile app' }
  s.vibe.projects.push(mobile)
  const at = (mins) => Date.now() - mins * 60000
  const line = (id, mins, text, from = 'you') => ({ id, from, text, kind: from === 'you' ? 'msg' : 'reply', ts: at(mins) })
  const start = [
    line('a', 10, 'Can the empty cart suggest a few products?'),
    line('b', 9, 'On it. Milo builds it, then Theo tests checkout. I’ll come back when there’s something to see.', 'q'),
  ]
  const work = (p, name) => Object.assign(p.agents.find((a) => a.name === name), { status:'working', since:at(8) })
  work(shop, 'Milo')
  const question = { id:'question', ts:at(4), from:'Ada', kind:'ask', ask:{ type:'question', questions:[{
    question:'Should the docs include an example for the empty cart?', options:[{label:'Yes, show the cart'},{label:'Just describe it'}],
  }] } }
  const permission = { id:'permission', ts:at(2), from:'Milo', kind:'ask', ask:{type:'permission', title:'Build the docs', code:'npm run build'} }
  const emit = () => window.__cliqueEmit('state', s)
  // The first two workspaces are the Storefront and Docs site from the preload.
  s.workspaces = [...s.workspaces.slice(0, 2), ...[prices,mobile].map((p,i) => ({
    ...s.workspaces[1], id:p.id, name:p.name, color:i ? 'yellow' : 'purple', current:false,
  }))]
  const call = clique.call
  clique.call = async (op,...args) => {
    if (op !== 'workspace' || args[0] !== 'switch') return call(op,...args)
    for (const w of s.workspaces) w.current = w.id === args[1]
    s.workspace = s.workspaces.find((w) => w.current)
    emit()
    return { state:s }
  }
  shop.feed = [...start]
  prices.feed = [{ ...line('quiet', 5000, 'The price tracker is up to date.', 'q'), ts:new Date(2026,11,2).getTime() }]
  docs.feed = [line('ask', 7, 'Please update the getting started guide.'), line('reply', 6, 'I’ll check the steps and add the missing examples.', 'q')]
  window.scene = (kind) => {
    s.vibe.mode = 'vibe'
    if (kind === 'needs') {
      docs.feed = [question]
      mobile.tickets = [{id:9,key:'9',status:'check',title:'Mobile navigation',fix:'The navigation fits.',updated:at(6)}]
    }
    if (kind === 'permission') docs.feed = [question, permission]
    if (kind === 'rest') { docs.feed = []; mobile.tickets = [] }
    if (kind === 'history') shop.feed = [...Array.from({length:50}, (_,i)=>line('old'+i, 70-i, 'Which cart products should we display?')), ...start]
    if (kind === 'handoff') {
      const text = 'Also, the docs site should explain the new cart suggestions.'
      shop.feed = [...start, line('ask-docs', 4, text), line('pass', 3, 'That’s for the docs site, so I’ve passed it to that workspace. You can stay here.', 'q'),
        { id:'sent', kind:'event', ts:at(2.9), sentTo:{id:'docs',name:'Docs site'}, text:'Sent to Docs site',quote:text },
        line('test',1, 'Here, Theo is still testing checkout. I’ll tell you when the cart is ready.', 'q')]
      docs.feed = [{ ...line('docs', 4, text), forwarded:shop.name }, line('docs-reply', 2, 'Ada is writing the page now.', 'q')]
      work(docs, 'Ada')
    }
    emit()
  }
  window.scene('switch')
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width:1280, height:800, show:false, frame:false, paintWhenInitiallyHidden:true,
    webPreferences:{ preload:path.join(import.meta.dirname, 'screenshot-preload.cjs'), contextIsolation:false, sandbox:false, backgroundThrottling:false } })
  const wc = win.webContents
  const errors = []
  wc.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message) })
  const js = (code) => wc.executeJavaScript(`(async () => {
    const q = s => document.querySelector(s), state = window.__cliqueState, draft=q('.vb-box textarea'), panel=q('#vb-workspaces'), edge=q('.vb-edge')
    const type = (text) => { draft.value=text; draft.dispatchEvent(new Event('input')) }
    ;${code}
  })()`)
  const key = async (keyCode, modifiers=[]) => {
    for (const type of ['keyDown','keyUp']) wc.sendInputEvent({ type,keyCode,modifiers })
    await pause(100)
  }
  const click = async (s) => { await js(`q('${s}').click()`); await pause() }
  const check = async (expr, expected = true) => assert.deepEqual(await js('return ' + expr),expected,expr)
  const shot = async (theme, name, before = false) => {
    if (!out) return
    await pause()
    const dir = path.join(out,before ? 'before' : 'after')
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(path.join(dir, name + '-' + theme + '.png'),(await wc.capturePage()).toPNG())
  }
  const load = async (dir, floating = false, coach = false) => {
    win.setContentSize(...(floating ? [520,760] : [1280,800]))
    await win.loadFile(path.join(dir, floating ? 'overlay.html' : 'dashboard.html'))
    await pause(450)
    if (!wc.debugger.isAttached()) wc.debugger.attach()
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:true })
    await js(`localStorage.clear(); if (!${coach}) localStorage.setItem('clique.vibe.edge.seen','1');
      (${vibeFixture.toString()})([]); (${setup.toString()})();${floating ? "window.__cliqueEmit('toggle',{open:true,focus:false})" : ''}`)
    await pause(450)
  }
  const ui = path.join(root,'ui')
  try {
    for (const theme of ['dark','light']) {
      nativeTheme.themeSource = theme
      if (base) {
        await load(base)
        await js("await clique.call('workspace','switch','docs')")
        await check("q('.vb-items').innerText.includes('Can the empty cart')")
        await shot(theme,'switch',true)
      }
      await load(ui, false, true)
      await js("scene('needs')")
      await check("!q('.vb-coach').hidden && edge.getAttribute('aria-label').includes('Docs site')")
      await shot(theme,'coach')
      await click('.vb-coach button')
      await check("edge.querySelector('span').textContent", '1')
      await shot(theme,'badge')
      await js("scene('permission')")
      await check("edge.querySelector('span').textContent", '2')
      await js("scene('rest')")
      await check("!edge.classList.contains('attention') && q('.vb-coach').hidden")
      await shot(theme,'rest')
      await js("scene('needs')")
      const move = (x,y) => wc.sendInputEvent({type:'mouseMove',x,y})
      move(3,165)
      await pause(55)
      move(120,165)
      await pause()
      await check('panel.hidden')
      move(2,165)
      await pause(250)
      await check('!panel.hidden && panel.offsetWidth===280 && panel.querySelectorAll("li").length===4')
      await check('panel.querySelector("button").dataset.vWorkspace','docs')
      await shot(theme,'pointer')
      move(100,110)
      await pause(60)
      move(600,250)
      await pause(120)
      await check('!panel.hidden')
      await pause(250)
      await check('panel.hidden')
      await click('.vb-edge')
      await check('!panel.hidden')
      await click('.vb-shade')
      await check('panel.hidden')
      await js('draft.focus()')
      await key('E',['meta'])
      await check('!panel.hidden && document.activeElement.getAttribute("aria-current")==="true"')
      await check('getComputedStyle(document.activeElement).outlineStyle', 'solid')
      await shot(theme,'keyboard')
      await key('End')
      await check('document.activeElement.hasAttribute("data-v-create")')
      await key('Tab')
      await check('document.activeElement.dataset.vWorkspace','docs')
      await key('Tab',['shift'])
      await check('document.activeElement.hasAttribute("data-v-create")')
      await key('Home')
      await check('document.activeElement.dataset.vWorkspace','docs')
      await key('Down')
      await check('document.activeElement.dataset.vWorkspace','storefront')
      await key('Escape')
      await check('panel.hidden && document.activeElement===draft')
      await js('edge.dispatchEvent(new WheelEvent("wheel",{bubbles:true,clientX:4,deltaX:-30}))')
      await check('!panel.hidden')
      await key('Escape')
      await js("scene('history'); type('store draft');q('.vb-scroll').scrollTop=245")
      await pause()
      await key('E',['meta'])
      await key('2')
      await pause()
      await check('panel.hidden && document.activeElement===draft && draft.value===""')
      await check('!!q(".vb-question") && !q(".vb-divider") && !q(".vb-user")')
      await js("type('docs draft')")
      await click('.vb-project')
      await key('1')
      await pause()
      await check('draft.value==="store draft" && !q(".vb-question")')
      await check('Math.abs(q(".vb-scroll").scrollTop-245)<2')
      await key('E',['meta'])
      await key('Home')
      await key('Enter')
      await pause()
      await check('[draft.value,state.workspace.id,panel.hidden]', ['docs draft','docs',true])
      await check("Math.abs(q('.vb-project').getBoundingClientRect().x + q('.vb-project').offsetWidth/2-innerWidth/2)<=1")
      await key('E',['meta'])
      await key('E',['meta'])
      await check('panel.hidden')
      await load(ui)
      await key('E',['meta'])
      await key('2')
      await pause()
      await check('!q(".vb-items").innerText.includes("Can the empty cart") && q(".vb-items").innerText.includes("getting started")')
      await shot(theme,'switch')
      await js("await clique.call('workspace','switch','storefront'); scene('handoff')")
      await pause()
      await check('!!q(".vb-sent") && !q(".vb-from") && state.workspace.id==="storefront"')
      await shot(theme,'handoff')
      await click('.vb-sent button')
      await check('!!q(".vb-from") && !q(".vb-sent") && state.workspace.id==="docs"')
      await shot(theme,'from')
      await load(ui,true)
      await js("scene('needs')")
      await click('.vb-project')
      await check('!panel.hidden && !edge && panel.getBoundingClientRect().top >= q(".vb-project").getBoundingClientRect().bottom')
      await shot(theme,'floating')
      await key('Escape')
      await key('E',['meta'])
      await check('!panel.hidden')
      console.log(theme,'ok')
    }
    assert.deepEqual(errors,[])
  } catch (e) {
    console.error(e, errors)
    await shot('debug','error')
    process.exitCode=1
  } finally {
    win.destroy()
    fs.rmSync(tmp,{ recursive:true, force:true, maxRetries:5 })
    app.exit(process.exitCode ?? 0)
  }
})
