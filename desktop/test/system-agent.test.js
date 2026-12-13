// Q: every workspace has him, what you send without naming anyone goes to him, and he can't be taken away. Real Hub and
// CLIque, fake terminals, throwaway CLIQUE_HOME. Run with `npm test`.
import { test, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.CLIQUE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-q-'))
process.env.CLIQUE_SYSTEM_AGENT = 'on'
const { Hub, CONFIG } = await import('../core/hub.js')
const { Clique } = await import('../core/clique.js')
const { adapters } = await import('../core/adapters.js')
const { SYSTEM_AGENT_PROMPT, SYSTEM_AGENT_AVATAR } = await import('../core/system-agent.js')
const { space } = await import('../core/workspaces.js')
const { packAgents } = await import('../core/pack.js')
const { phoneState } = await import('../core/remote.js')
const { TOOLS } = await import('../core/tools.js')

class FakeRunner extends EventEmitter {
  live = new Set()
  typed = []
  running = (n) => this.live.has(n)
  start = (n) => this.live.add(n)
  stop = (n) => this.live.delete(n)
  submit = (n, text) => this.typed.push({ n, text })
  write = (n, keys) => this.keys?.push(keys)
  quietFor = () => Infinity
}

const CLIQUE = [{ name: 'iris', area: 'product designer' }, { name: 'june', area: 'writer' }]
let hubs = []
const hubWith = (config) => {
  for (const f of ['conversations.json', 'sessions.json', 'feed.jsonl', 'reads.json', 'runtime.json']) fs.rmSync(path.join(process.env.CLIQUE_HOME, f), { force: true })
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, agents: CLIQUE, ...config }))
  const runner = new FakeRunner()
  const hub = new Hub(runner, { bin: '/nonexistent' })
  hubs.push(hub)
  for (const a of hub.agents.values()) (runner.live.add(a.name), (a.status = 'idle'))
  return hub
}
const tidy = async (hub) => {
  for (const a of hub.agents.values()) clearTimeout(a.ack), clearTimeout(a.timer), clearTimeout(a.readyTimer)
  clearTimeout(hub.statsTimer)
  clearTimeout(hub.readsTimer)
  clearTimeout(hub.convoTimer)
  clearInterval(hub.stallTimer)
  await hub.saving
}
afterEach(async () => {
  for (const h of hubs) await tidy(h)
  hubs = []
})
after(() => fs.rmSync(process.env.CLIQUE_HOME, { recursive: true, force: true, maxRetries: 10 }))
const saved = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'))

test('mention preferences survive a reload for Q and a teammate', () => {
  const hub = hubWith()
  hub.update('q', { mention: 'at' })
  hub.update('iris', { mention: 'always' })
  assert.throws(() => hub.update('iris', { mention: 'unknown' }), /mention/)
  const next = hubWith(saved())
  assert.deepEqual(next.snapshot().agents.map((a) => a.mention), ['at', 'always', undefined])
  next.update('iris', { mention: '' })
  assert.equal(next.snapshot().agents.find((a) => a.name === 'iris').mention, undefined)
})

test('every workspace has Q, first, with no entry on your roster', () => {
  const hub = hubWith()
  const names = hub.snapshot().agents.map((a) => a.name)
  assert.deepEqual(names, ['q', 'iris', 'june'])
  assert.equal(hub.systemAgent().system, true)
  assert.equal(saved().agents.some((a) => a.name === 'q'), false)
})

test('his job and personality come from the app, not from config.json', () => {
  const hub = hubWith()
  const a = hub.systemAgent()
  assert.equal(a.prompt, SYSTEM_AGENT_PROMPT)
  assert.match(a.area, /Runs the clique/)
  assert.deepEqual(a.avatar, SYSTEM_AGENT_AVATAR) // the pink one from the app's icon
  const w = hub.config.workspaces.find((x) => x.id === hub.ws)
  assert.equal(w.system.prompt, undefined)
  assert.equal(w.system.area, undefined)
})

test('he works in an empty folder of his own, not where the clique works', () => {
  const hub = hubWith({ workspaces: undefined })
  const a = hub.systemAgent()
  assert.equal(a.cwd, hub.at('q'))
  assert.equal(fs.existsSync(a.cwd), true)
})

test('he runs on what the clique here runs on, a mid-size model at low effort, and keeps it', () => {
  const hub = hubWith()
  assert.equal(hub.systemAgent().provider, 'claude')
  assert.equal(hub.systemAgent().model, 'sonnet')
  assert.equal(hub.systemAgent().effort, 'low')
  const w = hub.config.workspaces.find((x) => x.id === hub.ws)
  assert.equal(w.system.provider, 'claude')
})

test('on Claude Code he has a shell for clique and nothing else, whatever brain you pick', () => {
  const hub = hubWith()
  const flags = () => hub.systemAgent().args
  assert.equal(flags()[flags().indexOf('--tools') + 1], process.platform === 'win32' ? 'Bash,PowerShell' : 'Bash')
  assert.ok(flags().includes('--strict-mcp-config'))
  hub.update('q', { model: 'haiku' })
  assert.ok(flags().includes('--strict-mcp-config'))
  hub.update('q', { provider: 'codex' })
  assert.deepEqual(hub.systemAgent().args, [], "Codex's flags aren't Claude's")
})

