import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { SkillUsage } from '../core/skill-usage.js'
import { calls, indexer } from '../core/skill-index.js'

const now = Date.now()
const timestamp = new Date(now).toISOString()
const codex = (p) => JSON.stringify({ timestamp, type: 'response_item', payload: p })
const exec = (input, dirs) => calls(codex({ name: 'exec', type: 'custom_tool_call', input }), 'codex', dirs)
const claude = (skill, at = now) => JSON.stringify({ timestamp: new Date(at).toISOString(), type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill } }] } })
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-logs-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('Codex reads, including exec wrappers, never count results or quoted instructions', () => {
  const known = new Map([['../skills/bench-note', { skill: 'bench-note', source: 'clique' }]])
  assert.equal(exec(`text((await tools.exec_command({cmd:"cat ../skills/bench-note/SKILL.md"})).output)`, known)[0].skill, 'bench-note')
  assert.deepEqual(exec('tools.exec_command({cmd:"cat /repo/test/fixtures/skills/demo/SKILL.md"})'), [])
  assert.deepEqual(exec('tools.exec_command({cmd:"rg deploy ~/.codex/skills/release/SKILL.md"})'), [])
  assert.deepEqual(exec("await eval(load('cmd'))(`for f in .agents/skills/{one,two}/SKILL.md; do head -n 20 $f; done`)").map((u) => u.skill), ['one', 'two'])
  const shell = { name: 'exec_command', type: 'function_call', arguments: JSON.stringify({ cmd: 'cat "/path with spaces/.agents/skills/demo/SKILL.md"' }) }
  assert.equal(calls(codex(shell), 'codex')[0].skill, 'demo')
  assert.deepEqual(calls(codex({ ...shell, type: 'function_call_output' }), 'codex'), [])
  assert.deepEqual(exec('text("cat ~/.codex/skills/demo/SKILL.md")'), [])
  assert.deepEqual(exec('tools.exec_command({cmd:"echo cat ~/.codex/skills/demo/SKILL.md"})'), [])
  assert.deepEqual(calls(claude('clique:demo'), 'codex'), [])
})

test('Claude reads a known SKILL.md, strips clique only, and ignores ordinary output', () => {
  assert.equal(calls(claude('clique:demo'), 'claude')[0].skill, 'demo')
  assert.equal(calls(claude('shop:checkout'), 'claude')[0].skill, 'shop:checkout')
  const row = { timestamp, type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/repo/docs/SKILL.md' } }] } }
  assert.deepEqual(calls(JSON.stringify(row), 'claude'), [])
  const dirs = new Map([['/repo/docs', { skill: 'docs', source: 'project' }]])
  assert.equal(calls(JSON.stringify(row), 'claude', dirs)[0].skill, 'docs')
  row.type = 'user'
  assert.deepEqual(calls(JSON.stringify(row), 'claude', dirs), [])
})

test('the worker resumes partial lines, associates only the right workspace, and replaces rotated or truncated logs', async (t) => {
  const dir = temp(t)
  const file = path.join(dir, 'db.json'), log = path.join(dir, 'abc.jsonl')
  const spans = [{ workspace: 'other', task: 8, w: 'ada', at: now - 1, ms: 15 }]
  fs.writeFileSync(log, claude('old', now - 32 * 86400000) + '\n' + claude('brand') + '\n' + claude('brand'))
  fs.writeFileSync(path.join(dir, 'outside.jsonl'), claude('outside') + '\n')
  const config = { file, roots: () => [{ dir, cli: 'claude' }], context: () => ({ owners: { abc: ['shop', 'ada'] }, active: [{ session: 'abc' }], spans }) }
  const worker = new SkillUsage(config)
  t.after(() => worker.close())
  const first = await worker.refresh({ workspace: 'shop' })
  assert.equal(first.total, 1)
  assert.equal(first.skills[0].tasks, 0)
  spans.push({ workspace: 'shop', task: 5, w: 'ada', at: now - 1, ms: 15 })
  fs.appendFileSync(log, '\n')
  const second = await worker.refresh({ task: 5, detail: 'brand' })
  assert.equal(second.skills[0].count, 2)
  assert.equal(second.skills[0].recent.length, 2)
  assert.equal((await worker.refresh()).total, 2)
  await worker.close()
  const next = new SkillUsage(config)
  t.after(() => next.close())
  assert.equal((await next.refresh({ cached: true })).total, 2)
  fs.writeFileSync(log, claude('short') + '\n')
  assert.equal((await next.refresh()).total, 1)
  fs.renameSync(log, log + '.old')
  fs.writeFileSync(log, claude('newer') + '\n')
  assert.equal((await next.refresh()).skills[0].name, 'newer')
  assert.equal(JSON.parse(fs.readFileSync(file)).files[log].offset, fs.statSync(log).size)
})

test('history is capped, skips unreadable paths and never stores the raw message body', (t) => {
  const dir = temp(t)
  const log = path.join(dir, 'turns.jsonl'), file = path.join(dir, 'db.json')
  fs.writeFileSync(log, 'private text\n' + (claude('demo') + '\n').repeat(50001))
  const r = indexer(file)({ active: [{ file: log, cli: 'claude' }, { file: log + '-absent' }] })
  assert.equal(r.total, 50000)
  assert.equal(r.skipped, 1)
  assert.ok(!fs.readFileSync(file, 'utf8').includes('private text'))
})

test('a project skill and a namesake added in CLIque keep their own counts', (t) => {
  const dir = temp(t), log = path.join(dir, 'log.jsonl')
  const known = { dir: '/repo/.claude/skills/demo', name: 'demo', from: 'project' }
  const row = { timestamp, type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: known.dir + '/SKILL.md' } }] } }
  fs.writeFileSync(log, [claude('clique:demo'), JSON.stringify(row), claude('clique:demo'), ''].join('\n'))
  const result = indexer(path.join(dir, 'db.json'))({ active: [{ file: log, cli: 'claude' }], skills: [known] })
  assert.deepEqual(Object.fromEntries(result.skills.map((s) => [s.source, s.count])), { project: 1, clique: 2 })
})

