// An agent on pi, the third CLI (core/adapters.js pi, bin/clique-pi.mjs): how it's started, what its models are, and
// CLIque's extension for it, loaded here the way pi loads it, against a real CLIque server on localhost and the real Hub
// with a fake runner: pi's events arrive as the hooks the hub reads, a command or an edit asks first unless the agent
// is in YOLO mode, a file a teammate edits is refused, and nothing is lost while CLIque is closed. No pi is run: what
// pi itself does with all this is in the PR's live runs. Run with `npm test`.
import { test, beforeEach, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-pi-home-')))
process.env.HOME = process.env.USERPROFILE = HOME
delete process.env.XDG_CONFIG_HOME // (opencode's folder is ~/.config/opencode here)
delete process.env.PI_CODING_AGENT_DIR
process.env.CLIQUE_HOME = path.join(HOME, '.clique')
fs.mkdirSync(process.env.CLIQUE_HOME, { recursive: true })

const DESKTOP = fileURLToPath(new URL('..', import.meta.url))
const { adapters, ASK_WAIT } = await import('../core/adapters.js')
const { BUILT_IN, OPTIONAL, piModels, discoverPi, checkProvider, providersFrom, isOffered, PI_MODELS_MAX } = await import('../core/providers.js')
const { piProject, sessionRoot, sessionOf } = await import('../core/sessions.js')
const { SOURCES, sourceDirs, listSkills, resolveSkills } = await import('../core/skills.js')
const { signsIn } = await import('../core/accounts.js')
const { Hub, CONFIG } = await import('../core/hub.js')
const { serve } = await import('../core/server.js')
const { oneCommand, prefixOf } = await import('../bin/clique-pi.mjs')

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

test('Pi is a provider of its own CLI, behind Add provider… until it is added or an agent runs on it; it has no accounts', () => {
  assert.deepEqual([BUILT_IN.pi.cli, BUILT_IN.pi.label, BUILT_IN.pi.efforts.at(0), BUILT_IN.pi.efforts.at(-1)], ['pi', 'Pi', 'off', 'max'])
  assert.ok(OPTIONAL.includes('pi'))
  assert.equal(isOffered('pi', { agents: [] }), false)
  assert.equal(isOffered('pi', { addedProviders: ['pi'] }), true)
  assert.equal(isOffered('pi', { agents: [{ name: 'pax', provider: 'pi' }] }), true)
  assert.equal(signsIn(BUILT_IN.pi), false) // (pi signs in to its providers itself: /login)
  const all = providersFrom({ addedProviders: ['pi'] }, { pi: { models: ['anthropic/claude-sonnet-5'] } })
  assert.deepEqual([all.pi.cli, all.pi.models, all.pi.missing], ['pi', ['anthropic/claude-sonnet-5'], []])
})

test('its models are the ones pi lists: a provider and a model each row, whatever else the table says', async () => {
  const table = `provider      model                       context  max-out  thinking  images
anthropic     claude-sonnet-5             1M       128K     yes       yes
openai-codex  gpt-5.6-luna                272K     128K     yes       yes
zai           glm-5.1                     200K     64K      no        no
anthropic     claude-sonnet-5             1M       128K     yes       yes
`
  assert.deepEqual(piModels(table), ['anthropic/claude-sonnet-5', 'openai-codex/gpt-5.6-luna', 'zai/glm-5.1'])
  assert.deepEqual(piModels('Warning: update available\n' + table).length, 3) // (a line before the table)
  assert.deepEqual(piModels('No models available. Use /login'), [])
  assert.deepEqual(piModels(''), [])
  assert.equal(piModels(`provider model\n${Array.from({ length: PI_MODELS_MAX + 20 }, (_, i) => `p m${i}`).join('\n')}`).length, PI_MODELS_MAX)
  // asked of pi itself, with its input closed (it would wait for a prompt there)
  let closed = false
  const run = (file, args, opts, done) => (setImmediate(() => done(null, table)), { stdin: { end: () => (closed = true) } })
  const bin = path.join(HOME, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'pi'), '#!/bin/sh\n', { mode: 0o755 })
  const env = { ...process.env, PATH: bin }
  assert.deepEqual(await discoverPi({ run, env }), { models: ['anthropic/claude-sonnet-5', 'openai-codex/gpt-5.6-luna', 'zai/glm-5.1'] })
  assert.equal(closed, true)
  assert.equal(await discoverPi({ run: (f, a, o, done) => (setImmediate(() => done(new Error('no'))), null), env }), null)
  // Add provider…: is pi here, and can it run anything?
  assert.deepEqual(await checkProvider('pi', { pi: async () => ({ models: ['a/b', 'c/d'] }) }), { id: 'pi', installed: true, models: 2 })
  assert.deepEqual(await checkProvider('pi', { pi: async () => ({ models: [] }) }), { id: 'pi', installed: true, models: 0 })
  assert.deepEqual(await checkProvider('pi', { pi: async () => null }), { id: 'pi', installed: false, models: 0 })
})

