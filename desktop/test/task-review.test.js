// A task's review card: the agent's report in plain words (with what it didn't check), what it showed, and what it
// changed, even when the work was done from a conversation that wasn't the task's. Against the real Hub with a fake
// runner in a throwaway CLIQUE_HOME. Run with `npm test`.
import { test, beforeEach, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.CLIQUE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-taskreview-'))
const { Hub, CONFIG, ATTACHMENTS } = await import('../core/hub.js')
const { jargonIn, doneLine, TASK_HELP } = await import('../core/tickets.js')

const CLIQUE = [{ name: 'ada', area: 'game client' }, { name: 'june', area: 'backend' }]
class FakeRunner extends EventEmitter {
  live = new Set()
  typed = []
  running = (n) => this.live.has(n)
  start = (n) => this.live.add(n)
  stop = (n) => this.live.delete(n)
  submit = (n, text) => this.typed.push({ n, text })
  write() {}
}
let hub
beforeEach(() => {
  for (const f of ['tickets.json', 'conversations.json', 'sessions.json', 'feed.jsonl']) fs.rmSync(path.join(process.env.CLIQUE_HOME, f), { force: true })
  fs.rmSync(path.join(process.env.CLIQUE_HOME, 'changes'), { recursive: true, force: true })
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, agents: CLIQUE }))
  const runner = new FakeRunner()
  hub = new Hub(runner, { bin: '/nonexistent' })
  for (const a of hub.agents.values()) (runner.live.add(a.name), (a.status = 'idle'))
})
afterEach(async () => {
  await hub.saving
  for (const a of hub.agents.values()) for (const t of ['ack', 'timer', 'readyTimer', 'steerTimer']) clearTimeout(a[t])
  for (const t of ['statsTimer', 'convoTimer', 'ticketsTimer', 'runtimeTimer']) clearTimeout(hub[t])
})
after(() => fs.rmSync(process.env.CLIQUE_HOME, { recursive: true, force: true, maxRetries: 10 }))

const task = (text = 'The pause menu crashes on level 2', owner = 'ada') => {
  hub.fileTask({ kind: 'bug', text, owner })
  return hub.tickets.all.at(-1)
}

test('what a report for the user mustn’t be full of: paths, function calls, long commands', () => {
  for (const [s, what] of [
    ['Changed core/hub.js so it links', 'file paths'],
    ['workTask() now opens one', 'function names'],
    ['env -u CLIQUE_URL node --test passes', 'shell commands'],
    ['npm run build -- --prod', 'shell commands'],
    ['node --test --experimental-vm-modules passes', 'shell commands'],
    ['Ran pnpm test --coverage --silent', 'shell commands'],
  ]) assert.equal(jargonIn(s), what, s)
  for (const s of ['The pause menu no longer crashes on level 2.', 'Make sure the menu opens; go ahead and try it.', 'Tried it on both themes, 7 and 30 days.', 'Node and git are fine words.', 'Ran npm test: 41 passed.']) assert.equal(jargonIn(s), '', s)
  assert.match(doneLine(4, true), /--unchecked "what you didn't check, if anything"/)
  assert.match(TASK_HELP, /--unchecked/)
})

test('ordinary wording and UI labels are fine, and checks can name the commands that ran', () => {
  for (const text of [
    'We moved from yarn to pnpm and installs are faster.',
    'Ran npm run lint and the screenshots, all clean.',
    'Opened it with npx playwright and saw the menu.',
    'Fixed it --mostly-- the menu opens now --again.',
    'The `Done` button now closes the sheet.',
  ]) assert.equal(jargonIn(text), '', text)
  const t = task()
  const done = ['done', String(t.id), 'The `Done` button works again.', '--checked']
  assert.throws(() => hub.taskCommand('ada', [...done, 'Checked. '.repeat(100)]), /a few sentences each/)
  const checked = 'Ran node --test --experimental-vm-modules test/menu.js and it passed.'
  hub.taskCommand('ada', [...done, checked])
  assert.equal(t.checked, checked)
})

