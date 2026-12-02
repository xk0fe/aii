// An agent on opencode, the fourth CLI (core/adapters.js opencode, bin/clique-opencode.mjs): how it's started, what its
// models are, and CLIque's plugin for it, loaded here the way opencode loads it, against a real CLIque server on
// localhost and the real Hub with a fake runner: opencode's events arrive as the hooks the hub reads, its permission
// questions become cards whose answer goes back to it, a file a teammate edits is refused, a sub-agent's session isn't
// the conversation, and nothing is lost while CLIque is closed. No opencode is run: what opencode itself does with all
// this is in the PR's live runs. Run with `npm test`.
import { test, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-oc-home-')))
process.env.HOME = process.env.USERPROFILE = HOME
delete process.env.XDG_CONFIG_HOME
process.env.CLIQUE_HOME = path.join(HOME, '.clique')
fs.mkdirSync(process.env.CLIQUE_HOME, { recursive: true })

const DESKTOP = fileURLToPath(new URL('..', import.meta.url))
const { adapters, ASK_WAIT } = await import('../core/adapters.js')
const { BUILT_IN, OPTIONAL, opencodeModels, discoverOpencode, checkProvider, isOffered } = await import('../core/providers.js')
const { sessionOf } = await import('../core/sessions.js')
const { SOURCES, sourceDirs, resolveSkills } = await import('../core/skills.js')
const { signsIn } = await import('../core/accounts.js')
const { opencodeSaid } = await import('../core/promptgen.js')
const { Hub, CONFIG } = await import('../core/hub.js')
const { serve } = await import('../core/server.js')

after(() => fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10 }))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (ok, ms = 3000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; ) {
    if (ok()) return true
    await wait(15)
  }
  return false
}

// ---- the provider, its models, how it starts --------------------------------------------------------------------

test('opencode is a provider of its own CLI, behind Add provider… until it is added; it has no accounts and no effort to pick', () => {
  assert.deepEqual([BUILT_IN.opencode.cli, BUILT_IN.opencode.label, BUILT_IN.opencode.efforts], ['opencode', 'opencode', []])
  assert.ok(OPTIONAL.includes('opencode'))
  assert.equal(isOffered('opencode', { agents: [] }), false)
  assert.equal(isOffered('opencode', { addedProviders: ['opencode'] }), true)
  assert.equal(signsIn(BUILT_IN.opencode), false)
  assert.match(sessionOf('opencode', 'ses_1', { cwd: HOME }).reason, /can't carry opencode conversations/) // (its sessions stay on the computer they're on)
})

test('its models are the ones opencode lists, a provider and a model a line', async () => {
  const listed = 'opencode/big-pickle\nopencode/glm-5.3-flash-free\nanthropic/claude-sonnet-5\n\nINFO something else\nopencode/big-pickle\n'
  assert.deepEqual(opencodeModels(listed), ['opencode/big-pickle', 'opencode/glm-5.3-flash-free', 'anthropic/claude-sonnet-5'])
  assert.deepEqual(opencodeModels(''), [])
  const bin = path.join(HOME, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'opencode'), '#!/bin/sh\n', { mode: 0o755 })
  const env = { ...process.env, PATH: bin }
  let closed = false
  const run = (file, args, opts, done) => (setImmediate(() => done(null, listed)), { stdin: { end: () => (closed = true) } })
  assert.deepEqual(await discoverOpencode({ run, env }), { models: ['opencode/big-pickle', 'opencode/glm-5.3-flash-free', 'anthropic/claude-sonnet-5'] })
  assert.equal(closed, true)
  assert.deepEqual(await checkProvider('opencode', { opencode: async () => ({ models: ['a/b'] }) }), { id: 'opencode', installed: true, models: 1 })
  assert.deepEqual(await checkProvider('opencode', { opencode: async () => null }), { id: 'opencode', installed: false, models: 0 })
  // one answer and out (Write it, quick triage): its words are the text parts of what it printed
  assert.equal(opencodeSaid('{"type":"step_start","part":{}}\n{"type":"text","part":{"text":"You are pax."}}\nnot json\n{"type":"text","part":{"text":" Be exact."}}\n{"type":"step_finish","part":{"reason":"stop"}}\n'), 'You are pax. Be exact.')
  // a model it can't run: opencode prints an error and still exits 0. That's a failure with its words, not an empty draft
  assert.throws(() => opencodeSaid('{"type":"error","sessionID":"ses_1","error":{"name":"UnknownError","data":{"message":"Unexpected server error."}}}\n'), /^Error: opencode: Unexpected server error\.$/)
})