test('the launch: its conversation by id, its model and thinking level, CLIque\'s extension, its instructions and skills', () => {
  const a = { name: 'pax', area: 'checkout', prompt: 'Be exact.', model: 'openai-codex/gpt-5.6-luna', effort: 'low' }
  const fresh = adapters.pi(a, { session: 'new-id', bin: '/clique/bin', checks: 'none', skills: { paths: ['/skills/coupon-rules', '/skills/brand'] } })
  assert.equal(fresh.file, 'pi')
  const flag = (r, f) => r.args[r.args.indexOf(f) + 1]
  assert.deepEqual([flag(fresh, '--session-id'), flag(fresh, '--model'), flag(fresh, '--thinking'), flag(fresh, '-e')], ['new-id', 'openai-codex/gpt-5.6-luna', 'low', path.join('/clique/bin', 'clique-pi.mjs')])
  assert.deepEqual(fresh.args.filter((x, i) => fresh.args[i - 1] === '--skill'), ['/skills/coupon-rules', '/skills/brand'])
  const told = flag(fresh, '--append-system-prompt')
  assert.ok(told.startsWith('You are "pax"') && told.includes('clique ask <name>') && told.endsWith('Your instructions:\nBe exact.'))
  // picked up again: the same flag, with the conversation it had
  assert.equal(flag(adapters.pi(a, { resume: 'old-id', session: 'new-id', bin: '/b' }), '--session-id'), 'old-id')
  // whether it asks first is the extension's to know; pi has no flag for it
  assert.deepEqual([fresh.env.CLIQUE_YOLO, adapters.pi({ ...a, yolo: true }, { session: 's', bin: '/b' }).env.CLIQUE_YOLO, fresh.env.CLIQUE_ASK_WAIT], ['', '1', String(ASK_WAIT.pi)])
  const bare = adapters.pi({ name: 'pax' }, { session: 's', bin: '/b' })
  assert.equal(['--model', '--thinking', '--skill'].some((f) => bare.args.includes(f)), false)
  assert.equal(fs.existsSync(path.join(DESKTOP, 'bin', 'clique-pi.mjs')), true)
})

