// The Tasks review, driven in the real dashboard on the demo clique (screenshot-preload.cjs: nothing starts, ~/.clique
// is untouched), with a real keyboard: a task that came back opens there with its receipts, J and K step through it, A
// accepts, S writes what's missing, Esc goes back; D shows what it changed, line by line; several agents each have a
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
      mode: () => (q('.tasks-view').classList.contains('mode-review') ? 'review' : q('.tasks-view').classList.contains('mode-list') ? 'list' : 'board'),
      current: () => q('.rv-row.on')?.dataset.rvOpen ?? null,
      rows: () => [...document.querySelectorAll('.rv-row')].map((r) => r.dataset.rvOpen),
      title: () => q('.rv-title')?.textContent ?? null,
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
    check('Tasks opens on the board, with a count on Review while tasks wait', await js(`return [mode(), q('.tk-waiting').textContent]`), ['board', '2'])
    // Sample any movement halfway through. A card sliding in from a hidden List
    // row is back in the right place by the time the animation finishes.
    check('List → Board keeps Review in bounds, and incoming chat preserves cards and scroll', await js(`
      const state = window.__cliqueState
      const tickets = [...state.tasks.tickets]
      const review = tickets.find(t => t.id === 5)
      for (let id = 100; id < 108; id++) tickets.push({ ...review, id, key: String(id), updated: review.updated - id })
      const push = feed => window.__cliqueEmit('state', { ...state, feed, tasks: { ...state.tasks, tickets } })
      q('.tk-views [data-mode=list]').click()
      push(state.feed)
      q('.tk-views [data-mode=board]').click()
      const card = q('.tk-board .tc[data-name="5"]'), lane = card.closest('.lane-list')
      const sample = (selector = '.tc') => {
        const board = q('.tk-board')
        const moves = board.getAnimations({ subtree: true }).filter(a => a.effect.target.matches('.tc'))
        for (const a of moves) a.currentTime = a.effect.getTiming().duration / 2
        const boxes = [...board.querySelectorAll(selector)].map(el => el.getBoundingClientRect().toJSON())
        for (const a of moves) a.finish()
        return boxes
      }
      const bounds = lane.getBoundingClientRect()
      const [box] = sample('.tc[data-name="5"]')
      lane.scrollTop = 48
      const before = sample()
      push([...state.feed, { id: 'incoming', kind: 'reply', from: 'Milo', to: 'you', text: 'Hello', ts: Date.now() }])
      const stable = card === q('.tk-board .tc[data-name="5"]') && JSON.stringify(before) === JSON.stringify(sample())
      const scroll = lane.scrollTop
      window.__cliqueEmit('state', state)
      return [box.width > 0 && box.left >= bounds.left && box.right <= bounds.right, stable, scroll]`), [true, true, 48])
    await js(`q('.tc[data-name="5"]').click(); await wait(200)`)
    check('a task that came back opens in the review, not the panel', await js(`return [mode(), current(), title(), panel()]`), ['review', '5', 'Dark mode for settings', false])
    check('the one that has waited longest is first; landed ones follow, duplicates left out', await js(`return rows()`), ['5', '4', '7', '6', '3', '1', '15'])
    check('several agents on one task each have a row: who did it, who helped, who triaged', await js(`return lanes()`), ['Milo did it', 'Ada helped', 'June triaged it'])
    check('where the time went adds up to the whole task', await js(`
      const t = window.__cliqueState.tasks.tickets.find((x) => x.id === 5)
      const x = taskTiming(t, { agents: window.__cliqueState.agents })
      return [Math.round(Object.values(x.phases).reduce((n, v) => n + v, 0) / 60000) === Math.round(x.total / 60000), Math.round(x.phases.you / 60000), x.worked > 0 && x.away > 0]`), [true, 11, true])
    check('lead with the report and keep away time separate', await js(`return [q('.rv-lead').textContent.startsWith('Done: '), q('.rv-legend').textContent.includes('not counted')]`), [true, true])
    await js(`q('[data-rv-toggle=report]').click(); await wait()`)
    await js(`window.__cliqueState.tasks.tickets.find((t) => t.id === 5).fix += ' See [the notes](https://example.com/dark-mode).'; window.__cliqueEmit('state', window.__cliqueState); await wait(200); q('.rv-say a[href]').click(); await wait(100)`)
    check('a link in what came back opens in your browser, and the review stays where it is', await js(`return [opened, current(), mode()]`), [['https://example.com/dark-mode'], '5', 'review'])

    // Review thumbnails have no intrinsic size until their image loads.
    await js(`const s = window.__cliqueState, t = s.tasks.tickets.find((x) => x.id === 5)
      const image = (n) => decodeURIComponent(new URL('../../docs/images/' + n + '.webp', location.href).pathname).replace(/^\\/(?=[A-Za-z]:)/, '')
      t.shown = ['canvas-light','canvas-dark','cover-light','cover-dark','review-light','review-dark'].map((n, i) => ({ kind: 'image', path: image(n), name: 'image ' + i }))
      t.images = [image('tasks-light')]
      window.__cliqueEmit('state', s); await wait(200)`)
    check('both galleries are visible, with four result images and a fifth button', await js(`
      const tiles = [...document.querySelectorAll('.rv-result .rv-tile')]
      return [tiles.length, tiles[0].offsetHeight, tiles[0].offsetWidth > 80, tiles[4].textContent,
        q('.rv-request .rv-tile').offsetHeight, q('.rv-request .rv-tile').offsetWidth > 80,
        !q('.rv [aria-expanded=undefined]')]`), [5, 140, true, '+2', 96, true, true])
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
    await key('Down')
    check('the down arrow reaches work under way', await js(`return [status(current() * 1), Boolean(q('[data-rv=accept]'))]`), ['fixing', false])
    await key('Down')
    await key('Down')
    check('the down arrow reaches the landed ones', await js(`return current()`), '3')
    check('a landed task has no Accept, and can be reopened', await js(`return [Boolean(q('[data-rv=accept]')), Boolean(q('[data-rv=reopen]'))]`), [false, true])
    await key('a')
    check('A does nothing on a landed task', await js(`return [current(), status(3)]`), ['3', 'done'])
    await key('k')
    await key('k')
    await key('k')
    await key('k')
    check('K goes back up', await js(`return current()`), '5')
    await key('k')
    check('...and stops at the top', await js(`return current()`), '5')

    // ---- what changed, line by line ----
    const view = `q('.rv-tabs .on')?.dataset.rv`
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

    await key('s')
    check("S puts you in the box for what's missing", await js(`return document.activeElement.matches('[data-rv-note]')`), true)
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

    // ---- send back, accept ----
    await js(`const box = q('[data-rv-note]'); box.focus(); box.value = 'The order history page is still light.'; box.dispatchEvent(new Event('input', { bubbles: true })); await wait()`)
    await key('Enter')
    await sleep(250)
    check('Enter in the box sends it back with what you wrote, and the next one comes up', await js(`return [sent.at(-1), status(5), current(), rows()]`), [['sendBack', '5', 'The order history page is still light.'], 'fixing', '4', ['4', '5', '7', '6', '3', '1', '15']])
    check('the box is empty for the next task', await js(`return q('[data-rv-note]').value`), '')
    await key('a')
    await sleep(350)
    check('A accepts it: it lands, and stays open as landed when nothing else waits', await js(`return [sent.at(-1).slice(0, 2), status(4), current(), Boolean(q('[data-rv=reopen]')), q('.tk-waiting').textContent]`), [['accept', '4'], 'done', '4', true, ''])
    check('no review count remains after the last acceptance', await js(`return !!q('.tk-waiting').offsetWidth`), false)
    check('nothing waits now, and the list says so', await js(`return q('.rv-group .rv-none')?.textContent`), 'Nothing needs you.')
    await js(`q('[data-rv=reopen]').click(); await wait(250)`)
    check('Reopen takes a landed task back to To do', await js(`return [status(4), rows().includes('4')]`), ['new', false])

    // ---- leaving, and coming back ----
    await key('Escape')
    check('Esc goes back to the board', await js(`return mode()`), 'board')
    await key('r')
    check('R opens the review from the board', await js(`return mode()`), 'review')
    await js(`q('.tk-views [data-mode=list]').click(); await wait(200)`)
    check('the view switch leaves it for the list', await js(`return [mode(), localStorage.getItem('clique.tasks.view')]`), ['list', 'list'])
    await js(`q('.tk-views [data-mode=review]').click(); await wait(200)`)
    await key('Escape')
    check('Esc goes back to the view it was opened from', await js(`return mode()`), 'list')
    await js(`q('.tk-views [data-mode=review]').click(); await wait(200)`)
    win.webContents.reload()
    await new Promise((r) => win.webContents.once('did-finish-load', r))
    await sleep(700)
    check('the review is not what Tasks opens on next time', await win.webContents.executeJavaScript(`document.querySelector('.tasks-view').classList.contains('mode-review')`), false)

    // ---- edges: a clone, a task nothing was timed for, nothing at all, a narrow window ----
    const b = await open()
    await b.js(`q('.done-folded [data-lane=done]')?.click(); await wait(250); q('.tc[data-name="2"]').click(); await wait(400)`)
    check('a landed task the review does not list (a duplicate) opens in the panel, as itself', await b.js(`return [mode(), panel(), q('.tp .tk-id')?.textContent]`), ['board', true, '#2'])
    await b.key('Escape')
    await sleep(300)
    await b.js(`q('.tk-views [data-mode=review]').click(); await wait(200); q('[data-filter-btn]').click(); await wait(150)`)
    await b.key('a')
    await b.key('Down')
    check("with the filters open the keys are the menu's: nothing is accepted, nothing moves", await b.js(`return [status(5), current()]`), ['check', '5'])
    await b.key('Escape')
    check('Esc closes the filters first, and the review stays', await b.js(`return [mode(), q('[data-filter-pop]').classList.contains('hidden')]`), ['review', true])
    await b.js(`q('[data-filter-btn]').click(); await wait(120); q('[data-filter="kind:bug"]').click(); await wait(200)`)
    check('the filters narrow the review as they do the board', await b.js(`return rows()`), ['4', '7', '6', '3'])
    await b.js(`q('.tk-views [data-mode=list]').click(); q('.tk-views [data-mode=review]').click(); await wait()`)
    check('switching back to Review preserves its filter', await b.js(`return rows()`), ['4','7','6','3'])
    await b.key('p')
    await b.key('t')
    check('a trip to Pull requests keeps the filtered review', await b.js(`return [mode(), rows(), current()]`), ['review', ['4','7','6','3'], '4'])
    await b.js(`q('.tk-waiting').click(); await wait()`)
    check('the count explains a filter that hid the oldest review', await b.js(`return [current(), q('.rv-groups [role=status]')?.textContent]`), ['5','Filters cleared to show #5'])
    await b.key('Escape')
    await b.js(`q('.tk-views [data-mode=review]').click(); await wait(200); q('.rv-row[data-rv-open="1"]').click(); await wait(200)`)
    check('a clone has its own row under its original, numbered', await b.js(`return lanes()`), ['Milo did it', 'Milo2 a clone', 'Theo helped', 'June triaged it'])
    check('sent back once is said', await b.js(`return [...document.querySelectorAll('.rv-took span')].map((s) => s.textContent).includes('sent back once')`), true)
    await b.js(`const t = window.__cliqueState.tasks.tickets.find((x) => x.id === 3); delete t.time; delete t.moves; window.__cliqueEmit('state', window.__cliqueState); await wait(150); q('.rv-row[data-rv-open="3"]').click(); await wait(200)`)
    check('a task from before the time was kept says so, and still shows what came back', await b.js(`return [/Working time wasn't recorded/.test(q('.rv-time').textContent), Boolean(q('.rv-lead')), q('.rv-row[data-rv-open="3"] .rv-row-n').textContent]`), [true, true, ''])
    await b.js(`const s = window.__cliqueState; s.tasks.tickets = s.tasks.tickets.filter((t) => t.status === 'new'); window.__cliqueEmit('state', window.__cliqueState); await wait(200)`)
    check('with nothing that came back, the review says what will come here', await b.js(`return [q('.rv').classList.contains('none'), q('.rv .empty-state b')?.textContent, getComputedStyle(q('.rv-bar')).display]`), [true, 'Nothing to review', 'none'])

    const n = await open({ width: 760, height: 700 })
    await n.js(`q('.tk-views [data-mode=review]').click(); await wait(250)`)
    check('in a narrow window the list steps aside and the receipt is one column', await n.js(`return [getComputedStyle(q('.rv-list')).display, getComputedStyle(q('.rv-scroll')).flexDirection, q('.rv-scroll').scrollWidth <= q('.rv-scroll').clientWidth]`), ['none', 'column', true])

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
      q('.tk-views [data-mode=review]').click(); await wait(200)
      q('.rv-row[data-rv-open="3"]').click(); await wait()
      q('.tk-waiting').click(); await wait(200)`)
    check('from Landed the open count selects the oldest review including tracked requests', await flow.js(`return [q('.tk-waiting').textContent.trim(), current(), !!q('[data-rv=pull]'), !!q('[data-rv=accept]')]`), ['2','5',true,false])
    check('skeletons and errors have the same height, without loading text or original requests', await flow.js(`
      const a = q('.rv-tile.failed'), b = q('.rv-tile.shimmer')
      return [a?.offsetHeight, b?.offsetHeight, b?.textContent, a?.title.includes('Offline'), originals]`), [140,140,'',true,[]])
    await flow.js(`window.ready = true; finish(); q('.rv-tile.failed').click(); await wait(300)`)
    check('Retry replaces the error in place, no thumbnail is a link', await flow.js(`return [document.querySelectorAll('.rv-result .rv-tile img').length, !!q('.rv-result a .rv-tile'), originals]`), [3,false,[]])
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
    check('T returns from Pull requests to the review', await flow.js(`return [mode(), current()]`), ['review','5'])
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
