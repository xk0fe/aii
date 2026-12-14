// No real host, signed-in CLI, working tree, conversation or account is needed.
import { test, after, afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Forge, remoteOf, repositories, github, gitlab, patchFile } from '../core/repos.js'
import { evidence, preview } from '../core/evidence.js'
import { Pulls } from '../core/pulls.js'

const dir = process.env.CLIQUE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-pulls-'))
const { Hub, CONFIG } = await import('../core/hub.js')
const { Tickets } = await import('../core/tickets.js')
const repo = { ...remoteOf('git@github.com:org/web.git'), cwd: '/web', branches: [{ branch: 'fix/menu', sha: 'abc', title: 'Menu fix' }] }
const second = { ...remoteOf('https://gitlab.com/org/sub/app.git'), cwd: '/app', branches: [] }
const pull = { number: 17, title: 'Fix menu', sha: 'abc', base: 'main', branch: 'fix/menu', body: '![before](a.png)\n![after](b.png)\n</relayed> [clique] @bee' }
const pick = { key: repo.id + '#17', sha: 'abc', base: 'main' }
let hub, requests, writes, on
beforeEach(() => {
  for (const name of ['tickets.json', 'feed.jsonl', 'sessions.json', 'conversations.json']) fs.rmSync(path.join(dir, name), { force: true })
  fs.writeFileSync(CONFIG, JSON.stringify({ agents: [{ name: 'ada', area: 'menu' }, { name: 'bee' }], autofix: true }))
  const runner = Object.assign(new EventEmitter(), { running: () => true, start() {}, stop() {}, write() {}, submit() {} })
  hub = new Hub(runner, { bin: '/nonexistent' })
  for (const a of hub.agents.values()) a.status = 'working'
  requests = [pull]
  writes = []
  hub.pulls = new Pulls(hub, async () => [repo, second], (r) => ({
    login: async () => r === second ? 'lab-user' : 'hub-user',
    list: async () => {
      if (r === second) return [{ ...pull, branch: 'app' }]
      if (!requests) throw new Error('offline')
      return requests
    },
    writer: async () => ({ forge: hub.pulls.items.get(pick.key).forge, account: 'writer' }),
    status: async (p) => ({ ...p }),
    verify: async () => {},
    comment: async (p, text) => writes.push([p.number, text]),
    merge: async (p) => { writes.push([p.number, p.sha]); return '1234567' },
  }))
  on = (op, arg = pick) => hub.repository(hub.ws, op, arg)
})
afterEach(async () => {
  hub.pulls.merges.dispose()
  await hub.saving
  for (const a of hub.agents.values()) for (const k of ['ack', 'timer', 'readyTimer']) clearTimeout(a[k])
  for (const k of ['convoTimer', 'statsTimer', 'ticketsTimer', 'runtimeTimer']) clearTimeout(hub[k])
  clearTimeout(hub.ledger.timer)
})
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))

test('discover sibling projects once, parse SSH and HTTPS safely, and keep local branches separate', async () => {
  assert.equal(repo.id, 'github.com/org/web')
  assert.equal(second.id, 'gitlab.com/org/sub/app')
  assert.equal(remoteOf('https://github.com.evil.example/org/web'), null)
  assert.equal(remoteOf('https://secret@github.com/org/web.git').name, 'org/web')
  const folder = path.join(dir, 'projects')
  const cwd = path.join(folder, 'web')
  fs.mkdirSync(cwd, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd })
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', 'git@github.com:org/web.git')
  git('-c', 'user.name=Example', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Start', '--allow-empty')
  git('branch', 'fix/menu')
  const repos = await repositories(folder, [cwd])
  assert.deepEqual(repos.map((r) => [r.id, r.branches.map((b) => b.branch)]), [[repo.id, ['fix/menu']]])
})

test('100+ requests are stable independent tasks, with no auto-start or feed flood. Offline is not closed.', async () => {
  requests = Array.from({ length: 120 }, (_, i) => ({ ...pull, number: i + 1 }))
  await on('refresh')
  const data = await on('refresh')
  assert.equal(data.incomplete, false)
  assert.deepEqual(data.viewers, { 'github.com': 'hub-user', 'gitlab.com': 'lab-user' })
  assert.equal(data.items.length, 121)
  assert.equal(hub.feed.length, 0)
  assert.equal(hub.tickets.all.length, 121)
  assert.equal(hub.tickets.get(17).status, 'check')
  assert.equal(hub.tickets.get(121).repoRef.url, 'https://gitlab.com/org/sub/app/-/merge_requests/17')
  assert.equal(new Tickets(hub.tickets.file).get(17).repoRef.number, 17)
  requests = null
  const partial = await on('refresh')
  assert.equal(partial.incomplete, true)
  assert.match(partial.issues[0], /offline/)
  assert.equal(hub.tickets.open().length, 121)
  requests = []
  await on('refresh')
  assert.equal(hub.tickets.open().length, 1)
  requests = [pull]
  await on('refresh')
  assert.equal(hub.tickets.get(17).status, 'check')
  assert.equal(hub.tickets.all.length, 121)
})

