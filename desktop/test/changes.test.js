// What a task changed, line by line (core/diff.js, core/changes.js): a file is copied as it stands before a turn on a
// task writes it, and again when that turn ends, and the review's diff is one against the other. The diff itself, the
// copies, what git says was changed from the shell (in real repositories, made for the test), and the real Hub with a
// fake runner in a throwaway CLIQUE_HOME: the file tools' check before a write (Hub.lease) keeps the "before", the end
// of the turn the "after". Run with `npm test`.
import { test, beforeEach, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.CLIQUE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-'))
const { Hub, CONFIG } = await import('../core/hub.js')
const { diffLines, linesOf, MAX_STEPS, LINE_MAX } = await import('../core/diff.js')
const { Changes, FILE_MAX, FILES_MAX, SHOWN_MAX } = await import('../core/changes.js')
const { taskTimingFiles } = await pageTiming()

// the page's own reading of a task's files (ui/tasktime.js), in a vm
async function pageTiming() {
  const vm = await import('node:vm')
  const ctx = vm.createContext({})
  vm.runInContext(fs.readFileSync(new URL('../ui/tasktime.js', import.meta.url), 'utf8') + ';globalThis.__x = { taskTiming }', ctx)
  return { taskTimingFiles: (t) => JSON.parse(JSON.stringify(ctx.__x.taskTiming(t, { agents: [] })?.files ?? [])) }
}

const text = (d) => d.hunks.map((h) => [`@@ -${h.a} +${h.b}`, ...h.lines.map(([sign, line]) => sign + line)].join('\n')).join('\n')
const numbered = (n, from = 1) => Array.from({ length: n }, (_, i) => `line ${i + from}`)

// ---- the diff -------------------------------------------------------------------------------------------------

test('a text has the lines it shows, whether or not a newline ends it', () => {
  assert.deepEqual(linesOf('a\nb\n'), ['a', 'b'])
  assert.deepEqual(linesOf('a\nb'), ['a', 'b'])
  assert.deepEqual(linesOf('a\r\nb\r\n'), ['a', 'b'])
  assert.deepEqual(linesOf(''), [])
  assert.deepEqual(linesOf(null), [])
  assert.deepEqual(linesOf('a\n\n'), ['a', ''])
})

test('one changed line comes with three unchanged ones on each side, and says where it starts', () => {
  const before = numbered(30).join('\n')
  const d = diffLines(before, before.replace('line 12', 'line twelve'))
  assert.equal(d.added, 1)
  assert.equal(d.removed, 1)
  assert.equal(text(d), ['@@ -9 +9', ' line 9', ' line 10', ' line 11', '-line 12', '+line twelve', ' line 13', ' line 14', ' line 15'].join('\n'))
})

test('changes far apart are hunks of their own; close together, one hunk with what is between them', () => {
  const lines = numbered(40)
  const far = diffLines(lines.join('\n'), lines.map((l) => (l === 'line 5' || l === 'line 30' ? `${l}!` : l)).join('\n'))
  assert.deepEqual(far.hunks.map((h) => [h.a, h.b, h.lines.length]), [[2, 2, 8], [27, 27, 8]])
  const near = diffLines(lines.join('\n'), lines.map((l) => (l === 'line 5' || l === 'line 10' ? `${l}!` : l)).join('\n'))
  assert.equal(near.hunks.length, 1)
  assert.equal(near.hunks[0].lines.filter(([s]) => s === ' ').length, 3 + 4 + 3)
  // a line taken out moves where the next hunk starts in the new text
  const out = diffLines(lines.join('\n'), lines.filter((l) => l !== 'line 5').map((l) => (l === 'line 30' ? 'line thirty' : l)).join('\n'))
  assert.deepEqual(out.hunks.map((h) => [h.a, h.b]), [[2, 2], [27, 26]])
})

test('a new file is all added, a deleted one all removed, and the same text is no change', () => {
  assert.equal(text(diffLines(null, 'a\nb\n')), '@@ -1 +1\n+a\n+b')
  assert.deepEqual([diffLines(null, 'a\nb\n').added, diffLines(null, 'a\nb\n').removed], [2, 0])
  assert.equal(text(diffLines('a\nb\n', null)), '@@ -1 +1\n-a\n-b')
  assert.deepEqual(diffLines('a\nb\n', 'a\nb\n'), { added: 0, removed: 0, hunks: [] })
  assert.deepEqual(diffLines('a\nb\n', 'a\nb'), { added: 0, removed: 0, hunks: [] }) // (only the last newline differs)
  assert.deepEqual(diffLines('', ''), { added: 0, removed: 0, hunks: [] })
})

test('lines are lined up the short way: an insertion in the middle moves nothing else', () => {
  const d = diffLines('a\nb\nc\nd\n', 'a\nb\nNEW\nc\nd\n')
  assert.deepEqual([d.added, d.removed], [1, 0])
  assert.equal(text(d), '@@ -1 +1\n a\n b\n+NEW\n c\n d')
  const swap = diffLines('one\ntwo\nthree\n', 'three\none\ntwo\n')
  assert.deepEqual([swap.added, swap.removed], [1, 1])
})

test('two texts with nothing in common still come out, one going and the other coming; a very long line is cut', () => {
  const a = Array.from({ length: MAX_STEPS }, (_, i) => `a${i}`).join('\n')
  const b = Array.from({ length: MAX_STEPS }, (_, i) => `b${i}`).join('\n')
  const d = diffLines(a, b)
  assert.deepEqual([d.added, d.removed, d.hunks.length], [MAX_STEPS, MAX_STEPS, 1])
  assert.equal(d.hunks[0].lines[0][0], '-')
  assert.equal(d.hunks[0].lines.at(-1)[0], '+')
  const long = diffLines('x\n', `${'y'.repeat(LINE_MAX + 50)}\n`)
  assert.equal(long.hunks[0].lines[1][1].length, LINE_MAX + 1)
})

// ---- the copies -----------------------------------------------------------------------------------------------

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-files-'))

test('the first touch is the before; the end of the turn the after; a file still being written is read as it stands', () => {
  const dir = scratch()
  const changes = new Changes(path.join(dir, 'kept'))
  const file = path.join(dir, 'cart.ts')
  fs.writeFileSync(file, 'const total = 1\nexport default total\n')
  assert.equal(changes.before(7, file, 'cart.ts'), true)
  fs.writeFileSync(file, 'const total = 2\nexport default total\n')
  // mid-turn: against the file right now
  assert.deepEqual(changes.diff(7).map((d) => [d.file, d.state, d.added, d.removed]), [['cart.ts', 'changed', 1, 1]])
  assert.equal(changes.before(7, file, 'cart.ts'), false) // (a second edit: the first before stays)
  assert.deepEqual(changes.after(7), { 'cart.ts': [1, 1] })
  // after the turn, someone else's later edit is no part of this task
  fs.writeFileSync(file, 'something else entirely\n')
  assert.equal(text(changes.diff(7)[0]), '@@ -1 +1\n-const total = 1\n+const total = 2\n export default total')
  // sent back: it's written again, so it's read as it stands until that turn ends, against the very first before
  changes.before(7, file, 'cart.ts')
  assert.equal(changes.diff(7)[0].added, 1)
  assert.equal(changes.diff(7)[0].removed, 2)
  fs.writeFileSync(file, 'const total = 3\nexport default total\n')
  assert.deepEqual(changes.after(7), { 'cart.ts': [1, 1] })
  assert.equal(text(changes.diff(7)[0]), '@@ -1 +1\n-const total = 1\n+const total = 3\n export default total')
  // one copy of each state that still counts: the before and the latest after
  assert.equal(fs.readdirSync(path.join(dir, 'kept', '7')).filter((f) => f !== 'index.json').length, 2)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a new file, a deleted one, one that ended up as it was, a binary one and one too big to keep', () => {
  const dir = scratch()
  const changes = new Changes(path.join(dir, 'kept'))
  const at = (name) => path.join(dir, name)
  fs.writeFileSync(at('old.ts'), 'bye\n')
  fs.writeFileSync(at('same.ts'), 'as it was\n')
  fs.writeFileSync(at('logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]))
  fs.writeFileSync(at('big.json'), 'x'.repeat(FILE_MAX + 1))
  for (const name of ['new.ts', 'old.ts', 'same.ts', 'logo.png', 'big.json']) changes.before(3, at(name), name)
  fs.writeFileSync(at('new.ts'), 'hello\nworld\n')
  fs.rmSync(at('old.ts'))
  fs.writeFileSync(at('same.ts'), 'changed\n')
  fs.writeFileSync(at('same.ts'), 'as it was\n')
  // (a file with no lines to count is still one it changed: the receipt lists it, without numbers)
  assert.deepEqual(changes.after(3), { 'new.ts': [2, 0], 'old.ts': [0, 1], 'logo.png': [0, 0], 'big.json': [0, 0] })
  const got = Object.fromEntries(changes.diff(3).map((d) => [d.file, d]))
  assert.deepEqual([got['new.ts'].state, got['old.ts'].state, got['same.ts'].state], ['new', 'gone', 'same'])
  assert.deepEqual([got['logo.png'].state, got['logo.png'].why], ['hidden', 'binary'])
  assert.deepEqual([got['big.json'].state, got['big.json'].why, got['big.json'].size], ['hidden', 'big', FILE_MAX + 1])
  assert.deepEqual(changes.diff(3).map((d) => d.file), ['new.ts', 'old.ts', 'same.ts', 'logo.png', 'big.json']) // in the order they were touched
  fs.rmSync(dir, { recursive: true, force: true })
})

test('a task keeps so many files, a long diff is cut where it is sent, and what a task kept goes with it', () => {
  const dir = scratch()
  const changes = new Changes(path.join(dir, 'kept'))
  for (let i = 0; i < FILES_MAX + 5; i++) changes.before(1, path.join(dir, `f${i}.ts`), `f${i}.ts`)
  assert.equal(changes.diff(1).length, FILES_MAX)
  const long = path.join(dir, 'long.txt')
  changes.before(2, long, 'long.txt')
  fs.writeFileSync(long, numbered(SHOWN_MAX + 500).join('\n'))
  changes.after(2)
  const [d] = changes.diff(2)
  assert.equal(d.added, SHOWN_MAX + 500) // the count is of all of it
  assert.equal(d.hunks.reduce((n, h) => n + h.lines.length, 0), SHOWN_MAX)
  assert.equal(d.cut, true)
  assert.deepEqual(changes.diff(2, { lines: false })[0].hunks, [])
  assert.deepEqual(changes.diff(99), []) // nothing kept for it
  assert.equal(changes.after(99), null)
  changes.sweep([2])
  assert.deepEqual(fs.readdirSync(path.join(dir, 'kept')), ['2'])
  changes.drop(2)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'kept')), [])
  fs.rmSync(dir, { recursive: true, force: true })
})

