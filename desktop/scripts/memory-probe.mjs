// A workspace's memory, driven in the real dashboard on the demo clique (screenshot-preload.cjs: nothing starts,
// ~/.clique is untouched). Remember on a message (its box, real keys: Enter keeps, Esc lets go and closes nothing else,
// a fact too long can't be kept), the line it leaves in the chat and its Forget, the workspace's Settings > Memory
// (Off / Use / Learn, adding with Enter without saving the sheet, changing one in place where Esc puts it back and keeps
// the sheet open, taking one out, each CLI's own memory, Save and Cancel), and Workspace memory in an agent's sheet.
// Prints ok / FAIL lines and exits 1 when one failed. Run: npm run probe:memory
// (electron scripts/memory-probe.mjs [another desktop folder]: the same checks against another checkout's UI.)
import { app, BrowserWindow } from 'electron'
import './quiet.mjs' // no beeps, no sound from its pages
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

setTimeout(() => (console.log('FAIL the probe took too long'), app.exit(1)), 90_000)
const given = process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('memory-probe.mjs') && a !== '.')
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
    win.focus()
    win.webContents.focus()
    const js = (code) => win.webContents.executeJavaScript(`(async () => { const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms)); ${code} })()`)
    // real keys, as a person presses them
    const key = async (keyCode, modifiers = []) => {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
      await sleep(150)
    }
    const typeIn = async (text) => (win.webContents.insertText(text), sleep(120))
    // every memory call and agent update the page makes
    await js(`window.__calls = []; const call = clique.call; clique.call = (a, ...args) => { if (a === 'memory' || a === 'update') window.__calls.push([a, ...JSON.parse(JSON.stringify(args ?? []))]); return call(a, ...args) }`)
    const calls = (op) => js(`return window.__calls.filter((c) => c[0] === 'memory' ? c[1] === ${JSON.stringify(op)} : ${JSON.stringify(op)} === 'update')`)
    const box = () => js(`const b = document.querySelector('.remember-box:not(.leaving)'); return b ? { text: b.querySelector('textarea').value, focused: document.activeElement === b.querySelector('textarea'), keep: !b.querySelector('[data-rb-keep]').disabled, over: b.querySelector('.rb-count').classList.contains('over'), err: b.querySelector('.rb-err').textContent } : null`)

    // ---- Remember on a message -----------------------------------------------------------------------------------
    const first = await js(`const b = [...document.querySelectorAll('.feed [data-remember]')].find((x) => x.closest('.item.said:not(.mine)')); if (!b) return null; b.click(); await wait(); const e = window.__cliqueState.feed.find((x) => x.id === b.dataset.remember); return { id: b.dataset.remember, words: e.text.replace(/[*_\`#>]+/g, '').replace(/\\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ') }`)
    check('an agent\'s message has Remember among its tools', Boolean(first), true)
    const opened = await box()
    check('Remember opens a box with the message\'s words, the cursor in it, up to one fact\'s length', [Boolean(opened), opened?.text.startsWith(first.words), opened?.text.length <= 300, opened?.focused, opened?.keep], [true, true, true, true, true])
    await js(`document.querySelector('.remember-box textarea').select()`)
    await typeIn('The order API owns totals.')
    await key('Enter')
    check('Enter keeps what it says now, from that message, and the box goes', [await box(), await calls('remember')], [null, [['memory', 'remember', null, { text: 'The order API owns totals.', msg: first.id }]]])
    await sleep(150)
    const line = () => js(`const l = [...document.querySelectorAll('.feed .event')].find((x) => x.textContent.includes('The order API owns totals.')); return l ? { text: l.querySelector('.ev-text').textContent.trim(), forget: Boolean(l.querySelector('[data-forget]')), icon: Boolean(l.querySelector('.ev-icon svg')) } : null`)
    check('a line in the chat says you kept it, with its icon and Forget', await line(), { text: 'You kept “The order API owns totals.” in memory Forget', forget: true, icon: true })

    // the same thing again: said in the box, which stays
    await js(`document.querySelector('.feed [data-remember]').click(); await wait()`)
    await js(`document.querySelector('.remember-box textarea').select()`)
    await typeIn('the order api owns totals.')
    await key('Enter')
    const dup = await box()
    check('kept already: said in the box, which stays open', [Boolean(dup), dup?.err], [true, 'Already kept.'])
    // too long: it can't be kept, Enter does nothing, the count says so
    await js(`document.querySelector('.remember-box textarea').select()`)
    await typeIn('x'.repeat(301))
    const long = await box()
    check('a fact too long: Remember is off and the count says so', [long?.keep, long?.over], [false, true])
    await key('Enter')
    check('...and Enter keeps nothing', (await calls('remember')).length, 2)
    // Esc lets it go, and nothing under it closes with it
    const place = await js(`return localStorage.getItem('clique.place')`)
    await key('Escape')
    check('Esc closes the box and nothing else', [await box(), await js(`return localStorage.getItem('clique.place')`), await js(`return Boolean(document.querySelector('dialog[open]'))`)], [null, place, false])
    // Tab to Cancel, then Enter: that's Cancel's Enter, nothing is kept
    await js(`document.querySelector('.feed [data-remember]').click(); await wait(); document.querySelector('.remember-box [data-rb-cancel]').focus()`)
    // (Enter as a keyboard gives it, char and all: that's what presses a focused button)
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
    win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
    await sleep(250)
    check('Tab to Cancel and Enter cancels, and keeps nothing', [await box(), (await calls('remember')).length], [null, 2])
    // what the box starts with: Markdown's marks go, words like NODE_ENV, #482, C# and a > b stay
    await js(`const s = window.__cliqueState; s.feed.push({ id: 'pf1', kind: 'reply', from: 'Ada', to: 'you', text: '**Set** \`NODE_ENV=production\` for #482; C# stays, and a > b in date_fmt.ts', ts: Date.now() }); window.__cliqueEmit('state', s); await wait(400); document.querySelector('#m-pf1 [data-remember]').click(); await wait()`)
    check('the box keeps words as written: NODE_ENV, #482, C#, a > b, date_fmt.ts', (await box())?.text, 'Set NODE_ENV=production for #482; C# stays, and a > b in date_fmt.ts')
    await key('Escape')
    // a press outside lets it go too
    await js(`document.querySelector('.feed [data-remember]').click(); await wait()`)
    win.webContents.sendInputEvent({ type: 'mouseDown', x: 640, y: 30, button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseUp', x: 640, y: 30, button: 'left', clickCount: 1 })
    await sleep(250)
    check('a press outside closes it', await box(), null)

    // Forget on the line
    await js(`[...document.querySelectorAll('.feed .event')].find((x) => x.textContent.includes('The order API owns totals.')).querySelector('[data-forget]').click(); await wait(250)`)
    check('Forget takes it out, and the line says so, without Forget', [(await calls('forget')).map((c) => c[3]), await line()], [['4'], { text: 'You kept “The order API owns totals.” in memory (forgotten since)', forget: false, icon: true }])

    // ---- the workspace's Settings > Memory -------------------------------------------------------------------------
    const sheet = () => js(`const s = document.querySelector('#ws'); const sec = s.querySelector('[data-sec=memory]'); return { open: s.open, hidden: sec.classList.contains('hidden'), loading: sec.classList.contains('loading'), mode: sec.querySelector('[data-mem-mode] .on')?.dataset.v, note: sec.querySelector('[data-mem-note]').textContent, items: [...sec.querySelectorAll('.ws-mem-item .ws-mem-text, .ws-mem-item .ws-mem-input')].map((x) => (x.matches('input') ? x.value : x.textContent)), cli: sec.querySelector('[data-mem-cli]').checked, count: sec.querySelector('[data-mem-count]').textContent, err: s.querySelector('[data-ws-err]').textContent }`)
    await js(`workspaces.settings(); await wait(300)`)
    const s0 = await sheet()
    check('Settings: Memory has what the workspace keeps, used as Use, each CLI\'s own off', [s0.open, s0.hidden, s0.loading, s0.mode, s0.items.length, s0.cli, s0.count], [true, false, false, 'use', 3, false, '3 of 40'])
    await js(`document.querySelector('#ws [data-mem-mode] [data-v=learn]').click(); await wait()`)
    check('Learn: picked, and its line says agents keep what they learn', [(await sheet()).mode, (await sheet()).note.startsWith('Its agents get it, and keep what they learn')], ['learn', true])
    // one more, with Enter: added to the list, the sheet stays open and nothing is saved yet
    await js(`document.querySelector('#ws [data-mem-new]').focus()`)
    await typeIn('Ship on Fridays only before noon.')
    await key('Enter')
    const s1 = await sheet()
    check('Enter in the field adds it, without saving or closing the sheet', [s1.open, s1.items.at(-1), s1.items.length, (await calls('set')).length], [true, 'Ship on Fridays only before noon.', 4, 0])
    // changed in place: Esc puts back what it said and keeps the sheet open
    await js(`document.querySelector('#ws [data-mem-edit="0"]').click(); await wait()`)
    await js(`document.querySelector('#ws [data-mem-input="0"]').select()`)
    await typeIn('Something else entirely')
    await key('Escape')
    const s2 = await sheet()
    check('Esc while changing one puts back what it said, and the sheet stays open', [s2.open, s2.items[0]], [true, 'Deploys go through staging first: Rex builds, Iris signs off, then it goes live.'])
    await js(`document.querySelector('#ws [data-mem-edit="0"]').click(); await wait()`)
    await js(`document.querySelector('#ws [data-mem-input="0"]').select()`)
    await typeIn('Deploys go through staging first.')
    await key('Enter')
    check('Enter keeps the new words', (await sheet()).items[0], 'Deploys go through staging first.')
    // too long: said, not added
    await js(`document.querySelector('#ws [data-mem-new]').focus()`)
    await typeIn('y'.repeat(301))
    await key('Enter')
    const s3 = await sheet()
    check('one too long is said, and not added', [s3.items.length, s3.err.startsWith('A memory is one fact')], [4, true])
    await js(`const f = document.querySelector('#ws [data-mem-new]'); f.value = ''`)
    // taken out, and each CLI's own switched on
    await js(`document.querySelector('#ws [data-mem-forget="1"]').click(); await wait(); document.querySelector('#ws [data-mem-cli]').click(); await wait()`)
    check('× takes one out; the switch is on', [(await sheet()).items, (await sheet()).cli], [['Deploys go through staging first.', 'The cart and checkout read totals from the order API, never their own sums.', 'Ship on Fridays only before noon.'], true])
    await js(`document.querySelector('#ws [data-ws-save]').click(); await wait(400)`)
    check('Save sends only what changed: how it is used, the switch, one added, one changed, one taken out', await calls('set'), [['memory', 'set', 'storefront', { mode: 'learn', cli: true, add: ['Ship on Fridays only before noon.'], edit: { 1: 'Deploys go through staging first.' }, remove: ['2'] }]])
    check('...and the sheet closes', (await sheet()).open, false)
    await js(`workspaces.settings(); await wait(300)`)
    const s4 = await sheet()
    check('opened again: as it was saved', [s4.mode, s4.items.length, s4.cli], ['learn', 3, true])
    // Cancel: nothing sent
    await js(`document.querySelector('#ws [data-mem-mode] [data-v=off]').click(); await wait(); document.querySelector('#ws .sheet-foot [data-close]').click(); await wait(300)`)
    check('Cancel sends nothing', (await calls('set')).length, 1)
    // a sheet with nothing changed in its memory sends no memory call on Save
    await js(`workspaces.settings(); await wait(300); document.querySelector('#ws [data-ws-save]').click(); await wait(400)`)
    check('Save with the memory as it was: no memory call', (await calls('set')).length, 1)
    // something kept in the chat while the sheet is open is still kept after the sheet's Save
    await js(`workspaces.settings(); await wait(300); await clique.call('memory', 'remember', null, { text: 'Kept while the sheet was open' }); await wait(200); document.querySelector('#ws [data-mem-mode] [data-v=use]').click(); await wait(); document.querySelector('#ws [data-ws-save]').click(); await wait(400)`)
    check('kept meanwhile (in the chat): still kept after Save, and its line not marked forgotten', [(await js(`return (await clique.call('memory', 'get', 'storefront')).items.map((x) => x.text)`)).includes('Kept while the sheet was open'), await js(`return window.__cliqueState.feed.find((e) => e.memory && e.text.includes('Kept while the sheet was open'))?.forgot ?? false`)], [true, false])
    // what's left in the Add field when the sheet is cancelled doesn't come back in the next one
    await js(`workspaces.settings(); await wait(300); document.querySelector('#ws [data-mem-new]').focus()`)
    await typeIn('Storefront only: prices are in cents')
    await js(`document.querySelector('#ws .sheet-foot [data-close]').click(); await wait(300); workspaces.settings(); await wait(300)`)
    const sets = (await calls('set')).length
    check('Cancel, open again: the Add field is empty', await js(`return document.querySelector('#ws [data-mem-new]').value`), '')
    await js(`document.querySelector('#ws [data-ws-save]').click(); await wait(400)`)
    check('...and Save sends no memory', (await calls('set')).length, sets)
    // one changed in place to words that can't be kept, then Save: it says why and stays open, nothing sent
    await js(`workspaces.settings(); await wait(300); document.querySelector('#ws [data-mem-edit="0"]').click(); await wait(); document.querySelector('#ws [data-mem-input="0"]').select()`)
    await typeIn('z'.repeat(330))
    const save = await js(`const r = document.querySelector('#ws [data-ws-save]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`)
    win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(save.x), y: Math.round(save.y), button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(save.x), y: Math.round(save.y), button: 'left', clickCount: 1 })
    await sleep(400)
    const s5 = await sheet()
    check('a change that can\'t be kept, then a click on Save: the sheet stays open and says why, nothing sent', [s5.open, s5.err.startsWith('A memory is one fact'), (await calls('set')).length], [true, true, sets])
    await js(`document.querySelector('#ws').close(); await wait(200)`)

    // ---- an agent's sheet: Workspace memory ---------------------------------------------------------------------
    await js(`collection.open('Ada', { at: 'setup' }); await wait(400); const adv = document.querySelector('.ed [data-act=advanced]'); if (adv && adv.getAttribute('aria-expanded') !== 'true') adv.click(); await wait(250)`)
    const row = () => js(`const r = document.querySelector('.ed .memory-row'); return r ? { on: r.querySelector('.seg .on')?.textContent, note: document.querySelector('.ed .memory-note')?.textContent } : null`)
    const r0 = await row()
    check('an agent\'s sheet has Memory under Advanced: Use it', [r0?.on, r0?.note?.includes('gets what each workspace it works in keeps')], ['Use it', true])
    await js(`document.querySelector('.ed .memory-row [data-v=ignore]').click(); await wait()`)
    const r1 = await row()
    check('Ignore it: picked, and the line says fresh eyes', [r1?.on, r1?.note?.includes('fresh eyes')], ['Ignore it', true])
    check('the folded summary says so too', await js(`return document.querySelector('.ed .ed-adv-sum').textContent.includes('no memory')`), true)
    await js(`document.querySelector('.ed [data-act=save]').click(); await wait(400)`)
    check('Save sends it with the agent\'s other changes', (await calls('update')).map((c) => c[2]), [{ memory: 'ignore' }])


    // ---- the floating chat: Esc in the box closes the box, not the chat ------------------------------------------
    const o = new BrowserWindow({ width: 420, height: 720, show: false, paintWhenInitiallyHidden: true, useContentSize: true, frame: false,
      webPreferences: { preload: path.join(root, 'scripts', 'screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
    o.webContents.on('console-message', (e) => e.level === 'error' && errors.push(`overlay: ${e.message}`))
    win.destroy() // (only now: with no window left, Electron would quit)
    await o.loadFile(path.join(root, 'ui', 'overlay.html'))
    await sleep(700)
    o.focus()
    o.webContents.focus()
    const ojs = (code) => o.webContents.executeJavaScript(`(async () => { const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms)); ${code} })()`)
    await ojs(`setOpen(true); await wait(300); const b = document.querySelector('.feed [data-remember]'); b?.click(); await wait(200)`)
    check('floating chat: Remember opens its box there too', await ojs(`return [document.body.classList.contains('open'), Boolean(document.querySelector('.remember-box:not(.leaving)'))]`), [true, true])
    o.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    o.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    await sleep(250)
    check('floating chat: Esc closes the box, and the chat stays open', await ojs(`return [document.body.classList.contains('open'), Boolean(document.querySelector('.remember-box:not(.leaving)'))]`), [true, false])
    o.destroy()

    check('no errors in the console', errors, [])
  } catch (e) {
    failed++
    console.log(`FAIL the probe stopped: ${e?.stack ?? e}`)
    if (errors.length) console.log(errors.join('\n'))
  }
  console.log(failed ? `\n${failed} failed` : '\nall ok')
  fs.rmSync(tmp, { recursive: true, force: true })
  app.exit(failed ? 1 : 0)
})