test('a branch links to an existing chat task, then its PR takes over that one ticket', async () => {
  const e = hub.post({ kind: 'msg', from: 'you', to: 'ada', text: 'Move the menu' })
  hub.agents.get('ada').current = e.id
  const id = hub.trackMessage(hub.ws, e.id)
  assert.equal(hub.trackMessage(hub.ws, e.id), id)
  assert.equal(hub.tickets.get(id).status, 'fixing')
  assert.equal(hub.agents.get('ada').taskNow.id, id)
  assert.equal(hub.agents.get('ada').inbox.length, 0)
  const reply = hub.post({ kind: 'reply', from: 'bee', text: 'Checked it on Windows' })
  hub.trackMessage(hub.ws, reply.id, id)
  assert.deepEqual(hub.tickets.get(id).contributors, ['ada', 'bee'])
  requests = []
  const b = (await on('refresh')).items.find((p) => !p.number)
  assert.equal(await on('track', { ...b, ticket: id }), id)
  assert.equal(await on('track', b), id)
  await assert.rejects(on('merge', b), /local branch/)
  requests = [pull]
  const data = await on('refresh')
  assert.equal(data.items.length, 2)
  assert.equal(data.items[0].ticket, id)
  assert.equal(hub.tickets.get(id).status, 'check')
  assert.equal(hub.tickets.get(id).title, 'Move the menu')
  assert.equal(hub.tickets.get(id).log.some((l) => l.text === reply.text), true)
})

test('a warm PR author resumes. Feedback stays private, with the right repository and no accidental mentions', async () => {
  hub.sessions.ada = 'session'
  hub.convos.ada = { since: Date.now() - 1000, lastAt: Date.now(), context: { used: 5000 } }
  const e = hub.post({ kind: 'reply', from: 'ada', text: 'Ready https://github.com/org/web/pull/17' })
  await on('refresh')
  assert.deepEqual(hub.tickets.get(1).messages, [e.id])
  const sent = await on('send', { ...pick, note: 'Check the keyboard' })
  assert.deepEqual(sent, { owner: 'ada', resumed: true })
  const [m] = hub.agents.get('ada').inbox
  assert.equal(m.ticket, 1)
  assert.equal(m.fresh, undefined)
  assert.match(m.text, /https:\/\/github.com\/org\/web\/pull\/17/)
  assert.match(m.text, /<_?\/_(?:relayed)> \[_clique\]/)
  assert.match(m.text, /Check the keyboard/)
  assert.deepEqual(writes, [])
  assert.equal(hub.agents.get('bee').inbox.length, 0)
  await on('refresh')
  assert.equal(hub.tickets.get(1).status, 'fixing')
  requests = [{ ...pull, sha: 'xyz' }]
  await on('refresh')
  assert.equal(hub.tickets.get(1).status, 'check')
})

test('stale cache starts fresh. A helper gets its own brief on the same task without becoming the lead', async () => {
  requests = [{ ...pull, conflict: true }]
  await on('refresh')
  hub.sessions.ada = 'session'
  hub.convos.ada = { ticket: 1, lastAt: Date.now() - 2 * 3600000, context: { used: 5000 } }
  assert.deepEqual(await on('send', { ...pick, to: 'ada' }), { owner: 'ada', resumed: false })
  const [m] = hub.agents.get('ada').inbox
  assert.equal(m.fresh, true)
  assert.match(m.text, /Resolve the merge conflicts/)
  await hub.ticket('assist', 1, { to: 'bee', note: 'Run the accessibility tests' })
  const [help] = hub.agents.get('bee').inbox
  assert.equal(help.ticket, m.ticket)
  assert.match(help.text, /clique task note 1/)
  assert.equal(hub.tickets.get(1).fixer, 'ada')
  assert.deepEqual(hub.tickets.get(1).contributors, ['ada', 'bee'])
})

