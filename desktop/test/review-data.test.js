import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import path from 'node:path'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import { monitorPresence, recordPresence } from '../core/presence.js'
import { checkResult } from '../core/taskchecks.js'
import { reviewTicket, readReviewPull } from '../core/taskreview.js'
import { Forge } from '../core/repos.js'

const minute = 60000
test('presence merges adjacent samples, stops at lock, bounds gaps and prunes old activity', () => {
  const h = { intervals: [] }
  for (const [at, active] of [[0, true], [1, true], [2, false], [5, true], [30, false]]) recordPresence(h, at * minute, active)
  assert.deepEqual(h.intervals, [[0, 2 * minute], [5 * minute, 6 * minute]])
  recordPresence(h, 31 * 86400000, false)
  assert.deepEqual(h.intervals, [])
})

test('presence tracks idle, lock, suspend and linked activity without sharing interval history', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-presence-'))
  const monitor = new EventEmitter()
  let idle = 299
  monitor.getSystemIdleTime = () => idle
  const peer = { peer: {}, state: {} }
  const clique = { links: new Map([['remote', peer]]), changed() {}, pushComputer() {} }
  const file = path.join(dir, 'presence.json')
  const timer = monitorPresence(clique, monitor, file)
  t.after(() => { clearInterval(timer); fs.rmSync(dir, { recursive: true, force: true }) })
  assert.equal(clique.presence.active, true)
  monitor.emit('lock-screen')
  assert.equal(clique.presentUntil, 0)
  assert.equal(clique.presence.active, false)
  monitor.emit('suspend')
  monitor.emit('unlock-screen')
  assert.equal(clique.presence.active, false)
  monitor.emit('resume')
  assert.equal(clique.presence.active, true)
  idle = 300
  monitor.emit('resume')
  assert.equal(clique.presence.active, false)
  peer.state.presentUntil = Date.now() + 90000
  monitor.emit('lock-screen')
  assert.equal(clique.presence.active, true)
  assert.equal(clique.presentUntil, 0, 'a linked signal is never echoed back as our own')
  peer.peer = null
  monitor.emit('unlock-screen')
  assert.equal(clique.presence.active, false)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['since', 'intervals'])
})

const parse = (command, stdout, extra) => checkResult({ tool_input: { command }, tool_response: { stdout, ...extra } })
test('TAP summaries, failure output, duration, failed test first and bounded rows', () => {
  const log = Array.from({ length: 204 }, (_, i) => `ok ${i + 1} - check ${i}`)
  const c = parse('node --test', [...log, 'not ok 205 - shows the menu', 'duration_ms: 12', ...Array(10).fill('error details'), '# pass 204', '# fail 1', '# duration_ms 4142'].join('\n'))
  assert.deepEqual([c.name, c.status, c.passed, c.failed, c.ms, c.tests.length, c.more], ['Tests', 'failed', 204, 1, 4142, 200, 5])
  assert.deepEqual([c.tests[0].name, c.tests[0].output.length, c.tests[0].ms], ['shows the menu', 6, 12])
})

test('runner formats and unknown outcomes do not turn failures into passes', () => {
  for (const [cmd, log] of [
    ['npm test', 'ℹ pass 9\nℹ fail 1'],
    ['jest', 'Tests: 1 failed, 9 passed, 10 total'],
    ['vitest', ' Tests  1 failed | 9 passed (10)'],
    ['pytest', '=== 1 failed, 9 passed in 1s ==='],
  ]) {
    const c = parse(cmd, log)
    assert.deepEqual([c.ok, c.passed, c.failed], [false, 9, 1])
  }
  const go = parse('go test ./...', '--- PASS: Good (0.02s)\n--- FAIL: Bad (0.33s)\nFAIL')
  assert.deepEqual([go.status, go.tests[0].name, go.tests[0].ms], ['failed', 'Bad', 330])
  for (const [out, status] of [
    ['', 'unknown'], ['ok 1 - one test', 'unknown'], ['npm ERR! Test failed.', 'failed'],
    ['Error: Cannot find module', 'failed'], ['12 passing (30ms)\n3 failing', 'failed'], ['12 passing (30ms)', 'passed'],
  ]) assert.equal(parse('npm test', out, { interrupted: false }).status, status, out)
  assert.equal(parse('go test ./...', 'ok  acme/menu  0.092s').status, 'passed')
  assert.equal(parse('npm test', '# pass 10', { exitCode: 1 }).status, 'failed')
})

const url = 'https://github.com/acme/project/pull/159'
test('attachment references are scoped to the local store, deduplicated and removed from review prose only', () => {
  const body = 'User: Fix it. Screenshots: /Users/demo/.clique/attachments/a.png (task #8 card) and ~/.clique/attachments/b.jpg (task #4 card).'
  const t = reviewTicket({ body, report: body, fix: 'Done. C:\\Users\\demo\\.clique\\attachments\\done.mov', log: [{ text: url }] }, 'store')
  assert.equal(t.body, body)
  assert.equal(t.reviewText.body, 'User: Fix it.')
  assert.deepEqual(t.reviewFiles.map((f) => [f.path, f.request]), [['a.png', true], ['b.jpg', true], ['done.mov', false]].map(([f, q]) => [path.join('store', f), q]))
  assert.equal(t.reviewPulls[0].number, 159)
  assert.equal(reviewTicket({ body: '~/.clique/attachments/../../secret.png' }, 'store').reviewFiles, undefined)
})

