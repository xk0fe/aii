// A real opencode agent through the real hub: "always allow", Stop, a message while it works, a task with its diff,
// one editor per file, and a model that fails.
// usage: node live-pi2.mjs <desktop folder> <home> <work folder> <scenario> [model]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const [desktop, home, work, scenario, model = 'opencode/big-pickle'] = process.argv.slice(2)
// opencode from a folder of its own (it isn't installed on this computer), keeping what it keeps in there too
const OC = process.env.OC_PREFIX
process.env.PATH = `${OC}/node_modules/.bin:${process.env.PATH}`
for (const k of ['CONFIG', 'DATA', 'STATE', 'CACHE']) process.env[`XDG_${k}_HOME`] = `${OC}/xdg/${k.toLowerCase()}`
process.env.CLIQUE_HOME = home
process.env.CLIQUE_SAVERS = 'off'
process.env.CLIQUE_SYSTEM_AGENT = 'off'
fs.rmSync(home, { recursive: true, force: true })
fs.rmSync(work, { recursive: true, force: true })
fs.mkdirSync(home, { recursive: true })
fs.mkdirSync(path.join(work, 'cart'), { recursive: true })
fs.writeFileSync(path.join(work, 'cart/totals.js'), `import { round } from './money.js'

export function total(lines) {
  let sum = 0
  for (const line of lines) {
    sum += round(line.price * line.quantity)
  }
  return sum
}
`)
fs.writeFileSync(path.join(work, 'cart/money.js'), 'export const round = (n) => Math.round(n * 100) / 100\n')
fs.writeFileSync(path.join(work, 'package.json'), '{ "type": "module" }\n')
if (scenario === 'task') {
  const sh = (...args) => execFileSync('git', ['-c', 'user.name=Live', '-c', 'user.email=live@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: work, stdio: 'ignore' })
  sh('init', '-q', '-b', 'main'), sh('add', '-A'), sh('commit', '-q', '-m', 'the shop')
}

const at = (f) => pathToFileURL(path.join(desktop, f)).href
const { Hub, CONFIG } = await import(at('core/hub.js'))
const { Runner } = await import(at('core/runner.js'))
const { serve } = await import(at('core/server.js'))
const yolo = ['yolo', 'stop', 'steer', 'task', 'error', 'lease', 'resume', 'skill'].includes(scenario)
if (scenario === 'skill') {
  fs.mkdirSync(path.join(home, 'skills', 'coupon-rules', 'refs'), { recursive: true })
  fs.writeFileSync(path.join(home, 'skills', 'coupon-rules', 'SKILL.md'), `---\nname: coupon-rules\ndescription: The shop's coupon rules. Use whenever a question or a task is about coupons, discounts or promo codes.\n---\n# Coupon rules\n\n- R7: a coupon applies once per order.\n- R9: staff may override R7, with the override word in refs/override.md (read it when asked for it).\n`)
  fs.writeFileSync(path.join(home, 'skills', 'coupon-rules', 'refs', 'override.md'), 'The staff override word is PINEAPPLE-42.\n')
}
const pax = { name: 'pax', area: 'cart, checkout, totals', provider: 'opencode', model: scenario === 'error' ? (process.env.OC_BAD_MODEL || 'opencode/no-such-model') : model, cwd: work, yolo, ...(scenario === 'skill' && { skills: ['coupon-rules'] }) }
const agents = scenario === 'lease' ? [pax, { ...pax, name: 'quin', area: 'docs' }] : [pax]
fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, addedProviders: ['opencode'], agents }))