test('the launch: everything rides in on its config (the plugin, its instructions as a file, what asks first)', () => {
  const a = { name: 'pax', area: 'checkout', prompt: 'Be exact.', model: 'opencode/big-pickle' }
  const scratch = path.join(HOME, 'told')
  const fresh = adapters.opencode(a, { session: 'unused', bin: '/clique/bin', checks: 'none', scratch, skills: { index: 'Your skills, on top of the ones listed for everyone.\n- coupon-rules: rules (file: /s/SKILL.md)' } })
  assert.deepEqual([fresh.file, fresh.args], ['opencode', ['-m', 'opencode/big-pickle']]) // (a new conversation: opencode names it)
  const config = JSON.parse(fresh.env.OPENCODE_CONFIG_CONTENT)
  assert.deepEqual(config.plugin, [pathToFileURL(path.join('/clique/bin', 'clique-opencode.mjs')).href])
  assert.deepEqual(config.instructions, [path.join(scratch, 'pax.md')])
  assert.deepEqual(config.permission, { edit: 'ask', bash: { '*': 'ask', 'clique *': 'allow' } })
  const [[file, text]] = fresh.write
  assert.equal(file, path.join(scratch, 'pax.md'))
  assert.ok(text.startsWith('You are "pax"') && text.includes('Your instructions:\nBe exact.') && text.endsWith('- coupon-rules: rules (file: /s/SKILL.md)'))
  assert.equal(fresh.env.CLIQUE_ASK_WAIT, String(ASK_WAIT.opencode))
  // picked up again by the id opencode gave it; in YOLO mode opencode's own switch, and nothing set to ask
  const again = adapters.opencode({ ...a, yolo: true }, { resume: 'ses_abc', bin: '/b', scratch })
  assert.deepEqual(again.args, ['-s', 'ses_abc', '-m', 'opencode/big-pickle', '--auto'])
  assert.equal('permission' in JSON.parse(again.env.OPENCODE_CONFIG_CONTENT), false)
  assert.equal(path.basename(adapters.opencode({ name: 'a b/../c' }, { bin: '/b', scratch }).write[0][0]), 'a_b_.._c.md') // (a name is never a path)
  assert.equal(fs.existsSync(path.join(DESKTOP, 'bin', 'clique-opencode.mjs')), true)
})