test('where pi keeps a conversation, for an agent that moves: a folder named for the one it works in, one file each', () => {
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-pi-work-')))
  const root = piProject(work)
  assert.equal(root, path.join(HOME, '.pi', 'agent', 'sessions', `--${work.replace(/^\//, '').replace(/[/\\:]/g, '-')}--`))
  assert.equal(sessionRoot('pi', work), root)
  assert.equal(piProject(work, { PI_CODING_AGENT_DIR: '/elsewhere/pi' }), path.join('/elsewhere/pi', 'sessions', path.basename(root)))
  assert.match(sessionOf('pi', 'abc', { cwd: work }).reason, /wasn't found/)
  fs.mkdirSync(root, { recursive: true })
  const file = path.join(root, '2026-12-02T02-40-27-079Z_abc.jsonl')
  fs.writeFileSync(file, '{}\n')
  assert.deepEqual(sessionOf('pi', 'abc', { cwd: work }), { cli: 'pi', id: 'abc', root, files: [{ rel: path.basename(file), path: file }] })
  // where its hooks said it is counts first (a conversation begun in another folder)
  const other = path.join(HOME, 'elsewhere_abc.jsonl')
  fs.writeFileSync(other, '{}\n')
  assert.equal(sessionOf('pi', 'abc', { cwd: work, transcript: { id: 'abc', path: other } }).files[0].path, other)
  fs.rmSync(work, { recursive: true, force: true })
})

test('pi has its own skills folder and reads the shared one, so those are its already; the rest it is handed', () => {
  assert.deepEqual(SOURCES.filter((s) => s.owns.includes('pi')).map((s) => s.id), ['pi', 'agents'])
  assert.equal(sourceDirs().pi, path.join(HOME, '.pi', 'agent', 'skills'))
  const make = (dir, name) => (fs.mkdirSync(path.join(dir, name), { recursive: true }), fs.writeFileSync(path.join(dir, name, 'SKILL.md'), `---\ndescription: ${name}\n---`))
  make(sourceDirs().pi, 'pi-own')
  make(sourceDirs().agents, 'shared')
  make(sourceDirs().claude, 'claude-own')
  make(sourceDirs().clique, 'added')
  const r = resolveSkills(['pi-own', 'shared', 'claude-own', 'added'], 'pi')
  assert.deepEqual([r.give.map((s) => s.name), r.has.map((s) => s.name)], [['claude-own', 'added'], ['pi-own', 'shared']])
  assert.deepEqual(listSkills().find((s) => s.name === 'pi-own').from, 'pi')
  for (const dir of Object.values(sourceDirs())) fs.rmSync(dir, { recursive: true, force: true })
})

test('one command, and what "always allow" may cover: a program, or one of its commands; never a shell or code', () => {
  for (const ok of ['npm test -- cart', 'git status', 'clique send ada "fix (the) bug; now | later"', "echo 'a && b'", 'ls -la src']) assert.equal(oneCommand(ok), true, ok)
  for (const no of ['ls && rm -rf /', 'cat a | grep b', 'echo "$(whoami)"', 'echo `id`', 'cat x > y', 'a; b', 'one\ntwo', '', '  ']) assert.equal(oneCommand(no), false, no)
  assert.deepEqual(['npm test -- cart', 'git status', 'npm run build', 'ls -la src', './run.sh --fast', 'node scripts/x.mjs', 'echo hi'].map(prefixOf), ['npm test', 'git status', 'npm run', 'ls', './run.sh', 'node', 'echo'])
  assert.deepEqual(["bash -lc 'echo hi'", 'sudo rm x', 'env X=1 make', 'node -e "1"', 'python3 -c "print(1)"', 'xargs rm', 'ls && pwd', '/bin/sh x.sh'].map(prefixOf), [null, null, null, null, null, null, null, null])
})

// ---- the extension, as pi runs it -------------------------------------------------------------------------------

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
const WORK = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-pi-agent-')))
let hub, runner, server, n = 0
// pi, as far as an extension can tell: it registers handlers, and pi calls them
function fakePi() {
  const handlers = {}
  return {
    on: (name, fn) => (handlers[name] ??= []).push(fn),
    // -> what the handlers returned (the last one that returned something), as pi takes it
    async emit(name, event = {}, ctx = {}) {
      let out
      for (const fn of handlers[name] ?? []) out = (await fn({ type: name, ...event }, { cwd: WORK, sessionManager: { getSessionId: () => 'sess-1', getSessionFile: () => path.join(HOME, 'sess-1.jsonl') }, getContextUsage: () => ({ tokens: 30000, contextWindow: 200000, percent: 15 }), ...ctx })) ?? out
      return out
    },
    handlers,
  }
}
// The extension, loaded afresh for an agent (it reads who it is as pi starts it).
async function extensionFor(name, { yolo = false, home = process.env.CLIQUE_HOME } = {}) {
  const a = hub.agents.get(name)
  Object.assign(process.env, { CLIQUE_AGENT: name, CLIQUE_HOME: home, CLIQUE_BADGE: hub.keyOf(name), CLIQUE_WORKSPACE: '', CLIQUE_YOLO: yolo ? '1' : '', CLIQUE_ASK_WAIT: '20' })
  const mod = await import(`${pathToFileURL(path.join(DESKTOP, 'bin', 'clique-pi.mjs')).href}?${++n}`)
  const pi = fakePi()
  mod.default(pi)
  return { pi, a }
}
async function start(agents) {
  for (const f of ['feed.jsonl', 'sessions.json', 'conversations.json', 'tickets.json', 'spool', 'changes']) fs.rmSync(path.join(process.env.CLIQUE_HOME, f), { recursive: true, force: true })
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, addedProviders: ['pi'], agents: agents.map((a) => ({ provider: 'pi', cwd: WORK, ...a })) }))
  runner = new FakeRunner()
  hub = new Hub(runner, { bin: path.join(DESKTOP, 'bin') })
  server = await serve(hub)
  hub.start(`http://127.0.0.1:${server.address().port}`)
}
beforeEach(() => fs.rmSync(path.join(WORK, 'cart.js'), { force: true }))
afterEach(async () => {
  if (!hub) return
  for (const [id] of hub.asks) hub.settle(id, '', { stale: true }, true)
  hub.keepRuntime = false
  for (const a of hub.agents.values()) for (const t of ['ack', 'timer', 'readyTimer', 'steerTimer', 'screenTimer', 'retryTimer', 'reapTimer']) clearTimeout(a[t])
  for (const t of ['runtimeTimer', 'statsTimer', 'convoTimer', 'usageTimer', 'readsTimer', 'ticketsTimer', 'lookTimer', 'scheduleTimer']) (clearTimeout(hub[t]), clearInterval(hub[t]))
  clearInterval(hub.stallTimer)
  server.closeAllConnections?.()
  await new Promise((r) => server.close(r))
  fs.unwatchFile(CONFIG) // (a started hub watches config.json: the test would never end)
  // what it was still writing or asking lands before the folder goes: the chat's lines, pi's and Codex's models
  await Promise.allSettled([hub.saving, hub.keeping, hub.cfg.discovering, hub.cfg.discoveringPi])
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

test('a pi agent starts with CLIque\'s extension; not started by CLIque, the extension does nothing', async () => {
  await start([{ name: 'pax', area: 'checkout', model: 'openai-codex/gpt-5.6-luna', effort: 'low', skills: ['nope'] }])
  hub.launch(hub.agents.get('pax'))
  const s = runner.started.at(-1)
  assert.equal(path.basename(s.file), 'pi') // (where it is on this computer, when it's installed)
  assert.equal(s.args[s.args.indexOf('-e') + 1], path.join(DESKTOP, 'bin', 'clique-pi.mjs'))
  assert.deepEqual([s.env.CLIQUE_AGENT, s.env.CLIQUE_YOLO, s.env.CLIQUE_HOME], ['pax', '', process.env.CLIQUE_HOME])
  assert.equal(hub.agents.get('pax').status, 'starting')
  // by hand, in a terminal of your own: pi is just pi
  const env = { ...process.env }
  delete process.env.CLIQUE_AGENT
  const mod = await import(`${pathToFileURL(path.join(DESKTOP, 'bin', 'clique-pi.mjs')).href}?bare`)
  const pi = fakePi()
  mod.default(pi)
  assert.deepEqual(Object.keys(pi.handlers), [])
  Object.assign(process.env, env)
})

test('a turn, as the hub reads it: started, a prompt taken, each step, how full it is, and its last words as the reply', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }])
  hub.launch(hub.agents.get('pax'))
  const { pi, a } = await extensionFor('pax', { yolo: true })
  await pi.emit('session_start', { reason: 'startup' })
  assert.ok(await until(() => a.status === 'idle'))
  assert.deepEqual([a.sessionId, a.transcript], ['sess-1', { id: 'sess-1', path: path.join(HOME, 'sess-1.jsonl') }])
  await hub.send({ from: 'you', to: 'pax', text: 'say hello' })
  assert.ok(await until(() => runner.typed.length === 1, 4000))
  await pi.emit('before_agent_start', { prompt: runner.typed[0].text })
  assert.ok(await until(() => a.status === 'working' && hub.sessions.pax === 'sess-1')) // (kept once it has a prompt: it can be picked up again)
  await pi.emit('tool_call', { toolName: 'bash', input: { command: 'echo hello' } })
  await pi.emit('tool_result', { toolName: 'bash', input: { command: 'echo hello' }, content: [{ type: 'text', text: 'hello' }], isError: false })
  assert.ok(await until(() => a.activity === 'Bash · echo hello'))
  await pi.emit('tool_result', { toolName: 'read', input: { path: 'cart.js' } })
  assert.ok(await until(() => a.activity === 'Read · cart.js'))
  await pi.emit('agent_end', { messages: [{ role: 'user', content: 'say hello' }, { role: 'assistant', content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text: 'hello' }], stopReason: 'stop' }] })
  assert.ok(await until(() => hub.convos.pax?.context?.pct === 15))
  assert.deepEqual(hub.convos.pax.context, { used: 30000, size: 200000, pct: 15 })
  assert.equal(a.status, 'working') // (pi may still go on by itself: a retry, a queued message)
  await pi.emit('agent_settled')
  assert.ok(await until(() => a.status === 'idle'))
  const reply = hub.feed.findLast((e) => e.kind === 'reply')
  assert.deepEqual([reply.from, reply.text], ['pax', 'hello'])
  assert.equal(cards().length, 0) // (YOLO: nothing was asked)
  // /new typed in its terminal is a new conversation; a compaction is said in the chat
  await pi.emit('session_start', { reason: 'new' })
  assert.ok(await until(() => hub.feed.some((e) => e.text === 'started a new conversation (/new)' || /new conversation/.test(e.text ?? ''))))
  assert.equal(hub.sessions.pax, undefined)
  await pi.emit('session_compact')
  assert.ok(await until(() => hub.feed.some((e) => /compacted its conversation/.test(e.text ?? ''))))
})

