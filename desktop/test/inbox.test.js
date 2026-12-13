import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../ui/inbox.js', import.meta.url), 'utf8')
const { inboxModel, inboxStamp, inboxProgress, inboxPublic } = vm.runInNewContext(source +
  '\n;({ inboxModel, inboxStamp, inboxProgress, inboxPublic })', { mergePending: (t) => t.merge?.state === 'merging' })
const review = (id, origin, updated = id) => ({ id, created: id, updated, origin, by: 'you', key: String(id), status: 'check' })
const rows = (list, mine = true, drafts = new Map()) => inboxModel(list, mine, drafts, (t) => t.question)
const ids = (list) => Array.from(list, (t) => t.id)

test('groups order by oldest wait, then by request order, without grouping unrelated singles or machines', () => {
  const a = { id: 1, title: 'Polish' }, b = { id: 2, title: 'Polish' }
  const m = rows([review(5,a,30),review(2,b,18),review(4,a,25),review(3,b,1),review(1),review(6),
    { ...review(7,b), home: 'other' }])
  assert.equal(m.batches.length, 2)
  assert.deepEqual(ids(m.ready), [2,3,4,5,1,6,7])
  assert.deepEqual(ids(m.singles), [1,6,7])
})

test('a task is in exactly one list, including as it is sent back, merging, or pending feedback', () => {
  const t = review(1)
  const m = rows([t, { ...review(2), status: 'new' }, { ...review(3), status: 'fixing', sentBack: 'Fix' },
    { ...review(4), status: 'fixing', question: true }, { ...review(5), merge: { state: 'merging' } },
    { ...review(6), status: 'done' }, review(7)], true, new Map([[inboxStamp(t), 'more']]))
  assert.deepEqual(ids(m.work), [4,3,2])
  assert.deepEqual(ids([...m.pending,...m.merging,...m.history,...m.ready]), [1,5,6,7])
})

test('Mine includes split requests, assigned and requested reviews, excluding self-authored outside work', () => {
  const list = [{}, { requested: true }, { assigned: true }, { assigned: true, authored: true }]
    .map((repoRef, i) => ({ ...review(i), by: 'clique', repoRef }))
  list.push({ ...review(5, { mine: true, id: 'user' }), by: 'q' })
  assert.deepEqual(ids(rows(list).ready), [1,2,5])
  assert.equal(rows(list,false).ready.length,5)
})

test('a batch cannot silently change revision, recipient, or public identity', () => {
  const p = { ...review(1), repoRef: { number: 14, sha:'abc', account: 'me' } }
  assert.equal(inboxPublic(p), true)
  const privateTask = { ...p, fixer: 'ada' }
  assert.equal(inboxPublic(privateTask), false)
  assert.equal(inboxPublic(review(1)), false)
  const drafts = new Map([[inboxStamp(p), 'check']])
  for (const t of [privateTask, ...[{ sha:'b' }, { account:'other' }].map((r) => ({ ...p, repoRef: { ...p.repoRef, ...r } }))]) {
    assert.equal(rows([t], true, drafts).pending.length, 0)
  }
})

test('reads, edits, test activity and screenshots map to the four steps', () => {
  assert.deepEqual(['Read app.js','Edit app.js','Run tests','Capture screenshot'].map((activity) => inboxProgress({}, { activity })), [0,1,2,3])
})