test('opencode reads its own skill folder, Claude Code\'s and the shared one: those are its already; the rest are listed for it', () => {
  assert.deepEqual(SOURCES.filter((s) => s.owns.includes('opencode')).map((s) => s.id), ['claude', 'opencode', 'agents'])
  assert.equal(sourceDirs().opencode, path.join(HOME, '.config', 'opencode', 'skills'))
  assert.equal(sourceDirs({ env: { XDG_CONFIG_HOME: '/x' } }).opencode, path.join('/x', 'opencode', 'skills'))
  const make = (dir, name) => (fs.mkdirSync(path.join(dir, name), { recursive: true }), fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\ndescription: ${name}\n---`))
  make(sourceDirs().opencode, 'oc-own')
  make(sourceDirs().claude, 'claude-own')
  make(sourceDirs().codex, 'codex-own')
  make(sourceDirs().clique, 'added')
  const r = resolveSkills(['oc-own', 'claude-own', 'codex-own', 'added'], 'opencode')
  assert.deepEqual([r.give.map((s) => s.name), r.has.map((s) => s.name)], [['codex-own', 'added'], ['oc-own', 'claude-own']])
  for (const dir of Object.values(sourceDirs())) fs.rmSync(dir, { recursive: true, force: true })
})

// ---- the plugin, as opencode runs it ----------------------------------------------------------------------------

class FakeRunner extends EventEmitter {
  live = new Set()
  started = []
  typed = []
  running = (n) => this.live.has(n)
  start = (n, opts) => (this.live.add(n), this.started.push({ n, ...opts }))
  stop = (n) => this.live.delete(n)
  submit = (n, text) => this.typed.push({ n, text })
  write() {}
}
const WORK = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-oc-agent-')))
let hub, runner, server, n = 0
// opencode, as far as a plugin can tell: it's handed a client, and its hooks are called
async function pluginFor(name, { home = process.env.CLIQUE_HOME } = {}) {
  const a = hub.agents.get(name)
  Object.assign(process.env, { CLIQUE_AGENT: name, CLIQUE_HOME: home, CLIQUE_BADGE: hub.keyOf(name), CLIQUE_WORKSPACE: '', CLIQUE_ASK_WAIT: '20' })
  const mod = await import(`${pathToFileURL(path.join(DESKTOP, 'bin', 'clique-opencode.mjs')).href}?${++n}`)
  assert.deepEqual(Object.keys(mod), ['CliqueForOpencode']) // (opencode takes every export for a plugin)
  const oc = { messages: [], replied: [] }
  const client = {
    session: { messages: async () => ({ data: oc.messages }) },
    postSessionIdPermissionsPermissionId: async (args) => (oc.replied.push([args.path.permissionID, args.body.response]), {}),
  }
  const hooks = await mod.CliqueForOpencode({ client, directory: WORK })
  oc.event = (type, properties = {}) => hooks.event({ event: { type, properties } })
  oc.prompt = (sessionID, text, model) => hooks['chat.message']({ sessionID, agent: 'build', ...(model && { model }) }, { message: { role: 'user' }, parts: [{ type: 'text', text }] })
  oc.before = (tool, args, sessionID = 'ses_1') => hooks['tool.execute.before']({ tool, sessionID, callID: 'c' }, { args })
  oc.after = (tool, args, sessionID = 'ses_1') => hooks['tool.execute.after']({ tool, sessionID, callID: 'c', args }, { title: '', output: '', metadata: {} })
  oc.params = (sessionID, agent = 'build', context = 200000) => hooks['chat.params']({ sessionID, agent, model: { limit: { context } } }, {})
  oc.says = (text, extra = {}) => (oc.messages = [{ info: { role: 'user' }, parts: [] }, { info: { role: 'assistant', tokens: { input: 18000, output: 20, cache: { read: 2000, write: 0 } }, ...extra }, parts: [{ type: 'reasoning', text: '…' }, ...(text ? [{ type: 'text', text }] : [])] }])
  return { oc, a, hooks }
}
async function start(agents) {
  for (const f of ['feed.jsonl', 'sessions.json', 'conversations.json', 'tickets.json', 'spool', 'changes']) fs.rmSync(path.join(process.env.CLIQUE_HOME, f), { recursive: true, force: true })
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, agents: agents.map((a) => ({ provider: 'opencode', cwd: WORK, ...a })) }))
  runner = new FakeRunner()
  hub = new Hub(runner, { bin: path.join(DESKTOP, 'bin') })
  server = await serve(hub)
  hub.start(`http://127.0.0.1:${server.address().port}`)
}
afterEach(async () => {
  if (!hub) return
  for (const [id] of hub.asks) hub.settle(id, '', { stale: true }, true)
  hub.keepRuntime = false
  for (const a of hub.agents.values()) for (const t of ['ack', 'timer', 'readyTimer', 'steerTimer', 'screenTimer', 'retryTimer', 'reapTimer']) clearTimeout(a[t])
  for (const t of ['runtimeTimer', 'statsTimer', 'convoTimer', 'usageTimer', 'readsTimer', 'ticketsTimer', 'lookTimer', 'scheduleTimer']) (clearTimeout(hub[t]), clearInterval(hub[t]))
  clearInterval(hub.stallTimer)
  server.closeAllConnections?.()
  await new Promise((r) => server.close(r))
  fs.unwatchFile(CONFIG)
  await Promise.allSettled([hub.saving, hub.keeping, hub.cfg.discovering, hub.cfg.discoveringPi, hub.cfg.discoveringOpencode])
  await wait(60)
  hub = null
})
after(() => fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10 }))
const cards = () => hub.feed.filter((e) => e.kind === 'ask')
const answerNext = async (reply) => {
  assert.ok(await until(() => hub.asks.size > 0), 'a card should come up')
  const [id, q] = [...hub.asks][0]
  hub.answer(id, typeof reply === 'function' ? reply(q.entry.ask) : reply)
  return q.entry.ask
}
const bash = (id, command, extra = {}) => ({ id, sessionID: 'ses_1', permission: 'bash', patterns: [command], metadata: { command }, always: [`${command.split(' ')[0]} *`], ...extra })