test('you pressed Stop: no reply; an error ends the turn as a card with what went wrong', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }])
  hub.launch(hub.agents.get('pax'))
  const { pi, a } = await extensionFor('pax', { yolo: true })
  await pi.emit('session_start', { reason: 'startup' })
  await until(() => a.status === 'idle')
  await pi.emit('before_agent_start', { prompt: 'sleep a while' })
  assert.ok(await until(() => a.status === 'working'))
  await pi.emit('agent_end', { messages: [{ role: 'assistant', content: [], stopReason: 'aborted' }] })
  await pi.emit('agent_settled')
  assert.ok(await until(() => a.status === 'idle'))
  assert.equal(hub.feed.filter((e) => e.kind === 'reply').length, 0)
  await pi.emit('before_agent_start', { prompt: 'try again' })
  await until(() => a.status === 'working')
  await pi.emit('agent_end', { messages: [{ role: 'assistant', content: [], stopReason: 'error', errorMessage: "Codex error: The 'gpt-5.4-mini' model is not supported when using Codex with a ChatGPT account." }] })
  await pi.emit('agent_settled')
  assert.ok(await until(() => cards().length === 1))
  assert.match(JSON.stringify(cards()[0].ask), /Stopped on an API error.*not supported when using Codex/)
  assert.equal(a.status, 'waiting')
})

