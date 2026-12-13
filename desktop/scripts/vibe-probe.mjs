// Exercise the real dashboard and floating panel against the offline screenshot preload.
import { app, BrowserWindow } from 'electron'
import './quiet.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { vibeFixture } from './vibe-fixture.mjs'
import { projectForVibe } from '../core/vibe.js'
import { splitReport } from '../core/tickets.js'

function handoffs() {
  const now = Date.now()
  const at = now - 60000
  const feed = [
    { id: 'design', kind: 'msg', from: 'q', to: 'uma', ts: at, newTask: true, forTask: 23,
      text: 'User likes the Skills page (#20). Add to the design and spec: (1) edit inside the page with two modes, manual and agentic; (2) per-skill usage.' },
    { id: 'measure', kind: 'msg', from: 'q', to: 'perf', ts: at, newTask: true, forTask: 24,
      text: 'Heads-up for #20 (Skills page): the user requires skill-usage tracking to add zero token cost and no slowdown.' },
  ]
  const tickets = [
    { id: 20, status: 'new', title: 'Skills page: see and manage every skill' },
    ...feed.map((e) => ({ id: e.forTask, owner: e.to, by: 'q', status: 'fixing', created: at, ...splitReport(e.text), report: e.text })),
    { id: 25, status: 'fixing', created: at, owner: 'dex', title: 'Keep the hand-off status visible when the workspace has a long title and the chat window is narrow' },
  ]
  return projectForVibe({
    workspace: { id: 'storefront', name: 'Storefront' },
    agents: [{ name: 'q', system: true }, ...tickets.slice(1).map((t) => ({ name: t.owner, on: true, status: 'working', onTask: t.id }))],
    tasks: { tickets },
    feed: [...feed, { id: 'reply', kind: 'reply', ts: now, from: 'q', to: 'you', text: 'Uma is updating the design. Perf is checking the cost of tracking usage.' }],
  })
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-vibe-'))
app.setPath('userData', tmp)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const errors = []
app.whenReady().then(run)
async function run() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    frame: false,
    webPreferences: {
      preload: path.join(import.meta.dirname, 'screenshot-preload.cjs'),
      contextIsolation: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  })
  const wc = win.webContents
  wc.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message.slice(0, 180))
  })
  const js = (code) => wc.executeJavaScript(`(async () => { const q = s => document.querySelector(s), calls = window.vibeCalls; ${code} })()`)
  const click = async (selector) => {
    await js(`q(${JSON.stringify(selector)}).click()`)
    await wait(80)
  }
  const key = async (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers })
    await wait(100)
  }
  const check = async (name, expr, expected = true) => {
    assert.deepEqual(await js('return ' + expr), expected, name)
    console.log('ok', name)
  }
  async function load(file, platform) {
    await win.loadFile(path.join(import.meta.dirname, '../ui', file), { query: { platform } })
    await wait(400)
    await js('localStorage.clear()')
  }
  const setup = `(${vibeFixture.toString()})([])`
  try {
    for (const platform of ['win32', 'darwin']) {
      const cmd = [platform === 'win32' ? 'control' : 'meta']
      await load('dashboard.html', platform)
      await check('no mode switch before opting in', '!q(".mode-seg")')
      await js(setup)
      await check('opt-in stays in IDE', '!q(".vb-ide").hidden && !document.body.classList.contains("vibe-on")')
      await key('E', cmd)
      await check('workspace shortcut is inactive in IDE', 'q("#vb-workspaces").hidden')
      if (platform === 'win32') await check('space for native buttons', 'innerWidth - q(".vb-ide").getBoundingClientRect().right >= 138')
      for (const [place, menu] of [['tasks', '[data-board-menu]'], ['clique', '[data-act=more]'], ['chat', '[data-head=channel]']]) {
        await js(`goPlace('${place}')`)
        await check(`switch immediately before the existing ${place} menu`, `(() => {
          const bar = q('.vb-ide'), tools = bar.closest('.ph-tools'), menu = tools?.querySelector('${menu}')
          const gap = menu?.getBoundingClientRect().left - bar.getBoundingClientRect().right
          return gap >= 0 && gap < 18 && !q('.vb-ide [data-more]')
        })()`)
      }
      await click('.vb-ide [data-vmode=vibe]')
      await check('composer has focus', 'document.activeElement === q(".vb-box textarea")')
      await key('E', cmd)
      await check('workspace shortcut opens the list on ' + platform, '!q("#vb-workspaces").hidden && document.activeElement.dataset.vWorkspace === "storefront"')
      await key('Escape')
      await check('workspace shortcut restores the composer', 'document.activeElement === q(".vb-box textarea")')
      await key('\\', cmd)
      await check('shortcut returns to IDE', 'q(".vibe").hidden')
      await js('q(".vb-ide [aria-checked=true]").focus()')
      await key('Left')
      await check('arrow selects Vibe', '!q(".vibe").hidden')
      await js("vibeScene('offer')")
      await check('offer precedes project creation', 'q(".vb-project span").textContent', 'Default')
      await click('[data-v=once]')
      await check('one-off work denies creation', 'calls.at(-1)[3].allow', false)
      await click('[data-v=make]')
      await check('approval scoped to project', 'calls.at(-1)', ['default', 'answer', 'offer', { allow: true }])
      await js("vibeScene('plan')")
      await click('[data-v=watch]')
      await check('480px sheet with three terminal tabs', '[q("main").offsetWidth,document.querySelectorAll("[data-terminal]").length]', [480, 3])
      await key('Escape')
      await check('escape closes watch', 'q(".vb-back").hidden')
      await js(`const s = window.__cliqueState; s.vibe.projects = [${JSON.stringify(handoffs())}]; window.__cliqueEmit('state', s)`)
      await check('related hand-offs share a title', '[...document.querySelectorAll(".vb-summary strong")].map(n => n.textContent.split(" ").slice(0,3).join(" "))', ['#20 Skills page', 'Keep the hand-off'])
      await check('the tooltip names both workers', 'q(".vb-summary").title.includes("Uma, Perf working")')
      for (const width of [900, 510, 390, 320]) {
        win.setContentSize(width, 750)
        await wait(100)
        await check('one line, readable status and ellipsis at ' + width, `[...document.querySelectorAll('.vb-summary')].every((row,i) => {
          const title = row.querySelector('strong'), status = row.querySelector('${width < 480 ? '.vb-compact' : '.vb-status'}')
          const fits = n => n.offsetWidth && n.scrollWidth <= n.clientWidth + 1 && n.offsetHeight < 26
          return fits(status) && (!i || title.scrollWidth > title.clientWidth) && title.offsetWidth > 30 && row.offsetHeight < 50
            && row.scrollWidth <= row.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis'
            && (i || row.querySelector('.vb-faces').children.length === 2)
        })`)
      }
      win.setContentSize(1280, 800)
      await click('.vb-summary')
      await check('both steps expand', 'document.querySelectorAll(".vb-plan li").length', 2)
      await click('.vb-plan [data-v=stop]')
      await check('stop only targets members of this plan', 'calls.at(-1).slice(0,3)', ['storefront', 'stop', ['uma', 'perf']])
      await js("vibeScene('needs')")
      await js('q(".vb-question").focus()')
      await key('1')
      await check('number key answers focused question', 'calls.at(-1).slice(0,3)', ['storefront', 'answer', 'iris'])
      await click('.vb-question [data-answer=allow]')
      await check('permission uses the existing answer action', 'calls.at(-1)', ['storefront', 'answer', 'build', { allow: true }])
      await js("vibeScene('pinned')")
      await wait(100)
      await check('both hidden decisions pinned', 'document.querySelectorAll(".vb-pins button").length', 2)
      await js("handleFocus('Milo')")
      await check('agent notification reaches its own permission', 'document.activeElement === q(".vb-question [data-answer=allow]")')
      await js("handleFocus(':needs')")
      await check('oldest decision has focus', 'document.activeElement === q(".vb-question .ask-option")')
      await js('q(".vb-scroll").scrollTop=1e6')
      await wait(100)
      await click('[data-pin]')
      await check('pill focuses first option', 'document.activeElement === q(".vb-question .ask-option")')
      await click('[data-v=more]')
      await click('[data-menu-act=new]')
      await check('new chat keeps decisions', '!!q("[data-v=earlier]") && !!q(".vb-question") && !q(".vb-user")')
      await key('F', cmd)
      await check('search opens', 'document.activeElement === q(".vb-search input")')
      await js('const s=q(".vb-search input");s.value="shipping";s.dispatchEvent(new Event("input"))')
      await check('search reaches earlier history', '!!q(".vb-user")')
      await key('Escape')
      await click('[data-v=earlier]')
      await js("vibeScene('localResult')")
      await click('[data-v=full]')
      await check('full review opens the Tasks receipt in a sheet', '!q(".vb-back").hidden && !!q(".tasks-view.mode-review")')
      await key('Escape')
      await check('back to conversation', 'q(".vb-back").hidden')
      await js("vibeScene('localResult'); await new Promise(r=>setTimeout(r,180)); q('.vb-result').focus()")
      await key('A')
      await check('accept targets original project', 'calls.at(-1).slice(0,3)', ['storefront', 'accept', '5'])
      await key('S')
      await js('const box=q(".vb-result form input"); box.value="Fix spacing"; box.form.requestSubmit()')
      await check('send back includes feedback', 'calls.at(-1)', ['storefront', 'sendBack', '5', 'Fix spacing'])
      await js("vibeScene('tracked')")
      await js('const s=window.__cliqueState; s.vibe.projects[0].tickets[0].home="studio"; window.__cliqueEmit("state",s)')
      await check('linked results stay out of the local PR inbox', '!!q("[data-v=accept]") && !q("[data-v=pull]")')
      await js("vibeScene('tracked')")
      await check('tracked PR can only be reviewed', '!!q("[data-v=pull]") && !q("[data-v=accept]") && !q("[data-v=back]")')
      await click('[data-v=pull]')
      await check('tracked review opens Pull requests', '!!q(".tasks-view.mode-pulls")')
      await key('Escape')
      await js("vibeScene('result')")
      await wait(180)
      await check('other workspace has no Storefront review, memory or divider', '!q(".vb-result,.vb-line,.vb-divider") && q(".vb-items").textContent.includes("Ada")')
      await check('a review alone highlights the edge without a count', '!!q(".vb-edge.attention span[hidden]")')
      await check('work button only counts the active workspace', 'q(".vb-people").textContent.includes("1 at work")')
      await js('const box=q(".vb-box textarea");box.focus();box.value="@Milo hello";box.dispatchEvent(new Event("input"))')
      await check('composer identifies addressee', 'q(".vb-box textarea").placeholder', 'Message Milo')
      await key('Enter')
      await check('send uses current project', 'calls.at(-1).slice(0,3)', ['docs', 'send', '@Milo hello'])
      await js('openSettings()')
      await click('[data-st-toggle=vibe]')
      await check('opting out removes switch', 'q(".vb-ide").hidden && q(".vibe").hidden && !q(".st-body .mode-seg")')
    }
    win.setContentSize(520, 660)
    await load('overlay.html', 'darwin')
    await js(setup)
    await js("vibeScene('float');window.__cliqueEmit('toggle',{open:true,focus:false})")
    await wait(400)
    await check(
      'floating chat has a visible composer and no switch',
      '!!q(".vb-project") && !q(".mode-seg") && q(".vb-box").getBoundingClientRect().bottom <= q(".panel").getBoundingClientRect().bottom',
    )
    assert.deepEqual(errors, [])
    win.destroy()
    app.exit(0)
  } catch (err) {
    console.error(err, errors)
    app.exit(1)
  }
}