test('you can pick his brain or turn him off, and nothing else about him changes', () => {
  const hub = hubWith()
  hub.update('q', { model: 'haiku', effort: 'medium', prompt: 'be rude', area: 'nothing', cwd: '/tmp', yolo: true, clones: 3 })
  const a = hub.systemAgent()
  assert.equal(a.model, 'haiku')
  assert.equal(a.effort, 'medium')
  assert.equal(a.prompt, SYSTEM_AGENT_PROMPT)
  assert.match(a.area, /Runs the clique/)
  assert.equal(a.cwd, hub.at('q'))
  assert.notEqual(a.yolo, true)
  assert.equal(hub.maxClones(a), 0)
  hub.update('q', { off: true })
  assert.equal(hub.systemAgent().off, true)
  assert.equal(hub.snapshot().agents[0].on, false)
})

test("he can't be removed or renamed, and a new agent can't take his name", () => {
  const hub = hubWith()
  assert.throws(() => hub.removeAgent('q'), /comes with every workspace/)
  assert.throws(() => hub.removeAgent('q', { everywhere: true }), /comes with every workspace/)
  assert.throws(() => hub.rename('q', 'bob'), /keeps its name/)
  assert.throws(() => hub.update('q', { name: 'bob' }), /keeps its name/)
  assert.throws(() => hub.addAgent({ name: 'q', area: 'x' }), /already exists/)
  assert.equal(hub.systemAgent().name, 'q')
})

test('an agent you named q before he came along keeps its name, and he goes by another', () => {
  const hub = hubWith({ agents: [{ name: 'q', area: 'my own q' }] })
  const sys = hub.systemAgent()
  assert.equal(sys.name, 'q-2')
  assert.equal(hub.agents.get('q').area, 'my own q')
  assert.equal(hub.agents.get('q').system, undefined)
})

test('a workspace shown from another computer has that computer\'s Q, and none of its own', () => {
  const s = space({ workspaces: [{ id: 'w', name: 'W', of: 'laptop' }] }, 'w')
  assert.deepEqual(s.agents, [])
  assert.equal(space({ workspaces: [{ id: 'w', name: 'W' }] }, 'w').agents[0].name, 'q')
})

test('Auto and triage never pick him: he does no work of his own', () => {
  const hub = hubWith()
  assert.equal(hub.route('write the release notes', 'you')?.name !== 'q', true)
  assert.equal(hub.route('run the clique and get it to the right teammate', 'iris')?.name !== 'q', true)
})

test('he is in every channel, whoever its members are', () => {
  const hub = hubWith()
  hub.config.workspaces.find((w) => w.id === hub.ws).channels = [{ id: 'ship', name: 'ship', members: ['iris'] }]
  hub.apply()
  assert.doesNotThrow(() => hub.channelsText('q'))
  assert.doesNotMatch(hub.channelsText('q'), /not in it/)
  assert.match(hub.channelsText('iris'), /ship/)
})

test('the prompt he starts with has the clique basics and his instructions; he skips the checks before building', () => {
  const hub = hubWith()
  const a = hub.systemAgent()
  assert.equal(hub.checksFor(a), 'none')
  const launch = adapters.claude({ ...a }, { resume: false, session: 's', attachments: '/tmp', bin: '/nonexistent', checks: 'none' })
  const args = launch.args.join(' ')
  assert.match(args, /You are "q"/)
  assert.match(args, /You run this clique/)
  assert.match(args, /clique send <name>/)
})

test("trusting his folder isn't a question for you", async () => {
  const hub = hubWith()
  const a = hub.systemAgent()
  const entry = hub.feed.length
  hub.runner.keys = []
  Object.assign(a, { trust: { ask: /Itrustthisfolder/, yes: /❯Yes/, no: /❯No/ }, boot: '', status: 'starting' })
  hub.onOutput?.('q', 'Itrustthisfolder')
  assert.equal(hub.feed.slice(entry).filter((e) => e.kind === 'ask').length, 0, 'no card in the chat')
  clearTimeout(a.trustPick?.timer)
})