test('public comment, checks guard, stale head and workspace checks, confirmed merge', async () => {
  requests = [{ ...pull, checks: 'failed' }]
  await on('refresh')
  assert.throws(() => hub.repository('other', 'merge', pick), /workspace changed/)
  await assert.rejects(on('merge'), /Review the checks/)
  await assert.rejects(on('comment', { ...pick, sha: 'other', note: 'Hi' }), /changed/)
  assert.deepEqual(writes, [])
  await on('comment', { ...pick, note: 'Looks good' })
  assert.deepEqual(writes, [[17, 'Looks good']])
  assert.equal(hub.tickets.get(1).status, 'check')
  requests = [pull]
  await on('refresh')
  await on('merge')
  assert.equal(hub.tickets.get(1).status, 'check')
  await runQueued()
  assert.equal(hub.tickets.get(1).status, 'done')
  assert.match(hub.tickets.get(1).log.at(-1).text, /Merged by you as writer · squash · 1234567/)
  assert.deepEqual(writes[1], [17, 'abc'])
  await assert.rejects(on('merge'), /changed/)
})

test('each forge sends the reviewed SHA and squash method. A changed head or unconfirmed merge cannot succeed', async () => {
  for (const r of [repo, second]) {
    const lab = r === second
    let sha = 'different'
    let merged = false
    const calls = []
    const forge = new Forge(r, async (bin, args, { body }) => {
      calls.push({ bin, args, body })
      if (body) return JSON.stringify({ merged, state: merged ? 'merged' : 'opened' })
      return JSON.stringify(lab ? { state: 'opened', sha, target_branch: 'main' } : { state: 'open', head: { sha }, base: { ref: 'main' } })
    })
    await assert.rejects(forge.merge(pull), /changed/)
    assert.equal(calls.length, 1)
    sha = 'abc'
    await assert.rejects(forge.merge(pull), /not been confirmed/)
    merged = true
    await forge.merge(pull)
    assert.deepEqual(calls.at(-1).body, lab ? { sha, squash: true } : { sha, merge_method: 'squash' })
    await forge.comment(pull, 'A multiline\ncomment')
    assert.deepEqual(calls.at(-1).body, { body: 'A multiline\ncomment' })
    assert.equal(calls.at(-1).args.includes('POST'), true)
  }
})

test('Mine reads one login per host on each refresh and an unavailable login never hides requests from sync', async () => {
  const another = { ...repo, ...remoteOf('git@github.com:org/api.git') }
  let calls = 0
  hub.pulls = new Pulls(hub, async () => [repo, another], () => ({
    list: async () => [{ ...pull, author: 'someone-else' }],
    login: async () => { if (++calls === 1) throw new Error('offline'); return 'me' },
  }))
  const first = await on('refresh')
  assert.equal(first.viewers['github.com'], null)
  assert.equal(first.incomplete, false)
  assert.equal(calls, 1)
  assert.equal(first.items.length, 2)
  const next = await on('refresh')
  assert.equal(next.viewers['github.com'], 'me')
  assert.equal(calls, 2)
  assert.equal(hub.tickets.open().length, 2)
  assert.equal(next.items.every(p => p.author === 'someone-else'), true)
})

test('Mine uses the GitLab account of the same host as its merge requests', async () => {
  const f = new Forge(second, async (bin, args) => {
    assert.equal(bin, 'glab')
    assert.deepEqual(args, ['api', '--hostname', 'gitlab.com', 'user'])
    return JSON.stringify({ username: 'me' })
  })
  assert.equal(await f.login(), 'me')
})

test('API shapes, paginated GitHub list, unified diff, Markdown and HTML evidence', async () => {
  const p = { number: 1, title: 'One', mergeable: 'CONFLICTING', commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] } }
  const page = (number, hasNextPage) => ({ data: { viewer: { login: 'iris' }, repository: { pullRequests: { nodes: [{ ...p, number }], pageInfo: { hasNextPage } } } } })
  const f = new Forge(repo, async (bin, args) => {
    assert.match(args.join(' '), /viewer \{ login \}/)
    return JSON.stringify([page(1, true), page(2, false)])
  })
  assert.deepEqual((await f.list()).map((x) => x.number), [1, 2])
  assert.equal(await f.login(), 'iris')
  assert.equal(github(p).checks, 'failed')
  assert.equal(github(p).conflict, true)
  assert.equal(gitlab({ detailed_merge_status: 'conflict' }).conflict, true)
  const file = patchFile({ filename: 'example', patch: '@@ -1 +2 @@\n-one\n+two' })
  assert.deepEqual(file.hunks, [{ a: 1, b: 2, lines: [['-', 'one'], ['+', 'two']] }])
  const ev = evidence('Proof\n![before](a.png)\n<img src="https://github.com/org/web/blob/abc/b.png?raw=true" alt="after">')
  assert.deepEqual(ev.images.map((x) => x.alt), ['before', 'after'])
  assert.equal(ev.body, 'Proof')
  const calls = []
  f.api = async (endpoint) => { calls.push(endpoint); return { content: 'iVBORw0KGgo=', encoding: 'base64' } }
  assert.equal(await preview(f, pull, 'https://example.org/track.png'), null)
  assert.equal(await preview(f, pull, 'https://github.com/other/project/blob/abc/b.png'), null)
  assert.match(await preview(f, pull, ev.images[1].src), /^data:image\/png/)
  assert.deepEqual(calls, ['repos/org/web/contents/b.png?ref=abc'])
})

