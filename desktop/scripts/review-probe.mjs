// The Tasks review, driven in the real dashboard on the demo clique (screenshot-preload.cjs: nothing starts, ~/.clique
// is untouched), with a real keyboard: a task that came back opens there with its receipts, J and K step through it, A
// accepts, F writes what's missing, Esc focuses the list; D shows what it changed, line by line; several agents each have a
// row; a task nothing was timed for says so.
// Prints ok / FAIL lines and exits 1 when one failed. Run: npm run probe:review
// (electron scripts/review-probe.mjs [another desktop folder]: the same checks against another checkout's UI.)
import { installThumbnails, remoteThumbnail, localThumbnail } from '../core/thumbnails.js'
import { app, BrowserWindow, ipcMain, nativeImage } from 'electron'
import './quiet.mjs' // no beeps from the keys it presses, no sound from its pages
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sampleChanges } from './sample-changes.mjs'

const given = process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('review-probe.mjs') && a !== '.')
const root = given ? path.resolve(given) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-probe-'))
app.setPath('userData', path.join(tmp, 'userdata'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const errors = []
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`)
}

// One window for the whole run, started over for each part (a second window after the first is destroyed can fail to load).
let win
async function open({ width = 1280, height = 820 } = {}) {
  if (!win) {
    win = new BrowserWindow({ width, height, show: false, paintWhenInitiallyHidden: true, useContentSize: true, frame: false,
      webPreferences: { preload: path.join(root, 'scripts', 'screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
    win.webContents.on('console-message', (e) => e.level === 'error' && errors.push(e.message))
    await win.loadFile(path.join(root, 'ui', 'dashboard.html'))
  }
  win.setContentSize(width, height)
  await win.webContents.executeJavaScript(`localStorage.clear(); localStorage.setItem('clique.place', 'tasks'); localStorage.setItem('clique.tasks.view', 'board')`)
  win.webContents.reload()
  await new Promise((r) => win.webContents.once('did-finish-load', r))
  await sleep(700)
  await win.webContents.executeJavaScript(`(() => {
    const sent = []
    const opened = []
    const call = clique.call
    clique.call = (action, ...args) => (action === 'openUrl' ? (opened.push(args[0]), Promise.resolve()) : (action === 'task' && sent.push(args), call(action, ...args)))
    const q = (sel) => document.querySelector(sel)
    window.__p = {
      sent, opened, q,
      wait: (ms = 80) => new Promise((r) => setTimeout(r, ms)),
      mode: () => (q('.tasks-view').classList.contains('mode-review') ? (q('#pulls-tab').getAttribute('aria-selected') === 'true' ? 'review' : 'work') : q('.tasks-view').classList.contains('mode-list') ? 'list' : 'board'),
      current: () => q('.ib-row[aria-current=true]')?.dataset.rvOpen ?? null,
      rows: () => [...document.querySelectorAll('.ib-row')].map((r) => r.dataset.rvOpen),
      title: () => q('.ib-top h1')?.textContent ?? null,
      lanes: () => [...document.querySelectorAll('.rv-lane')].map((l) => [l.querySelector('.rv-lane-name').textContent, l.querySelector('.rv-lane-who small').textContent].join(' ').replace(/\\s+/g, ' ').trim()),
      status: (id) => window.__cliqueState.tasks.tickets.find((t) => t.id === id)?.status,
      panel: () => q('.tp').classList.contains('open'),
    }
  })()`)
  const js = (code) => win.webContents.executeJavaScript(`(async () => { const { sent, opened, q, wait, mode, current, rows, title, lanes, status, panel } = window.__p; ${code} })()`)
  // a real key, as the keyboard sends it
  const key = async (keyCode, { text } = {}) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
    if (text ?? keyCode.length === 1) win.webContents.sendInputEvent({ type: 'char', keyCode: text ?? keyCode })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
    await sleep(140)
  }
  return { js, key }
}

app.whenReady().then(async () => {
  ipcMain.handle('changes', (_e, key) => sampleChanges(key)) // what a demo task changed (the hub's task('changes'))
  try {
    installThumbnails(nativeImage, tmp)
    const icon = path.join(root, 'assets/icon.png')
    const read = async () => {
      reads++
      return 'data:image/png;base64,' + fs.readFileSync(icon).toString('base64')
    }
    let reads = 0
    const [first, same] = await Promise.all([remoteThumbnail('icon', read), remoteThumbnail('icon', read)])
    const saved = await remoteThumbnail('icon', read)
    check('the main process coalesces thumbnail requests and reuses its disk cache',
      [reads, first === same, first === saved, nativeImage.createFromDataURL(saved).getSize()], [1, true, true, { width:480, height:480 }])
    const local = await localThumbnail(icon)
    check('local thumbnails use the same size cap', nativeImage.createFromDataURL(local).getSize(), { width:480, height:480 })
    const { js, key } = await open()

    // ---- getting there ----

    check('opens on work, with counts for each tab', await js(`return [mode(),q('#pulls-tab b').textContent,rows().includes('5')]`), ['work','2',false])
    check('work has four steps and a crossover', await js(`return [document.querySelectorAll('.ib-steps li').length,!!q('[data-ib=reviews]')]`),[4,true])
    await js(`q('[data-board-menu]').click(); q('.tk-pop [data-i="1"]').click(); await wait()`)
    check('the board includes only work', await js(`return [mode(), !!q('.tc[data-name="5"]'), !!q('.tc[data-name="7"]')]`),['board',false,true])
    // Sample any movement halfway through. A card sliding in from a hidden List
    // row is back in the right place by the time the animation finishes.
    check('List → Board keeps work in bounds, and incoming chat preserves cards and scroll', await js(`
      const state = window.__cliqueState
      const tickets = [...state.tasks.tickets]
      const review = tickets.find(t => t.id === 7)
      for (let id = 100; id < 108; id++) tickets.push({ ...review, id, key: String(id), updated: review.updated - id })
      const push = feed => window.__cliqueEmit('state', { ...state, feed, tasks: { ...state.tasks, tickets } })
      q('.tk-views [data-mode=list]').click()
      push(state.feed)
      q('.tk-views [data-mode=board]').click()
      const card = q('.tk-board .tc[data-name="7"]'), lane = card.closest('.lane-list')
      const sample = (selector = '.tc') => {
        const board = q('.tk-board')
        const moves = board.getAnimations({ subtree: true }).filter(a => a.effect.target.matches('.tc'))
        for (const a of moves) a.currentTime = a.effect.getTiming().duration / 2
        const boxes = [...board.querySelectorAll(selector)].map(el => el.getBoundingClientRect().toJSON())
        for (const a of moves) a.finish()
        return boxes
      }
      const bounds = lane.getBoundingClientRect()
      const [box] = sample('.tc[data-name="7"]')
      lane.scrollTop = 48
      const before = sample()
      push([...state.feed, { id: 'incoming', kind: 'reply', from: 'Milo', to: 'you', text: 'Hello', ts: Date.now() }])
      const stable = card === q('.tk-board .tc[data-name="7"]') && JSON.stringify(before) === JSON.stringify(sample())
      const scroll = lane.scrollTop
      window.__cliqueEmit('state', state)
      return [box.width > 0 && box.left >= bounds.left && box.right <= bounds.right, stable, scroll]`), [true, true, 48])
    await key('p')
    check('a task that came back opens in the review, not the panel', await js(`return [mode(), current(), title(), panel()]`), ['review', '5', 'Dark mode for settings', false])

    check('reviews exclude work and folded history', await js(`return rows()`), ['5','4'])
    check('facts include changes, worked and cost', await js(`return [...document.querySelectorAll('.ib-facts small')].map(el=>el.textContent)`),['Checks','Changes','Worked','Cost'])
    await js(`q('[data-rv-toggle=more]').click(); q('[data-rv-toggle=time]').click(); await wait()`)
    check('several agents on one task each have a row: who did it, who helped, who triaged', await js(`return lanes()`), ['Milo did it', 'Ada helped', 'June triaged it'])
    check('where the time went adds up to the whole task', await js(`
      const t = window.__cliqueState.tasks.tickets.find((x) => x.id === 5)
      const x = taskTiming(t, { agents: window.__cliqueState.agents })
      return [Math.round(Object.values(x.phases).reduce((n, v) => n + v, 0) / 60000) === Math.round(x.total / 60000), Math.round(x.phases.you / 60000), x.worked > 0 && x.away > 0]`), [true, 11, true])
    check('lead with the report and keep away time separate', await js(`return [!q('.ib-summary').textContent.startsWith('Done: '), q('.rv-legend').textContent.includes('not counted')]`), [true, true])
    await js(`window.__cliqueState.tasks.tickets.find((t) => t.id === 5).fix += ' See [the notes](https://example.com/dark-mode).'; window.__cliqueEmit('state', window.__cliqueState); await wait(200); q('.ib-detail a[href]').click(); await wait(100)`)
    check('a link in what came back opens in your browser, and the review stays where it is', await js(`return [opened, current(), mode()]`), [['https://example.com/dark-mode'], '5', 'review'])

    // Review thumbnails have no intrinsic size until their image loads.
    await js(`const s = window.__cliqueState, t = s.tasks.tickets.find((x) => x.id === 5)
      const image = (n) => decodeURIComponent(new URL('../../docs/images/' + n + '.webp', location.href).pathname).replace(/^\\/(?=[A-Za-z]:)/, '')
      t.shown = ['canvas-light','canvas-dark','cover-light','cover-dark','review-light','review-dark'].map((n, i) => ({ kind: 'image', path: image(n), name: 'image ' + i }))
      t.images = [image('tasks-light')]
      window.__cliqueEmit('state', s); await wait(200)`)
    check('both galleries are visible, with four result images and a fifth button', await js(`
      const tiles = [...document.querySelectorAll('.ib-proof .rv-tile')]
      return [tiles.length, tiles[0].offsetHeight > 110, tiles[0].offsetWidth > 80, tiles[4].textContent,
        q('.rv-request .rv-tile').offsetHeight, q('.rv-request .rv-tile').offsetWidth > 80,
        !q('.rv [aria-expanded=undefined]')]`), [5, true, true, '+2', 96, true, true])
    await js(`q('.rv-more').focus()`)
    await key('Enter', { text: '\r' })
    check('Enter opens the viewer on image five', await js(`return q('.fxv .fx-name')?.textContent`), 'image 4')
    await key('Right')
    check('the right arrow advances in the viewer', await js(`return q('.fxv .fx-name')?.textContent`), 'image 5')
    await key('Right')
    check('the request comes next in the same viewer with local actions', await js(`return [q('.fxv-count').textContent, q('[data-fxv=open]').title, q('[data-fxv=show]').hidden]`), ['7 of 7','Opens in your default app',false])
    await key('Escape')
    check('closing the viewer restores focus and keeps the receipt', await js(`return [document.activeElement === q('.rv-more'), mode(), current()]`), [true, 'review', '5'])
    await js(`const s = window.__cliqueState, t = s.tasks.tickets.find((x) => x.id === 5)
      t.shown = []; t.images = []; window.__cliqueEmit('state', s); await wait()`)

    // ---- the keyboard ----
    await key('j')
    check('J is the next one', await js(`return [current(), title()]`), ['4', 'Totals round wrong with 3 items'])
    await key('k')
    check('K goes back up', await js(`return current()`), '5')

    await js(`q('[data-rv-toggle=more]').click(); await wait()`)
    // ---- what changed, line by line ----
    const view = `q('.rv-tabs .on')?.dataset.rv || 'receipt'`
    check('the receipt lists each file with what came and went in it', await js(`return [...document.querySelectorAll('.rv-file')].slice(0, 2).map((f) => f.textContent.replace(/\\s+/g, ' ').trim())`), ['settings/Appearance.tsx+7 −1', 'styles/tokens.css+9'])
    await key('d')
    await sleep(350)
    check('D shows what the task changed: a block per file, with what came and what went', await js(`return [${view}, document.querySelectorAll('.df-file').length, q('.df-file .df-n').textContent, q('.df-line.add span').textContent, q('.df-line.cut span').textContent.trim()]`),
      ['diff', 6, '+7−1', "import { useTheme } from '../app/theme'", `<div className="swatches" style={{ background: '#ffffff' }}>`])
    check('its lines are numbered as the file was and as it is', await js(`const l = [...document.querySelectorAll('.df-file .df-line')].find((x) => x.querySelector('span').textContent.startsWith('export function Appearance')); return [...l.querySelectorAll('i')].map((i) => i.textContent)`), ['5', '7'])
    check('a new file says so', await js(`return [...document.querySelectorAll('.df-file')].filter((f) => f.querySelector('.df-tag')).map((f) => f.querySelector('.df-name').textContent + ': ' + f.querySelector('.df-tag').textContent)`), ['settings/ThemeSwitch.tsx: New file', 'tests/appearance.spec.ts: New file'])
    await js(`q('.df-file summary').click(); await wait(200)`)
    check('a click on a file folds it: its lines go, the others stay', await js(`return [q('.df-file').open, q('.df-file').querySelectorAll('.df-line').length, document.querySelectorAll('.df-file[open]').length]`), [false, 0, 5])
    await js(`window.__cliqueState.agents[0].activity = 'Edit api/cart.ts'; window.__cliqueEmit('state', window.__cliqueState); await wait(150)`)
    check('...and stays folded through a redraw', await js(`return [${view}, q('.df-file').open]`), ['diff', false])
    await key('Escape')
    check('Esc goes back to the receipt before it leaves the review', await js(`return [mode(), ${view}, Boolean(q('.rv-time'))]`), ['review', 'receipt', true])
    await js(`q('[data-rv-toggle=files]').click(); await wait()`)
    await js(`[...document.querySelectorAll('.rv-file')].find((f) => f.dataset.rvFile === 'api/preferences.ts').click(); await wait(400)`)
    check('a file in the receipt opens what changed with that file in view', await js(`const f = [...document.querySelectorAll('.df-file')].find((x) => x.querySelector('.df-name').textContent === 'api/preferences.ts'); const box = q('.rv-scroll').getBoundingClientRect(); const top = f.getBoundingClientRect().top; return [${view}, f.open, q('.rv-scroll').scrollTop > 0 && top >= box.top - 20 && top < box.bottom - 60]`), ['diff', true, true])
    await key('j')
    check('the next task opens with its receipt', await js(`return [current(), ${view}]`), ['4', 'receipt'])
    await key('k')
    await js(`const t = window.__cliqueState.tasks.tickets.find((x) => x.id === 5); window.__kept = { files: t.time.files, lines: t.time.lines }; delete t.time.files; delete t.time.lines; window.__cliqueEmit('state', window.__cliqueState); await wait(200)`)
    await key('d')
    check('a task that changed no file has only its receipt', await js(`return [Boolean(q('.rv-tabs')), Boolean(q('.df-file')), mode(), current()]`), [false, false, 'review', '5'])
    await js(`Object.assign(window.__cliqueState.tasks.tickets.find((x) => x.id === 5).time, window.__kept); window.__cliqueEmit('state', window.__cliqueState); await wait(200)`)

    await key('f')
    check("F puts you in the box for what's missing", await js(`return document.activeElement.matches('[data-rv-note]')`), true)
    for (const c of 'a jk') await key(c === ' ' ? 'Space' : c, { text: c })
    check('typing there is only typing: nothing is accepted, nothing moves', await js(`return [document.activeElement.value, current(), status(5)]`), ['a jk', '5', 'check'])
    await js(`window.__cliqueState.agents[0].activity = 'Edit api/cart.ts'; window.__cliqueEmit('state', window.__cliqueState); await wait(150)`)
    check('what you wrote stays through a redraw', await js(`return q('[data-rv-note]').value`), 'a jk')
    await key('Escape')
    check('Esc leaves the box, and the review stays', await js(`return [document.activeElement.matches('[data-rv-note]'), mode()]`), [false, 'review'])

    // ---- Details: the panel over the review ----
    await js(`q('[data-rv=details]').click(); await wait(450)`)
    check('Details opens the panel with its description and history', await js(`return [panel(), mode()]`), [true, 'review'])
    await key('a')
    check('with the panel open, A accepts nothing', await js(`return status(5)`), 'check')
    await key('Escape')
    await sleep(300)
    check('Esc closes the panel first', await js(`return [panel(), mode(), current()]`), [false, 'review', '5'])


    await js(`q('[data-ib=save]').click(); await wait()`)
    check('batching advances without sending', await js(`return [rows(),current(),status(5)]`),[['4'],'4','check'])
    await js(`q('[data-ib-batch]').click(); await wait()`)
    check('the sheet retains the draft',await js(`return q('.ib-sheet textarea').value`),'a jk')
    await js(`q('[data-return]').click(); await wait(160)`)
    check('return to review restores the composer',await js(`return [current(),q('[data-rv-note]').value]`),['5','a jk'])
    await js(`const call = clique.call; clique.call = (act,op,k,v) => act==='task' && op==='reviewFeedback' ? call(act,'sendBack',k,v) : call(act,op,k,v)
      q('[data-ib=send]').click(); await wait(300)`)
    check('a report goes back privately', await js(`return [status(5), current(), rows()]`), ['fixing','4',['4']])
    await key('a')
    await sleep(300)
    check('A accepts the last report', await js(`return [status(4), current(), q('#pulls-tab b').textContent, q('.rv-scroll h2').textContent]`), ['done',null,'0','All reviewed'])
    await js(`q('[data-ib=history]').click(); await wait()`)
    check('history includes the accepted item', await js(`return !!q('[data-archive="4"]')`),true)
    await key('t')
    check('sent back is now only on Tasks', await js(`return [mode(),rows().includes('5'),rows().includes('4')]`),['work',true,false])
    const b = await open()
    await b.js(`tasks.open('2'); await wait(400)`)
    check('a landed task the review does not list (a duplicate) opens in the panel, as itself', await b.js(`return [mode(), panel(), q('.tp .tk-id')?.textContent]`), ['work', true, '#2'])
    await b.key('Escape')
    await sleep(300)

    await b.js(`const s = window.__cliqueState, t = s.tasks.tickets.find(t=>t.id===1); t.status='check'; window.__cliqueEmit('state',s); await wait(200); tasks.open('1'); q('[data-rv-toggle=worked]').click(); await wait()`)
    check('a clone has its own row under its original, numbered', await b.js(`return lanes()`), ['Milo did it', 'Milo2 a clone', 'Theo helped', 'June triaged it'])
    check('sent back once is said', await b.js(`return [...document.querySelectorAll('.rv-took span')].map((s) => s.textContent).includes('sent back once')`), true)

    await b.js(`const s = window.__cliqueState; s.tasks.tickets = s.tasks.tickets.filter(t=>t.status==='new'); window.__cliqueEmit('state',s); await wait(200)`)
    check('there is a way back to work', await b.js(`return [q('.rv-scroll h2').textContent,!!q('.rv-scroll [data-ib=tasks]')]`),['Nothing to review',true])
    const n = await open({ width: 760, height: 700 })
    await n.key('p')
    check('a narrow window keeps both tabs usable',await n.js(`return [mode(),!!q('.rv-list').offsetWidth, q('.rv-scroll').scrollWidth <= q('.rv-scroll').clientWidth]`),['review',true,true])
    // The waiting counts include tracked PRs. Returning from the PR must keep the same task.
    const flow = await open()
    await flow.js(`const s = window.__cliqueState
      const t = s.tasks.tickets.find(t => t.id === 5)
      const repo = 'github.com/example/shop'
      const url = 'https://' + repo + '/pull/45'
      t.shown = []; t.images = []
      t.repoRef = {repo, number:45, url, sha:'abc', base:'main'}
      t.reviewPulls = [{name:'example/shop', number:45, url}]
      const p = { ...t.repoRef, title:t.title, project:'example/shop', host:'github.com', ticket:t.id, key:repo+'#45', updated:t.updated, branch:'theme' }
      const call = clique.call
      const src = '${saved}'
      window.originals = []
      let fail = true
      clique.call = async (act, op, id, arg) => {
        if (act === 'repository' && id === 'refresh') return { items:[p], repos:[{id:repo,name:'example/shop'}], issues:[] }
        if (act === 'task' && op === 'reviewPull') return { state:'OPEN', files:[], checks:[],
          pictures:['One','Two','Three'].map((alt,i) => ({ alt, src:url+'#'+i, author:i === 1 ? 'rex' : null })) }
        if (act === 'task' && op === 'reviewPicture') {
          if (!arg.thumbnail) originals.push(arg.index)
          if (arg.thumbnail && !arg.index && fail) { fail = false; throw new Error('Offline') }
          if (arg.thumbnail && arg.index === 1 && !window.ready) await new Promise(r => window.finish = r)
          return src
        }
        return call(act, op, id, arg)
      }
      window.__cliqueEmit('state',s); await wait()
      tasks.openWaiting(); await wait(200)`)
    check('the open count selects the oldest review including tracked requests', await flow.js(`return [q('#pulls-tab b').textContent.trim(), current(), !!q('[data-rv=pull]'), !!q('[data-rv=accept]')]`), ['2','5',true,false])
    check('skeletons and errors have the same height, without loading text or original requests', await flow.js(`
      const a = q('.rv-tile.failed'), b = q('.rv-tile.shimmer')
      return [a?.offsetHeight > 110, b?.offsetHeight === a?.offsetHeight, b?.textContent, a?.title.includes('Offline'), originals]`), [true,true,'',true,[]])
    await flow.js(`window.ready = true; finish(); q('.rv-tile.failed').click(); await wait(300)`)
    check('Retry replaces the error in place, no thumbnail is a link', await flow.js(`return [document.querySelectorAll('.ib-proof .rv-tile img').length, !!q('.ib-proof a .rv-tile'), originals]`), [3,false,[]])
    await flow.js(`q('.rv-tile:nth-child(2)').focus()`)
    await flow.key('Enter', { text:'\r' })
    check('the viewer reads only this original and the next, and never launches a browser on entry', await flow.js(`return [q('.fxv')?.getAttribute('aria-label'), q('.fxv .fx-what small')?.textContent, originals, opened, q('[data-fxv=show]')?.hidden]`), ["Two, rex's comment on PR #45, 2 of 3","rex's comment on PR #45" ,[1,2],[],true])
    await flow.key('Tab')
    await flow.key('Right')
    check('focus stays inside and advancing reuses the preload', await flow.js(`return [q('.fxv').contains(document.activeElement), q('.fxv-count').textContent, originals]`), [true,'3 of 3',[1,2]])
    await flow.js(`q('[data-fxv=open]').click(); q('.fxv-stage').click(); await wait()`)
    check('only explicit Open in browser opens a URL, backdrop restores focus', await flow.js(`return [opened, !!q('.fxv'), document.activeElement === q('.rv-tile:nth-child(2)')]`), [['https://github.com/example/shop/pull/45#2'],false,true])
    await flow.key('j')
    check('J reaches the newer review', await flow.js(`return current()`), '4')
    await flow.js(`q('.nav-needs .need-badge').click(); await wait(200)`)
    check('Needs You handles a blocking question first', await flow.js(`return !q('.tasks-view').offsetWidth`), true)
    await flow.js(`const s = window.__cliqueState
      s.feed = s.feed.filter(e => e.kind !== 'ask')
      for (const a of s.agents) if (a.status === 'waiting') a.status = 'idle'
      window.__cliqueEmit('state',s); await wait()
      q('.nav-needs .need-badge').click(); await wait(180)`)
    check('after questions, Needs You opens the oldest task', await flow.js(`return [!!q('.tasks-view').offsetWidth, current()]`), [true,'5'])
    await flow.js(`window.mergeCalls = []; const call = clique.call; clique.call = async (...args) => args[0] === 'repository' && args[2] === 'merge' ? mergeCalls.push(args[3].sha) : call(...args)`)
    await flow.key('a')
    await sleep(300)
    check('A accepts the reviewed head without a dialog', await flow.js('return mergeCalls'), ['abc'])
    await flow.js(`tasks.open('5'); q('[data-rv=pull]').click(); await wait(300)`)
    check('Review request opens the tracked PR with merge checks', await flow.js(`return [q('.tasks-view').classList.contains('mode-pulls'), !!q('.pr-row[aria-current=true]'), status(5)]`), [true,true,'check'])
    await flow.key('Escape')
    check('Escape keeps the Pull requests tab open', await flow.js(`return q('.tasks-view').classList.contains('mode-pulls')`), true)
    await flow.key('t')
    check('T returns from Pull requests to work', await flow.js(`return [mode(), rows().includes('5')]`), ['work',false])
    await flow.js(`window.__cliqueEmit('focus','task:4'); await wait(160)`)
    check('a notification opens its own task', await flow.js(`return current()`), '4')
    await flow.js(`window.__cliqueEmit('focus',':needs'); await wait(160)`)
    check('the waiting pill uses the same queue', await flow.js(`return current()`), '5')

    check('no errors in the page', errors, [])
  } catch (e) {
    failed++
    console.log(`FAIL the probe itself: ${e.stack ?? e}`)
  }
  console.log(failed ? `\n${failed} failed` : '\nall ok')
  app.exit(failed ? 1 : 0)
})