test('an opencode agent starts with CLIque\'s plugin and its instructions written down; not started by CLIque, the plugin does nothing', async () => {
  await start([{ name: 'pax', area: 'checkout', model: 'opencode/big-pickle', prompt: 'Be exact.' }])
  hub.launch(hub.agents.get('pax'))
  const s = runner.started.at(-1)
  assert.equal(path.basename(s.file), 'opencode')
  const config = JSON.parse(s.env.OPENCODE_CONFIG_CONTENT)
  assert.equal(config.plugin[0], pathToFileURL(path.join(DESKTOP, 'bin', 'clique-opencode.mjs')).href)
  assert.ok(fs.readFileSync(config.instructions[0], 'utf8').endsWith('Your instructions:\nBe exact.'))
  assert.ok(config.instructions[0].startsWith(path.join(process.env.CLIQUE_HOME, 'run', 'told')))
  assert.equal(hub.agents.get('pax').sessionId, null) // (opencode names its conversation: not known yet)
  const env = { ...process.env }
  delete process.env.CLIQUE_AGENT
  const mod = await import(`${pathToFileURL(path.join(DESKTOP, 'bin', 'clique-opencode.mjs')).href}?bare`)
  assert.deepEqual(await mod.CliqueForOpencode({ client: {}, directory: WORK }), {})
  Object.assign(process.env, env)
})

test('a turn, as the hub reads it: up, a prompt taken with the conversation\'s id, each step, how full it is, its last words', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }])
  hub.launch(hub.agents.get('pax'))
  const { oc, a } = await pluginFor('pax')
  assert.ok(await until(() => a.status === 'idle')) // (the plugin loading is the session starting)
  await hub.send({ from: 'you', to: 'pax', text: 'say hello' })
  assert.ok(await until(() => runner.typed.length === 1, 4000))
  await oc.prompt('ses_1', runner.typed[0].text)
  assert.ok(await until(() => a.status === 'working' && hub.sessions.pax === 'ses_1'))
  await oc.params('ses_1', 'title', 8000) // (the call that names the session: not the model it talks with)
  await oc.params('ses_1', 'build', 200000)
  await oc.before('bash', { command: 'echo hello' })
  await oc.after('bash', { command: 'echo hello' })
  assert.ok(await until(() => a.activity === 'Bash · echo hello'))
  await oc.after('edit', { filePath: path.join(WORK, 'cart.js'), oldString: 'a', newString: 'b' })
  assert.ok(await until(() => a.activity === 'Edit · cart.js'))
  oc.says('hello')
  await oc.event('session.idle', { sessionID: 'ses_other' }) // (another session's: not this turn's end)
  await wait(80)
  assert.equal(a.status, 'working')
  await oc.event('session.idle', { sessionID: 'ses_1' })
  assert.ok(await until(() => a.status === 'idle'))
  assert.deepEqual([hub.feed.findLast((e) => e.kind === 'reply').text, hub.convos.pax.context], ['hello', { used: 20000, size: 200000, pct: 10 }])
  await oc.event('session.idle', { sessionID: 'ses_1' }) // (said twice, as opencode does after a stop: one end)
  await wait(80)
  assert.equal(hub.feed.filter((e) => e.kind === 'reply').length, 1)
  // restarted, it's picked up by that id
  hub.launch(a)
  assert.deepEqual(runner.started.at(-1).args.slice(0, 2), ['-s', 'ses_1'])
})