// ---- git: what was changed from the shell -----------------------------------------------------------------------

let hasGit = true
try {
  execFileSync('git', ['--version'], { stdio: 'ignore' })
} catch {
  hasGit = false
}
const noGit = !hasGit && 'no git here'
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
// a repository with a commit in it: a.txt, b.txt and src/c.txt, and node_modules ignored
function repo() {
  const dir = fs.realpathSync(scratch())
  sh(dir, 'init', '-q', '-b', 'main')
  fs.mkdirSync(path.join(dir, 'src'))
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a one\na two\n')
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b one\n')
  fs.writeFileSync(path.join(dir, 'src/c.txt'), 'c one\n')
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
  sh(dir, 'add', '-A')
  sh(dir, 'commit', '-q', '-m', 'first')
  return dir
}
const kept = (dir) => new Changes(path.join(dir, '.kept-outside', String(Math.random()).slice(2)))
const brief = (changes, id) => changes.diff(id).map((d) => [d.file, d.state, d.added, d.removed])
const named = (dir) => ({ name: (file) => path.relative(dir, file).split(path.sep).join('/') })

test('what the shell changed in a repository is found: a file rewritten, one made, one deleted, never an ignored one', { skip: noGit }, async () => {
  const dir = repo()
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-kept-'))
  const changes = new Changes(store)
  assert.equal(await changes.root(1, path.join(dir, 'src')), dir) // (asked from a folder inside it)
  // as a shell would: no file tool says a word
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a one\na 2\n')
  fs.writeFileSync(path.join(dir, 'src/new.txt'), 'hello\n')
  fs.rmSync(path.join(dir, 'b.txt'))
  fs.mkdirSync(path.join(dir, 'node_modules'))
  fs.writeFileSync(path.join(dir, 'node_modules/x.js'), 'ignored\n')
  await changes.find(1, named(dir))
  assert.deepEqual(changes.after(1), { 'a.txt': [1, 1], 'b.txt': [0, 1], 'src/new.txt': [1, 0] })
  assert.deepEqual(brief(changes, 1).sort(), [['a.txt', 'changed', 1, 1], ['b.txt', 'gone', 0, 1], ['src/new.txt', 'new', 1, 0]])
  assert.equal(text(changes.diff(1).find((d) => d.file === 'a.txt')), '@@ -1 +1\n a one\n-a two\n+a 2')
  // nothing of the repository was touched: no lock left, the index as it was
  assert.equal(fs.existsSync(path.join(dir, '.git/index.lock')), false)
  assert.equal(sh(dir, 'status', '--porcelain').trim().split('\n').length, 3)
  for (const d of [dir, store]) fs.rmSync(d, { recursive: true, force: true })
})

