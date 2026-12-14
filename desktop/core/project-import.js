// Opt-in, local-only history import. No tool output, images, executable
// instructions or credentials are restored into an agent's conversation.
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { dirOf } from './workspaces.js'
import { expand } from './sessions.js'
import { createProjects } from './create-projects.js'

const DAY = 86400000
async function entries(dir) {
  try { return await fs.readdir(dir, { withFileTypes: true }) } catch { return [] }
}

async function collect(dir, depth, files, budget) {
  if (--budget.dirs < 0 || depth < 0) return
  const rows = await entries(dir)
  for (const item of rows.reverse()) {
    if (files.length >= 4000 || budget.dirs < 0) { budget.limited = true; return }
    const file = path.join(dir, item.name)
    if (item.isDirectory() && item.name !== 'subagents') await collect(file, depth - 1, files, budget)
    if (!item.isFile() || !item.name.endsWith('.jsonl') || item.name.startsWith('agent-')) continue
    const stat = await fs.stat(file).catch(() => null)
    if (stat) files.push({ file, at: stat.mtimeMs, size: stat.size })
  }
}

export function parseConversation(text, provider) {
  let cwd
  const messages = []
  for (const line of text.split('\n')) {
    if (line.length > 500000) continue
    let row
    try { row = JSON.parse(line) } catch { continue }
    if (!row || row.isSidechain || row.isMeta) continue
    const codex = provider === 'codex'
    cwd ||= codex ? row.type === 'session_meta' && row.payload?.cwd : row.cwd
    const msg = codex ? row.type === 'response_item' && row.payload?.type === 'message' && row.payload : row.message
    if (!['user', 'assistant'].includes(msg?.role)) continue
    const value = Array.isArray(msg.content) ? msg.content.filter((c) => ['text', 'input_text', 'output_text'].includes(c?.type)).map((c) => c.text).join('\n') : msg.content
    if (typeof value !== 'string' || !value.trim() || /^(?:<environment_context>|<permissions instructions>|# AGENTS\.md instructions|<local-command-)/.test(value)) continue
    messages.push({ by: msg.role, text: value.trim().slice(0, 3000) })
    if (messages.length > 20) messages.splice(1, 1)
  }
  return { cwd, messages }
}

async function excerpt({ file, size }, budget) {
  const handle = await fs.open(file, 'r')
  try {
    const len = Math.min(size, 256 * 1024)
    budget.bytes -= len
    const buf = Buffer.alloc(len)
    if (size > len) {
      budget.limited = true
      await handle.read(buf, 0, len / 2, 0)
      await handle.read(buf, len / 2, len / 2, size - len / 2)
      buf[len / 2] = 10
    } else await handle.read(buf, 0, len, 0)
    return buf.toString()
  } finally { await handle.close() }
}

export class ProjectImport {
  projects = new Map()
  constructor(home, env = process.env, user = os.homedir()) {
    this.home = home
    this.user = user
    this.roots = {
      claude: path.join(env.CLAUDE_CONFIG_DIR || path.join(user, '.claude'), 'projects'),
      codex: path.join(env.CODEX_HOME || path.join(user, '.codex'), 'sessions'),
    }
  }
  clear() {
    this.projects.clear()
    clearTimeout(this.expiry)
  }
  async scan(data, now = Date.now()) {
    this.clear()
    const projects = new Map()
    const budget = { dirs: 5000, bytes: 96 * 1024 * 1024, limited: false }
    const files = []
    for (const [provider, dir] of Object.entries(this.roots)) {
      const paths = []
      await collect(dir, provider === 'claude' ? 1 : 3, paths, budget)
      files.push(...paths.map((f) => ({ ...f, provider })))
    }
    const excluded = new Set([this.user, path.join(this.user, 'Downloads'), ...(data.workspaces ?? []).filter((w) => w.folder).map((w) => expand(w.folder))])
    for (const f of files.sort((a,b) => b.at - a.at)) {
      if (budget.bytes <= 0) { budget.limited = true; break }
      const { cwd, messages } = parseConversation(await excerpt(f, budget).catch(() => ''), f.provider)
      if (!messages.length || typeof cwd !== 'string' || !path.isAbsolute(cwd)) continue
      const folder = await fs.realpath(cwd).catch(() => '')
      if (!folder || excluded.has(folder) || folder === this.home || folder.startsWith(this.home + path.sep) || folder.startsWith(path.join(this.user, 'Downloads') + path.sep)) continue
      if (!projects.has(folder)) {
        if (!(await fs.stat(folder).catch(() => null))?.isDirectory()) continue
        projects.set(folder, { folder, name: path.basename(folder), at: f.at, threads: [], git: !!(await fs.stat(path.join(folder, '.git')).catch(() => null)) })
      }
      const p = projects.get(folder)
      if (p.threads.length < 20) p.threads.push({ provider: f.provider, at: f.at, messages })
      else budget.limited = true
    }
    this.projects = projects
    this.expiry = setTimeout(() => this.clear(), 30 * 60000)
    this.expiry.unref()
    return {
      limited: budget.limited,
      projects: [...projects.values()].map(({ threads, ...p }) => ({
        ...p, count: threads.length, selected: p.git && threads.filter((t) => now - t.at <= 30 * DAY).length >= 3,
      })),
    }
  }
  async create(cfg,arg) {
    const ids = await createProjects(cfg,arg,this.projects)
    this.clear()
    return ids
  }
  async read(id) {
    try { return JSON.parse(await fs.readFile(path.join(dirOf(this.home, id), 'imported.json'), 'utf8')) }
    catch { return [] }
  }
}