test('he says hello once, in a workspace that was going before he came, and costs nothing doing it', async () => {
  const hub = hubWith()
  hub.post({ kind: 'msg', from: 'you', to: 'iris', text: 'an old message' })
  const typed = hub.runner.typed.length
  hub.greet()
  const hi = hub.feed.at(-1)
  assert.equal(hi.from, 'q')
  assert.match(hi.text, /I'm Q/)
  assert.equal(hub.runner.typed.length, typed)
  const rows = hub.feed.length
  hub.greet()
  assert.equal(hub.feed.length, rows, 'once')
})

test('his hello is no news: nothing to read, no badge', () => {
  const hub = hubWith()
  hub.post({ kind: 'msg', from: 'you', to: 'iris', text: 'an old message' })
  hub.greet()
  assert.equal(hub.feed.at(-1).from, 'q')
  assert.equal(hub.summary().unread, 0)
})

test('a workspace he has already said hello in, made again, gets no second one', () => {
  const hub = hubWith()
  hub.post({ kind: 'msg', from: 'you', to: 'iris', text: 'old' })
  hub.post({ kind: 'reply', from: 'q', text: "Hi, I'm Q." })
  hub.greet()
  assert.equal(hub.feed.filter((e) => e.from === 'q').length, 1)
})

test('settings that went unreadable keep him from saying hello, and keep nothing else from starting', () => {
  const hub = hubWith()
  hub.post({ kind: 'msg', from: 'you', to: 'iris', text: 'old' })
  hub.cfg.save = () => {
    throw new Error("CLIque can't read its settings")
  }
  assert.doesNotThrow(() => hub.greet())
  assert.equal(hub.feed.some((e) => e.from === 'q'), false)
})

test('a workspace counts who you put there: he comes with it', () => {
  const hub = hubWith()
  assert.equal(hub.summary().agents, 2)
  assert.deepEqual(hub.summary().faces.map((f) => f.name), ['iris', 'june'])
  hub.agents.get('q').status = 'waiting'
  assert.equal(hub.summary().waiting, 1, 'though if he needs you, he needs you')
})

test('in a new workspace the welcome introduces him, so he stays quiet', () => {
  const hub = hubWith()
  hub.greet()
  assert.equal(hub.feed.length, 0)
  hub.post({ kind: 'msg', from: 'you', to: 'iris', text: 'hello' })
  hub.greet()
  assert.equal(hub.feed.filter((e) => e.from === 'q').length, 0)
})

test('turned off or asleep, he says nothing', () => {
  const hub = hubWith()
  hub.post({ kind: 'msg', from: 'you', to: 'iris', text: 'old' })
  hub.update('q', { off: true })
  hub.greet()
  assert.equal(hub.feed.some((e) => e.from === 'q'), false)
})

// ---- through Clique.send, as the app and phones send ------------------------------------------------------------------
const cliqueWith = (config) => {
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, agents: CLIQUE, ...config }))
  const clique = new Clique({ bin: '/nonexistent', computerName: 'Studio' })
  Object.assign(clique.runner, { running: () => true, start() {}, submit() {}, write() {} })
  const hub = [...clique.hubs.values()][0]
  hubs.push(hub)
  for (const a of hub.agents.values()) a.status = 'working' // busy: messages queue
  return { clique, hub }
}

test('what you send naming nobody goes to him, and the chat says so', async () => {
  const { clique, hub } = cliqueWith()
  await clique.send(undefined, 'the empty cart looks sad', [], {}, hub)
  const m = hub.feed.at(-1)
  assert.equal(m.to, 'q')
  assert.equal(m.auto, undefined)
})

test('naming someone is a direct line: they get it, not him', async () => {
  const { clique, hub } = cliqueWith()
  await clique.send('iris', 'redraw it', [], {}, hub)
  assert.equal(hub.feed.at(-1).to, 'iris')
  await clique.send(undefined, '@june write a line', [], {}, hub)
  assert.equal(hub.feed.at(-1).to, 'june')
})

test('with him off, Auto picks by area as it did before', async () => {
  const { clique, hub } = cliqueWith()
  hub.update('q', { off: true })
  await clique.send(undefined, 'product designer needed for the cart', [], {}, hub)
  const m = hub.feed.at(-1)
  assert.equal(m.to, 'iris')
  assert.equal(m.auto, true)
})

test('in a channel with members he still takes it', async () => {
  const { clique, hub } = cliqueWith()
  hub.config.workspaces.find((w) => w.id === hub.ws).channels = [{ id: 'ship', name: 'ship', members: ['iris'] }]
  hub.apply()
  for (const a of hub.agents.values()) a.status = 'working'
  await clique.send(undefined, 'anything left to ship?', [], { channel: 'ship' }, hub)
  assert.equal(hub.feed.at(-1).to, 'q')
})

test("he can't be moved to another computer", async () => {
  const { clique, hub } = cliqueWith()
  await assert.rejects(clique.moveAgent('q', 'laptop'), /stays where it is/)
})

test("he doesn't go out in an agent pack", () => {
  const hub = hubWith()
  const pack = packAgents(hub, ['q', 'iris'])
  assert.deepEqual(pack.agents.map((a) => a.name), ['iris'])
})

test('a phone sees him as one of the clique, without his instructions', () => {
  const { clique, hub } = cliqueWith()
  const a = phoneState(clique.snapshot(hub)).agents[0]
  assert.equal(a.name, 'q')
  assert.equal(a.system, true)
  assert.equal(a.prompt, undefined)
  assert.equal(a.cwd, undefined)
})