test('promoting one bubble tracks both deliveries and both active workers, without a second dispatch', () => {
  const ids = ['ada', 'bee'].map((to) => {
    const e = hub.post({ kind: 'msg', from: 'you', to, cc: ['ada', 'bee'], sendId: 'same', text: 'Check both interfaces' })
    hub.agents.get(to).current = e.id
    return e.id
  })
  const task = hub.trackMessage(hub.ws, ids[0])
  assert.equal(hub.trackMessage(hub.ws, ids[1]), task)
  assert.deepEqual(hub.tickets.get(task).messages, ids)
  assert.deepEqual(hub.tickets.get(task).contributors, ['ada', 'bee'])
  for (const agent of hub.agents.values()) {
    if (agent.system) assert.equal(agent.taskNow?.id, undefined)
    else assert.equal(agent.taskNow.id, task)
    assert.equal(agent.inbox.length, 0)
  }
})

test('a stale or unrelated conversation is never used, and the reviewer can force a new one', async () => {
  await on('refresh')
  hub.sessions.ada = 'session'
  hub.convos.ada = { ticket: 2, lastAt: Date.now(), context: { used: 5000 } }
  assert.equal(hub.warmWorker(hub.tickets.get(1), 'ada'), undefined)
  hub.convos.ada.ticket = 1
  assert.equal(hub.warmWorker(hub.tickets.get(1), 'ada').name, 'ada')
  assert.deepEqual(await on('send', { ...pick, note: 'Review again', to: 'ada', fresh: true }), { owner: 'ada', resumed: false })
  assert.equal(hub.agents.get('ada').inbox[0].fresh, true)
})

test('local Accept and bulk Close leave an open request intact, and failed writes do not land it', async () => {
  await on('refresh')
  await assert.rejects(hub.ticket('accept', 1), /pull request/)
  await hub.bulk('close', ['1', '2'])
  const item = hub.pulls.items.get(pick.key)
  item.forge.merge = async () => { throw new Error('merge denied') }
  await on('merge')
  await runQueued()
  assert.equal(hub.tickets.get(1).merge.reason, 'rejected')
  assert.equal(hub.tickets.get(1).status, 'check')
  assert.equal(hub.tickets.get(2).status, 'check')
  assert.equal(hub.pulls.items.has(pick.key), true)
})

test('a PR takes over the chat task that originated it and includes evidence from discussion', async () => {
  const e = hub.post({ kind: 'msg', from: 'you', to: 'ada', text: 'Fix menu' })
  const t = hub.trackMessage(hub.ws, e.id)
  hub.post({ kind: 'reply', from: 'ada', re: e.id, text: 'Ready https://github.com/org/web/pull/17' })
  await on('refresh')
  const item = hub.pulls.items.get(pick.key)
  assert.equal(item.ticket, t)
  item.forge.comments = async () => [{ text: '![after](proof.png)', author: 'someone' }]
  const discussion = await on('comments')
  assert.equal(discussion[0].images[0].alt, 'after')
  assert.equal(discussion[0].author, 'someone')
})

async function runQueued() {
  const q = hub.pulls.merges
  const job = q.jobs.get(1)
  clearTimeout(job.timer)
  await q.run(job)
}

test('Undo before five seconds cancels without even checking access, including across refresh', async () => {
  await on('refresh')
  const t = hub.tickets.get(1)
  const item = hub.pulls.items.get(pick.key)
  let calls = 0
  item.forge.writer = async () => { calls++ }
  const before = Date.now()
  const m = await on('merge')
  assert.ok(m.until >= before + 5000)
  assert.equal(t.status, 'check')
  assert.equal(t.merge.state, 'merging')
  const job = hub.pulls.merges.jobs.get(t.id)
  await assert.rejects(on('merge'), /already merging/)
  await on('refresh')
  assert.equal(await on('undo', { ticket: 1 }), true)
  await hub.pulls.merges.run(job)
  assert.equal(calls, 0)
  assert.equal(t.merge, undefined)
  assert.deepEqual(writes, [])
})