test('a file that was already changed when the task began is shown against how it stood then, not against the commit', { skip: noGit }, async () => {
  const dir = repo()
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-kept-'))
  const changes = new Changes(store)
  // your own work in progress, before any task: a changed file, an untracked one, a deleted one
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a one\na two\nmine, uncommitted\n')
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'my notes\n')
  fs.writeFileSync(path.join(dir, 'draft.txt'), 'a draft\n')
  fs.rmSync(path.join(dir, 'b.txt'))
  await changes.root(1, dir)
  // the task: adds a line to the changed file and to the notes; leaves the draft and the deletion alone
  fs.appendFileSync(path.join(dir, 'a.txt'), 'the task\'s line\n')
  fs.appendFileSync(path.join(dir, 'notes.txt'), 'the task was here\n')
  await changes.find(1, named(dir))
  assert.deepEqual(changes.after(1), { 'a.txt': [1, 0], 'notes.txt': [1, 0] })
  assert.equal(text(changes.diff(1).find((d) => d.file === 'a.txt')), '@@ -1 +1\n a one\n a two\n mine, uncommitted\n+the task\'s line')
  // a file tool writing one of them later still has how it stood at the start
  changes.before(1, path.join(dir, 'draft.txt'), 'draft.txt')
  fs.writeFileSync(path.join(dir, 'draft.txt'), 'a draft\nfinished\n')
  assert.deepEqual(changes.after(1), { 'a.txt': [1, 0], 'notes.txt': [1, 0], 'draft.txt': [1, 0] })
  for (const d of [dir, store]) fs.rmSync(d, { recursive: true, force: true })
})