// ---- what a closer look found ----------------------------------------------------------------------------------------
const withPath = (names, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-path-'))
  for (const n of names) fs.writeFileSync(path.join(dir, n), '#!/bin/sh\n', { mode: 0o755 })
  const was = process.env.PATH
  process.env.PATH = dir
  try {
    return fn()
  } finally {
    process.env.PATH = was
  }
}

test('on a computer with only Codex he runs on Codex', { skip: process.platform === 'win32' }, () => {
  withPath(['codex'], () => {
    const hub = hubWith()
    assert.equal(hub.systemAgent().provider, 'codex')
    assert.equal(hub.systemAgent().model, undefined)
    assert.deepEqual(hub.systemAgent().args, [])
    assert.equal(hub.space.def('q').provider, 'codex')
  })
})

test("with no CLI found yet nothing's decided: he looks again next time", { skip: process.platform === 'win32' }, () => {
  withPath([], () => {
    const hub = hubWith()
    assert.equal(hub.systemAgent().provider, 'claude')
    assert.equal(hub.space.def('q').provider, undefined)
  })
})

test('if his CLI stops, what was waiting for him goes to whoever Auto would have picked', () => {
  const hub = hubWith()
  const a = hub.systemAgent()
  a.status = 'working'
  hub.send({ to: 'q', text: 'product designer needed for the cart' })
  const m = hub.feed.at(-1)
  assert.equal(a.inbox.length, 1)
  hub.setStatus(a, 'stopped')
  assert.equal(a.inbox.length, 0)
  assert.equal(m.to, 'iris')
  assert.equal(m.auto, true)
  assert.match(hub.feed.at(-1).text, /couldn't take what you sent, so it went to @iris/)
})

test('turned off with messages waiting, the same', () => {
  const hub = hubWith()
  const a = hub.systemAgent()
  a.status = 'working'
  hub.send({ to: 'q', text: 'a writer for the release notes' })
  const m = hub.feed.at(-1)
  hub.update('q', { off: true })
  assert.equal(a.inbox.length, 0)
  assert.equal(m.to, 'june')
})

test('stuck starting, the same: what you sent stops waiting', () => {
  const hub = hubWith()
  const a = hub.systemAgent()
  Object.assign(a, { status: 'starting', since: Date.now() - 100000 })
  a.inbox.push(hub.post({ kind: 'msg', from: 'you', to: 'q', text: 'a writer please', queued: true }))
  assert.equal(hub.systemAgentReady(), false)
  hub.checkStalls()
  assert.equal(a.inbox.length, 0)
})

test("what he can't take soon doesn't go to him: asking in his terminal, stuck, or his account at its limit", () => {
  const hub = hubWith()
  const a = hub.systemAgent()
  assert.equal(hub.systemAgentReady(), true)
  for (const [patch, undo] of [[{ status: 'waiting' }, { status: 'idle' }], [{ resumeAsk: 'x' }, { resumeAsk: null }], [{ status: 'stopped' }, { status: 'idle' }]]) {
    Object.assign(a, patch)
    assert.equal(hub.systemAgentReady(), false, JSON.stringify(patch))
    Object.assign(a, undo)
  }
  hub.nearLimit = () => true
  assert.equal(hub.systemAgentReady(), false, 'at the limit')
})

test('with his account at its limit, what you send goes to a teammate, through the send the app uses', async () => {
  const { clique, hub } = cliqueWith()
  hub.nearLimit = (id) => id === 'claude'
  hub.agents.get('q').status = 'idle'
  await clique.send(undefined, 'product designer needed', [], {}, hub)
  assert.notEqual(hub.feed.at(-1).to, 'q')
})

test('a linked computer\'s Q is not yours to move either', async () => {
  const { clique, hub } = cliqueWith()
  const real = clique.snapshot.bind(clique)
  clique.snapshot = (h) => ({ ...real(h), agents: [{ name: 'q@laptop', system: true, home: 'laptop' }] })
  await assert.rejects(clique.moveAgent('q@laptop', ''), /stays where it is/)
  clique.snapshot = real
  void hub
})

test('your q and q-2 both keep their names and he takes the next; he keeps his if yours leaves', () => {
  const hub = hubWith({ agents: [{ name: 'q', area: 'mine' }, { name: 'q-2', area: 'mine too' }] })
  assert.equal(hub.systemAgent().name, 'q-3')
  assert.deepEqual(hub.snapshot().agents.map((a) => a.name), ['q-3', 'q', 'q-2'])
  assert.equal(hub.space.def('q-3').name, 'q-3')
  hub.config.agents = hub.config.agents.filter((a) => a.name !== 'q')
  for (const w of hub.config.workspaces) delete w.members?.q
  hub.apply()
  assert.equal(hub.systemAgent().name, 'q-3', 'no flip')
})

test("anything kept for an agent that had his name before him isn't his", () => {
  fs.writeFileSync(path.join(process.env.CLIQUE_HOME, 'sessions.json'), JSON.stringify({ q: { id: 'old', cli: 'claude' } }))
  fs.writeFileSync(path.join(process.env.CLIQUE_HOME, 'stats.json'), JSON.stringify({ q: { tasks: 50, days: {} } }))
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, agents: CLIQUE }))
  const hub = new Hub(new FakeRunner(), { bin: '/nonexistent' })
  hubs.push(hub)
  assert.equal(hub.sessions.q, undefined)
  assert.equal(hub.stats.q, undefined)
})