test('a merged GitHub PR supplies the patch and CI, while mutation checks still require an open head', async () => {
  const repo = { name: 'acme/project', host: 'github.com' }
  const forge = new Forge(repo, async (bin, args) => {
    if (args[0] === 'pr') return JSON.stringify({ state: 'MERGED', headRefOid: 'abc', additions: 1, deletions: 1, statusCheckRollup: [
      { name: 'Mac', conclusion: 'SUCCESS', startedAt: '2026-01-01T00:00:00Z', completedAt: '2026-01-01T00:00:03Z' },
      { name: 'Windows', conclusion: 'FAILURE' },
    ] })
    if (args[3].includes('/files?')) return JSON.stringify([{ filename: 'menu.js', additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-old\n+new' }])
    return JSON.stringify({ state: 'closed' })
  })
  let scans = 0
  const pulls = { discover: async () => { scans++; return [repo] }, forge: () => forge }
  const t = { fix: `Menu opens. [PR #159](${url})`, log: [{ text: url }] }
  const p = await readReviewPull(pulls, t, url)
  assert.equal(p.files[0].hunks[0].lines[1][1], 'new')
  assert.equal(p.state, 'MERGED')
  await readReviewPull(pulls, t, url)
  assert.equal(scans, 1)
  await readReviewPull(pulls, t, url, 'different')
  assert.equal(scans, 2)
  assert.deepEqual(p.checks.map((c) => [c.status, c.ms]), [['passed', 3000], ['failed', null]])
  await assert.rejects(() => forge.verify({ number: 159 }), /changed/)
  await assert.rejects(() => readReviewPull(pulls, t, url + '2'), /link changed/)
  await assert.rejects(() => readReviewPull({ discover: async () => [] }, t, url), /outside/)
})

const ctx = vm.createContext({
  esc: String, md: String, mentionText: String, mentionSummary: (_, text) => text, avatarHTML: () => '', nameHTML: (a) => a.name, KIND_ICON: {}, KIND_LABEL: {}, ICONS: {},
  keys: String, filesHTML: (e) => e.files.map((f) => `[${f.name}]`).join(''), activityWords: String,
})
for (const name of ['tasktime', 'review']) vm.runInContext(fs.readFileSync(new URL(`../ui/${name}.js`, import.meta.url), 'utf8'), ctx)
const options = { agentOf: (a) => a, open: {}, expanded: new Set() }
const blank = { pulls: [], checks: [], agents: [], steps: [], files: [] }
test('a legacy review leads with the outcome and has a single cleaned request and no invented time', () => {
  const t = reviewTicket({ id: 1, status: 'done', title: 'Menu', by: 'you', updated: 100, fix: 'Menu opens. More details.',
    body: 'Redundant text', report: 'Menu\n\nUser: “Fix it.” Screenshots: ~/.clique/attachments/menu.png.' }, 'store')
  const html = ctx.rvReceiptHTML(t, blank, options)
  assert.match(html, /Done:<\/strong> menu opens\./)
  assert.match(html, /Fix it\./)
  assert.match(html, /\[menu.png\]/)
  assert.doesNotMatch(html, /Redundant text|User:|\.clique\/attachments|no questions asked/)
  assert.match(html, /Working time wasn't recorded/)
  const labels = ['Result', 'Checks', 'Changes', 'You asked', 'Time'].map((s) => html.indexOf('>' + s))
  assert.ok(labels.every((n, i) => n >= 0 && (!i || labels[i - 1] < n)))
})

test('ordinary task reports render without markup or redundant PR text, check details are collapsible', () => {
  const t = { id: 2, key: '2', title: 'Menu', status: 'check', updated: 100, fix: `**Settings** are saved. [PR #159](${url}) is open for review.` }
  const x = { ...blank, checks: [parse('npm test', 'not ok 1 - unsaved\n# fail 1')], pulls: [{ url, number: 159, loading: true }] }
  const html = ctx.rvReceiptHTML(t, x, options)
  assert.match(html, /settings are saved/)
  assert.match(html, /Reading PR #159/)
  assert.match(html, /<details class="rv-check"/)
  assert.doesNotMatch(html, /is open for review|No file changes/)
  assert.match(ctx.rvResult({ ...t, status: 'fixing' }, { ...blank, question: { text: 'Can I continue?' } }, false, []), /Has a question/)
})

test('the report collects description and comment images in order, using the repository CLI only on demand', async () => {
  const repo = { name: 'acme/project', host: 'github.com' }
  const reads = []
  const forge = {
    repo, root: 'repos/acme/project',
    reviewInfo: async () => ({ headRefOid: 'abc', body: '![First](first.png)\n![Again](https://raw.githubusercontent.com/acme/project/abc/first.png#duplicate)' }),
    readFiles: async () => ({ files: [] }),
    comments: async (n) => {
      assert.equal(n, 159)
      return [{ author: 'june', text: '<img alt="Second" src="second.png">' }, { text: '![Again](second.png) ![Third](third.png) ![Rejected](file:///private)' }]
    },
    api: async (endpoint) => {
      reads.push(endpoint)
      return { encoding: 'base64', content: 'iVBORw0KGgo=' }
    },
  }
  const pulls = { discover: async () => [repo], forge: () => forge }
  const review = () => readReviewPull(pulls, { fix: url }, url)
  const p = await review()
  assert.deepEqual(p.pictures.map((f) => f.alt), ['First', 'Second', 'Third'])
  assert.equal(p.pictures[1].author, 'june')
  assert.deepEqual(reads, [])
  assert.equal(await p.picture(0, false, p.pictures[1].id), 'data:image/png;base64,iVBORw0KGgo=')
  assert.equal(await p.picture(0, false, 'unknown'), undefined)
  assert.deepEqual(reads, ['repos/acme/project/contents/second.png?ref=abc'])
  forge.comments = async () => { throw new Error('comments permission denied') }
  assert.deepEqual((await review()).pictures.map((f) => f.alt), ['First'])
})