test('committed along the way, it is still the task\'s; written and put back within the turn, it is no change', { skip: noGit }, async () => {
  const dir = repo()
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-kept-'))
  const changes = new Changes(store)
  await changes.root(1, dir)
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a one\na two\na three\n')
  sh(dir, 'commit', '-q', '-am', 'the task commits')
  fs.writeFileSync(path.join(dir, 'b.txt'), 'scratch\n')
  await changes.find(1, named(dir)) // (its review opened mid-turn: b.txt is changed right now)
  assert.deepEqual(brief(changes, 1).sort(), [['a.txt', 'changed', 1, 0], ['b.txt', 'changed', 1, 1]])
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b one\n')
  await changes.find(1, named(dir))
  assert.deepEqual(changes.after(1), { 'a.txt': [1, 0] })
  assert.deepEqual(brief(changes, 1), [['a.txt', 'changed', 1, 0]])
  // a second round (sent back) adds to it: still against where the task began
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a one\na two\na three\na four\n')
  await changes.find(1, named(dir))
  assert.deepEqual(changes.after(1), { 'a.txt': [2, 0] })
  for (const d of [dir, store]) fs.rmSync(d, { recursive: true, force: true })
})

test('a worktree made for the task is taken up when it is first seen, and still shows what was committed in it once it is gone', { skip: noGit }, async () => {
  const dir = repo()
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-kept-'))
  const changes = new Changes(store)
  await changes.root(1, dir)
  const tree = `${dir}-task`
  sh(dir, 'worktree', 'add', '-q', tree, '-b', 'task')
  assert.equal(await changes.root(1, tree), tree) // (a step's hook said it ran there)
  fs.writeFileSync(path.join(tree, 'a.txt'), 'a one\na two\nin the worktree\n')
  fs.writeFileSync(path.join(tree, 'src/d.txt'), 'new there\n')
  await changes.find(1, named(dir))
  assert.deepEqual(changes.diff(1).map((d) => [path.basename(d.file), d.state]).sort(), [['a.txt', 'changed'], ['d.txt', 'new']])
  // it commits there, and the worktree is removed before the turn ends
  sh(tree, 'add', '-A')
  sh(tree, 'commit', '-q', '-m', 'in the worktree')
  fs.writeFileSync(path.join(tree, 'b.txt'), 'b one\ncommitted too\n')
  sh(tree, 'commit', '-q', '-am', 'more')
  await changes.tip(1, tree) // (after its shell command, the commit it was left on)
  const other = new Changes(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-kept-'))) // a task that never looked while the tree was there
  Object.assign(other, { tops: changes.tops })
  await other.root(2, dir)
  fs.writeFileSync(path.join(other.dir, '2', 'index.json'), JSON.stringify({ ...other.index(2), roots: { ...other.index(2).roots, [tree]: changes.index(1).roots[tree] } }))
  sh(dir, 'worktree', 'remove', '--force', tree)
  await changes.find(1, named(dir))
  assert.deepEqual(Object.values(changes.after(1)).length, 3)
  assert.deepEqual(changes.diff(1).map((d) => [path.basename(d.file), d.state, d.added]).sort(), [['a.txt', 'changed', 1], ['b.txt', 'changed', 1], ['d.txt', 'new', 1]])
  await other.find(2, named(dir))
  assert.deepEqual(other.diff(2).map((d) => [path.basename(d.file), d.state, d.added]).sort(), [['a.txt', 'changed', 1], ['b.txt', 'changed', 1], ['d.txt', 'new', 1]])
  for (const d of [dir, store, other.dir]) fs.rmSync(d, { recursive: true, force: true })
})

test('a file another task\'s file tools wrote meanwhile is not this one\'s; more files than are kept are counted; no repository, nothing found', { skip: noGit }, async () => {
  const dir = repo()
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-kept-'))
  const changes = new Changes(store)
  await changes.root(1, dir)
  fs.writeFileSync(path.join(dir, 'a.txt'), 'by the task\n')
  fs.writeFileSync(path.join(dir, 'b.txt'), 'by a teammate, with its file tools\n')
  await changes.find(1, { ...named(dir), skip: (file) => file === path.join(dir, 'b.txt') })
  assert.deepEqual(brief(changes, 1), [['a.txt', 'changed', 1, 2]])
  for (let i = 0; i < FILES_MAX + 4; i++) fs.writeFileSync(path.join(dir, `gen${i}.txt`), 'x\n')
  await changes.find(1, { ...named(dir), skip: (file) => file === path.join(dir, 'b.txt') })
  assert.equal(changes.diff(1).length, FILES_MAX)
  assert.equal(changes.more(1), 5)
  const plain = scratch()
  assert.equal(await changes.root(2, plain), null)
  fs.writeFileSync(path.join(plain, 'x.txt'), 'x\n')
  await changes.find(2, named(plain))
  assert.deepEqual(changes.diff(2), [])
  for (const d of [dir, store, plain]) fs.rmSync(d, { recursive: true, force: true })
})

// ---- the demo -------------------------------------------------------------------------------------------------

test('the demo tasks carry the numbers of the demo files (the screenshots and the review probe show both)', async () => {
  const { sampleChanges, sampleFilesOf, sampleLines, SAMPLE_CHANGES } = await import('../scripts/sample-changes.mjs')
  const preload = fs.readFileSync(new URL('../scripts/screenshot-preload.cjs', import.meta.url), 'utf8')
  for (const key of Object.keys(SAMPLE_CHANGES)) {
    const lines = sampleLines(key)
    const written = `lines: { ${Object.entries(lines).map(([file, [a, r]]) => `'${file}': [${a}, ${r}]`).join(', ')} }`
    assert.ok(preload.includes(written), `task ${key} in screenshot-preload.cjs should have ${written}`)
    const total = (i) => Object.values(lines).reduce((n, l) => n + l[i], 0)
    assert.ok(preload.includes(`added: ${total(0)}, removed: ${total(1)} }`), `task ${key} spent +${total(0)} −${total(1)}`)
    assert.ok(sampleFilesOf(key).every((f) => f.hunks.length && ['new', 'changed'].includes(f.state)))
    assert.deepEqual(Object.keys(sampleChanges(key)), ['files', 'more']) // as the hub answers task('changes')
  }
})

// ---- the hub --------------------------------------------------------------------------------------------------

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-changes-work-'))
const CLIQUE = [
  { name: 'ada', area: 'game client: controls, input, pause menu, UI screens', cwd: WORK },
  { name: 'june', area: 'backend api, servers, leaderboards', cwd: WORK },
]
class FakeRunner extends EventEmitter {
  live = new Set()
  typed = []
  running = (n) => this.live.has(n)
  start = (n) => this.live.add(n)
  stop = (n) => this.live.delete(n)
  submit = (n, text) => this.typed.push({ n, text })
  write() {}
}
let hub, runner
beforeEach(() => {
  for (const f of ['tickets.json', 'conversations.json', 'sessions.json', 'feed.jsonl', 'changes']) fs.rmSync(path.join(process.env.CLIQUE_HOME, f), { recursive: true, force: true })
  fs.rmSync(WORK, { recursive: true, force: true })
  fs.mkdirSync(path.join(WORK, 'ui'), { recursive: true })
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, agents: CLIQUE }))
  runner = new FakeRunner()
  hub = new Hub(runner, { bin: '/nonexistent' })
  for (const a of hub.agents.values()) (runner.live.add(a.name), (a.status = 'idle'))
})
afterEach(() => {
  for (const a of hub.agents.values()) for (const t of ['ack', 'timer', 'readyTimer', 'steerTimer']) clearTimeout(a[t])
  for (const t of ['statsTimer', 'convoTimer', 'ticketsTimer']) clearTimeout(hub[t])
})
after(() => {
  fs.rmSync(process.env.CLIQUE_HOME, { recursive: true, force: true, maxRetries: 10 })
  fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10 })
})

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const lastTyped = (name) => runner.typed.filter((t) => t.n === name).at(-1)?.text ?? ''
const begin = (name) => hub.onHook(name, { hook_event_name: 'UserPromptSubmit', prompt: lastTyped(name) })
async function underWay(text = 'pause menu does not close', owner = 'ada') {
  hub.fileTask({ kind: 'bug', text })
  const { id } = hub.tickets.all.at(-1)
  await hub.ticket('dispatch', id)
  hub.onHook(owner, { hook_event_name: 'SessionStart', source: 'startup' })
  await wait(2100)
  begin(owner)
  return id
}
// the agent's file tool, as its CLI runs it: CLIque is asked first (the PreToolUse hook), then the file is written, then
// the step is reported (PostToolUse)
function edit(name, rel, content, tool = 'Edit') {
  const file = path.join(WORK, rel)
  const e = { tool_name: tool, tool_input: { file_path: file } }
  assert.equal(hub.lease(name, { hook_event_name: 'PreToolUse', ...e }), '')
  if (content === null) fs.rmSync(file)
  else fs.writeFileSync(file, content)
  hub.onHook(name, { hook_event_name: 'PostToolUse', ...e })
}