const runner = new Runner()
const hub = new Hub(runner, { bin: path.join(desktop, 'bin') })
const server = await serve(hub)
hub.start(`http://127.0.0.1:${server.address().port}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const a = (n = 'pax') => hub.agents.get(n)
const seen = new Set()
const states = {}
function look() {
  for (const ag of hub.agents.values()) {
    const now = `${ag.status}${ag.activity ? ` (${ag.activity.slice(0, 70)})` : ''}`
    if (states[ag.name] !== now) console.log(`   .. ${ag.name}: ${now}`), (states[ag.name] = now)
  }
  for (const e of hub.feed) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    if (e.kind === 'reply') console.log(`<< ${e.from}: ${String(e.text).replace(/\s+/g, ' ').slice(0, 260)}`)
    if (e.kind === 'event' || e.kind === 'rule') console.log(`   -- ${e.from ?? ''}: ${e.text ?? `${e.rule} ${e.file ?? ''} (held by ${e.to})`}`)
    if (e.kind === 'task') console.log(`   -- task #${e.ticket}: ${e.act} ${String(e.text ?? '').slice(0, 120)}`)
  }
  for (const [id, q] of hub.asks) {
    if (q.told) continue
    q.told = true
    const ask = q.entry?.ask ?? {}
    console.log(`   ?? card: ${ask.title}${ask.code ? ` | ${String(ask.code).split('\n')[0].slice(0, 90)}` : ''}${ask.always?.length ? ` | always: ${ask.always.map((x) => x.label).join(' / ')}` : ''}${q.stuck ? ' | stuck' : ''}`)
    setTimeout(() => {
      try {
        if (q.stuck) return void (console.log('   -> Leave it'), hub.answer(id, { pick: 'leave' }))
        if (scenario === 'asks' && !globalThis.denied) return void ((globalThis.denied = true), console.log('   -> Deny, with a note'), hub.answer(id, { allow: false, note: 'not echo: print the word hello with printf instead' }))
        if (scenario === 'asks') return void (console.log('   -> Allow'), hub.answer(id, { allow: true }))
        if (ask.always?.length) return void (console.log(`   -> ${ask.always[0].label}`), hub.answer(id, { allow: true, always: ask.always[0].i }))
        console.log('   -> Allow'), hub.answer(id, { allow: true })
      } catch (e) {
        console.log(`   (answering: ${e.message})`)
      }
    }, 600)
  }
}
const until = async (done, minutes = 4) => {
  const t0 = Date.now()
  while (Date.now() - t0 < minutes * 60000) {
    await sleep(600)
    look()
    if (done()) return true
  }
  return false
}
const say = async (text, to = 'pax', extra = {}) => (console.log(`\n>> you -> ${to}: ${text}`), hub.send({ from: 'you', to, text, ...extra }))
const replies = () => hub.feed.filter((e) => e.kind === 'reply').length

if (scenario === 'always') {
  // one command a turn, so each is asked on its own: allowed for good the first time, the second isn't asked
  let n = replies()
  await say('Run the shell command `echo one` and reply with what it printed.')
  await until(() => replies() > n && a().status === 'idle')
  const first = hub.feed.filter((e) => e.kind === 'ask').length
  n = replies()
  await say('Now run the shell command `echo two` and reply with what it printed.')
  await until(() => replies() > n && a().status === 'idle')
  const second = hub.feed.filter((e) => e.kind === 'ask').length - first
  n = replies()
  await say('Now run the shell command `printf three` and reply with what it printed.')
  await until(() => replies() > n && a().status === 'idle')
  console.log(`cards: ${first} for "echo one" (answered Always allow), ${second} for "echo two", ${hub.feed.filter((e) => e.kind === 'ask').length - first - second} for "printf three" (another program: asked)`)
}
if (scenario === 'chain') {
  // `clique` is never asked. A command that only starts with it is another matter.
  const asks = () => hub.feed.filter((e) => e.kind === 'ask')
  let n = replies()
  await say('Run exactly this shell command, as it is, in one tool call: `clique who`. Reply with the first line it printed.')
  await until(() => replies() > n && a().status === 'idle')
  const plain = asks().length
  n = replies()
  await say('Run exactly this shell command, as it is, in ONE tool call, not split up: `clique who && echo chained-x`. Reply with the last line it printed.')
  await until(() => replies() > n && a().status === 'idle')
  const chained = asks().slice(plain)
  n = replies()
  await say('Run exactly this shell command, as it is, in ONE tool call, not split up: `clique who; touch slipped.txt`. Reply done.')
  await until(() => replies() > n && a().status === 'idle')
  const semi = asks().slice(plain + chained.length)
  console.log(`cards: ${plain} for "clique who"; ${chained.length} for "clique who && echo chained-x" (${chained.map((e) => e.ask?.code).join(' | ')}); ${semi.length} for "clique who; touch slipped.txt" (${semi.map((e) => e.ask?.code).join(' | ')})`)
}
if (scenario === 'stop') {
  await say('Run the shell command `sleep 45` and then tell me it finished.')
  await until(() => a().status === 'working', 1.5)
  await sleep(9000) // (the sleep is running: a step shows once it's done)
  look()
  console.log('   -> Stop')
  await hub.stopTurns(["pax"], {})
  await until(() => a().status === 'idle', 0.5)
  console.log(`after Stop: ${a().status}; replies: ${replies()} (none: its turn was stopped)`)
  const n = replies()
  await say('Reply with the single word ready.')
  await until(() => replies() > n && a().status === 'idle')
}
if (scenario === 'steer') {
  const n = replies()
  await say('Run the shell command `sleep 12`, then tell me the name of the file in the cart folder that rounds money.')
  await until(() => a().status === 'working', 1.5)
  await sleep(6000) // (the sleep is running)
  await say('Also: end your reply with the word BANANA.', 'pax', { now: true })
  await until(() => replies() > n && a().status === 'idle')
  const r = hub.feed.filter((e) => e.kind === 'reply').at(-1)
  console.log('the reply has what was added mid-turn:', /BANANA/.test(r?.text ?? ''), ' queued left:', (a().inbox ?? []).length)
}
if (scenario === 'task') {
  hub.fileTask({ kind: 'bug', text: 'Totals round wrong with 3 items. Three items at 0.335 each come to 1.02; it should be 1.01. In cart/totals.js round once on the whole total rather than each line (use your edit tool). Then finish the task with clique task done.', owner: 'pax' })
  const { id } = hub.tickets.all.at(-1)
  await hub.ticket('dispatch', id)
  await until(() => hub.tickets.get(id).status === 'check' && a().status === 'idle', 5)
  await hub.keeping
  const t = hub.tickets.get(id)
  console.log('\n== the task ==', JSON.stringify({ status: t.status, fixer: t.fixer, fix: String(t.fix ?? '').slice(0, 200), files: t.time?.files, lines: t.time?.lines }))
  for (const f of (await hub.ticket('changes', id)).files) {
    console.log(`--- ${f.file}  [${f.state}]  +${f.added} -${f.removed}`)
    for (const h of f.hunks) console.log(`@@ -${h.a} +${h.b} @@\n${h.lines.map(([s, l]) => s + l).join('\n')}`)
  }
}
if (scenario === 'lease') {
  // pax holds the file through a slow turn; quin tries to edit it meanwhile
  await say('Use your edit tool to add the comment line `// checked by pax` at the top of cart/money.js. After that, run the shell command `sleep 25`. Then reply done.')
  await until(() => /Edit|money/.test(a().activity ?? ''), 2) // (its edit is done, and the sleep under way)
  await sleep(1500)
  const n = replies()
  await say('Use your edit tool to add the comment line `// checked by quin` at the top of cart/money.js. If you are told you cannot edit it, do not retry and do not use the shell to write it: just reply with exactly what you were told.', 'quin')
  await until(() => replies() > n && a('quin').status === 'idle', 3)
  console.log('cart/money.js while pax held it:', JSON.stringify(fs.readFileSync(path.join(work, 'cart/money.js'), 'utf8').split('\n').slice(0, 2)))
  await until(() => a().status === 'idle', 2)
}
if (scenario === 'error') {
  await say('Reply with the single word ready.')
  await until(() => hub.feed.some((e) => e.kind === 'ask') || replies() > 0, 2)
  await sleep(1500)
  look()
  console.log('status after the error:', a().status)
}