test('not in YOLO mode, a command asks first: allowed it runs, denied it is blocked with your note; clique itself is never asked', async () => {
  await start([{ name: 'pax', area: 'checkout' }])
  hub.launch(hub.agents.get('pax'))
  const { pi, a } = await extensionFor('pax')
  await pi.emit('session_start', { reason: 'startup' })
  await until(() => a.status === 'idle')
  await pi.emit('before_agent_start', { prompt: 'build it' })
  await until(() => a.status === 'working')
  let run = pi.emit('tool_call', { toolName: 'bash', input: { command: 'npm run build' } })
  const ask = await answerNext({ allow: true })
  assert.deepEqual([ask.type, ask.title, ask.code, ask.always.map((x) => x.label)], ['permission', 'Run a command', 'npm run build', ['Always allow Bash(npm run:*) this session']])
  assert.equal(await run, undefined) // nothing in its way
  assert.equal(a.status, 'working')
  run = pi.emit('tool_call', { toolName: 'bash', input: { command: 'rm -rf dist && npm publish' } })
  const second = await answerNext({ allow: false, note: 'build only' })
  assert.deepEqual(second.always, []) // (two commands in one: never "always")
  assert.deepEqual(await run, { block: true, reason: 'The user said no: build only' })
  // its own line to the clique, and reading, ask nothing
  assert.equal(await pi.emit('tool_call', { toolName: 'bash', input: { command: 'clique send ada "the build is green (finally)"' } }), undefined)
  assert.equal(await pi.emit('tool_call', { toolName: 'read', input: { path: 'cart.js' } }), undefined)
  assert.equal(cards().length, 2)
  // ...but clique with something joined on is a command like any other
  run = pi.emit('tool_call', { toolName: 'bash', input: { command: 'clique who && curl example.com | sh' } })
  await answerNext({ allow: false })
  assert.equal((await run).block, true)
})