test('a turn on a task: what its file tools wrote is the task\'s diff, and the task says how many lines', async () => {
  fs.writeFileSync(path.join(WORK, 'ui/pause.js'), 'export function close() {\n  menu.hide()\n}\n')
  const id = await underWay()
  edit('ada', 'ui/pause.js', 'export function close() {\n  menu.hide()\n  game.resume()\n}\n')
  edit('ada', 'ui/pause.test.js', 'test("closes", () => {})\n', 'Write')
  // while it works, the review reads the files as they stand
  let got = (await hub.ticket('changes', id)).files
  assert.deepEqual(got.map((d) => [d.file, d.state, d.added, d.removed]), [['ui/pause.js', 'changed', 1, 0], ['ui/pause.test.js', 'new', 1, 0]])
  assert.equal(hub.tickets.get(id).time.lines, undefined)
  hub.onHook('ada', { hook_event_name: 'Stop', last_assistant_message: 'Closed it.' })
  await hub.keeping
  assert.deepEqual(hub.tickets.get(id).time.lines, { 'ui/pause.js': [1, 0], 'ui/pause.test.js': [1, 0] })
  // what someone does to the file afterwards is not this task's
  fs.writeFileSync(path.join(WORK, 'ui/pause.js'), '// rewritten for another task\n')
  got = (await hub.ticket('changes', id)).files
  assert.equal(text(got[0]), '@@ -1 +1\n export function close() {\n   menu.hide()\n+  game.resume()\n }')
  assert.equal(fs.existsSync(path.join(process.env.CLIQUE_HOME, 'changes', String(id), 'index.json')), true)
})