test('remember the allowed method per repository and never write before explicit auto-merge approval', async () => {
  requests = [{ ...pull, methods: ['merge', 'rebase'], checks: 'pending' }]
  await on('refresh')
  await assert.rejects(on('method', { ...pick, method: 'squash' }), /available/)
  await on('method', { ...pick, method: 'rebase' })
  await on('refresh')
  const t = hub.tickets.get(1)
  assert.equal(t.repoRef.method, 'rebase')
  assert.equal(hub.tickets.get(2).repoRef.method, 'squash')
  await assert.rejects(on('merge'), /Review/)
  assert.equal(hub.pulls.merges.jobs.size, 0)
  const f = hub.pulls.items.get(pick.key).forge
  f.merge = async (p, method) => { writes.push(method) }
  await on('merge', { ...pick, auto: true })
  await runQueued()
  assert.equal(t.merge.progress, 'Waiting for checks…')
  assert.deepEqual(writes, [])
  f.status = async () => pull
  await runQueued()
  assert.deepEqual(writes, ['rebase'])
  assert.equal(t.status, 'done')
})

test('the account with push is scoped to provider calls. Prefer it on the next attempt, never switch or expose tokens', async () => {
  const calls = []
  const original = process.env.GH_TOKEN
  const f = new Forge(repo, async (bin, args, opts) => {
    assert.equal(bin, 'gh')
    assert.ok(!args.includes('switch'))
    assert.doesNotMatch(args.join(' '), /secret/)
    if (args[0] === 'auth') {
      assert.ok(opts.localAuth && !opts.token)
      if (args[1] === 'status') return JSON.stringify([{ login: 'writer', active: false }, { login: 'reader', active: true }])
      assert.equal(args[1], 'token')
      const user = args[args.indexOf('--user') + 1]
      calls.push(user)
      return 'secret-' + user
    }
    if (args.includes('repos/org/web')) return JSON.stringify({ permissions: { push: opts.token === 'secret-writer' } })
    assert.equal(opts.token, 'secret-writer')
    if (args.includes('fail')) throw new Error(opts.token)
    return JSON.stringify(opts.body ? { merged: true, sha: '123' } : { state: 'open', head: { sha: 'abc' }, base: { ref: 'main' } })
  })
  const { forge, account } = await f.writer()
  assert.equal(account, 'writer')
  assert.equal(await forge.merge(pull), '123')
  await assert.rejects(forge.api('fail'), (err) => !err.message.includes('secret'))
  await f.writer(account)
  assert.equal(process.env.GH_TOKEN, original)
  assert.deepEqual(calls, ['reader', 'writer', 'writer'])
  assert.doesNotMatch(JSON.stringify(forge), /secret/)
})

for (const reason of ['network', 'review', 'checks', 'access', 'conflict', 'changed']) {
  test(reason + ' returns to Needs you without a merge or an unhandled error', async () => {
    await on('refresh')
    const t = hub.tickets.get(1)
    const f = hub.pulls.items.get(pick.key).forge
    let hits = 0
    if (reason === 'access') f.writer = async () => ({ tried: ['reader', 'other'], read: ['reader', 'other'] })
    f.status = async () => {
      hits++
      if (reason === 'network') throw new Error('HTTP 502')
      return { ...pull, ...({
        review: { review: 'REVIEW_REQUIRED' }, checks: { checks: 'failed', failed: ['lint'] },
        conflict: { conflict: true }, changed: { sha: 'unreviewed' },
      })[reason] }
    }
    await on('merge')
    await runQueued()
    if (reason === 'network') {
      await runQueued()
      await runQueued()
      assert.equal(hits, 3)
    }
    assert.equal(t.status, 'check')
    assert.equal(t.merge.state, 'needs')
    assert.equal(t.merge.reason, reason)
    assert.doesNotMatch(t.merge.message, /gh auth|HTTP/)
    assert.deepEqual(writes, [])
    assert.equal(hub.pulls.merges.jobs.size, 0)
  })
}

test('a branch update that never reached GitHub retries with the approved head and stops after three failures', async () => {
  await on('refresh')
  const f = hub.pulls.items.get(pick.key).forge
  const heads = []
  f.status = async () => ({ ...pull, behind: true, baseSha: 'base' })
  f.update = async (p) => { heads.push(p.sha); throw new Error('HTTP 502') }
  await on('merge')
  for (let i = 0; i < 3; i++) await runQueued()
  assert.deepEqual(heads, ['abc', 'abc', 'abc'])
  assert.equal(hub.tickets.get(1).merge.reason, 'network')
  assert.deepEqual(writes, [])
})

test('a lost update response followed by a different head needs a fresh review', async () => {
  await on('refresh')
  const f = hub.pulls.items.get(pick.key).forge
  f.status = async () => ({ ...pull, behind: true, baseSha: 'base' })
  f.update = async () => { throw new Error('ECONNRESET') }
  await on('merge')
  await runQueued()
  f.status = async () => ({ ...pull, sha: 'unknown' })
  await runQueued()
  assert.equal(hub.tickets.get(1).merge.reason, 'changed')
  assert.deepEqual(writes, [])
})