test("an agent's done report is turned away until it's in plain words; then the review has what it checked and what it didn't", () => {
  const t = task()
  assert.throws(() => hub.taskCommand('ada', ['done', String(t.id), 'Fixed core/ui/pause.js', '--checked', 'npm test']), /not saved: the user reads this on #1's review, so write it for them in plain words, without file paths/)
  assert.equal(t.status, 'new', 'nothing was saved')
  assert.throws(() => hub.taskCommand('ada', ['done', String(t.id), 'Fixed it. '.repeat(100)]), /a few sentences each/)
  assert.equal(hub.taskCommand('ada', ['done', String(t.id), 'The pause menu opens and closes on level 2 again.', '--checked', 'Opened level 2 and paused ten times: no crash.', '--unchecked', 'Not tried on Windows.']), '#1 is waiting for the user to review it\n')
  assert.deepEqual([t.status, t.fix, t.checked, t.unchecked], ['check', 'The pause menu opens and closes on level 2 again.', 'Opened level 2 and paused ten times: no crash.', 'Not tried on Windows.'])
  // you, from your own terminal, aren't held to it
  const mine = task('Second one')
  hub.taskCommand('you', ['done', String(mine.id), 'see src/x.js'])
  assert.equal(mine.status, 'check')
})

test("an agent noting a task it was handed in a message works on it from then: its turn, its conversation, what it changes", () => {
  const t = task('Leaderboard shows yesterday', 'june')
  const june = hub.agents.get('june')
  assert.equal(june.taskNow, undefined)
  hub.taskCommand('june', ['note', String(t.id), 'It reads the cache before the refresh.'])
  assert.deepEqual(june.taskNow, { kind: 'work', id: t.id })
  assert.equal(hub.convos.june.ticket, t.id)
  assert.deepEqual([t.status, t.fixer], ['fixing', 'june'])
  // a note on someone else's task while on one's own changes nothing
  const other = task('Another', 'ada')
  hub.taskCommand('june', ['note', String(other.id), 'Saw this too.'])
  assert.deepEqual(june.taskNow, { kind: 'work', id: t.id })
  assert.equal(other.status, 'new')
})

test('leaving a note on someone else’s task does not claim it or track later turns', () => {
  const t = task()
  const june = hub.agents.get('june')
  const watched = []
  hub.changes.root = async (...args) => watched.push(args)
  for (const status of ['new', 'fixing']) {
    if (status === 'fixing') hub.tickets.move(t.id, status, 'ada', 'started')
    hub.taskCommand('june', ['note', String(t.id), 'Saw this too.'])
    assert.equal(t.status, status)
    assert.equal(june.taskNow, undefined)
    assert.equal(hub.convos.june?.ticket, undefined)
    assert.equal(hub.taskFor(june), null)
    assert.deepEqual(watched, [])
  }
  t.fixer = 'june'
  hub.taskCommand('june', ['note', String(t.id), 'I have a fix.'])
  assert.deepEqual(june.taskNow, { kind: 'work', id: t.id })
})

test('an unassigned new task can still be picked up with a note', () => {
  const t = hub.tickets.add({ text: 'Fix the menu' })
  hub.taskCommand('june', ['note', String(t.id), 'I can reproduce it.'])
  assert.deepEqual([t.status, t.fixer, hub.convos.june.ticket], ['fixing', 'june', t.id])
})

test('what it showed: the task’s own files, what was attached to its messages and replies, and what its agent attached on it', async () => {
  const shot = (name) => {
    const p = path.join(ATTACHMENTS, name)
    fs.mkdirSync(ATTACHMENTS, { recursive: true })
    fs.writeFileSync(p, 'x')
    return p
  }
  const mine = shot('2026-12-12-aaaa.png')
  hub.fileTask({ kind: 'bug', text: 'The menu looks off', owner: 'ada', images: [mine] })
  const t = hub.tickets.all.at(-1)
  hub.agents.get('ada').taskNow = { kind: 'work', id: t.id }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-taskreview-files-'))
  fs.writeFileSync(path.join(dir, 'after.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  await hub.attach('ada', [dir, 'after.png'])
  const reply = hub.feed.at(-1)
  assert.equal(reply.forTask, t.id)
  // Same agent and after the task was filed, but for another request.
  hub.agents.get('ada').taskNow = null
  fs.copyFileSync(path.join(dir, 'after.png'), path.join(dir, 'other-feature.png'))
  await hub.attach('ada', [dir, 'other-feature.png'])
  assert.equal(hub.feed.at(-1).forTask, undefined)
  // something attached elsewhere, before the task: not its
  hub.post({ kind: 'msg', from: 'june', to: 'ada', text: 'old', images: [shot('old.png')] }).ts = t.created - 1000
  hub.taskCommand('ada', ['done', String(t.id), 'The menu lines up again.', '--checked', 'Looked at it in both themes.'])
  assert.deepEqual(t.shown.map((f) => f.name), ['2026-12-12-aaaa.png', 'after.png'])
  assert.deepEqual(t.shown.map((f) => f.kind), ['image', 'image'])
  fs.rmSync(dir, { recursive: true, force: true })
})

// Wait for the actual lookup started by the command, including any tree lookups still pending.
async function finish(t) {
  const lookup = hub.foundByGit.bind(hub)
  let pending
  hub.foundByGit = (...args) => (pending = lookup(...args))
  hub.taskCommand('ada', ['done', String(t.id), 'The pause menu no longer crashes.', '--checked', 'Paused it ten times.'])
  await pending
}

test('what changed, when no turn was seen on the task: what git says changed in its agent’s folder since it was added', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-taskreview-repo-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir })
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'old.js'), 'old\n')
  fs.writeFileSync(path.join(dir, 'pause.js'), 'a\n')
  fs.writeFileSync(path.join(dir, 'deleted.js'), 'a\n')
  git('add', '-A')
  git('-c', 'user.name=Example', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Start')
  fs.unlinkSync(path.join(dir, 'deleted.js'))
  fs.writeFileSync(path.join(dir, 'old.js'), 'changed before the task\n')
  fs.utimesSync(path.join(dir, 'old.js'), new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3))
  try {
    hub.agents.get('ada').cwd = dir
    const t = task()
    t.created -= 1000 // filesystem timestamps can be coarser than the clock
    fs.writeFileSync(path.join(dir, 'pause.js'), 'b\n')
    fs.writeFileSync(path.join(dir, 'menu.js'), 'new\n')
    await finish(t)
    assert.deepEqual(Object.keys(t.time.files).sort(), ['menu.js', 'pause.js'])
    assert.equal(t.time.fromGit, true)
    hub.tickets.move(t.id, 'fixing', 'ada', 'sent back')
    const ada = hub.agents.get('ada')
    ada.taskNow = { kind: 'work', id: t.id }
    hub.clockStep(ada, { tool_name: 'Edit', tool_input: { file_path: 'actual.js' } })
    assert.deepEqual(t.time.files, { 'actual.js': 1 })
    assert.equal(t.time.fromGit, undefined)
    await hub.changes.root(t.id, dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('git uses the worktree a step ran in even when the default checkout has newer edits', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-taskreview-trees-')))
  const main = path.join(dir, 'main')
  const tree = path.join(dir, 'work')
  const git = (...args) => execFileSync('git', args, { cwd: main })
  try {
    fs.mkdirSync(main)
    git('init', '-q', '-b', 'main')
    git('-c', 'user.name=Example', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Start')
    git('worktree', 'add', '-q', '-b', 'fix', tree)
    const ada = hub.agents.get('ada')
    ada.cwd = main
    const t = task()
    t.created -= 1000
    fs.writeFileSync(path.join(tree, 'pause.js'), 'new\n')
    fs.writeFileSync(path.join(main, 'unrelated.js'), 'other work\n')
    ada.taskNow = { kind: 'work', id: t.id }
    hub.watchTree(ada, tree)
    await finish(t)
    assert.deepEqual(Object.keys(t.time.files), [path.join(tree, 'pause.js')])
    assert.equal(t.time.fromGit, true)
    await Promise.all([hub.changes.root(t.id, main), hub.changes.root(t.id, tree)])
    fs.writeFileSync(path.join(tree, 'actual.js'), 'edited\n')
    await hub.keepAfter(t.id)
    assert.equal(t.time.fromGit, undefined)
    assert.equal(t.time.files, undefined)
    assert.deepEqual(Object.keys(t.time.lines), [path.join(tree, 'actual.js')])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