test('Codex resolves each literal command from its own workdir or the current turn', () => {
  const context = { cwd: '/bench/project' }
  const dirs = new Map([
    ['/bench/skills/bench-note', { skill: 'bench-note', source: 'clique' }],
    ['/bench/project/.agents/skills/demo', { skill: 'demo', source: 'project' }],
    ['/other/skills/demo', { skill: 'demo', source: 'other' }],
  ])
  const wrapped = (input) => calls(codex({ type: 'custom_tool_call', name: 'exec', input }), 'codex', dirs, context)
  const uses = wrapped(`
    await tools.exec_command({cmd:"cat ../skills/bench-note/SKILL.md"})
    await tools.exec_command({workdir: '/other/skills/demo', cmd: "head -30 SKILL.md"})
    await tools.exec_command({"cmd":"cat ./SKILL.md", "workdir":".agents/skills/demo"})
    await tools.exec_command({cmd:"cat .agents/skills/demo/SKILL.md"})
  `)
  assert.deepEqual(uses.map((u) => u.source), ['clique', 'other', 'project', 'project'])
  assert.equal(context.cwd, '/bench/project')
  assert.deepEqual(wrapped(`// tools.exec_command({cmd:"cat ../skills/bench-note/SKILL.md"})
    text('tools.exec_command({cmd:"cat ../skills/bench-note/SKILL.md"})')
    const example = {cmd:"cat ../skills/bench-note/SKILL.md"}
    await tools.exec_command({cmd:"cat ../skills/bench-note/SKILL.md", workdir:"/elsewhere"})`), [])
  const call = (name, args) => calls(codex({ type: 'function_call', name, arguments: JSON.stringify(args) }), 'codex', dirs, context)
  assert.equal(call('read_file', { path: '../skills/bench-note/SKILL.md' })[0].skill, 'bench-note')
  assert.equal(call('shell', { command: ['sh', '-lc', 'cat "SKILL.md"'], cwd: '/other/skills/demo' })[0].source, 'other')
  context.cwd = 'C:\\repo\\project'
  dirs.set('C:/repo/skills/demo', { skill: 'demo', source: 'windows' })
  assert.equal(call('exec_command', { cmd: 'Get-Content ..\\skills\\demo\\SKILL.md' })[0].source, 'windows')
})

test('Codex cursors keep cwd per log through partial lines, restarts and upgrades, and reset on rotation', (t) => {
  const dir = temp(t), file = path.join(dir, 'db.json')
  const logs = ['one', 'two'].map((name) => path.join(dir, name + '.jsonl'))
  const active = logs.map((file) => ({ file, cli: 'codex', agent: 'dex', workspace: 'cli' }))
  const skills = ['first', 'second'].map((name) => ({ dir: '/' + name + '/skills/note', from: 'clique', name }))
  const ctx = (cwd, type = 'turn_context') => JSON.stringify({ type, payload: { cwd } })
  const read = codex({ type: 'custom_tool_call', name: 'exec', input: 'await tools.exec_command({cmd:"cat ../skills/note/SKILL.md"})' })
  const refresh = () => indexer(file)({ active, skills })
  fs.writeFileSync(logs[0], ctx('/first/project', 'session_meta') + '\n' + read)
  fs.writeFileSync(logs[1], ctx('/second/project') + '\n')
  assert.equal(refresh().total, 0)
  fs.appendFileSync(logs[0], '\n')
  fs.appendFileSync(logs[1], read + '\n')
  assert.deepEqual(refresh().skills.map((s) => s.name).sort(), ['first', 'second'])
  fs.appendFileSync(logs[0], ctx('/second/project') + '\n' + read + '\n')
  assert.equal(refresh().skills.find((s) => s.name === 'second').count, 2)
  const db = JSON.parse(fs.readFileSync(file))
  delete db.files[logs[0]].cwd
  db.uses = db.uses.filter((u) => u.skill !== 'first')
  db.uses.push({ ...db.uses[0], log: db.files[logs[0]].id, at: now - 35 * 86400000 })
  fs.writeFileSync(file, JSON.stringify(db))
  assert.equal(refresh().total, 4)
  assert.equal(refresh().total, 4)
  assert.equal(refresh().skills.find((s) => s.name === 'second').previous, 1)
  fs.renameSync(logs[0], logs[0] + '.old')
  fs.writeFileSync(logs[0], read + '\n')
  assert.equal(refresh().total, 1)
  assert.equal(JSON.parse(fs.readFileSync(file)).files[logs[0]].cwd, null)
})