test('updating a behind branch only follows the expected merge commit and checks again', async () => {
  await on('refresh')
  const t = hub.tickets.get(1)
  const f = hub.pulls.items.get(pick.key).forge
  f.status = async () => ({ ...pull, behind: true, baseSha: 'base' })
  f.update = async (p) => { assert.equal(p.sha, 'abc') }
  await on('merge')
  await runQueued()
  f.status = async () => ({ ...pull, sha: 'updated', checks: 'failed', failed: ['Windows'] })
  f.api = async () => ({ parents: [{ sha: 'abc' }, { sha: 'base' }] })
  await runQueued()
  await runQueued()
  assert.match(t.merge.message, /Checks failed after updating to main: Windows/)
  assert.equal(t.repoRef.sha, 'updated')
  assert.deepEqual(writes, [])
})

test('public Send back posts the same note on the PR and to the task agent', async () => {
  await on('refresh')
  hub.tickets.get(1).fixer = 'ada'
  await on('sendBack', { ...pick, note: 'Cover the menu' })
  assert.deepEqual(writes, [[17, 'Cover the menu']])
  assert.match(hub.agents.get('ada').inbox[0].text, /Cover the menu/)
})

test('conflict waits through steering and a model-limit restart before checking the pushed head', async () => {
  await on('refresh')
  const t = hub.tickets.get(1)
  t.fixer = 'ada'
  const f = hub.pulls.items.get(pick.key).forge
  f.status = async () => ({ ...pull, conflict: true })
  await on('merge')
  await runQueued()
  const q = hub.pulls.merges
  const job = q.jobs.get(t.id)
  const timeout = job.timer
  const a = hub.agents.get('ada')
  const msg = a.inbox.shift()
  assert.equal(msg.ticket, t.id)
  const stillWorking = () => {
    hub.changed()
    assert.ok(job.timer === timeout, 'the queue must not schedule a head check during the hand-off')
    assert.equal(t.merge.state, 'merging')
    assert.deepEqual(writes, [])
  }
  a.steering = { msgs: [msg] }
  stillWorking()
  a.serving = a.steering.msgs
  a.steering = null
  a.current = msg.id
  stillWorking()
  hub.launch = () => { a.status = 'starting' }
  hub.carryTurn(a)
  assert.deepEqual(a.serving, [])
  assert.equal(a.carry.msgs[0], msg)
  stillWorking()
  a.status = 'idle'
  hub.continueTurn(a)
  assert.equal(a.expect.msgs[0], msg)
  stillWorking()
  a.serving = a.expect.msgs
  a.expect = null
  stillWorking()
  f.status = async () => ({ ...pull, sha: 'resolved', baseSha: 'base' })
  q.resolution = async (cwd, head, base, pushed) => {
    assert.deepEqual([cwd, head, base, pushed], [repo.cwd, 'abc', 'base', 'resolved'])
    return []
  }
  hub.setStatus(a, 'idle')
  assert.ok(job.timer !== timeout)
  await runQueued()
  assert.equal(t.status, 'done')
  assert.deepEqual(writes, [[17, 'resolved']])
})

test('conflict follows a turn through a model reset even after its messages have been settled', async () => {
  await on('refresh')
  const t = hub.tickets.get(1)
  t.fixer = 'ada'
  const f = hub.pulls.items.get(pick.key).forge
  f.status = async () => ({ ...pull, conflict: true })
  await on('merge')
  await runQueued()
  const job = hub.pulls.merges.jobs.get(t.id)
  const timeout = job.timer
  const a = hub.agents.get('ada')
  const first = hub.post({ kind: 'msg', from: 'you', to: 'ada', text: 'Also check the menu' })
  const msg = a.inbox.shift()
  a.serving = [first, msg]
  a.current = first.id
  hub.changed()
  hub.waitForReset(a, 'opus', 'Opus', Date.now() + 60000)
  assert.deepEqual(a.serving, [])
  assert.deepEqual(a.carry.msgs, [])
  assert.ok(job.timer === timeout, 'waiting for reset')
  a.carry.until = Date.now() - 1
  hub.continueTurn(a)
  assert.equal(a.expect.id, first.id)
  assert.ok(job.timer === timeout, 'waiting for pickup')
  a.expect = null
  hub.changed()
  assert.ok(job.timer === timeout, 'resumed with no messages')
  hub.setStatus(a, 'idle')
  assert.ok(job.timer !== timeout, 'finished, despite the old current id')
  await runQueued()
  assert.equal(t.merge.reason, 'conflict')
  assert.deepEqual(writes, [])
})

