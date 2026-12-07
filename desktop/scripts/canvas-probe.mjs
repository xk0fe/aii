// A canvas in the chat draws once, driven in the real dashboard on the demo clique (screenshot-preload.cjs: nothing
// starts, ~/.clique is untouched). The chat builds its messages again from html whenever anything changes, and each
// board in them used to draw itself again from the start with every message that landed (ui/canvas.js canvasHold).
// Here a board is posted, then messages land while it is drawing, after it's done, and in a thread, and its strokes
// are read each time: the ones already drawn must still show. Prints ok / FAIL lines and exits 1 when one failed.
// Run: npm run probe:canvas
// (electron scripts/canvas-probe.mjs [another desktop folder]: the same checks against another checkout's UI.)
import { app, BrowserWindow } from 'electron'
import './quiet.mjs' // no beeps, no sound from its pages
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

setTimeout(() => (console.log('FAIL the probe took too long'), app.exit(1)), 90_000)
const given = process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('canvas-probe.mjs') && a !== '.')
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

const BOARD = ['title: Script to finished video', 'sub: one command runs every stage', '1: [script + style + scene] -> [voice: Kokoro] -> [timing + captions]', '2: [picture]{yellow} -> [overlays: Remotion] -> [sound + encode: ffmpeg]', '3: [about 40 auto checks] -> [publisher]', 'no: animator checks still frames, not motion or sound', 'no: the blurred first frame is patched, cause unknown'].join('\n')

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ width: 1280, height: 900, show: false, paintWhenInitiallyHidden: true, useContentSize: true, frame: false,
      webPreferences: { preload: path.join(root, 'scripts', 'screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
    win.webContents.on('console-message', (e) => e.level === 'error' && errors.push(e.message))
    await win.loadFile(path.join(root, 'ui', 'dashboard.html'))
    await win.webContents.executeJavaScript(`localStorage.clear(); localStorage.setItem('clique.place', 'chat'); localStorage.setItem('clique.channel.' + window.__cliqueState.workspace?.id, 'general')`)
    win.webContents.reload()
    await new Promise((r) => win.webContents.once('did-finish-load', r))
    await sleep(700)
    await win.webContents.executeJavaScript(`(() => {
      const s = window.__cliqueState
      let n = 0
      const post = (text, more) => { s.feed.push({ id: 'p' + n++, kind: 'reply', from: 'Ada', to: 'you', text, ts: Date.now() + n, ...more }); window.__cliqueEmit('state', s) }
      // the board's pen strokes: how many have been drawn so far (visible), of how many
      const pens = (sel) => {
        const fig = document.querySelector(sel)
        if (!fig) return null
        const all = [...fig.querySelectorAll('.cv-pen')]
        return { fig, drawn: all.filter((p) => getComputedStyle(p).visibility === 'visible').length, of: all.length, moving: fig.getAnimations({ subtree: true }).length }
      }
      window.__p = { post, pens, s, wait: (ms) => new Promise((r) => setTimeout(r, ms)) }
    })()`)
    const js = (code) => win.webContents.executeJavaScript(`(async () => { const { post, pens, s, wait } = window.__p; ${code} })()`)
    const FIG = '.chat .feed-list figure.canvas'

    // ---- a board arrives and draws ----
    check('the chat is on #general', await js(`return document.querySelector('.channels [aria-current]')?.dataset.channel`), 'general')
    await js(`post('Here is the pipeline:\\n\\n' + ${JSON.stringify('```canvas\n' + BOARD + '\n```')})`)
    const start = await js(`await wait(30); const p = pens(${JSON.stringify(FIG)}); return p && { drawn: p.drawn, of: p.of, moving: p.moving > 0 }`)
    check('a new board starts drawing: few strokes so far, the pen moving', start && [start.drawn < start.of / 4, start.moving], [true, true])

    // ---- a message lands while it's drawing ----
    await js(`await wait(900)`)
    const before = await js(`const p = pens(${JSON.stringify(FIG)}); window.__p.old = p.fig; return p.drawn`)
    await js(`post('A message while the board draws.')`)
    const after = await js(`const p = pens(${JSON.stringify(FIG)}); return { drawn: p.drawn, same: p.fig === window.__p.old }`)
    check('the chat built its messages again (the board is a new element)', after.same, false)
    check(`partway through, a message lands: the ${before} strokes drawn are still drawn (not back to none)`, after.drawn >= before && before > 0, true)
    await js(`await wait(60)`)
    const later = await js(`return pens(${JSON.stringify(FIG)}).drawn`)
    check('...and it goes on drawing from there', later >= after.drawn, true)

    // ---- once it's done ----
    await js(`await wait(2600)`)
    const done = await js(`const p = pens(${JSON.stringify(FIG)}); return [p.drawn === p.of, p.moving]`)
    check('the board finishes: every stroke drawn, nothing moving', done, [true, 0])
    for (let i = 0; i < 3; i++) {
      await js(`post('Another message, number ${i}.')`)
      const p = await js(`const p = pens(${JSON.stringify(FIG)}); return [p.drawn === p.of, p.moving, p.fig.classList.contains('drawn')]`)
      check(`message ${i + 1} after it's done: the board stays as it is (all drawn, no pen moving)`, p, [true, 0, true])
    }
    await js(`const e = s.feed.find((x) => x.id === 'p1'); e.reactions = [{ by: 'you', emoji: '👍' }]; window.__cliqueEmit('state', s)`)
    check('a reaction on another message: the board stays as it is', await js(`const p = pens(${JSON.stringify(FIG)}); return [p.drawn === p.of, p.moving]`), [true, 0])

    // ---- another board still draws, and a changed board draws again ----
    await js(`post('A second one:\\n\\n' + ${JSON.stringify('```canvas\ntitle: Second\n1: [a] -> [b] -> [c]\n```')})`)
    const second = await js(`await wait(30); const figs = document.querySelectorAll(${JSON.stringify(FIG)}); const last = figs[figs.length - 1]; return [figs.length, last.getAnimations({ subtree: true }).length > 0, figs[0].getAnimations({ subtree: true }).length]`)
    check('a new board below draws from the start, the first stays still', second, [2, true, 0])
    await js(`const e = s.feed.find((x) => x.id === 'p0'); e.text = e.text.replace('3: [about 40 auto checks]', '3: [about 41 auto checks]'); e.canvas = { by: [], rev: 1 }; window.__cliqueEmit('state', s)`)
    // (as Hub.canvas changes it: in place, the text and canvas.rev, with no line of its own when it's the agent's own)
    check('a board its agent changes shows the change at once, drawn again', await js(`await wait(30); return document.querySelector(${JSON.stringify(FIG)}).textContent.includes('about 41')`), true)
    check('...drawn again', await js(`await wait(30); return pens(${JSON.stringify(FIG)}).moving > 0`), true)

    // ---- in a thread ----
    const THREAD = '.stage > .thread .thread-list figure.canvas'
    await js(`s.feed.push({ id: 't0', kind: 'msg', from: 'you', to: 'Ada', text: 'How does a video get made?', ts: Date.now() }, { id: 't1', kind: 'reply', from: 'Ada', text: 'Like this:\\n\\n' + ${JSON.stringify('```canvas\ntitle: In the thread\n1: [script] -> [voice] -> [picture] -> [checks]\nok: one command\n```')}, gist: 'Like this:', ts: Date.now() + 1, re: 't0', thread: 't0' }); window.__cliqueEmit('state', s); await wait(200); openThread('t0'); await wait(300); document.querySelector('.stage > .thread [data-row="t1"]').click(); await wait(2600)`)
    check('a board in a thread, opened, is drawn', await js(`const p = pens(${JSON.stringify(THREAD)}); return p && [p.drawn === p.of, p.moving]`), [true, 0])
    await js(`s.feed.push({ id: 't2', kind: 'msg', from: 'Ada', to: 'Milo', text: 'Milo, can you check the voice step?', gist: 'Milo, can you check the voice step?', ts: Date.now() + 2, re: 't1', thread: 't0' }); window.__cliqueEmit('state', s); await wait(30)`)
    check('a new line in the thread: its board stays as it is', await js(`const p = pens(${JSON.stringify(THREAD)}); return p && [p.drawn === p.of, p.moving]`), [true, 0])

    check('no errors on the page', errors, [])
  } catch (err) {
    failed++
    console.log(`FAIL the probe stopped: ${err.stack ?? err}`)
  }
  console.log(failed ? `\n${failed} failed` : '\nall ok')
  app.exit(failed ? 1 : 0)
})