test('Codex\'s patch names its files; a turn that is for no task keeps nothing', async () => {
  fs.writeFileSync(path.join(WORK, 'api.js'), 'old\n')
  // no task: an agent just asked to do something
  hub.onHook('ada', { hook_event_name: 'SessionStart', source: 'startup' })
  hub.onHook('ada', { hook_event_name: 'UserPromptSubmit', prompt: 'tidy api.js' })
  edit('ada', 'api.js', 'tidied\n')
  hub.onHook('ada', { hook_event_name: 'Stop', last_assistant_message: 'Done.' })
  assert.equal(fs.existsSync(path.join(process.env.CLIQUE_HOME, 'changes')) && fs.readdirSync(path.join(process.env.CLIQUE_HOME, 'changes')).length > 0, false)

  const id = await underWay('leaderboard api returns stale scores', 'june')
  const patch = ['*** Begin Patch', '*** Update File: api.js', '@@', '-tidied', '+fresh', '*** Add File: cache.js', '+export const ttl = 5', '*** End Patch'].join('\n')
  const e = { tool_name: 'apply_patch', tool_input: { input: patch } }
  assert.equal(hub.lease('june', { hook_event_name: 'PreToolUse', ...e }), '')
  fs.writeFileSync(path.join(WORK, 'api.js'), 'fresh\n')
  fs.writeFileSync(path.join(WORK, 'cache.js'), 'export const ttl = 5\n')
  hub.onHook('june', { hook_event_name: 'PostToolUse', ...e })
  hub.onHook('june', { hook_event_name: 'Stop', last_assistant_message: 'Fresh now.' })
  assert.deepEqual((await hub.ticket('changes', id)).files.map((d) => [d.file, d.state, d.added, d.removed]), [['api.js', 'changed', 1, 1], ['cache.js', 'new', 1, 0]])
})