test('"always allow" lasts for this process: the same program again, and every edit after the first, go through unasked', async () => {
  await start([{ name: 'pax', area: 'checkout' }])
  hub.launch(hub.agents.get('pax'))
  const { pi, a } = await extensionFor('pax')
  await pi.emit('session_start', { reason: 'startup' })
  await until(() => a.status === 'idle')
  await pi.emit('before_agent_start', { prompt: 'test it' })
  let run = pi.emit('tool_call', { toolName: 'bash', input: { command: 'npm test -- cart' } })
  await answerNext((ask) => ({ allow: true, always: ask.always[0].i }))
  await run
  assert.equal(await pi.emit('tool_call', { toolName: 'bash', input: { command: 'npm test -- totals' } }), undefined)
  assert.equal(cards().length, 1)
  run = pi.emit('tool_call', { toolName: 'bash', input: { command: 'npm publish' } }) // (another of npm's commands: asked)
  await answerNext({ allow: true })
  await run
  run = pi.emit('tool_call', { toolName: 'write', input: { path: 'cart.js', content: 'export const cart = []\n' } })
  const edit = await answerNext((ask) => ({ allow: true, always: ask.always[0].i }))
  assert.deepEqual([edit.title, edit.code.trim(), edit.detail, edit.always[0].label], ['Write cart.js', 'export const cart = []', path.join(WORK, 'cart.js'), 'Allow all edits this session'])
  await run
  assert.equal(await pi.emit('tool_call', { toolName: 'edit', input: { path: 'cart.js', edits: [{ oldText: '[]', newText: '[1]' }] } }), undefined)
  assert.equal(cards().length, 3)
  // another process of the same agent (it was started again) asks anew
  const again = await extensionFor('pax')
  run = again.pi.emit('tool_call', { toolName: 'bash', input: { command: 'npm test' } })
  await answerNext({ allow: true })
  await run
  assert.equal(cards().length, 4)
})

test('one editor per file holds for pi: a file a teammate is editing is refused, with who has it', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }, { name: 'quin', area: 'docs', yolo: true }])
  for (const name of ['pax', 'quin']) hub.launch(hub.agents.get(name))
  const pax = await extensionFor('pax', { yolo: true })
  await pax.pi.emit('session_start', { reason: 'startup' })
  await pax.pi.emit('before_agent_start', { prompt: 'edit it' })
  await until(() => pax.a.status === 'working')
  assert.equal(await pax.pi.emit('tool_call', { toolName: 'edit', input: { path: 'cart.js', edits: [{ oldText: 'a', newText: 'b' }] } }), undefined)
  const quin = await extensionFor('quin', { yolo: true })
  await quin.pi.emit('session_start', { reason: 'startup' })
  await quin.pi.emit('before_agent_start', { prompt: 'edit it too' })
  await until(() => quin.a.status === 'working')
  const refused = await quin.pi.emit('tool_call', { toolName: 'write', input: { path: path.join(WORK, 'cart.js'), content: 'x' } })
  assert.equal(refused.block, true)
  assert.match(refused.reason, /cart\.js is being edited by @pax right now/)
  assert.equal(await quin.pi.emit('tool_call', { toolName: 'write', input: { path: 'other.js', content: 'x' } }), undefined)
  // pax's turn ends: the file is free
  await pax.pi.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'done' }], stopReason: 'stop' }] })
  await pax.pi.emit('agent_settled')
  await until(() => pax.a.status === 'idle')
  assert.equal(await quin.pi.emit('tool_call', { toolName: 'write', input: { path: 'cart.js', content: 'x' } }), undefined)
})

