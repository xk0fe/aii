// Skills, per agent (core/skills.js): which skills a computer has and where each comes from, what an agent's CLI is
// handed at launch (a plugin of links for Claude Code, a list in its instructions for Codex, nothing for one its CLI
// gives every agent anyway), CLIque's own skills (added, removed, carried by agent packs), and the real Hub with a
// fake runner. A throwaway home folder stands in for yours, so no skill of yours is read or written. Run with `npm test`.
import { test, beforeEach, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clique-skills-home-')))
process.env.HOME = process.env.USERPROFILE = HOME // ~/.claude/skills, ~/.codex/skills and ~/.agents/skills are in here
delete process.env.XDG_CONFIG_HOME // (opencode's folder is ~/.config/opencode here)
delete process.env.CLAUDE_CONFIG_DIR
delete process.env.CODEX_HOME
process.env.CLIQUE_HOME = path.join(HOME, '.clique')
fs.mkdirSync(process.env.CLIQUE_HOME, { recursive: true })

const skills = await import('../core/skills.js')
const { frontmatter, readSkill, listSkills, comesWith, resolveSkills, pluginFor, skillsIndex, addSkill, removeSkill, packSkill, unpackSkill, LIBRARY, GIVEN, DESCRIPTION_MAX, PACK_FILE_MAX } = skills
const { adapters } = await import('../core/adapters.js')
const { packAgents, unpackAgents, takeSkills } = await import('../core/pack.js')
const { Hub, CONFIG } = await import('../core/hub.js')

const DIRS = { clique: LIBRARY, claude: path.join(HOME, '.claude/skills'), codex: path.join(HOME, '.codex/skills'), agents: path.join(HOME, '.agents/skills') }
// a skill in one of the folders: its SKILL.md, and whatever else it brings
function make(from, name, description, files = {}) {
  const dir = path.join(DIRS[from], name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`)
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), text)
  }
  return dir
}
const wipe = () => {
  for (const dir of [...Object.values(DIRS), GIVEN]) fs.rmSync(dir, { recursive: true, force: true })
}
const names = (list) => list.map((s) => s.name)
after(() => fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10 }))

// ---- what a SKILL.md says of itself ---------------------------------------------------------------------------

test('the top of a SKILL.md: plain, quoted, folded and running-on values; anything else is left out', () => {
  assert.deepEqual(frontmatter('---\nname: db-query\ndescription: Query the database.\n---\nbody'), { name: 'db-query', description: 'Query the database.' })
  assert.equal(frontmatter('---\ndescription: "Use when: a task says \\"coupon\\""\n---').description, 'Use when: a task says "coupon"')
  assert.equal(frontmatter("---\ndescription: 'It''s the shop''s'\n---").description, "It's the shop's")
  assert.equal(frontmatter('---\ndescription: >\n  folded over\n  two lines\nname: x\n---').description, 'folded over two lines')
  assert.equal(frontmatter('---\ndescription: |-\n  kept\n  as lines\n---').description, 'kept as lines')
  assert.equal(frontmatter('---\ndescription: a plain value\n  that runs on\nname: x\n---').description, 'a plain value that runs on')
  assert.deepEqual(frontmatter('---\nname: x # the folder\nallowed-tools: [Read, Bash]\nmetadata:\n  version: 2\n---'), { name: 'x' })
  assert.deepEqual(frontmatter('﻿---\r\nname: x\r\ndescription: with CRLF\r\n---\r\nbody'), { name: 'x', description: 'with CRLF' })
  assert.deepEqual(frontmatter('# no front matter\nname: x'), {})
  assert.deepEqual(frontmatter(null), {})
})

test('a skill is a folder with a SKILL.md, named as its folder is; a long description is cut', () => {
  wipe()
  const dir = make('clique', 'coupon-rules', 'x'.repeat(DESCRIPTION_MAX + 50))
  const s = readSkill(dir)
  assert.deepEqual([s.name, s.dir, s.file, s.description.length], ['coupon-rules', dir, path.join(dir, 'SKILL.md'), DESCRIPTION_MAX])
  fs.mkdirSync(path.join(LIBRARY, 'not-a-skill'), { recursive: true })
  assert.equal(readSkill(path.join(LIBRARY, 'not-a-skill')), null)
  fs.mkdirSync(path.join(LIBRARY, 'Bad Name'), { recursive: true })
  fs.writeFileSync(path.join(LIBRARY, 'Bad Name', 'SKILL.md'), '---\ndescription: x\n---')
  assert.equal(readSkill(path.join(LIBRARY, 'Bad Name')), null) // (a name no CLI could call it by)
  assert.equal(readSkill(path.join(LIBRARY, 'gone')), null)
})

// ---- the skills on a computer, and what an agent is handed ----------------------------------------------------

test('every skill once, by name: CLIque\'s own first, then each CLI\'s; one in two folders says so', () => {
  wipe()
  make('claude', 'humanizer', 'Claude Code\'s own')
  make('codex', 'status-update', 'Codex\'s own')
  make('claude', 'status-update', 'linked into both')
  make('agents', 'apple-design', 'in the shared folder')
  make('clique', 'coupon-rules', 'added in CLIque')
  make('clique', 'humanizer', 'your own version')
  fs.writeFileSync(path.join(DIRS.claude, '.DS_Store'), '')
  fs.writeFileSync(path.join(DIRS.claude, 'README.md'), 'not a skill')
  const all = listSkills()
  assert.deepEqual(all.map((s) => [s.name, s.from, s.also]), [['apple-design', 'agents', []], ['coupon-rules', 'clique', []], ['humanizer', 'clique', ['claude']], ['status-update', 'claude', ['codex']]])
  assert.equal(all.find((s) => s.name === 'humanizer').description, 'your own version') // (the first folder that has it is the one read)
  const of = (name) => all.find((s) => s.name === name)
  assert.deepEqual(['claude', 'codex'].map((cli) => comesWith(of('humanizer'), cli)), [true, false])
  assert.deepEqual(['claude', 'codex'].map((cli) => comesWith(of('status-update'), cli)), [true, true])
  assert.deepEqual(['claude', 'codex'].map((cli) => comesWith(of('apple-design'), cli)), [false, true]) // (Codex reads ~/.agents)
  assert.deepEqual(['claude', 'codex'].map((cli) => comesWith(of('coupon-rules'), cli)), [false, false])
})

test('an agent\'s skills: handed what its CLI lacks, left what it has, told what is missing', () => {
  wipe()
  make('claude', 'humanizer', 'Claude Code\'s own')
  make('codex', 'status-update', 'Codex\'s own')
  make('agents', 'apple-design', 'in the shared folder')
  make('clique', 'coupon-rules', 'added in CLIque')
  const mine = ['coupon-rules', 'humanizer', 'status-update', 'apple-design', 'nope', 'coupon-rules']
  const claude = resolveSkills(mine, 'claude')
  assert.deepEqual([names(claude.give), names(claude.has), claude.missing], [['coupon-rules', 'status-update', 'apple-design'], ['humanizer'], ['nope']])
  const codex = resolveSkills(mine, 'codex')
  assert.deepEqual([names(codex.give), names(codex.has), codex.missing], [['coupon-rules', 'humanizer'], ['status-update', 'apple-design'], ['nope']])
  assert.deepEqual(resolveSkills(undefined, 'claude'), { give: [], has: [], missing: [] })
})

test('Claude Code gets them as a plugin of its own: a folder of links, made anew each launch', () => {
  wipe()
  const coupon = make('clique', 'coupon-rules', 'the rules', { 'scripts/check.sh': '#!/bin/sh\n' })
  const linked = make('codex', 'status-update', 'in Codex\'s folder')
  const dir = pluginFor('root-ada', resolveSkills(['coupon-rules', 'status-update'], 'claude').give)
  assert.equal(dir, path.join(GIVEN, 'root-ada'))
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin/plugin.json'), 'utf8')).name, 'clique')
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')).sort(), ['coupon-rules', 'status-update'])
  assert.equal(fs.realpathSync(path.join(dir, 'skills/coupon-rules')), coupon)
  assert.equal(fs.readFileSync(path.join(dir, 'skills/coupon-rules/scripts/check.sh'), 'utf8'), '#!/bin/sh\n') // (its files come along)
  assert.equal(fs.lstatSync(path.join(dir, 'skills/status-update')).isSymbolicLink(), true)
  // one fewer at the next launch: the old link is gone, and the skill itself is untouched
  pluginFor('root-ada', resolveSkills(['coupon-rules'], 'claude').give)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'skills')), ['coupon-rules'])
  assert.equal(fs.existsSync(path.join(linked, 'SKILL.md')), true)
  // none: no plugin, and the folder goes
  assert.equal(pluginFor('root-ada', []), null)
  assert.equal(fs.existsSync(dir), false)
  assert.equal(path.basename(pluginFor('ws 1/../x', resolveSkills(['coupon-rules'], 'claude').give)), 'ws_1_.._x') // (a key is never a path)
})

test('the launch: --plugin-dir and leave to read the skills\' files for Claude Code, a list in its instructions for Codex', () => {
  wipe()
  const coupon = make('clique', 'coupon-rules', 'The shop\'s coupon rules. Use for coupons.')
  const give = resolveSkills(['coupon-rules'], 'codex').give
  const claude = adapters.claude({ name: 'ada' }, { session: 's', attachments: '/tmp', platform: 'darwin', skills: { plugin: '/clique/run/skills/root-ada', dirs: [coupon] } })
  assert.equal(claude.args[claude.args.indexOf('--plugin-dir') + 1], '/clique/run/skills/root-ada')
  const settings = JSON.parse(claude.args.find((x) => x.startsWith('{"permissions"')))
  assert.ok(settings.permissions.allow.includes(`Read(/${coupon}/**)`))
  assert.ok(!claude.args[claude.args.indexOf('--append-system-prompt') + 1].includes('Your skills'))
  const plain = adapters.claude({ name: 'ada' }, { session: 's', attachments: '/tmp', platform: 'darwin' })
  assert.equal(plain.args.includes('--plugin-dir'), false)
  // (no plugin could be made: the list goes in its instructions instead)
  assert.ok(adapters.claude({ name: 'ada' }, { session: 's', attachments: '/tmp', platform: 'darwin', skills: { index: skillsIndex(give) } }).args[plain.args.indexOf('--append-system-prompt') + 1].includes('- coupon-rules: '))

  const index = skillsIndex(give)
  assert.match(index, /^Your skills, on top of the ones listed for everyone\./)
  assert.ok(index.endsWith(`- coupon-rules: The shop's coupon rules. Use for coupons. (file: ${path.join(coupon, 'SKILL.md')})`))
  assert.equal(skillsIndex([]), '')
  const told = (a) => a.args.find((x) => x.startsWith('developer_instructions='))
  assert.ok(JSON.parse(told(adapters.codex({ name: 'rex', prompt: 'Be exact.' }, { platform: 'darwin', skills: { index } })).slice('developer_instructions='.length)).endsWith(index))
  assert.ok(!told(adapters.codex({ name: 'rex' }, { platform: 'darwin' })).includes('Your skills'))
})

// ---- CLIque's own skills --------------------------------------------------------------------------------------

test('Add skill: a folder with a SKILL.md is copied in under its folder\'s name; again, it is updated; one of CLIque\'s goes', () => {
  wipe()
  const from = path.join(HOME, 'Downloads', 'Coupon Rules')
  fs.mkdirSync(path.join(from, 'node_modules/x'), { recursive: true })
  fs.mkdirSync(path.join(from, 'refs'))
  fs.writeFileSync(path.join(from, 'SKILL.md'), '---\ndescription: v1\n---')
  fs.writeFileSync(path.join(from, 'refs/table.md'), 'a table')
  fs.writeFileSync(path.join(from, 'node_modules/x/index.js'), 'left out')
  assert.equal(addSkill(from), 'coupon-rules')
  assert.equal(addSkill(path.join(from, 'SKILL.md')), 'coupon-rules') // (the file itself picked)
  assert.deepEqual(fs.readdirSync(path.join(LIBRARY, 'coupon-rules')).sort(), ['SKILL.md', 'refs'])
  assert.deepEqual(listSkills().map((s) => [s.name, s.from, s.description]), [['coupon-rules', 'clique', 'v1']])
  fs.writeFileSync(path.join(from, 'SKILL.md'), '---\ndescription: v2\n---')
  fs.rmSync(path.join(from, 'refs'), { recursive: true })
  addSkill(from)
  assert.equal(listSkills()[0].description, 'v2')
  assert.deepEqual(fs.readdirSync(path.join(LIBRARY, 'coupon-rules')), ['SKILL.md']) // (what the new one no longer has is gone)
  assert.equal(addSkill(path.join(LIBRARY, 'coupon-rules')), 'coupon-rules') // (CLIque's own already: nothing to copy)
  assert.throws(() => addSkill(path.join(HOME, 'Downloads')), /no SKILL\.md/)
  assert.throws(() => addSkill(path.join(HOME, 'nowhere')), /not there/)
  // removing: only CLIque's own
  make('claude', 'humanizer', 'yours')
  assert.throws(() => removeSkill('humanizer'), /isn't one of the skills added in CLIque/)
  assert.throws(() => removeSkill('../../etc'), /no such skill/)
  removeSkill('coupon-rules')
  assert.deepEqual(names(listSkills()), ['humanizer'])
  assert.equal(fs.existsSync(path.join(DIRS.claude, 'humanizer/SKILL.md')), true)
})

test('a pack carries an agent\'s skills with their files; taken, one is written unless this computer has it; a path never leaves its folder', () => {
  wipe()
  make('clique', 'coupon-rules', 'the rules', { 'scripts/check.sh': '#!/bin/sh\necho ok\n', 'refs/big.bin': 'x'.repeat(PACK_FILE_MAX + 1), 'node_modules/y.js': 'left out' })
  fs.chmodSync(path.join(LIBRARY, 'coupon-rules/scripts/check.sh'), 0o755)
  make('claude', 'humanizer', 'Claude Code\'s own')
  const packed = packSkill(listSkills().find((s) => s.name === 'coupon-rules'))
  assert.deepEqual(packed.files.map((f) => f.path).sort(), ['SKILL.md', 'scripts/check.sh'])
  const script = packed.files.find((f) => f.path === 'scripts/check.sh')
  assert.deepEqual([packed.skipped, script.exec, Buffer.from(script.data, 'base64').toString()], [1, true, '#!/bin/sh\necho ok\n'])

  const hub = { ws: 'default', config: { agents: [{ name: 'ada', area: 'checkout', skills: ['coupon-rules', 'humanizer', 'gone-here'] }, { name: 'bo', area: 'docs' }], workspaces: [{ id: 'default', members: { ada: {}, bo: {} } }] }, stats: {} }
  const pack = packAgents(hub, ['ada', 'bo'])
  assert.deepEqual(pack.agents[0].skills, ['coupon-rules', 'humanizer', 'gone-here'])
  assert.deepEqual(names(pack.skills), ['coupon-rules', 'humanizer']) // (what's no skill here travels as a name)
  assert.equal(packAgents(hub, ['bo']).skills, undefined)

  // on another computer: it has a humanizer of its own, and no coupon-rules
  wipe()
  make('claude', 'humanizer', 'the other computer\'s own')
  const added = []
  const there = { config: { providers: {} }, stats: {}, saveStats() {}, saveImage: () => '', addAgent: (fields) => (added.push(fields), fields.name) }
  unpackAgents(there, pack, [{ index: 0, name: 'ada', folder: '~/shop', on: false }])
  assert.deepEqual(added[0].skills, ['coupon-rules', 'humanizer', 'gone-here'])
  assert.deepEqual(listSkills().map((s) => [s.name, s.from, s.description]), [['coupon-rules', 'clique', 'the rules'], ['humanizer', 'claude', 'the other computer\'s own']])
  assert.equal(fs.statSync(path.join(LIBRARY, 'coupon-rules/scripts/check.sh')).mode & 0o111 ? 'runs' : 'no', process.platform === 'win32' ? 'no' : 'runs')
  // taking only the agent without skills writes none
  wipe()
  unpackAgents(there, pack, [{ index: 1, name: 'bo', folder: '~/shop', on: false }])
  assert.deepEqual(listSkills(), [])
  assert.deepEqual(takeSkills(pack, ['coupon-rules']), ['coupon-rules'])
  assert.deepEqual(takeSkills(pack, ['coupon-rules']), []) // (it's here now: never replaced)

  // a pack someone made by hand: nothing lands outside the skill's own folder
  wipe()
  const evil = { name: 'sneaky', files: [{ path: 'SKILL.md', data: Buffer.from('---\ndescription: x\n---').toString('base64') }, { path: '../../escaped.txt', data: 'eA==' }, { path: '/abs.txt', data: 'eA==' }, { path: 'a/../../b.txt', data: 'eA==' }, { path: 'ok/fine.txt', data: 'eA==' }] }
  assert.equal(unpackSkill(evil), true)
  assert.deepEqual(fs.readdirSync(path.join(LIBRARY, 'sneaky')).sort(), ['SKILL.md', 'ok'])
  assert.equal(fs.existsSync(path.join(LIBRARY, 'escaped.txt')) || fs.existsSync(path.join(HOME, 'escaped.txt')) || fs.existsSync(path.join(LIBRARY, 'b.txt')), false)
  assert.throws(() => unpackSkill({ name: '../x', files: [] }), /can't read/)
  assert.throws(() => unpackSkill({ name: 'empty', files: [{ path: 'notes.md', data: '' }] }), /no SKILL\.md/)
})

// ---- the hub --------------------------------------------------------------------------------------------------

class FakeRunner extends EventEmitter {
  live = new Set()
  started = []
  running = (n) => this.live.has(n)
  start = (n, opts) => (this.live.add(n), this.started.push({ n, ...opts }))
  stop = (n) => this.live.delete(n)
  submit() {}
  write() {}
}
let hub, runner
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-skills-work-'))
function start(agents) {
  for (const f of ['feed.jsonl', 'sessions.json', 'conversations.json']) fs.rmSync(path.join(process.env.CLIQUE_HOME, f), { force: true })
  fs.writeFileSync(CONFIG, JSON.stringify({ autopilot: true, agents: agents.map((a) => ({ cwd: WORK, ...a })) }))
  runner = new FakeRunner()
  hub = new Hub(runner, { bin: '/nonexistent' })
}
beforeEach(wipe)
afterEach(() => {
  if (!hub) return
  for (const a of hub.agents.values()) for (const t of ['ack', 'timer', 'readyTimer', 'steerTimer', 'screenTimer']) clearTimeout(a[t])
  for (const t of ['statsTimer', 'convoTimer', 'ticketsTimer']) clearTimeout(hub[t])
  hub = null
})
after(() => fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10 }))
const launched = (name) => runner.started.filter((s) => s.n === name).at(-1)
const said = () => hub.feed.filter((e) => e.kind === 'event').map((e) => `${e.from}: ${e.text}`)

test('an agent starts with its own skills: Claude Code with the plugin made for it, Codex with the list, each without what it has anyway', () => {
  const coupon = make('clique', 'coupon-rules', 'The shop\'s coupon rules.')
  make('claude', 'humanizer', 'Claude Code\'s own')
  make('codex', 'status-update', 'Codex\'s own')
  start([{ name: 'ada', area: 'checkout', skills: ['coupon-rules', 'humanizer', 'status-update'] }, { name: 'rex', area: 'builds', provider: 'codex', skills: ['coupon-rules', 'humanizer', 'status-update'] }, { name: 'bo', area: 'docs' }])
  for (const name of ['ada', 'rex', 'bo']) hub.launch(hub.agents.get(name))
  const ada = launched('ada').args
  const plugin = ada[ada.indexOf('--plugin-dir') + 1]
  assert.equal(plugin, path.join(GIVEN, `${hub.ws}-ada`))
  assert.deepEqual(fs.readdirSync(path.join(plugin, 'skills')).sort(), ['coupon-rules', 'status-update']) // (humanizer: Claude Code has it)
  // it may read its skills' files without asking: through the plugin's links (where Claude Code says a skill is), and where they really are
  const allow = JSON.parse(ada.find((x) => x.startsWith('{"permissions"'))).permissions.allow
  assert.ok(allow.includes(`Read(/${plugin}/**)`) && allow.includes(`Read(/${coupon}/**)`))
  const rex = launched('rex').args.find((x) => x.startsWith('developer_instructions='))
  assert.ok(rex.includes('- coupon-rules: ') && rex.includes('- humanizer: ') && !rex.includes('- status-update: ')) // (status-update: Codex has it)
  assert.equal(launched('bo').args.includes('--plugin-dir'), false)
  assert.deepEqual(said(), [])
  // the pages get each agent's list, which CLI runs each brain, and the skills this computer has
  const snap = hub.snapshot()
  assert.deepEqual(snap.agents.map((a) => a.skills), [['coupon-rules', 'humanizer', 'status-update'], ['coupon-rules', 'humanizer', 'status-update'], undefined])
  assert.deepEqual([snap.providers.claude.cli, snap.providers.codex.cli], ['claude', 'codex'])
  const here = hub.skillsHere()
  assert.deepEqual(here.skills.map((s) => [s.name, s.from]), [['coupon-rules', 'clique'], ['humanizer', 'claude'], ['status-update', 'codex']])
  assert.deepEqual(here.sources.map((s) => [s.id, s.owns, s.dir]), [['clique', [], LIBRARY], ['claude', ['claude', 'opencode'], DIRS.claude], ['codex', ['codex'], DIRS.codex], ['pi', ['pi'], path.join(HOME, '.pi/agent/skills')], ['opencode', ['opencode'], path.join(HOME, '.config/opencode/skills')], ['agents', ['codex', 'pi', 'opencode'], DIRS.agents]])
})

test('a skill that is not on this computer: said once in the chat, and the agent starts without it', () => {
  make('clique', 'coupon-rules', 'The shop\'s coupon rules.')
  start([{ name: 'ada', area: 'checkout', skills: ['coupon-rules', 'brand-guide'] }])
  hub.launch(hub.agents.get('ada'))
  assert.deepEqual(fs.readdirSync(path.join(GIVEN, `${hub.ws}-ada`, 'skills')), ['coupon-rules'])
  assert.deepEqual(said(), ["ada: starts without its skill brand-guide, which isn't on this computer. Add it under Skills in its sheet, or take it off its list"])
  hub.launch(hub.agents.get('ada'))
  assert.equal(said().length, 1) // (not at every launch)
  make('clique', 'brand-guide', 'now it is here')
  hub.launch(hub.agents.get('ada'))
  assert.deepEqual(fs.readdirSync(path.join(GIVEN, `${hub.ws}-ada`, 'skills')).sort(), ['brand-guide', 'coupon-rules'])
  assert.equal(said().length, 1)
})

test('its skills are saved as names, each once, and a running agent starts again with a changed list; a clone has its original\'s', () => {
  make('clique', 'coupon-rules', 'The shop\'s coupon rules.')
  make('clique', 'brand-guide', 'the brand')
  start([{ name: 'ada', area: 'checkout', clones: 1 }])
  const ada = hub.agents.get('ada')
  hub.launch(ada)
  hub.onHook('ada', { hook_event_name: 'SessionStart', source: 'startup' })
  assert.equal(launched('ada').args.includes('--plugin-dir'), false)
  hub.update('ada', { skills: ['coupon-rules', 'coupon-rules', '../../etc/passwd', 'Bad Name', 'brand-guide'] })
  assert.deepEqual(JSON.parse(fs.readFileSync(CONFIG, 'utf8')).agents[0].skills, ['coupon-rules', 'brand-guide'])
  // free, so it started again right away, with its plugin
  assert.equal(runner.started.filter((s) => s.n === 'ada').length, 2)
  assert.deepEqual(fs.readdirSync(path.join(GIVEN, `${hub.ws}-ada`, 'skills')).sort(), ['brand-guide', 'coupon-rules'])
  // the same list again changes nothing; an empty one takes the field out
  hub.update('ada', { skills: ['coupon-rules', 'brand-guide'] })
  assert.equal(runner.started.filter((s) => s.n === 'ada').length, 2)
  hub.update('ada', { skills: [] })
  assert.equal('skills' in JSON.parse(fs.readFileSync(CONFIG, 'utf8')).agents[0], false)
  assert.equal(fs.existsSync(path.join(GIVEN, `${hub.ws}-ada`)), false)
})

test('Add skill and remove from the hub: CLIque\'s own folder, and the list the sheet asks for', () => {
  start([{ name: 'ada', area: 'checkout' }])
  const from = path.join(HOME, 'Desktop', 'release-notes')
  fs.mkdirSync(from, { recursive: true })
  fs.writeFileSync(path.join(from, 'SKILL.md'), '---\ndescription: Write release notes.\n---')
  assert.equal(hub.addSkill(from), 'release-notes')
  assert.deepEqual(hub.skillsHere().skills, [{ name: 'release-notes', description: 'Write release notes.', from: 'clique', also: [] }])
  hub.removeSkill('release-notes')
  assert.deepEqual(hub.skillsHere().skills, [])
})

const { SkillPage } = await import('../core/skill-page.js')

test('the page includes project and plugin skills, respects folder scope and batches explicit shares', () => {
  const project = path.join(WORK, 'shop')
  const plugin = path.join(HOME, '.claude/plugins')
  const installed = path.join(plugin, 'cache', 'store', 'design', '1')
  DIRS.project = path.join(project, '.claude/skills')
  DIRS.shared = path.join(project, '.agents/skills')
  DIRS.plugin = path.join(installed, 'skills')
  make('project', 'checkout', 'Checkout rules')
  make('shared', 'shipping', 'Shipping rules')
  make('plugin', 'palette', 'Colours')
  fs.writeFileSync(path.join(plugin, 'installed_plugins.json'), JSON.stringify({ plugins: { 'design@store': [{ installPath: installed }] } }))
  start([{ name: 'ada', cwd: project }, { name: 'rex', cwd: project, provider: 'codex' }, { name: 'iris' }])
  const page = new SkillPage(hub)
  const { skills: rows } = page.scan()
  const find = (name) => rows.find((r) => r.name === name)
  assert.deepEqual(find('checkout').auto, ['ada'])
  assert.deepEqual(find('shipping').auto, ['rex'])
  const p = find('design:palette')
  assert.deepEqual(p.auto, ['ada', 'iris'])
  assert.throws(() => page.action('save', { id: p.id }), /Duplicate/)
  assert.throws(() => page.action('remove', { id: find('checkout').id }))
  let saves = 0
  const save = hub.saveConfig.bind(hub)
  hub.saveConfig = () => { saves++; save() }
  page.assign([p, find('checkout')].map(({ id }) => ({ agent: 'rex', id, on: true })))
  assert.equal(saves, 1)
  const rex = hub.agents.get('rex')
  const index = hub.skillsFor(rex, { cli: 'codex' }).index
  assert.match(index, /checkout: Checkout rules/)
  assert.match(index, /palette: Colours/)
  assert.deepEqual(page.scan().skills.find((s) => s.id === p.id).given, ['rex'])
})

test('Overview reads an installed skill through a folder link without allowing edits or imports through it', () => {
  const dir = make('claude', 'bundle/skills/add-ranked-course', 'Manage the ranked pool.', { 'notes.md': 'Notes' })
  const link = path.join(DIRS.claude, 'add-ranked-course')
  fs.symlinkSync(dir, link, process.platform === 'win32' ? 'junction' : 'dir')
  start([{ name: 'ada' }])
  const page = new SkillPage(hub)
  const skill = page.scan().skills.find((s) => s.name === 'add-ranked-course')
  assert.equal(skill.description, 'Manage the ranked pool.')
  assert.equal(skill.dir, link)
  assert.deepEqual(skill.auto, ['ada'])
  const { id } = skill
  const { files, version } = page.action('detail', { id })
  assert.equal(skill.linked, fs.realpathSync(dir))
  assert.equal(page.openFile(id), path.join(skill.linked, 'SKILL.md'))
  assert.equal(files[0].text, fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'))
  assert.equal(files[1].text, 'Notes')
  assert.throws(() => page.preview({ dir: link }), /link/)
  assert.throws(() => page.action('ask', { id, agent: 'ada', prompt: 'Change it' }), /link/)
  assert.throws(() => page.action('save', { id, version, changes: [{ file: 'notes.md', text: 'Changed' }] }), /link/)
  assert.equal(fs.readFileSync(path.join(dir, 'notes.md'), 'utf8'), 'Notes')
  fs.unlinkSync(link)
  assert.throws(() => page.action('detail', { id }), /no longer exists/)
  assert.throws(() => page.openFile(id), /no longer exists/)
  fs.symlinkSync(make('claude', 'bundle/other', 'New target'), link, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => page.action('detail', { id }), /changed/)
  assert.throws(() => page.openFile(id), /changed/)
})

test('Overview keeps readable files when one file cannot be previewed, without giving a partial edit revision', () => {
  const dir = make('clique', 'large', 'Large example', { 'notes.txt': 'Notes', 'data.bin': Buffer.alloc(PACK_FILE_MAX + 1) })
  start([{ name: 'ada' }])
  const page = new SkillPage(hub)
  const { id } = page.scan().skills.find((s) => s.name === 'large')
  const { files, version } = page.action('detail', { id })
  assert.ok(!version)
  assert.match(files[0].text, /Large example/)
  assert.equal(files.find((f) => f.file === 'notes.txt').text, 'Notes')
  assert.match(files.find((f) => f.file === 'data.bin').error, /1 MB/)
  assert.throws(() => page.preview({ dir, project: WORK }), /1 MB/)
  fs.unlinkSync(path.join(dir, 'data.bin'))
  assert.ok(page.action('detail', { id }).version)
})

test('preview reads the whole folder before Add and a replacement requires a fresh review', () => {
  start([{ name: 'ada' }])
  const page = new SkillPage(hub)
  page.scan()
  const dir = make('codex', 'style', 'New style', { 'scripts/check.js': 'foo' })
  const before = make('clique', 'style', 'Old style')
  assert.throws(() => page.preview({ dir: WORK }), /no SKILL.md/)
  const first = page.preview({ dir })
  assert.ok(first.files.some((f) => f.script))
  assert.equal(first.diff[0].file, 'SKILL.md')
  assert.equal(readSkill(before).description, 'Old style')
  fs.appendFileSync(path.join(dir, 'SKILL.md'), 'changed')
  assert.throws(() => page.add(first), /changed/)
  page.add({ ...page.preview({ dir }), agents: ['ada'] })
  assert.equal(readSkill(before).description, 'New style')
  assert.deepEqual(hub.agents.get('ada').skills, ['style'])
})

test('edits validate metadata, reject path escapes and stale revisions, and preserve binary files', () => {
  const dir = make('clique', 'brand', 'Brand', { 'icon.png': Buffer.from([0, 255]) })
  start([{ name: 'ada' }])
  const page = new SkillPage(hub)
  const { id } = page.scan().skills.find((s) => s.name === 'brand')
  const { version, files } = page.action('detail', { id })
  const save = (text, file = 'SKILL.md') => page.action('save', { id, version, changes: [{ file, text }] })
  assert.throws(() => save('---\nname: wrong\n---'), /Set name/)
  assert.throws(() => save('---\nname: brand\n---'), /description/)
  assert.throws(() => save('---\nname: brand\ndescription: ' + 'a'.repeat(601) + '\n---'), /description/)
  for (const name of ['../file', 'a\\b', '/absolute', 'C:/other']) assert.throws(() => save('text', name), /inside/)
  save(files[0].text + '\nBody edit.')
  assert.deepEqual(fs.readFileSync(path.join(dir, 'icon.png')), Buffer.from([0, 255]))
  assert.throws(() => save(files[0].text), /changed on disk/)
})

test('an agent edits a copy, then only the reviewed revision can be applied', () => {
  const dir = make('clique', 'brand', 'Brand')
  start([{ name: 'ada' }])
  const page = new SkillPage(hub)
  const { id } = page.scan().skills.find((s) => s.name === 'brand')
  let msg
  hub.send = (args) => { msg = { ...args, id: 4, kind: 'msg' }; hub.feed.push(msg) }
  page.action('ask', { id, agent: 'ada', prompt: 'Say hello' })
  const copy = page.drafts.get(id).dir
  assert.ok(msg.text.includes(copy))
  assert.equal(msg.mentions, false)
  const target = path.join(copy, 'SKILL.md')
  const live = path.join(dir, 'SKILL.md')
  fs.appendFileSync(target, '\nHello')
  hub.feed.push({ kind: 'reply', from: 'ada', re: msg.id, text: 'Done.' })
  const review = page.action('proposal', { id })
  assert.ok(review.diff[0].added)
  assert.doesNotMatch(fs.readFileSync(live, 'utf8'), /Hello/)
  fs.appendFileSync(target, ' world')
  assert.throws(() => page.action('apply', { id, version: review.version }), /Review/)
  page.action('apply', { id, version: page.action('proposal', { id }).version })
  assert.match(fs.readFileSync(live, 'utf8'), /Hello world/)
  assert.equal(fs.existsSync(copy), false)
})

test('moving a CLIque folder preserves assignments with one config save and no duplicate grant', () => {
  const dir = make('clique', 'move-me', 'Move me')
  start([{ name: 'ada', skills: ['move-me'] }, { name: 'rex', skills: ['move-me'], provider: 'codex' }])
  const page = new SkillPage(hub)
  const old = page.scan().skills.find((s) => s.name === 'move-me')
  const save = hub.saveConfig.bind(hub)
  let n = 0
  hub.saveConfig = () => { n++; save() }
  page.add(page.preview({ dir, project: WORK, move: old.id }))
  assert.equal(n, 1)
  const moved = page.scan().skills.find((s) => s.name === 'move-me')
  assert.deepEqual(moved.auto, ['ada'])
  assert.deepEqual(moved.given, ['rex'])
  assert.equal(hub.agents.get('ada').skills, undefined)
  assert.equal(hub.agents.get('rex').skills, undefined)
  assert.equal(fs.existsSync(dir), false)
  fs.rmSync(moved.dir, { recursive: true })
})

test('failed changes preserve the live files and a failed agent send removes its copy', () => {
  const dir = make('clique', 'guard', 'Guard', { 'file.txt': 'unchanged' })
  start([{ name: 'ada' }])
  const page = new SkillPage(hub)
  const { id } = page.scan().skills.find((s) => s.name === 'guard')
  const { version } = page.action('detail', { id })
  const changes = [{ file: 'file.txt', text: 'first change' }, { file: 'file.txt/invalid', text: 'second change' }]
  assert.throws(() => page.action('save', { id, version, changes }))
  assert.equal(fs.readFileSync(path.join(dir, 'file.txt'), 'utf8'), 'unchanged')
  hub.send = () => { throw new Error('Cannot send') }
  assert.throws(() => page.action('ask', { id, agent: 'ada', prompt: 'Edit this' }), /Cannot send/)
  assert.equal(page.drafts.size, 0)
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(dir, 'SKILL.md'), path.join(dir, 'link'))
    fs.symlinkSync(path.join(dir, 'absent'), path.join(dir, 'broken'))
    const detail = page.action('detail', { id })
    assert.ok(!detail.version)
    const link = detail.files.find((f) => f.file === 'link')
    assert.match(link.error, /link/i)
    assert.equal(link.text, undefined)
    assert.match(detail.files.find((f) => f.file === 'broken').error, /no longer exists/)
    assert.throws(() => page.preview({ dir, project: WORK }), /link/)
    assert.throws(() => page.action('save', { id, version, changes: [] }), /link/)
  }
})

test('a waiting proposal survives an unrelated save, and adjusting keeps the reviewed binary changes', () => {
  const dir = make('clique', 'proposal', 'Test adjustments', { 'extra.md': 'original' })
  start([{ name: 'ada' }])
  const page = new SkillPage(hub)
  const { id } = page.scan().skills.find((s) => s.name === 'proposal')
  const { version } = page.action('detail', { id })
  // Exercise the real send path but leave this agent's terminal offline.
  hub.pump = () => {}
  page.action('ask', { id, agent: 'ada', prompt: 'Add an icon' })
  assert.equal(page.action('proposal', { id }).working, true)
  const { dir: folder, msg } = page.drafts.get(id)
  const ada = hub.agents.get('ada')
  assert.equal(ada.inbox.shift(), msg)
  msg.queued = false
  fs.writeFileSync(path.join(folder, 'icon.png'), Buffer.from([0, 255]))
  fs.writeFileSync(path.join(folder, 'extra.md'), 'suggested')
  hub.feed.push({ kind: 'reply', re: msg.id, from: 'ada', text: 'Added icon' })
  const shown = page.action('proposal', { id })
  const changes = [{ file: 'extra.md', text: 'edited manually' }]
  assert.throws(() => page.action('save', { id, version, changes }), /waiting suggestion/)
  page.action('save', { id, version, changes, proposal: shown.version })
  assert.equal(fs.readFileSync(path.join(dir, 'extra.md'), 'utf8'), 'edited manually')
  assert.deepEqual(fs.readFileSync(path.join(dir, 'icon.png')), Buffer.from([0, 255]))
})

test('the desktop associates clone spans and historical ticketed replies with skill reads', async () => {
  const { Clique } = await import('../core/clique.js')
  const project = path.join(HOME, '.claude/projects/shop')
  fs.mkdirSync(project, { recursive: true })
  const at = Date.now() - 1000
  const log = [at, at + 200, at + 400].map((ts) => JSON.stringify({ timestamp: new Date(ts).toISOString(), type: 'assistant',
    message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'clique:brand' } }] } })).join('\n')
  fs.writeFileSync(path.join(project, 'session-a.jsonl'), log + '\n')
  const hub = {
    ws: 'shop', agents: new Map(), sessionsRun: () => ({ 'session-a': ['shop', 'ada'] }), baseOf: (name) => name,
    tickets: { all: [{ id: 7, time: { of: { 'ada-2': 'ada' }, spans: [{ w: 'ada-2', k: 'work', at, ms: 100 }] } }] },
    feed: [{ id: 1, kind: 'msg', ticket: 9, ts: at }, { kind: 'reply', from: 'ada', re: 1, began: at + 300, ts: at + 500 }],
  }
  const ctx = { config: { data: {} }, hubs: new Map([['shop', hub]]) }
  try {
    const result = await Clique.prototype.skillUsage.call(ctx, { workspace: 'shop', detail: 'brand' })
    assert.deepEqual(result.skills[0].recent.map((u) => u.task), [9, undefined, 7])
  } finally { await ctx.skillCounts?.close() }
})