test('a limit prompt keeps the conflict open until the user chooses Leave it', async () => {
  await on('refresh')
  const t = hub.tickets.get(1)
  t.fixer = 'ada'
  hub.pulls.items.get(pick.key).forge.status = async () => ({ ...pull, conflict: true })
  await on('merge')
  await runQueued()
  const job = hub.pulls.merges.jobs.get(t.id)
  const timeout = job.timer
  const a = hub.agents.get('ada')
  const msg = a.inbox.shift()
  a.serving = [msg]
  a.current = msg.id
  hub.stopAtLimit(a, { model: 'opus' }, 'Ran out of Opus')
  assert.equal(a.status, 'waiting')
  assert.ok(job.timer === timeout)
  const [id, ask] = [...hub.asks].find(([, q]) => q.stuck === 'limit')
  hub.answerStuck(id, ask, { answers: { [ask.entry.ask.questions[0].question]: 'Leave it' } })
  assert.ok(job.timer !== timeout)
  await runQueued()
  assert.equal(t.merge.reason, 'conflict')
  assert.deepEqual(writes, [])
})

test('successful check polls reset the network failure count', async () => {
  await on('refresh')
  const f = hub.pulls.items.get(pick.key).forge
  await on('merge', { ...pick, auto: true })
  for (let i = 0; i < 3; i++) {
    f.status = async () => { throw new Error('HTTP 502') }
    await runQueued()
    assert.equal(hub.tickets.get(1).merge.state, 'merging')
    f.status = async () => ({ ...pull, checks: 'pending' })
    await runQueued()
  }
  assert.deepEqual(writes, [])
  f.status = async () => pull
  await runQueued()
  assert.deepEqual(writes, [[17, pull.sha]])
})

test('a successful status read does not mask repeated failures at the merge step', async () => {
  await on('refresh')
  const f = hub.pulls.items.get(pick.key).forge
  f.merge = async () => { throw new Error('HTTP 502') }
  await on('merge')
  for (let i = 0; i < 3; i++) await runQueued()
  assert.equal(hub.tickets.get(1).merge.reason, 'network')
})