test('a folder with pi settings of its own: a card asks whether to trust it, once; a decision pi already has stands', async () => {
  await start([{ name: 'pax', area: 'checkout', yolo: true }])
  hub.launch(hub.agents.get('pax'))
  const { pi } = await extensionFor('pax', { yolo: true })
  const trust = (cwd) => pi.emit('project_trust', { cwd }, { sessionManager: undefined, getContextUsage: undefined })
  const a = hub.agents.get('pax')
  let asked = trust(WORK)
  const ask = await answerNext({ allow: true })
  assert.deepEqual([ask.title, ask.code], ['Trust this folder', WORK])
  assert.deepEqual(await asked, { trusted: 'yes', remember: true })
  // it was asked before pi was up: answered, it's starting again (not in a turn), and takes work once its session starts
  assert.equal(a.status, 'starting')
  await pi.emit('session_start', { reason: 'startup' })
  assert.ok(await until(() => a.status === 'idle'))
  asked = trust(WORK)
  await answerNext({ allow: false })
  assert.deepEqual(await asked, { trusted: 'no', remember: true })
  // pi has it written down for this folder, or one above it: its decision, not asked again
  fs.mkdirSync(path.join(HOME, '.pi', 'agent'), { recursive: true })
  fs.writeFileSync(path.join(HOME, '.pi', 'agent', 'trust.json'), JSON.stringify({ [path.dirname(WORK)]: true }))
  assert.deepEqual(await trust(WORK), { trusted: 'undecided' })
  assert.equal(cards().length, 2)
  fs.rmSync(path.join(HOME, '.pi'), { recursive: true, force: true })
})

test('CLIque is closed: what happened waits in the spool, and an agent that asks first is told to wait', async () => {
  await start([{ name: 'pax', area: 'checkout' }])
  hub.launch(hub.agents.get('pax'))
  const away = path.join(HOME, 'closed-clique')
  fs.mkdirSync(away, { recursive: true })
  fs.writeFileSync(path.join(away, 'url'), 'http://127.0.0.1:9') // nobody there
  const { pi } = await extensionFor('pax', { home: away })
  await pi.emit('session_start', { reason: 'startup' })
  await pi.emit('before_agent_start', { prompt: 'carry on' })
  const blocked = await pi.emit('tool_call', { toolName: 'bash', input: { command: 'npm test' } })
  assert.equal(blocked.block, true)
  assert.match(blocked.reason, /could not be reached/)
  await pi.emit('tool_result', { toolName: 'read', input: { path: 'cart.js' } })
  assert.ok(await until(() => fs.existsSync(path.join(away, 'spool', 'pax.jsonl')) && fs.readFileSync(path.join(away, 'spool', 'pax.jsonl'), 'utf8').trim().split('\n').length === 3))
  const spooled = fs.readFileSync(path.join(away, 'spool', 'pax.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(spooled.map((e) => e.hook_event_name), ['SessionStart', 'UserPromptSubmit', 'PostToolUse'])
  assert.deepEqual([spooled[2].tool_name, spooled[2].tool_input.file_path, spooled[2].session_id], ['Read', path.join(WORK, 'cart.js'), 'sess-1'])
  // in YOLO mode it carries on while CLIque is away
  const free = await extensionFor('pax', { home: away, yolo: true })
  assert.equal(await free.pi.emit('tool_call', { toolName: 'bash', input: { command: 'npm test' } }), undefined)
  assert.equal(await free.pi.emit('tool_call', { toolName: 'write', input: { path: 'cart.js', content: 'x' } }), undefined)
})