test('a sub-agent\'s session is not the conversation; /new in its terminal is a new one; a compaction is said', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }])
  hub.launch(hub.agents.get('pax'))
  const { oc, a } = await pluginFor('pax')
  await until(() => a.status === 'idle')
  await oc.prompt('ses_1', 'look into it')
  await until(() => a.status === 'working')
  await oc.event('session.created', { info: { id: 'ses_child', parentID: 'ses_1' } })
  await oc.prompt('ses_child', 'you are a helper: find the file')
  await oc.after('read', { filePath: 'cart.js' }, 'ses_child')
  assert.ok(await until(() => a.activity === 'Read · cart.js')) // (its steps are the agent's)
  oc.says('found it')
  await oc.event('session.idle', { sessionID: 'ses_child' })
  await wait(80)
  assert.deepEqual([a.status, hub.sessions.pax, hub.feed.filter((e) => e.kind === 'reply').length], ['working', 'ses_1', 0])
  await oc.event('session.compacted', { sessionID: 'ses_1' })
  assert.ok(await until(() => hub.feed.some((e) => /compacted its conversation/.test(e.text ?? ''))))
  await oc.event('session.idle', { sessionID: 'ses_1' })
  await until(() => a.status === 'idle')
  await oc.prompt('ses_2', 'something else') // typed after /new
  assert.ok(await until(() => hub.sessions.pax === 'ses_2'))
  assert.ok(hub.feed.some((e) => /started a new conversation/.test(e.text ?? '')))
})

test('you pressed Stop: no reply; an error ends the turn as a card with what went wrong', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }])
  hub.launch(hub.agents.get('pax'))
  const { oc, a } = await pluginFor('pax')
  await until(() => a.status === 'idle')
  await oc.prompt('ses_1', 'sleep a while')
  await until(() => a.status === 'working')
  oc.says('', { error: { name: 'MessageAbortedError', data: { message: 'Aborted' } } })
  await oc.event('session.idle', { sessionID: 'ses_1' })
  assert.ok(await until(() => a.status === 'idle'))
  assert.equal(hub.feed.filter((e) => e.kind === 'reply').length, 0)
  await oc.prompt('ses_1', 'try again')
  await until(() => a.status === 'working')
  oc.says('', { error: { name: 'ProviderAuthError', data: { message: 'Not signed in to anthropic: run /connect' } } })
  await oc.event('session.idle', { sessionID: 'ses_1' })
  assert.ok(await until(() => cards().length === 1))
  assert.match(JSON.stringify(cards()[0].ask), /Stopped on an API error.*Not signed in to anthropic/)
})

test('set to a model opencode can\'t run, it answers on another without a word: the chat says which, once', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true, model: 'anthropic/claude-sonnet-5' }, { name: 'quin', area: 'docs', yolo: true, model: 'opencode/big-pickle' }])
  for (const name of ['pax', 'quin']) hub.launch(hub.agents.get(name))
  const said = () => hub.feed.filter((e) => e.kind === 'event' && /is answering on/.test(e.text ?? ''))
  const big = { providerID: 'opencode', modelID: 'big-pickle' }
  const quin = await pluginFor('quin')
  await quin.oc.prompt('ses_9', 'hello', big) // (the model it's set to: nothing to say)
  assert.ok(await until(() => quin.a.status === 'working'))
  const { oc, a } = await pluginFor('pax')
  await oc.prompt('ses_1', 'hello', big)
  assert.ok(await until(() => said().length === 1))
  assert.deepEqual([said()[0].from, said()[0].text.split(':')[0]], ['pax', "is answering on opencode/big-pickle, not anthropic/claude-sonnet-5 as it's set"])
  oc.says('hi')
  await oc.event('session.idle', { sessionID: 'ses_1' })
  await until(() => a.status === 'idle')
  await oc.prompt('ses_1', 'again', big)
  await until(() => a.status === 'working')
  await wait(60)
  assert.equal(said().length, 1)
})

