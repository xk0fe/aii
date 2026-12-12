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

test('what a report for the user mustn’t be full of: paths, code, function names, command lines', () => {
  for (const [s, what] of [
    ['Changed core/hub.js so it links', 'file paths'],
    ['see `workTask` for it', 'code'],
    ['workTask() now opens one', 'function names'],
    ['env -u CLIQUE_URL node --test passes', 'shell commands'],
    ['npm run build -- --prod', 'shell commands'],
    ['node --test --experimental-vm-modules passes', 'shell commands'],
  ]) assert.equal(jargonIn(s), what, s)
  for (const s of ['The pause menu no longer crashes on level 2.', 'Make sure the menu opens; go ahead and try it.', 'Tried it on both themes, 7 and 30 days.', 'Node and git are fine words.', 'Ran npm test: 41 passed.']) assert.equal(jargonIn(s), '', s)
  assert.match(doneLine(4, true), /--unchecked "what you didn't check, if anything"/)
  assert.match(TASK_HELP, /--unchecked/)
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
  // something attached elsewhere, before the task: not its
  hub.post({ kind: 'msg', from: 'june', to: 'ada', text: 'old', images: [shot('old.png')] }).ts = t.created - 1000
  hub.taskCommand('ada', ['done', String(t.id), 'The menu lines up again.', '--checked', 'Looked at it in both themes.'])
  assert.deepEqual(t.shown.map((f) => f.name), ['2026-12-12-aaaa.png', 'after.png'])
  assert.deepEqual(t.shown.map((f) => f.kind), ['image', 'image'])
  fs.rmSync(dir, { recursive: true, force: true })
})

test('what changed, when no turn was seen on the task: what git says changed in its agent’s folder since it was added', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-taskreview-repo-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir })
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'old.js'), 'old\n')
  fs.writeFileSync(path.join(dir, 'pause.js'), 'a\n')
  git('add', '-A')
  git('-c', 'user.name=Example', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Start')
  fs.writeFileSync(path.join(dir, 'old.js'), 'changed before the task\n')
  fs.utimesSync(path.join(dir, 'old.js'), new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3))
  try {
    hub.agents.get('ada').cwd = dir
    const t = task()
    fs.writeFileSync(path.join(dir, 'pause.js'), 'b\n')
    fs.writeFileSync(path.join(dir, 'menu.js'), 'new\n')
    hub.taskCommand('ada', ['done', String(t.id), 'The pause menu no longer crashes.', '--checked', 'Paused it ten times.'])
    await hub.foundByGit(t, 'ada') // (done starts it; this waits for it)
    assert.deepEqual(Object.keys(t.time.files).sort(), ['menu.js', 'pause.js'])
    assert.equal(t.time.fromGit, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
