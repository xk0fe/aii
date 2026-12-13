import fs from 'node:fs'
import path from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { sessionId, markAt, eachLine } from './history.js'

const DAY = 86400000
const LIMIT = 50000
const chunk = Buffer.allocUnsafe(1024 * 1024)
const tool = Buffer.from('"Skill"')
const skillFile = Buffer.from('SKILL.md')
const key = (s) => s.replaceAll('\\', '/').replace(/^~\//, '').replace(/\/+$/, '')
const safeName = /^[\w.:-]{1,180}$/

// Inspect calls, never tool results, quoted instructions, or the user's text.
export function calls(line, cli, dirs = new Map()) {
  let row
  try { row = JSON.parse(line) } catch { return [] }
  const found = []
  const at = Date.parse(row?.timestamp)
  if (!Number.isFinite(at)) return found
  function read(file) {
    if (typeof file !== 'string') return
    const dir = key(file).replace(/\/SKILL\.md$/, '')
    if (dir === key(file)) return
    const known = dirs.get(dir) ?? dirs.get(dir.replace(/^\.\//, ''))
    if (known) return found.push({ ...known, at })
    const m = /(?:^|\/)\.(clique|claude|agents|codex|pi\/agent|config\/opencode)\/skills\/([\w.-]+)$/.exec(dir)
    if (m) found.push({ skill: m[2], source: m[1].split('/').at(-1), at })
    else {
      const plugin = /\/\.claude\/plugins\/cache\/[^/]+\/([^/]+)\/[^/]+\/skills\/([\w.-]+)$/.exec(dir)
      const local = /(?:^|\/)\.codex\/plugins\/cache\/.+\/skills\/([\w.-]+)$/.exec(dir)
      if (plugin) found.push({ skill: plugin[1] + ':' + plugin[2], source: 'plugins', at })
      else if (local) found.push({ skill: local[1], source: 'codex', at })
    }
  }
  if (cli === 'claude' && row.type === 'assistant') {
    const parts = row.message?.content
    if (Array.isArray(parts)) for (const c of parts) {
      if (c?.type !== 'tool_use') continue
      if (c.name === 'Read') read(c.input?.file_path)
      const name = c.input?.skill
      if (c.name === 'Skill' && typeof name === 'string' && safeName.test(name)) {
        const source = name.startsWith('clique:') ? 'clique' : name.includes(':') ? 'plugins' : 'claude'
        found.push({ skill: name.replace(/^clique:/, ''), source, at })
      }
    }
  }
  const p = row.payload
  // Newer Codex wraps shell calls inside exec. Extract literal command
  // strings without ever evaluating JavaScript from a transcript.
  if (cli === 'codex' && p?.type === 'custom_tool_call' && p.name === 'exec' && typeof p.input === 'string') {
    for (const m of p.input.matchAll(/(?:\bcmd["']?\s*:\s*|eval\(load\(["'][\w.-]+["']\)\)\s*\(\s*)(["'\x60])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      shell({ cmd: m[2].replace(/\\(["'\x60\\])/g, '$1') })
    }
  }
  if (cli === 'codex' && p?.type === 'function_call' && /^(?:exec_command|shell|shell_command|read_file|read|functions\.(?:exec_command|read_file))$/.test(p.name)) {
    let args
    try { args = typeof p.arguments === 'string' ? JSON.parse(p.arguments) : p.arguments } catch { return found }
    read(args?.path ?? args?.file_path)
    shell(args)
  }
  function shell(args) {
    const cmd = args?.cmd ?? args?.command
    const text = Array.isArray(cmd) ? cmd.includes('-lc') || cmd.includes('-c') ? cmd.at(-1) : cmd.join(' ') : cmd
    if (typeof text === 'string') {
      const commands = text.replace(/\bfor (\w+) in ([^;\n]+);?\s*do\s+(?:cat|head|tail|sed)\s+[^;\n]*\$\1\b/g, 'cat $2')
      for (const part of commands.split(/[\n;|&]/)) {
        if (!/^\s*(?:cat|head|tail|sed|less|more|bat|type|Get-Content|git show)\s/i.test(part)) continue
        for (const m of part.matchAll(/"([^"]*?[\\/]SKILL\.md)"|'([^']*?[\\/]SKILL\.md)'|([^\s"'<>]+[\\/]SKILL\.md)\b/g)) {
          const raw = m[1] || m[2] || m[3]
          const file = /^\s*git show\s/.test(part) ? raw.replace(/^[^:]+:(?=\.)/, '') : raw
          const brace = /\{([\w.,-]+)\}/.exec(file)
          if (brace) for (const name of brace[1].split(',')) read(file.replace(brace[0], name))
          else read(file)
        }
        if (args.workdir && /(?:^|\s)SKILL\.md\b/.test(part)) read(path.join(args.workdir, 'SKILL.md'))
      }
    }
  }
  return found
}

function load(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (data.version === 1 && data.files && Array.isArray(data.uses)) return data
  } catch {}
  return { version: 1, files: {}, uses: [] }
}
function scan(file, desc, st, old, dirs, since) {
  const fd = fs.openSync(file, 'r')
  try {
    const resume = old && old.ino === st.ino && old.offset <= st.size && old.marker === markAt(fd, old.offset)
    const uses = []
    const needles = desc.cli === 'claude' ? [skillFile, tool] : [skillFile]
    const offset = eachLine(fd, resume ? old.offset : 0, needles, (row) => {
      for (const u of calls(row.toString(), desc.cli, dirs)) {
        if (u.at >= since) uses.push({ ...u, agent: desc.agent, workspace: desc.workspace, log: desc.id })
      }
    }, chunk)
    return { resume, uses, state: { ...desc, offset, ino: st.ino, size: st.size, mtime: st.mtimeMs, marker: markAt(fd, offset) } }
  } finally { fs.closeSync(fd) }
}

function walk(root, visit, failure) {
  let entries
  try { entries = fs.readdirSync(root, { withFileTypes: true }) }
  catch (e) { if (e.code !== 'ENOENT') failure(); return }
  for (const entry of entries) {
    const file = path.join(root, entry.name)
    if (entry.isDirectory()) walk(file, visit, failure)
    else if (entry.isFile() && file.endsWith('.jsonl')) visit(file)
  }
}

function aggregate(db, { workspace, task, detail }) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const skills = new Map()
  for (const u of db.uses) {
    if (workspace && workspace !== u.workspace || task && String(u.task) !== String(task)) continue
    const group = u.source + '/' + u.skill
    let s = skills.get(group)
    if (!s) {
      s = { name: u.skill, source: u.source, count: 0, previous: 0, last: u, tasks: new Set(), agents: new Map(), daily: Array(30).fill(0), recent: [] }
      skills.set(group, s)
    }
    const age = Math.max(0, Math.ceil((today.getTime() - u.at) / DAY))
    if (age < 30 || task) {
      s.count++
      if (u.task) s.tasks.add(u.task)
      s.agents.set(u.agent, (s.agents.get(u.agent) ?? 0) + 1)
      if (age < 30) s.daily[29 - age]++
    } else if (age < 60) s.previous++
    s.last = u
    if (detail === u.skill) s.recent.push(u)
  }
  return [...skills.values()].map((s) => ({
    ...s, agents: Object.fromEntries(s.agents), tasks: s.tasks.size, recent: s.recent.slice(-10).reverse(),
  }))
}

export function indexer(file) {
  const db = load(file)
  let ids = new Set()
  let dirsSeen = ''
  let skipped = 0
  return ({ query = {}, roots = [], owners, active, spans = [], skills = [] }) => {
    if (!query.cached) {
      skipped = 0
      const dirs = new Map(skills.map(({ dir, name, from }) => [key(dir), { skill: name, source: from }]))
      const files = new Map()
      const rootsKey = JSON.stringify(roots)
      const next = new Set(Object.keys(owners ?? {}))
      // Codex doesn't always supply transcript_path. Remember paths discovered
      // by session ID so subsequent reads only stat the active logs.
      const found = new Set()
      const live = new Set((active ?? []).map((a) => a.session).filter(Boolean))
      for (const [name, { cli, workspace, agent }] of Object.entries(db.files)) {
        const id = sessionId(name, cli)
        if (live.has(id)) {
          files.set(name, { cli, workspace, agent })
          if (!name.includes(path.sep + 'subagents' + path.sep)) found.add(id)
        }
      }
      const full = dirsSeen !== rootsKey || [...next].some((id) => !ids.has(id)) || live.size > found.size || query.idle
      if (full || !active) {
        for (const { dir, cli } of roots) walk(dir, (name) => {
          const id = sessionId(name, cli)
          const owner = owners?.[id]
          if (owners && !owner?.[1]) return
          files.set(name, { cli, workspace: owner?.[0], agent: owner?.[1] })
        }, () => skipped++)
      }
      for (const { file, cli, workspace, agent } of active ?? []) if (file) files.set(file, { cli, workspace, agent })
      const since = Date.now() - 30 * DAY
      const reset = new Set()
      const added = []
      let dirty = false
      for (const [name, desc] of files) {
        try {
          const st = fs.statSync(name)
          const old = db.files[name]
          if (!st.isFile() || !old && st.mtimeMs < since) continue
          if (old && old.ino === st.ino && old.size === st.size && old.mtime === st.mtimeMs) continue
          const info = scan(name, { ...desc, id: old?.id ?? (db.next = (db.next ?? 0) + 1) }, st, old, dirs, since)
          if (old && !info.resume) reset.add(old.id)
          db.files[name] = info.state
          for (const use of info.uses) added.push(use)
          dirty = true
        } catch { skipped++ }
      }
      dirsSeen = rootsKey
      ids = next
      if (dirty) db.uses = db.uses.filter((u) => !reset.has(u.log)).concat(added).sort((a, b) => a.at - b.at).slice(-LIMIT)
      const byAgent = new Map()
      for (const s of spans) {
        const id = s.workspace + ':' + s.w
        if (!byAgent.has(id)) byAgent.set(id, [])
        byAgent.get(id).push(s)
      }
      // A turn's closing span can arrive after its last transcript line.
      for (const u of db.uses) if (!u.task) {
        const span = byAgent.get(u.workspace + ':' + u.agent)?.find((s) => u.at >= s.at && u.at < s.at + s.ms)
        if (span) { u.task = span.task; dirty = true }
      }
      if (dirty || !db.at) {
        db.at = Date.now()
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 })
        fs.renameSync(file + '.tmp', file)
      }
    }
    return { skills: query.idle ? [] : aggregate(db, query), skipped, counted: db.at, total: db.uses.length }
  }
}

if (parentPort && workerData?.file) {
  const refresh = indexer(workerData.file)
  parentPort.on('message', (msg) => {
    try { parentPort.postMessage({ id: msg.id, result: refresh(msg) }) }
    catch (err) { parentPort.postMessage({ id: msg.id, error: err.message }) }
  })
}