test('opencode asks leave: a card with its "always"; allowed, denied or allowed for good, opencode is told which', async () => {
  await start([{ name: 'pax', area: 'checkout' }])
  hub.launch(hub.agents.get('pax'))
  assert.deepEqual(JSON.parse(runner.started.at(-1).env.OPENCODE_CONFIG_CONTENT).permission, { edit: 'ask', bash: { '*': 'ask', 'clique *': 'allow' } })
  const { oc, a } = await pluginFor('pax')
  await until(() => a.status === 'idle')
  await oc.prompt('ses_1', 'build it')
  await until(() => a.status === 'working')
  await oc.event('permission.asked', bash('per_1', 'npm run build'))
  const ask = await answerNext({ allow: true })
  assert.deepEqual([ask.type, ask.title, ask.code, ask.always.map((x) => x.label)], ['permission', 'Run a command', 'npm run build', ['Always allow Bash(npm *) this session']])
  assert.ok(await until(() => oc.replied.length === 1))
  assert.equal(a.status, 'working')
  await oc.event('permission.asked', bash('per_2', 'npm test'))
  await answerNext((q) => ({ allow: true, always: q.always[0].i }))
  await oc.event('permission.asked', { id: 'per_3', sessionID: 'ses_1', permission: 'edit', patterns: ['cart.js'], metadata: { filepath: path.join(WORK, 'cart.js'), diff: `Index: ${WORK}/cart.js\n===================================================================\n--- ${WORK}/cart.js\n+++ ${WORK}/cart.js\n@@ -1,1 +1,1 @@\n-const a = 1\n+const a = 2\n` }, always: ['*'] })
  const edit = await answerNext({ allow: false })
  assert.deepEqual([edit.title, edit.code, edit.detail], ['Edit cart.js', '@@ -1,1 +1,1 @@\n-const a = 1\n+const a = 2', path.join(WORK, 'cart.js')])
  assert.ok(await until(() => oc.replied.length === 3))
  assert.deepEqual(oc.replied, [['per_1', 'once'], ['per_2', 'always'], ['per_3', 'reject']])
  // the "no" ended its turn without a word: no empty reply in the chat
  await oc.event('permission.replied', { sessionID: 'ses_1', requestID: 'per_3', reply: 'reject' })
  oc.says('')
  await oc.event('session.idle', { sessionID: 'ses_1' })
  assert.ok(await until(() => a.status === 'idle'))
  assert.equal(hub.feed.filter((e) => e.kind === 'reply').length, 0)
})

test('a "no" with a note: opencode\'s reject carries no words, so the note goes to the agent as your next message', async () => {
  await start([{ name: 'pax', area: 'checkout' }])
  hub.launch(hub.agents.get('pax'))
  const { oc, a } = await pluginFor('pax')
  await until(() => a.status === 'idle')
  await oc.prompt('ses_1', 'ship it')
  await until(() => a.status === 'working')
  await oc.event('permission.asked', bash('per_1', 'npm publish'))
  await answerNext({ allow: false, note: 'build only, no publish' })
  assert.ok(await until(() => oc.replied.length === 1))
  assert.ok(await until(() => hub.feed.some((e) => e.kind === 'msg' && e.from === 'you' && e.to === 'pax' && e.text === 'build only, no publish')))
})

