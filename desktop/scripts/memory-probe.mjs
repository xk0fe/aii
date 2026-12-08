// A workspace's memory, driven in the real dashboard on the demo clique (screenshot-preload.cjs: nothing starts,
// ~/.clique is untouched). Remember on a message (its box, real keys: Enter keeps, Esc lets go and closes nothing else,
// a fact too long can't be kept), the line it leaves in the chat and its Forget, the Memory place (in the sidebar with its
// count, ⌘6; Off / Use / Learn; adding with Enter; changing one in place, where Esc puts it back; taking one out; each
// CLI's own memory; something kept elsewhere showing at once; another workspace's; a linked computer's), and Memory in
// an agent's sheet.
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

    // ---- the Memory place --------------------------------------------------------------------------------------------
    const nav = () => js(`const b = document.querySelector('.nv[data-place=memory]'); return { n: b.querySelector('.nv-n').textContent, current: b.getAttribute('aria-current') === 'page' }`)
    const memPlace = () => js(`const v = document.querySelector('.memory-view'); const h = document.querySelector('.page-head[data-for=memory]'); return { shown: !v.classList.contains('hidden') && !h.classList.contains('hidden'), sub: h.querySelector('.ph-sub').textContent, mode: h.querySelector('.mem-mode .on')?.dataset.mode, says: v.querySelector('.mem-says').textContent, items: [...v.querySelectorAll('.mem-item .mem-text, .mem-item .mem-input')].map((x) => (x.matches('input') ? x.value : x.textContent)), cli: v.querySelector('[data-mem-cli]').checked, err: v.querySelector('.mem-err').textContent, empty: !v.querySelector('.mem-empty').classList.contains('hidden'), away: !v.querySelector('.mem-away').classList.contains('hidden') }`)
    check('the sidebar has Memory among the places, with how many are kept', await nav(), { n: '3', current: false })
    await js(`document.querySelector('.nv[data-place=memory]').click(); await wait(400)`)
    const p0 = await memPlace()
    check('Memory opens as a place: its header says how many, how it is used (Use), what is kept', [p0.shown, p0.sub, p0.mode, p0.items.length, p0.cli, (await nav()).current], [true, '3 of 40 kept', 'use', 3, false, true])
    check('⌘6 opens it too', await js(`document.querySelector('.nv[data-place=tasks]').click(); await wait(200); document.dispatchEvent(new KeyboardEvent('keydown', { key: '6', metaKey: true, ctrlKey: ${process.platform !== 'darwin'}, bubbles: true })); await wait(300); return localStorage.getItem('clique.place')`), 'memory')
    await js(`document.querySelector('.page-head[data-for=memory] [data-mode=learn]').click(); await wait(300)`)
    check('Learn: sent at once, and its line says agents keep what they learn', [await calls('set'), (await memPlace()).mode, (await memPlace()).says.startsWith('Its agents get it, and keep what they learn')], [[['memory', 'set', 'storefront', { mode: 'learn' }]], 'learn', true])
    // one more, with Enter: kept at once, and the sidebar's count goes up
    await js(`document.querySelector('.memory-view [data-mem-new]').focus()`)
    await typeIn('Ship on Fridays only before noon.')
    await key('Enter')
    await sleep(300)
    const p1 = await memPlace()
    check('Enter in the field keeps it at once; the field empties; the count says 4', [p1.items.at(-1), p1.items.length, await js(`return document.querySelector('.memory-view [data-mem-new]').value`), (await nav()).n, (await calls('set')).at(-1)[3]], ['Ship on Fridays only before noon.', 4, '', '4', { add: ['Ship on Fridays only before noon.'] }])
    // the same again: said, not sent
    await js(`document.querySelector('.memory-view [data-mem-new]').focus()`)
    await typeIn('ship on fridays only before noon.')
    await key('Enter')
    check('kept already: said, and nothing sent', [(await memPlace()).err, (await calls('set')).length], ["That's kept already", 2])
    await js(`document.querySelector('.memory-view [data-mem-new]').value = ''`)
    // changed in place: Esc puts back what it said
    await js(`document.querySelector('.memory-view [data-mem-edit="1"]').click(); await wait()`)
    await js(`document.querySelector('.memory-view .mem-input').select()`)
    await typeIn('Something else entirely')
    await key('Escape')
    check('Esc while changing one puts back what it said, and nothing is sent', [(await memPlace()).items[0], (await calls('set')).length, await js(`return localStorage.getItem('clique.place')`)], ['Deploys go through staging first: Rex builds, Iris signs off, then it goes live.', 2, 'memory'])
    // too long: stays in the field with the reason, nothing sent
    await js(`document.querySelector('.memory-view [data-mem-edit="1"]').click(); await wait()`)
    await js(`document.querySelector('.memory-view .mem-input').select()`)
    await typeIn('z'.repeat(330))
    await key('Enter')
    const p2 = await memPlace()
    check('words that can\'t be kept stay in the field with the reason; nothing sent', [p2.items[0].length, p2.err.startsWith('A memory is one fact'), (await calls('set')).length], [330, true, 2])
    await js(`document.querySelector('.memory-view .mem-input').select()`)
    await typeIn('Deploys go through staging first.')
    await key('Enter')
    await sleep(300)
    check('Enter with words that can be: sent as a change to that one alone', [(await memPlace()).items[0], (await calls('set')).at(-1)[3], (await memPlace()).err], ['Deploys go through staging first.', { edit: { 1: 'Deploys go through staging first.' } }, ''])
    // taken out, and each CLI's own switched on
    await js(`document.querySelector('.memory-view [data-mem-forget="2"]').click(); await wait(300); document.querySelector('.memory-view [data-mem-cli]').click(); await wait(300)`)
    const p3 = await memPlace()
    check('× takes one out; the switch goes on; each sent at once', [p3.items, p3.cli, (await calls('set')).slice(-2).map((c) => c[3]), (await nav()).n], [['Deploys go through staging first.', 'The cart and checkout read totals from the order API, never their own sums.', 'Ship on Fridays only before noon.'], true, [{ remove: ['2'] }, { cli: true }], '3'])
    // something kept in the chat while the place is open shows here, and in the count
    await js(`await clique.call('memory', 'remember', null, { text: 'Kept while Memory was open' }); await wait(400)`)
    check('kept elsewhere meanwhile: here at once, and counted', [(await memPlace()).items.at(-1), (await nav()).n], ['Kept while Memory was open', '4'])
    // one of a linked computer's: its memory is there (Storefront, as if it were another computer's)
    await js(`const s = window.__cliqueState; s.workspace = { ...s.workspace, ownerName: 'Workstation', ownerOnline: true }; window.__cliqueEmit('state', s); await wait(400)`)
    const p5 = await memPlace()
    check("a linked computer's workspace: kept on that computer, no switch, no count", [p5.away, await js(`return document.querySelector('.memory-view .mem-away h2').textContent`), await js(`return document.querySelector('.page-head[data-for=memory] .mem-mode').classList.contains('hidden')`), (await nav()).n], [true, 'Kept on Workstation', true, ''])
    await js(`window.__cliqueShow('storefront'); window.__cliqueEmit('state', window.__cliqueState); await wait(500)`)
    check('back as its own: the list, and the count', [(await memPlace()).items.length, (await nav()).n], [4, '4'])
    // another workspace: its own (none yet), with the empty state, and what was being written for this one stays behind
    await js(`document.querySelector('.memory-view [data-mem-new]').value = 'For Storefront only'`)
    await js(`window.__cliqueShow('docs'); window.__cliqueEmit('state', window.__cliqueState); await wait(500)`)
    const p4 = await memPlace()
    check('another workspace: its own memory, none yet, said so; no count in the sidebar; the field empty', [p4.items.length, p4.empty, p4.sub, (await nav()).n, await js(`return document.querySelector('.memory-view [data-mem-new]').value`)], [0, true, 'Nothing kept yet', '', ''])
    await js(`window.__cliqueShow('storefront'); window.__cliqueEmit('state', window.__cliqueState); await wait(500)`)
    check('back on Storefront: its list again', (await memPlace()).items.length, 4)
    // the dashboard opened again where it was: on Memory
    win.webContents.reload()
    await new Promise((r) => win.webContents.once('did-finish-load', r))
    await sleep(900)
    check('opened again, it is on Memory, as it was left', [(await memPlace()).shown, (await nav()).current], [true, true])
    await js(`window.__calls = []; const call = clique.call; clique.call = (a, ...args) => { if (a === 'memory' || a === 'update') window.__calls.push([a, ...JSON.parse(JSON.stringify(args ?? []))]); return call(a, ...args) }`)
    await js(`document.querySelector('.nv[data-place=chat], [data-place=chat]')?.click(); goPlace('chat'); await wait(300)`)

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