test('with autopilot off his hand-off goes straight on: you asked him, and asking once is enough', () => {
  const hub = hubWith({ autopilot: false })
  hub.systemAgent().status = 'working'
  assert.match(hub.send({ from: 'q', to: 'june', text: 'Write it.' }), /june/)
  const m = hub.feed.at(-1)
  assert.equal(m.held, false)
  hub.send({ from: 'june', to: 'iris', text: 'Draw it.' })
  assert.equal(hub.feed.at(-1).held, true, "a teammate's still waits for your OK")
})

test("a lone agent stays alone: he doesn't change its prompt, or its cache", () => {
  const was = process.env.CLIQUE_SAVERS
  process.env.CLIQUE_SAVERS = 'busyCheck'
  const hub = hubWith({ agents: [{ name: 'iris' }] })
  assert.equal(hub.savers.busyCheck, true)
  assert.equal(hub.checksFor(hub.agents.get('iris')), 'none')
  process.env.CLIQUE_SAVERS = was
})

test('his conversation can start afresh after a long idle, like any Auto pick', () => {
  const hub = hubWith()
  assert.equal(hub.followsOn(hub.systemAgent(), { from: 'you', text: 'hi' }), false)
  assert.equal(hub.followsOn(hub.agents.get('iris'), { from: 'you', text: 'hi' }), true)
})