test('answered in its terminal first: the card closes and says so, and opencode is told nothing twice', async () => {
  await start([{ name: 'pax', area: 'checkout' }])
  hub.launch(hub.agents.get('pax'))
  const { oc, a } = await pluginFor('pax')
  await until(() => a.status === 'idle')
  await oc.prompt('ses_1', 'build it')
  await until(() => a.status === 'working')
  await oc.event('permission.asked', bash('per_1', 'npm run build'))
  assert.ok(await until(() => hub.asks.size === 1))
  await oc.event('permission.replied', { sessionID: 'ses_1', requestID: 'per_1', reply: 'once' }) // you picked "Allow once" there
  assert.ok(await until(() => hub.asks.size === 0))
  assert.deepEqual([cards()[0].answer.by, oc.replied], ['terminal', []])
  assert.equal(a.status, 'working')
})

test('one editor per file holds for opencode: a file a teammate is editing is refused, with who has it', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }, { name: 'quin', area: 'docs', yolo: true }])
  for (const name of ['pax', 'quin']) hub.launch(hub.agents.get(name))
  const pax = await pluginFor('pax')
  await pax.oc.prompt('ses_1', 'edit it')
  await until(() => pax.a.status === 'working')
  await pax.oc.before('edit', { filePath: path.join(WORK, 'cart.js'), oldString: 'a', newString: 'b' })
  const quin = await pluginFor('quin')
  await quin.oc.prompt('ses_9', 'edit it too')
  await until(() => quin.a.status === 'working')
  await assert.rejects(() => quin.oc.before('write', { filePath: path.join(WORK, 'cart.js'), content: 'x' }, 'ses_9'), /cart\.js is being edited by @pax right now/)
  await quin.oc.before('write', { filePath: path.join(WORK, 'other.js'), content: 'x' }, 'ses_9')
  await quin.oc.before('bash', { command: 'ls' }, 'ses_9') // (not a file tool: nothing asked)
  // a patch names its files inside it
  await assert.rejects(() => quin.oc.before('patch', { patchText: '*** Begin Patch\n*** Update File: cart.js\n@@\n-a\n+b\n*** End Patch' }, 'ses_9'), /being edited by @pax/)
  pax.oc.says('done')
  await pax.oc.event('session.idle', { sessionID: 'ses_1' })
  await until(() => pax.a.status === 'idle')
  await quin.oc.before('write', { filePath: path.join(WORK, 'cart.js'), content: 'x' }, 'ses_9')
})

test('CLIque is closed: what happened waits in the spool, and its own question in the terminal is the one that counts', async () => {
  await start([{ name: 'pax', area: 'checkout' }])
  hub.launch(hub.agents.get('pax'))
  const away = path.join(HOME, 'closed-clique')
  fs.mkdirSync(away, { recursive: true })
  fs.writeFileSync(path.join(away, 'url'), 'http://127.0.0.1:9') // nobody there
  const { oc } = await pluginFor('pax', { home: away })
  await oc.prompt('ses_1', 'carry on')
  await oc.after('read', { filePath: 'cart.js' })
  await oc.before('write', { filePath: 'cart.js', content: 'x' }) // (nobody to ask who has it: it goes through)
  await oc.event('permission.asked', bash('per_1', 'npm test'))
  await wait(150)
  assert.deepEqual(oc.replied, []) // no answer made up for you
  assert.ok(await until(() => fs.existsSync(path.join(away, 'spool', 'pax.jsonl')) && fs.readFileSync(path.join(away, 'spool', 'pax.jsonl'), 'utf8').trim().split('\n').length === 3))
  const spooled = fs.readFileSync(path.join(away, 'spool', 'pax.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(spooled.map((e) => e.hook_event_name), ['SessionStart', 'UserPromptSubmit', 'PostToolUse'])
  assert.deepEqual([spooled[1].prompt, spooled[1].session_id, spooled[2].tool_name, spooled[2].tool_input.file_path], ['carry on', 'ses_1', 'Read', path.join(WORK, 'cart.js')])
})