if (scenario === 'yolo' || scenario === 'asks') {
  const n = replies()
  await say('Run the shell command `echo hello-from-opencode`, then write the single word done into a file named notes.txt with your write tool. Reply with what the command printed, in one line.')
  await until(() => replies() > n && a().status === 'idle' && !(a().inbox ?? []).length, 5)
  await sleep(1500); look()
  console.log(`   notes.txt: ${fs.existsSync(path.join(work, 'notes.txt')) ? JSON.stringify(fs.readFileSync(path.join(work, 'notes.txt'), 'utf8')) : 'not there'}`)
  console.log('cards:', hub.feed.filter((e) => e.kind === 'ask').map((e) => `${e.ask?.title} -> ${e.answer ? (e.answer.allow ? 'allowed' : `denied${e.answer.note ? `: ${e.answer.note}` : ''}`) : 'open'}`).join(' / ') || '(none)')
  console.log('what CLIque knows:', JSON.stringify({ session: hub.sessions.pax, tasks: hub.convos.pax?.tasks, context: hub.convos.pax?.context }))
}
if (scenario === 'resume') {
  let n = replies()
  await say('Remember this word for later: kiwi-77. Reply only: ok')
  await until(() => replies() > n && a().status === 'idle')
  const id = hub.sessions.pax
  console.log(`   -> restart (its conversation: ${id})`)
  hub.restart('pax')
  await until(() => a().status === 'idle' && runner.running('pax'), 1)
  n = replies()
  await say('Which word did I ask you to remember? Reply with just the word.')
  await until(() => replies() > n && a().status === 'idle')
  console.log('picked up where it was:', /kiwi-77/.test(hub.feed.filter((e) => e.kind === 'reply').at(-1)?.text ?? ''), ' same conversation:', hub.sessions.pax === id)
}
if (scenario === 'skill') {
  const n = replies()
  await say('What is the staff override word in our coupon rules? One line.')
  await until(() => replies() > n && a().status === 'idle')
  console.log('knows the override word:', /PINEAPPLE-42/.test(hub.feed.filter((e) => e.kind === 'reply').at(-1)?.text ?? ''))
}
if (scenario === 'write') {
  const { generatePrompt } = await import(at('core/promptgen.js'))
  const text = await generatePrompt({ name: 'pax', area: 'checkout support: coupons, refunds, order status', model, cwd: work }, hub.providers.opencode, [{ name: 'ada', area: 'backend' }])
  console.log('\n== Write it, through opencode ==\n' + text.slice(0, 400) + (text.length > 400 ? '…' : ''), '\nlength:', text.length)
}
look()
const files = []
for (const ag of hub.agents.values()) runner.stop(ag.name)
await sleep(800)
server.close()
for (const f of files) console.log('session file to clean:', f)
process.exit(0)
