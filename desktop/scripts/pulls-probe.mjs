// Drive the real Tasks page with a demo queue. No agents, provider writes, or real workspace.
import { app, BrowserWindow } from 'electron'
import './quiet.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-review-'))
app.setPath('userData', tmp)
const pause = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms))

function setup() {
  const state = window.__cliqueState
  const repo = 'github.com/shop/storefront'
  const items = Array.from({ length: 100 }, (_, i) => {
    const number = 204 + i
    const [title, branch] = [
      ['Play attached recordings in chat', 'feature/inline-recordings'],
      ['Fix rounding on partial refunds', 'fix/refund-rounding'],
      ['Remember the last delivery address', 'feature/saved-address'],
      ['Keep focus inside the cart sheet', 'fix/cart-focus'],
      ['Add receipts to the order history', 'feature/receipts'],
      ['Update the discount field on mobile', 'fix/coupon-field'],
    ][i] ?? ['Update storefront translations', 'translations-' + i]
    return {
      title, branch, number, base: 'main', repo, project: 'shop/storefront', host: 'github.com',
      ticket: 101 + i, sha: '781ea14c92', key: repo + '#' + number, url: 'https://' + repo + '/pull/' + number,
      conflict: i === 1, draft: i === 2, checks: i === 4 ? 'failed' : 'passed',
      updated: Date.now() - (i + 5) * 60000, author: [1, 2, 4].includes(i) ? 'Theo' : 'iris', added: 86, removed: 19, files: 2,
      images: [{ alt: 'Light appearance', src: 'a' }, { alt: 'Dark appearance', src: 'b' }],
      body: 'Review recordings in the same message as the screenshots.\n\n### Verification\n- Checked playback in both appearances.\n- Verified that the playhead stays put when a message arrives.',
    }
  })
  for (const p of items) state.tasks.tickets.push({
    ...state.tasks.tickets[0], id: p.ticket, key: String(p.ticket), status: 'check', kind: 'feature', title: p.title,
    owner: 'Iris', fixer: null, fix: null, images: [], repoRef: { repo, number: p.number, branch: p.branch, url: p.url },
  })
  items.push({ key: repo + ':account', repo, project: 'shop/storefront', branch: 'account', sha: '01234', title: 'Initial revision', updated: Date.now() })
  const call = clique.call
  window.actions = []
  window.viewerLogin = 'theo'
  window.confirm = () => false
  clique.call = async (action, ...args) => {
    if (action === 'trackMessage') {
      state.tasks.tickets[0].messages = [args[1]]
      window.__cliqueEmit('state', state)
      return state.tasks.tickets[0].id
    }
    if (action !== 'repository') return call(action, ...args)
    const [, op, arg] = args
    if (op === 'refresh' && window.offline) throw new Error('Offline')
    if (op === 'refresh') return {
      items, repos: [{ id: repo, name: 'shop/storefront', host: 'github.com' }],
      viewers: { 'github.com': window.viewerLogin }, issues: [],
    }
    if (op === 'image') return window.images[arg.index]
    if (op === 'changes') return { files: ['order.js', 'shipping.js'].map((file) => ({ file, hunks: [{ a: 1, b: 1, lines: [['+', 'new line']] }] })) }
    if (op === 'comments') return [{ author: 'Iris', text: 'This is ready', at: Date.now() }]
    window.actions.push([op, arg])
    if (op === 'merge') {
      const ticket = state.tasks.tickets.find((t) => t.id === items.find((p) => p.key === arg.key).ticket)
      ticket.status = 'done'
      ticket.repoRef.closed = true
      window.__cliqueEmit('state', state)
    }
    if (op === 'track') return 1
    if (op === 'send') {
      const ticket = state.tasks.tickets.find((t) => t.id === items.find((p) => p.key === arg.key).ticket)
      Object.assign(ticket, { status: 'fixing', fixer: 'Iris', contributors: ['Iris', 'Theo'] })
      window.__cliqueEmit('state', state)
      return { owner: 'Iris', resumed: true }
    }
  }
  window.__cliqueEmit('state', state)
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 920, show: false, frame: false, paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(root, 'scripts/screenshot-preload.cjs'), contextIsolation: false, sandbox: false, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message) })
  const js = (body) => win.webContents.executeJavaScript(`(() => { const q = (sel) => document.querySelector(sel); ${body} })()`)
  const click = async (sel) => { await js(`q('${sel}').click()`); await pause() }
  const key = async (keyCode) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
    if (keyCode === 'Enter' || keyCode === 'Space') win.webContents.sendInputEvent({ type: 'char', keyCode: keyCode === 'Enter' ? '\r' : ' ' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
    await pause()
  }
  const shot = async (name) => {
    if (process.env.CLIQUE_PROBE_DIR) fs.writeFileSync(path.join(process.env.CLIQUE_PROBE_DIR, name + '.png'), (await win.webContents.capturePage()).toPNG())
  }
  try {
    await win.loadFile(path.join(root, 'ui/dashboard.html'))
    await pause(600)
    const images = ['light', 'dark'].map((theme) => 'data:image/webp;base64,' + fs.readFileSync(path.join(root, '../docs/images/embeds-' + theme + '.webp')).toString('base64'))
    await js(`window.images = ${JSON.stringify(images)}; (${setup.toString()})()`)
    await click('[data-place=tasks]')
    const activeTab = () => js("return q('.tk-tabs [aria-selected=true]').id")
    const activeView = () => js("return q('.tk-views [aria-checked=true]').dataset.mode")
    const count = () => js("return q('#pulls-tab b').textContent")
    assert.equal(await activeTab(), 'tasks-tab')
    // The queue refreshes on Tasks before Pull requests has ever been opened.
    assert.equal(await count(), '100')
    assert.match(await js("return q('#pulls-tab').title"), /As of/)
    assert.equal(await js("return Number(q('#tasks-tab b').textContent) === window.__cliqueState.tasks.tickets.filter(t => t.status !== 'done').length"), true)
    await js("q('.tk-views [data-mode=board]').focus()")
    await key('Right')
    assert.equal(await activeView(), 'list')
    await key('b')
    assert.equal(await activeView(), 'board')
    await key('l')
    await js("q('#tasks-tab').focus()")
    await key('Right')
    assert.equal(await js('return document.activeElement.id'), 'pulls-tab')
    assert.equal(await activeTab(), 'tasks-tab')
    await key('Enter')
    assert.equal(await activeTab(), 'pulls-tab')
    await key('Escape')
    assert.equal(await activeTab(), 'pulls-tab')
    await key('p')
    assert.equal(await activeTab(), 'pulls-tab')
    assert.equal(await js("return !!q('.ph-tools [data-pr=refresh]').offsetWidth && !q('.pr-tools [data-pr=refresh]') && !q('.tk-views').offsetWidth && !q('[data-new-task]').offsetWidth"), true)
    await key('Left')
    await key('Space')
    assert.equal(await activeView(), 'list')
    await click('[data-pulls]')
    await click('[data-pr=refresh]')
    await pause(350)
    const mine = '.pr-mine'
    const authorView = () => js(`return [q('.pr-mine').getAttribute('aria-pressed'), q('.pr-mine b').textContent, document.querySelectorAll('.pr-row').length]`)
    assert.deepEqual(await authorView(), ['true', '3', 3])
    assert.equal(await count(), '100')
    assert.match(await js("return q('.pr-mine').title"), /GitHub .*@theo/)
    await shot('mine')
    await js("const s = q('.prs [data-status]'); s.value = 'draft'; s.dispatchEvent(new Event('change', { bubbles: true }))")
    assert.deepEqual(await authorView(), ['true', '3', 1])
    await js("const box = q('.pr-query input'); box.value = 'refund'; box.dispatchEvent(new Event('input', { bubbles: true }))")
    assert.deepEqual(await authorView(), ['true', '3', 0])
    await click('.prs [data-kind=branch]')
    assert.equal(await js("return q('.pr-mine').offsetWidth"), 0)
    await click('.prs [data-kind=pull]')
    assert.deepEqual(await authorView(), ['true', '3', 3])
    await js('tasks.openRequest("101")')
    assert.equal(await js("return q('.pr-row[aria-current=true]').dataset.item"), 'github.com/shop/storefront#204')
    await key('t')
    await key('p')
    assert.deepEqual(await authorView(), ['true', '3', 3])
    await js('window.viewerLogin = "other"')
    await click('[data-pr=refresh]')
    assert.deepEqual(await authorView(), ['true', '0', 0])
    assert.match(await js("return q('.pr-head').textContent"), /No open requests by @other.*gh auth switch/)
    await js('window.viewerLogin = null')
    await click('[data-pr=refresh]')
    assert.deepEqual(await authorView(), ['false', '–', 100])
    assert.equal(await js("return q('.pr-mine').disabled"), true)
    assert.match(await js("return q('.pr-issues').textContent"), /gh auth status/)
    await js('window.viewerLogin = "theo"')
    await click('[data-pr=refresh]')
    assert.deepEqual(await authorView(), ['true', '3', 3])
    await click(mine)
    const workspace = async (other) => {
      await js(`const s = window.__cliqueState; tasks.render(${other ? "{ ...s, workspace: { ...s.workspace, id: 'other' } }" : "s"})`)
      await pause()
    }
    await workspace(true)
    assert.deepEqual(await authorView(), ['true', '3', 3])
    await workspace(false)
    assert.deepEqual(await authorView(), ['false', '3', 100])
    assert.equal(await js("return document.querySelectorAll('.pr-row').length"), 100)
    assert.equal(await js("return document.querySelectorAll('.pr-images img').length"), 2)
    assert.equal(await js("return !!q('.pr-images a')"), false)
    assert.equal(await count(), '100') // the local branch has no request
    await click('[data-board-menu]')
    assert.equal(await js("return q('.tk-pop').textContent.includes('Open on GitHub') && !q('.tk-pop').textContent.includes('Close all')"), true)
    await key('Escape')
    await key('j')
    const selected = () => js("return q('.pr-row[aria-current=true]').dataset.item")
    const second = await selected()
    await key('t')
    assert.equal(await activeView(), 'list')
    await key('p')
    assert.equal(await selected(), second)
    await key('k')
    await js("q('.pr-query input').focus()")
    await key('t')
    assert.equal(await activeTab(), 'pulls-tab')
    await js("document.activeElement.blur()")
    await click('.pr-images .rv-tile')
    assert.equal(await js("return q('.fxv-count').textContent"), '1 of 2')
    await key('Escape')
    assert.equal(await js("return !!q('.fxv')"), false)
    await shot('pulls')
    await js("const box = q('.pr-query input'); box.value = 'refund'; box.dispatchEvent(new Event('input', { bubbles: true }))")
    assert.equal(await js("return document.querySelectorAll('.pr-row').length"), 1)
    assert.equal(await count(), '100')
    await js("const box = q('.pr-query input'); box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true }))")
    await click('.pr-row')
    await js("const s = q('.prs [data-status]'); s.value = 'failed'; s.dispatchEvent(new Event('change', { bubbles: true }))")
    assert.equal(await js("return document.querySelectorAll('.pr-row').length"), 1)
    await js("const s = q('.prs [data-status]'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true }))")
    await click('[data-tab=changes]')
    await click('.pr-content details:nth-child(2) summary')
    assert.equal(await js("return document.querySelectorAll('.pr-content .df-line').length"), 2)
    await click('[data-tab=comments]')
    assert.match(await js("return q('.pr-content').textContent"), /ready/)
    await click('[data-tab=overview]')
    await js("const box = q('[data-feedback]'); box.value = 'Add a test'; box.dispatchEvent(new Event('input', { bubbles: true }))")
    await key('j')
    assert.equal(await js("return q('[data-feedback]').value"), '')
    assert.equal(await js("return q('[data-pr=merge]').disabled"), false)
    await click('[data-pr=send]')
    assert.equal(await js('return actions[0][1].key'), 'github.com/shop/storefront#205')
    await click('[data-pr=merge]')
    assert.match(await js("return q('.mg-strip').textContent"), /still a draft/)
    await click('[data-mg=cancel]')
    await key('k')
    await key('k')
    assert.equal(await js("return q('[data-feedback]').value"), 'Add a test')
    await click('[data-pr=merge]')
    assert.equal(await js('return actions.length'), 1)
    assert.match(await js("return q('.mg-strip').textContent"), /comment won't be posted/)
    await js('window.confirm = () => true')
    await click('[data-pr=comment]')
    assert.equal(await js('return actions.at(-1)[0]'), 'comment')
    await click('[data-pr=merge]')
    assert.equal(await js('return actions.at(-1)[1].sha'), '781ea14c92')
    assert.equal(await js("return document.querySelectorAll('.pr-row').length"), 99)
    assert.equal(await count(), '99')
    assert.deepEqual(await authorView(), ['false', '3', 99])
    await click('[data-pr=details]')
    await pause(300)
    assert.equal(await js("return !!q('.tp.open [data-part]')"), true)
    await key('Escape')
    await click('.prs [data-kind=branch]')
    assert.equal(await js("return !!q('[data-pr=merge]')"), false)
    if (process.env.CLIQUE_PROBE_DIR) await pause(3300)
    await shot('branches')
    await click('[data-pr=track]')
    assert.equal(await js('return actions.at(-1)[0]'), 'track')
    await key('Escape')
    await click('.prs [data-kind=pull]')
    win.setContentSize(800, 720)
    if (process.env.CLIQUE_PROBE_DIR) await pause(3300)
    await pause(400)
    await shot('pulls-narrow')
    assert.equal(await js("return ['.pr-tools','.pr-actions','.rv-main','.pr-nav'].every((s) => { const el = q('.prs ' + s); return el.scrollWidth <= el.clientWidth })"), true)
    await key('t')
    assert.equal(await js(`
      const head = q('.page-head[data-for=tasks]')
      return head.scrollWidth <= head.clientWidth && !q('.tk-views span').offsetWidth &&
        q('.tk-waiting').offsetWidth === 7 && q('#pulls-tab').offsetWidth > 90 && !q('#pulls-tab b').offsetWidth
    `), true)
    win.setContentSize(1360, 880)
    await pause(300)
    assert.equal(await js("return !!q('.tk-views span').offsetWidth && q('.tk-waiting').offsetHeight === 16"), true)
    await key('p')
    await js("window.offline = true")
    await click('[data-pr=refresh]')
    assert.equal(await count(), '99')
    assert.match(await js("return q('#pulls-tab').title"), /couldn't refresh/)
    await click('.nv[data-channel=general]')
    await js("Array.from(document.querySelectorAll('.feed [data-track]')).at(-1).click()")
    await pause()
    await click('[data-menu-act=new]')
    assert.equal(await js("return !!q('.feed .tracked[data-ticket]')"), true)
    await js("q('.feed .tracked[data-ticket]').scrollIntoView({ block: 'center' })")
    if (process.env.CLIQUE_PROBE_DIR) await pause(3300)
    await shot('chat')
    assert.deepEqual(errors, [])
    console.log('100 requests, evidence, files, discussion, drafts, handoffs, merge, helpers, branches, narrow layout and chat passed')
    app.exit(0)
  } catch (err) {
    console.error(err, errors)
    app.exit(1)
  }
})