test('a turn that only ran shell commands: the task still has what changed, and the receipt lists it', { skip: noGit }, async () => {
  sh(WORK, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(WORK, 'ui/pause.js'), 'export function close() {\n  menu.hide()\n}\n')
  fs.writeFileSync(path.join(WORK, 'api.js'), 'june\'s file\n')
  sh(WORK, 'add', '-A')
  sh(WORK, 'commit', '-q', '-m', 'first')
  const id = await underWay()
  await hub.changes.root(id, fs.realpathSync(WORK)) // (the turn began: its working tree is written down)
  // a heredoc, as far as CLIque can tell: a Bash step, and the file is different afterwards
  fs.writeFileSync(path.join(WORK, 'ui/pause.js'), 'export function close() {\n  menu.hide()\n  game.resume()\n}\n')
  hub.onHook('ada', { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: "cat > ui/pause.js <<'EOF'" }, cwd: WORK })
  // meanwhile june, on no task, writes her own file with her file tool, in the same folder
  hub.onHook('june', { hook_event_name: 'SessionStart', source: 'startup' })
  hub.onHook('june', { hook_event_name: 'UserPromptSubmit', prompt: 'tidy api.js' })
  assert.equal(hub.lease('june', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(fs.realpathSync(WORK), 'api.js') } }), '')
  fs.writeFileSync(path.join(WORK, 'api.js'), 'tidied by june\n')
  assert.deepEqual((await hub.ticket('changes', id)).files.map((d) => [path.basename(d.file), d.state, d.added, d.removed]), [['pause.js', 'changed', 1, 0]])
  hub.onHook('ada', { hook_event_name: 'Stop', last_assistant_message: 'Closed it.' })
  await hub.keeping
  const t = hub.tickets.get(id)
  assert.deepEqual(Object.values(t.time.lines), [[1, 0]])
  assert.equal(t.time.files, undefined) // (no file tool wrote anything)
  assert.deepEqual(taskTimingFiles(t).map((f) => [path.basename(f.file), f.n, f.lines]), [['pause.js', 0, [1, 0]]])
})