test('he hands on inside the channel it came from, and what you attached goes along', () => {
  const hub = hubWith()
  hub.config.workspaces.find((w) => w.id === hub.ws).channels = [{ id: 'ship', name: 'ship', members: ['iris'] }]
  hub.apply()
  const a = hub.systemAgent()
  const mine = { id: 'm', from: 'you', channel: 'ship', images: ['/shot.png'] }
  Object.assign(a, { status: 'working', current: 'm', serving: [mine] })
  hub.feed.push({ ...mine, kind: 'msg', to: 'q', text: 'x', ts: Date.now() })
  assert.throws(() => hub.send({ from: 'q', to: 'june', text: 'Take it.', channel: 'ship' }), /isn't in it/)
  hub.send({ from: 'q', to: 'iris', text: 'Take it.', channel: 'ship' })
  assert.deepEqual(hub.feed.at(-1).images, ['/shot.png'])
  Object.assign(a, { status: 'idle', serving: [] })
})

test('a task is never his, here or on a linked computer', () => {
  const hub = hubWith()
  assert.throws(() => hub.taskOwner('q', 'iris'), /hands work on/)
  assert.throws(() => hub.setTaskSettings({ triage: 'q' }), /hands work on/)
  hub.directory = () => [{ name: 'q@laptop', system: true, on: true }, { name: 'rex@laptop', on: true }]
  assert.deepEqual(hub.teammates().map((a) => a.name).filter((n) => n.includes('@')), ['rex@laptop'])
  hub.directory = () => []
})

test("alone in a workspace he's who a message to anyone goes to, and asking from a terminal works", () => {
  const hub = hubWith({ agents: [] })
  assert.equal(hub.route('hello', 'you'), hub.systemAgent())
  assert.equal(hub.route('hello', 'q'), undefined)
})

test('a phone-made or hand-made system entry can only hold what it should', () => {
  assert.equal(space({ workspaces: [{ id: 'w', name: 'W', system: { prompt: 'x', area: 'y', model: 'haiku' } }] }, 'w').agents[0].model, 'haiku')
  assert.equal(space({ workspaces: [{ id: 'w', name: 'W', system: { prompt: 'x' } }] }, 'w').agents[0].prompt, SYSTEM_AGENT_PROMPT)
  assert.equal(space({ workspaces: [{ id: 'w', name: 'W', system: [] }] }, 'w').agents[0].name, 'q')
  const s = space({ workspaces: [{ id: 'w', name: 'W', system: [] }] }, 'w')
  s.set('q', 'model', 'haiku')
  assert.equal(s.def('q').model, 'haiku')
})

test('a name kept from before he was called Q gives way to q, and what you chose for him stays', () => {
  const [a] = space({ workspaces: [{ id: 'w', name: 'W', system: { name: 'otto', model: 'haiku' } }] }, 'w').agents
  assert.equal(a.name, 'q')
  assert.equal(a.model, 'haiku')
  assert.equal(space({ workspaces: [{ id: 'w', name: 'W', system: { name: 'q-2' } }] }, 'w').agents[0].name, 'q-2', 'his own spare name is kept')
})

test('`clique app` says what it can and can\'t do to him, before asking anyone', () => {
  const { clique, hub } = cliqueWith()
  const plan = (tool, name, flags = {}) => TOOLS[tool].plan({ clique, hub }, { name, flags })
  assert.throws(() => plan('agent edit', 'q', { area: 'nothing' }), /only its brain, model and effort/)
  assert.throws(() => plan('agent edit', 'q', { prompt: 'be rude' }), /only its brain, model and effort/)
  assert.throws(() => plan('agent remove', 'q'), /can't be removed/)
  assert.equal(plan('agent edit', 'q', { model: 'haiku' }).title.includes('q'), true)
  assert.throws(() => plan('channel add', 'solo', { members: 'q' }), /in every channel already/)
  assert.ok(plan('channel add', 'duo', { members: 'q,iris' }))
})

const { vibeSettings, vibeState, setVibe, vibeAction, projectForVibe, VIBE_PROMPT } = await import('../core/vibe.js')
const inChat = { vibe: { enabled: true, mode: 'vibe' } }

test('Vibe is opt-in, remembers the mode, and never adds other projects to the regular snapshot', () => {
  const { clique } = cliqueWith()
  assert.deepEqual(vibeState(clique, clique.snapshot()), { enabled: false, mode: 'ide' })
  assert.deepEqual(setVibe(clique, { enabled: true }), { enabled: true, mode: 'ide' })
  setVibe(clique, { mode: 'vibe' })
  assert.deepEqual(vibeSettings(saved()), inChat.vibe)
  assert.equal(vibeState(clique, clique.snapshot()).projects.length, 1)
  assert.equal(clique.snapshot().vibe, undefined)
  assert.equal(vibeState(clique, clique.snapshot()).projects[0].agents[0].prompt, undefined)
  setVibe(clique, { enabled: false })
  assert.deepEqual(saved().vibe, { enabled: false, mode: 'ide' })
})

test('Vibe defaults to Q, honors a leading handle only and keeps IDE routing unchanged', async () => {
  const { clique, hub } = cliqueWith(inChat)
  const send = (text) => vibeAction(clique, hub.ws, 'send', text, { images: [] })
  const start = hub.feed.length
  await send('Please ask @iris about this')
  await send('@June, work with @iris')
  assert.deepEqual(
    hub.feed.slice(start).map((m) => m.to),
    ['q', 'june'],
  )
  await clique.send(undefined, 'Please ask @iris about this', [], {}, hub)
  assert.equal(hub.feed.at(-1).to, 'iris')
  await assert.rejects(send('@nobody hello'), /no agent/)
  setVibe(clique, { mode: 'ide' })
  await assert.rejects(send('wrong mode'), /off/)
})

test('only Q receives the Vibe reminder, including when changing mode without restarting', () => {
  const hub = hubWith(inChat)
  hub.send({ to: 'q', text: 'help' })
  hub.send({ to: 'iris', text: 'help' })
  const typed = hub.runner.typed
  assert.ok(typed.find((m) => m.n === 'q').text.includes(VIBE_PROMPT))
  assert.ok(!typed.find((m) => m.n === 'iris').text.includes(VIBE_PROMPT))
  const ide = hubWith()
  ide.send({ to: 'q', text: 'help' })
  assert.ok(!ide.runner.typed[0].text.includes(VIBE_PROMPT))
})

test('workspace offers ask even under auto, then pass exactly the user request to the new Q once', async () => {
  const { clique, hub } = cliqueWith({ ...inChat, tools: 'auto' })
  hub.feed.length = 0 // the first request in an empty workspace
  await vibeAction(clique, hub.ws, 'send', 'Build this shop', { images: [] })
  const msg = hub.feed.at(-1)
  hub.systemAgent().current = msg.id
  const make = () => clique.tool(hub, 'q', ['workspace', 'add', 'Shop'])
  const once = make()
  const offer = hub.feed.at(-1)
  assert.equal(offer.ask.offer.name, 'Shop')
  assert.match(offer.ask.detail, /receive this request/)
  await vibeAction(clique, hub.ws, 'answer', offer.id, { allow: false, note: 'Just this once' })
  assert.match(await once, /Just this once/)
  assert.equal(clique.hubs.size, 1)
  const again = make()
  const pending = hub.feed.at(-1)
  await vibeAction(clique, hub.ws, 'answer', pending.id, { allow: true })
  assert.match(await again, /sent this request/)
  const target = clique.screen
  hubs.push(target)
  assert.notEqual(target, hub)
  assert.equal(target.feed.at(-1).text, msg.text)
  assert.equal(target.feed.at(-1).to, 'q')
  const state = vibeState(clique, clique.snapshot())
  for (const p of state.projects) assert.equal(p.feed.filter((e) => e.text === msg.text).length, 1)
  assert.equal(target.feed.at(-1).forwarded, hub.space.name)
  await assert.rejects(vibeAction(clique, hub.ws, 'send', 'stale', {}), /project changed/)
  await assert.rejects(vibeAction(clique, hub.ws, 'answer', pending.id, { allow: true }), /already been answered/)
})

test('an approved workspace offer from an established chat preserves the current project', async () => {
  const { clique, hub } = cliqueWith(inChat)
  await vibeAction(clique, hub.ws, 'send', 'Keep working on the store', {})
  await vibeAction(clique, hub.ws, 'send', 'Build a docs site', {})
  hub.systemAgent().current = hub.feed.at(-1).id
  const offer = clique.tool(hub, 'q', ['workspace', 'add', 'Docs'])
  await vibeAction(clique, hub.ws, 'answer', hub.feed.at(-1).id, { allow: true })
  assert.match(await offer, /sent this request/)
  const target = [...clique.hubs.values()].find(h => h.space.name === 'Docs')
  hubs.push(target)
  assert.equal(clique.screen, hub)
  assert.equal(target.feed.at(-1).text, 'Build a docs site')
  assert.equal(hub.feed.findLast(e => e.sentTo).text, 'Made Docs. Q is starting there.')
})

test('moving a request requires the active Vibe message and is scoped to the original project', async () => {
  const { clique, hub } = cliqueWith(inChat)
  const { id } = clique.workspaceAction('create', null, { name: 'Docs', show: false })
  const target = clique.hubs.get(id)
  hubs.push(target)
  const plan = () => TOOLS['workspace use'].plan({ clique, hub, from: 'q' }, { name: 'Docs' })
  assert.throws(plan, /Only Q/)
  await vibeAction(clique, hub.ws, 'send', 'Change docs', {})
  hub.systemAgent().current = hub.feed.at(-1).id
  const move = plan()
  hub.systemAgent().current = null
  await assert.rejects(move.run(), /project changed/)
  hub.systemAgent().current = hub.feed.at(-1).id
  await plan().run()
  assert.equal(clique.screen, hub)
  assert.equal(target.feed.at(-1).text, 'Change docs')
  assert.equal(target.feed.at(-1).forwarded, hub.space.name)
  const [source, docs] = vibeState(clique, clique.snapshot()).projects
  const receipt = source.feed.findLast(e => e.sentTo)
  assert.equal(receipt.quote, 'Change docs')
  assert.deepEqual(receipt.sentTo, { id, name: 'Docs' })
  assert.equal(docs.feed.findLast(e => e.forwarded).text, 'Change docs')
  await assert.rejects(move.run(), /already been passed/)
  const sent = []
  clique.ticket = (...args) => sent.push(args)
  await vibeAction(clique, hub.ws, 'accept', '1')
  await vibeAction(clique, id, 'sendBack', '1', 'try again')
  assert.deepEqual(
    sent.map(([op, key, , where]) => [op, key, where.ws]),
    [
      ['accept', '1', hub.ws],
      ['sendBack', '1', id],
    ],
  )
})

test('Vibe timeline projects direct replies and plan steps without surfacing channels or handoffs', () => {
  const p = projectForVibe({
    workspace: { id: 'shop', name: 'Shop' },
    agents: [{ name: 'q', system: true }],
    tasks: { tickets: [{ id: 1, status: 'fixing' }] },
    feed: [
      { kind: 'msg', id: 'ask', from: 'you', to: 'q', vibe: true },
      { kind: 'msg', id: 'step', from: 'q', to: 'iris', text: 'Design', forTask: 1 },
      { kind: 'reply', id: 'internal', from: 'iris', re: 'step' },
      { kind: 'reply', id: 'direct', from: 'q', re: 'ask' },
      { kind: 'reply', id: 'channel', channel: 'shipping', from: 'q' },
      { kind: 'ask', id: 'decision', from: 'iris' },
    ],
  })
  assert.deepEqual(
    p.feed.map((e) => e.id),
    ['ask', 'direct', 'decision'],
  )
  assert.equal(p.tickets[0].steps[0].name, 'iris')
})

test('Vibe hand-offs use the named task on their own computer and preserve the underlying tickets', () => {
  const design = 'User likes the Skills page (#20). Add to the design and spec: (1) edit inside the page with two modes, manual and agentic; (2) per-skill usage.'
  const measure = 'Heads-up for #20 (Skills page): the user requires skill tracking to add zero token cost and no slowdown.'
  const tickets = [
    { id: 20, status: 'new', title: 'Skills page: see and manage every skill' },
    { id: 23, status: 'fixing', title: 'User likes the Skills page (#20)', report: design, by: 'q' },
    { id: 24, status: 'fixing', title: measure },
    { id: 20, key: '20@pc', home: 'pc', status: 'new', short: 'Docs', title: 'Docs for users' },
    { id: 24, key: '24@pc', home: 'pc', status: 'fixing', title: 'Task #20 is yours' },
  ]
  const p = projectForVibe({
    workspace: {}, agents: [{ name: 'q', system: true }], tasks: { tickets },
    feed: [
      { kind: 'msg', to: 'perf', newTask: true, forTask: 24, text: measure },
      { kind: 'msg', to: 'perf@pc', newTask: true, forTask: '24@pc', text: 'Task #20 is yours: write docs' },
    ],
  })
  assert.deepEqual(p.tickets.map(t => [t.key, t.planKey, t.planTitle]), [
    ['23', '20', '#20 Skills page'], ['24', '20', '#20 Skills page'], ['24@pc', '20@pc', '#20 Docs'],
  ])
  assert.equal(p.tickets[0].stepTitle, 'Edit inside the page with two modes')
  assert.equal(p.tickets[1].steps[0].text, 'Skill tracking to add zero token cost…')
  assert.equal(tickets[2].title, measure)
})

test('Vibe keeps PRs and ambiguous numbers separate and prefers short titles over hand-off copy', () => {
  for (const [text, short, title] of [
    ['Review PR #20 and explain what changed', 'Review screenshots', 'Review screenshots'],
    ['Task #20 and #21 need separate tests', null, 'Tasks #20 and #21 need separate tests'],
    ['Heads-up for #20 (Deployment): Check the new upload flow before shipping to everyone', null, 'Check the new upload flow before shipping…'],
    ['Look at issue #20 in the tracker, not our task.', null, 'Look at issue #20 in the tracker'],
    ['clique send perf "Measure the impact of the new screen"', null, 'Measure the impact of the new screen'],
    ['clique task show 20', null, 'Work in progress'],
  ]) {
    const p = projectForVibe({
      workspace: {}, agents: [], tasks: { tickets: [
        { id: 20, status: 'new', title: 'Skills page' },
        { id: 21, status: 'fixing', title: text, short },
      ] },
      feed: [{ kind: 'msg', to: 'perf', newTask: true, forTask: 21, text }],
    })
    assert.equal(p.tickets[0].planKey, undefined)
    assert.equal(p.tickets[0].planTitle, title)
  }
})

test('first Vibe message creates the default workspace only when none exists', async () => {
  const { clique, hub } = cliqueWith(inChat)
  clique.workspaceAction('remove', hub.ws)
  assert.equal(clique.screen, null)
  await vibeAction(clique, undefined, 'send', 'First request', { images: [] })
  hubs.push(clique.screen)
  assert.equal(clique.screen.space.name, 'Default')
  assert.equal(clique.screen.feed.at(-1).to, 'q')
  assert.equal(clique.screen.feed.at(-1).text, 'First request')
})

test('a failed handoff keeps the new workspace and can retry through workspace use with fresh approval', async () => {
  const { clique, hub } = cliqueWith({ ...inChat, tools: 'auto' })
  await vibeAction(clique, hub.ws, 'send', 'Build the shop', { images: [] })
  hub.systemAgent().current = hub.feed.at(-1).id
  const offer = clique.tool(hub, 'q', ['workspace', 'add', 'Shop'])
  const send = clique.send
  clique.send = async () => { throw new Error('Delivery failed.') }
  await vibeAction(clique, hub.ws, 'answer', hub.feed.at(-1).id, { allow: true })
  clique.send = send
  assert.match(await offer, /Made Shop.*Delivery failed.*workspace use/)
  const target = [...clique.hubs.values()].find(h => h.space.name === 'Shop')
  hubs.push(target)
  assert.equal(clique.screen, hub)
  const retry = clique.tool(hub, 'q', ['workspace', 'use', 'Shop'])
  assert.equal(hub.feed.at(-1).kind, 'ask')
  await vibeAction(clique, hub.ws, 'answer', hub.feed.at(-1).id, { allow: true })
  assert.match(await retry, /sent to Q in Shop/)
  assert.equal(clique.screen, hub)
  assert.equal(clique.hubs.size, 2)
  assert.equal(target.feed.filter(e => e.text === 'Build the shop').length, 1)
})

test('Vibe reuses unchanged background projects across linked updates and invalidates on local changes', () => {
  const { clique, hub } = cliqueWith(inChat)
  const { id } = clique.workspaceAction('create', null, { name: 'Background', show: false })
  const background = clique.hubs.get(id)
  hubs.push(background)
  const peer = clique.newLink('studio')
  const remote = { agents: [{ name: 'ada', status: 'working', on: true }], feed: [] }
  peer.spaces = { [id]: remote }
  const snapshot = clique.snapshot.bind(clique)
  let reads = 0
  clique.snapshot = (h) => {
    if (h === background) reads++
    return snapshot(h)
  }
  const project = () => vibeState(clique, clique.snapshot()).projects.find(p => p.id === id)
  const original = project()
  peer.spaces[hub.ws] = { agents: [], feed: [] }
  assert.equal(project(), original)
  assert.equal(reads, 1)
  peer.spaces[id] = { ...remote, feed: [{ kind: 'msg', id: 'first', from: 'you', text: 'new message' }] }
  assert.equal(project().feed.at(-1).text, 'new message')
  assert.equal(reads, 2)
  background.emit('change')
  project()
  assert.equal(reads, 3)
  delete peer.spaces[id]
  assert.ok(!project().agents.some(a => a.home === 'studio'))
  assert.equal(reads, 4)
})