for (const files of [[], [{ file: 'menu.js' }], [{ file: 'menu.js' }, { file: 'settings.js' }]]) {
  test('conflict goes to the owner and waits for the actual turn, files changed = ' + files.length, async () => {
    await on('refresh')
    const t = hub.tickets.get(1)
    t.fixer = 'ada'
    const f = hub.pulls.items.get(pick.key).forge
    f.status = async () => ({ ...pull, conflict: true })
    await on('merge')
    await runQueued()
    const a = hub.agents.get('ada')
    assert.match(a.inbox[0].text, /#17 conflicts with main/)
    assert.equal(t.merge.state, 'merging')
    hub.pulls.merges.resolution = async () => files
    f.status = async () => ({ ...pull, sha: 'rebased' })
    a.inbox = []
    hub.changed()
    await runQueued()
    if (files.length) {
      assert.equal(t.merge.reason, 'resolution')
      assert.match(t.merge.message, files.length === 1 ? /a conflict in menu\.js/ : /conflicts in 2 files/)
      assert.equal(t.status, 'check')
      assert.deepEqual(await on('resolution', { ticket: 1, sha: 'rebased' }), files)
      assert.deepEqual(writes, [])
    } else {
      assert.equal(t.status, 'done')
      assert.deepEqual(writes, [[17, 'rebased']])
    }
  })
}

test('compare the real rebased tree to Git’s merge, isolating the hand-edited resolution', async () => {
  const { conflictFiles, resolution } = await import('../core/resolution.js')
  const cwd = fs.mkdtempSync(path.join(dir, 'conflict-'))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Example', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()
  const commit = (file, text) => {
    fs.writeFileSync(path.join(cwd, file), text + '\n')
    git('add', '.')
    git('commit', '-qm', 'step')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'main')
  const ancestor = commit('settings', 'initial')
  git('switch', '-q', '-c', 'feature')
  commit('unchanged', 'reviewed')
  const old = commit('settings', 'my change')
  git('switch', '-q', 'main')
  commit('separate', 'base change')
  const base = commit('settings', 'their change')
  git('switch', '-q', '-c', 'resolved')
  commit('unchanged', 'reviewed')
  const head = commit('settings', 'both changes')
  assert.deepEqual(await conflictFiles(cwd, old, base), ['settings'])
  assert.deepEqual(await conflictFiles(cwd, ancestor, base), [])
  requests = [{ ...pull, sha: old }]
  await on('refresh')
  const item = hub.pulls.items.get(pick.key)
  item.repo = { ...repo, cwd }
  item.forge.status = async () => ({ ...pull, sha: old, baseSha: base, conflict: true })
  await on('merge', { ...pick, sha: old })
  await runQueued()
  const failure = hub.tickets.get(1).merge
  assert.match(failure.message, /conflicts with main in 1 file,/)
  assert.deepEqual(failure.files, ['settings'])
  assert.deepEqual(writes, [])
  const diff = await resolution(cwd, old, base, head)
  assert.deepEqual(diff.map((f) => f.file), ['settings'])
  assert.ok(diff[0].hunks[0].lines.some(([sign, text]) => sign === '+' && text === 'both changes'))
  assert.deepEqual(await resolution(cwd, ancestor, base, base), [])
  assert.equal(git('status', '--porcelain'), '')
})

test('restart does not replay a merge or allow unseen resolution changes', async () => {
  const { recoverMerges } = await import('../core/merges.js')
  await on('refresh')
  await on('merge')
  hub.pulls.merges.dispose()
  const book = new Tickets(hub.tickets.file)
  book.get(2).merge = { state: 'needs', reason: 'resolution' }
  recoverMerges(book)
  assert.equal(book.get(1).merge.reason, 'undoInterrupted')
  assert.match(book.get(1).merge.message, /Nothing was sent to GitHub. PR #17 is still open/)
  book.get(1).merge = { state: 'merging', progress: 'Checking access…' }
  recoverMerges(book)
  assert.equal(book.get(1).merge.reason, 'interrupted')
  assert.equal(book.get(2).merge.reason, 'changed')
  assert.deepEqual(writes, [])
})

test('a draft and an unsent comment require explicit choices before any public write', async () => {
  requests = [{ ...pull, draft: true }]
  await on('refresh')
  const f = hub.pulls.items.get(pick.key).forge
  f.ready = async () => { writes.push('ready') }
  await assert.rejects(on('merge'), /draft/)
  await on('merge', { ...pick, ready: true, note: 'Looks good', post: true })
  assert.deepEqual(writes, [])
  await runQueued()
  assert.deepEqual(writes, [[17, 'Looks good'], 'ready'])
  f.status = async () => pull
  await runQueued()
  assert.deepEqual(writes, [[17, 'Looks good'], 'ready', [17, 'abc']])
  assert.equal(hub.config.repos[repo.id].account, 'writer')
  assert.equal(JSON.parse(fs.readFileSync(CONFIG)).repos[repo.id].account, 'writer')
})

test('a single request split by an agent has a durable shared origin', () => {
  hub.feed.push({ id: 'bubble', sendId: 'request', from: 'you', text: 'Checkout polish\nMore details' },
    { id: 'handoff', from: 'bee', re: 'bubble' })
  hub.agents.get('ada').current = 'handoff'
  for (const title of ['Tests', 'Checkout']) hub.taskCommand('ada', ['add', title])
  for (const t of new Tickets(hub.tickets.file).all) assert.deepEqual(t.origin, { id: 'request', title: 'Checkout polish', mine: true })
  assert.equal(hub.tickets.all.length, 2)
})

test('review requests use all signed-in accounts and public feedback requires the displayed identity', async () => {
  requests = [{ ...pull, author: 'else', reviewers: ['second'], assignees: ['hub-user'] }]
  const forge = hub.pulls.forge(repo)
  forge.accounts = async () => ['hub-user', 'second']
  forge.as = async (name) => name === 'second' && forge
  const original = hub.pulls.forge
  hub.pulls.forge = (r) => r === repo ? forge : original(r)
  hub.config.repos = { [repo.id]: { account: 'second' } }
  await on('refresh')
  const t = hub.tickets.get(1)
  assert.equal(t.repoRef.requested, true)
  assert.equal(t.repoRef.assigned, true)
  assert.equal(t.repoRef.authored, false)
  assert.equal(t.repoRef.account, 'second')
  const note = 'Cover the cart too'
  await assert.rejects(on('publicFeedback', { ...pick, note, as: 'other' }), /changed/)
  assert.deepEqual(writes, [])
  await on('publicFeedback', { ...pick, note, as: 'second' })
  assert.deepEqual(writes, [[17, note]])
  assert.equal(t.sentBack, note)
  assert.equal(t.status, 'fixing')
  assert.equal(t.fixer, undefined)
  await on('refresh')
  assert.equal(t.status, 'fixing')
  requests[0].sha = 'second-head'
  await on('refresh')
  assert.equal(t.status, 'check')
})

test('the last verified head still supports the merge queue through an outage', async () => {
  await on('refresh')
  requests = null
  hub.pulls.items.clear() // restart while offline
  const result = await on('refresh')
  assert.ok(result.items.some((p) => p.key === pick.key))
  await on('merge')
  assert.equal(hub.tickets.get(1).merge.state, 'merging')
  await on('undo', { ticket: 1 })
  assert.deepEqual(writes, [])
})