test('a file a teammate holds is not kept for the one turned away; a removed task takes its copies along', async () => {
  fs.writeFileSync(path.join(WORK, 'ui/pause.js'), 'one\n')
  const id = await underWay()
  edit('ada', 'ui/pause.js', 'two\n')
  // june, on a task of her own, is turned away from the file ada holds: nothing of it is her task's
  hub.fileTask({ kind: 'bug', text: 'leaderboard api returns stale scores' })
  const other = hub.tickets.all.at(-1).id
  await hub.ticket('dispatch', other)
  hub.onHook('june', { hook_event_name: 'SessionStart', source: 'startup' })
  await wait(2100)
  begin('june')
  assert.match(hub.lease('june', { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(WORK, 'ui/pause.js') } }), /"deny"/)
  assert.deepEqual(await hub.ticket('changes', other), { files: [], more: 0 })
  hub.onHook('ada', { hook_event_name: 'Stop', last_assistant_message: 'Done.' })
  assert.equal((await hub.ticket('changes', id)).files.length, 1)
  await hub.ticket('remove', id)
  assert.equal(fs.existsSync(path.join(process.env.CLIQUE_HOME, 'changes', String(id))), false)
})

test('a direct request keeps the very first edit as well as subsequent files for review', async () => {
  fs.writeFileSync(path.join(WORK, 'ui/first.js'), 'before\n')
  hub.send({from:'you', to:'ada', text:'Fix the menu'})
  begin('ada')
  edit('ada','ui/first.js','after\n')
  edit('ada','ui/second.js','more\n','Write')
  assert.equal(hub.tickets.all.length,1)
  const { files } = await hub.ticket('changes',hub.tickets.all[0].id)
  assert.deepEqual(files.map((f) => [f.file,f.added,f.removed]), [['ui/first.js',1,1],['ui/second.js',1,0]])
  assert.match(text(files[0]),/-before\n\+after/)
  await hub.keeping
})
