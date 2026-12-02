// Skills, per agent. A skill is a folder with a SKILL.md in it: instructions for one kind of work, read when a task
// calls for it, with whatever scripts and references it brings (https://agentskills.io). Claude Code and Codex each
// give every session the skills in their own folder. CLIque adds a list of its own to each agent (config.json
// "skills": ["coupon-rules", ...]), so an agent gets the skills for its job and nobody else carries them.
//
// Where a skill of that name is looked for, in this order:
//   ~/.clique/skills    the ones you added in CLIque (Add skill…), or that came with an agent pack
//   ~/.claude/skills    Claude Code's own
//   ~/.codex/skills     Codex's own
//   ~/.pi/agent/skills  pi's own
//   ~/.config/opencode/skills   opencode's own (it reads Claude Code's folder and the shared one too)
//   ~/.agents/skills    the shared folder Codex, pi, opencode and others read
// So a skill you wrote for one CLI can be given to an agent on another.
//
// How an agent gets its skills depends on its CLI (see give):
//   - one from its CLI's own folder it has already, like every agent on that CLI: nothing to do
//   - Claude Code takes the rest as a plugin made for this agent alone (--plugin-dir), a folder of links to them in
//     ~/.clique/run/skills. They show up there as clique:<name>, and work like any skill of its own.
//   - Codex has no such switch, so the rest are listed in its instructions the way Codex lists its own: a name, what
//     it's for, and the file to read when a task matches.
//   - pi takes each as one more skill (--skill <folder>).
// No Electron in here.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HOME } from './home.js'
import { ownHome } from './accounts.js'

export const LIBRARY = path.join(HOME, 'skills')
export const GIVEN = path.join(HOME, 'run', 'skills') // the plugin made for each Claude Code agent
export const SKILL_FILE = 'SKILL.md'
export const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/
export const DESCRIPTION_MAX = 600 // of a skill's description, in the sheet and in an agent's instructions
// What of a skill an agent pack carries, at most (a skill is instructions and a few scripts, not a dataset).
export const PACK_FILE_MAX = 1024 * 1024
export const PACK_SKILL_MAX = 4 * 1024 * 1024
export const PACK_FILES_MAX = 300
const LEFT_OUT = new Set(['.git', 'node_modules', '.DS_Store', '__pycache__', '.venv'])

// Whose folder each source is: an agent on that CLI has those skills without CLIque's help.
export const SOURCES = [
  { id: 'clique', label: 'CLIque', owns: [] },
  { id: 'claude', label: 'Claude Code', owns: ['claude'] },
  { id: 'codex', label: 'Codex', owns: ['codex'] },
  { id: 'pi', label: 'Pi', owns: ['pi'] },
  { id: 'opencode', label: 'opencode', owns: ['opencode'] },
  { id: 'agents', label: 'Shared (~/.agents)', owns: ['codex', 'pi', 'opencode'] },
]
// opencode reads Claude Code's skill folder too, as well as its own and the shared one.
SOURCES.find((s) => s.id === 'claude').owns.push('opencode')

// Where each source is on this computer.
export function sourceDirs({ env = process.env, home = os.homedir(), library = LIBRARY } = {}) {
  return {
    clique: library,
    claude: path.join(ownHome('claude', env), 'skills'),
    codex: path.join(ownHome('codex', env), 'skills'),
    pi: path.join(env.PI_CODING_AGENT_DIR ? String(env.PI_CODING_AGENT_DIR).replace(/^~(?=[\\/]|$)/, home) : path.join(home, '.pi', 'agent'), 'skills'),
    opencode: path.join(env.XDG_CONFIG_HOME ? String(env.XDG_CONFIG_HOME) : path.join(home, '.config'), 'opencode', 'skills'),
    agents: path.join(home, '.agents', 'skills'),
  }
}

// What a SKILL.md says of itself at its top: the lines between its two "---". Enough of YAML for what skills write
// there: `key: value`, a quoted value, a folded or literal block (`>`, `|`), and a plain value that runs on over
// indented lines. -> { name, description, ... } (strings only; what it can't read is left out)
export function frontmatter(text) {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text ?? ''))
  if (!m) return {}
  const out = {}
  const lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[i])
    if (!kv) continue
    let value = kv[2].trim()
    // what follows on deeper lines belongs to it: a block's text, or a plain value running on
    const more = []
    while (i + 1 < lines.length && (/^[ \t]+\S/.test(lines[i + 1]) || (more.length && !lines[i + 1].trim() && /^[ \t]+\S/.test(lines[i + 2] ?? '')))) more.push(lines[++i].trim())
    if (!value && more.length) continue // a map or a list of its own (metadata, allowed-tools): not a value to show
    if (/^[>|][+-]?$/.test(value)) value = value[0] === '|' ? more.join('\n') : more.join(' ')
    else if (more.length && !/^["'[{]/.test(value)) value = [value, ...more].filter(Boolean).join(' ')
    const quoted = /^"((?:[^"\\]|\\.)*)"$/.exec(value) ?? /^'((?:[^']|'')*)'$/.exec(value)
    if (quoted) value = value[0] === '"' ? quoted[1].replace(/\\(["\\nt])/g, (_, c) => ({ n: '\n', t: '\t' })[c] ?? c) : quoted[1].replace(/''/g, "'")
    else value = value.replace(/\s+#.*$/, '') // a comment after a plain value
    if (value && !/^[[{]/.test(value)) out[kv[1]] = value.replace(/\s+/g, ' ').trim() // (one line: what a list shows)
  }
  return out
}

// The skill in a folder: its name is the folder's (what every CLI calls it by), its description what its SKILL.md
// says. -> { name, description, dir, file } or null when the folder is no skill.
export function readSkill(dir) {
  const file = path.join(dir, SKILL_FILE)
  let head
  try {
    if (!fs.statSync(file).isFile()) return null
    const fd = fs.openSync(file, 'r')
    try {
      const buf = Buffer.alloc(8192)
      head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0))
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
  const name = path.basename(dir)
  if (!NAME.test(name)) return null
  const said = frontmatter(head)
  const description = String(said.description ?? '').slice(0, DESCRIPTION_MAX)
  return { name, description, dir, file }
}

// Every skill on this computer, each once (the first source that has it is the one read), by name.
// -> [{ name, description, dir, file, from, also }] where from is a source's id, and also the other sources that
//    have a skill of that name (a skill linked into both Claude Code's folder and Codex's)
export function listSkills(opts = {}) {
  const dirs = sourceDirs(opts)
  const seen = new Map()
  for (const { id } of SOURCES) {
    let entries = []
    try {
      entries = fs.readdirSync(dirs[id])
    } catch {}
    for (const entry of entries.sort()) {
      if (entry.startsWith('.')) continue
      const skill = readSkill(path.join(dirs[id], entry))
      if (!skill) continue
      if (seen.has(entry)) seen.get(entry).also.push(id)
      else seen.set(entry, { ...skill, from: id, also: [] })
    }
  }
  return [...seen.values()].sort((x, y) => x.name.localeCompare(y.name))
}

// Does a CLI give every one of its agents this skill by itself? (It's in a folder that CLI reads.)
export const comesWith = (skill, cli) => [skill.from, ...(skill.also ?? [])].some((id) => SOURCES.find((s) => s.id === id)?.owns.includes(cli))

// An agent's skills, as its CLI gets them. names: the agent's list; cli: 'claude' or 'codex'.
// -> { give: the skills CLIque has to hand it, has: the ones its CLI gives every agent anyway, missing: names that
//      are no skill on this computer }
export function resolveSkills(names, cli, opts = {}) {
  const all = new Map((opts.all ?? listSkills(opts)).map((s) => [s.name, s]))
  const out = { give: [], has: [], missing: [] }
  for (const name of [...new Set(names ?? [])]) {
    const skill = all.get(name)
    if (!skill) out.missing.push(name)
    else if (comesWith(skill, cli)) out.has.push(skill)
    else out.give.push(skill)
  }
  return out
}

// The plugin Claude Code loads for one agent (--plugin-dir): a folder of links to its skills, made anew at each launch.
// key: what names this agent's folder (its workspace and name). -> the folder, or null when it has no skills to give.
export function pluginFor(key, skills, { root = GIVEN, platform = process.platform } = {}) {
  const dir = path.join(root, String(key).replace(/[^\w.@-]+/g, '_'))
  fs.rmSync(dir, { recursive: true, force: true })
  if (!skills.length) return null
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'skills'))
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), `${JSON.stringify({ name: 'clique', description: "The skills CLIque gave this agent (its sheet's Skills tab)", version: '1.0.0' }, null, 2)}\n`)
  for (const skill of skills) {
    const real = fs.realpathSync(skill.dir)
    const link = path.join(dir, 'skills', skill.name)
    try {
      fs.symlinkSync(real, link, platform === 'win32' ? 'junction' : 'dir') // (a junction needs no rights of its own on Windows)
    } catch {
      fs.cpSync(real, link, { recursive: true }) // no links here: a copy, made again at the next launch
    }
  }
  return dir
}

// What an agent's instructions say of the skills its CLI has no way to be handed: the way Codex lists its own.
export function skillsIndex(skills) {
  if (!skills.length) return ''
  const line = (s) => `- ${s.name}: ${s.description || 'see its SKILL.md'} (file: ${s.file})`
  return `Your skills, on top of the ones listed for everyone. Each is a folder of instructions for one kind of work. When a task matches one, read its SKILL.md before you start and follow it; open the other files in its folder only when it points to them:\n${skills.map(line).join('\n')}`
}

// ---- the library: the skills you added in CLIque ---------------------------------------------------------------

// A folder with a SKILL.md, copied into CLIque's own (or the folder a SKILL.md you picked is in). It keeps its folder's
// name; one of that name that's there already is replaced, which is how a skill is updated. -> its name
export function addSkill(from, { library = LIBRARY } = {}) {
  let dir = path.resolve(String(from ?? ''))
  try {
    if (fs.statSync(dir).isFile() && path.basename(dir) === SKILL_FILE) dir = path.dirname(dir)
  } catch {
    throw new Error('that folder is not there')
  }
  if (!fs.existsSync(path.join(dir, SKILL_FILE))) throw new Error(`that folder has no ${SKILL_FILE}: a skill is a folder with one in it`)
  const name = path.basename(dir).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '')
  if (!NAME.test(name)) throw new Error('its folder needs a plain name: letters, digits and dashes')
  const to = path.join(library, name)
  if (path.resolve(fs.realpathSync(dir)) === path.resolve(fs.existsSync(to) ? fs.realpathSync(to) : to)) return name // (already CLIque's own)
  fs.mkdirSync(library, { recursive: true })
  const tmp = `${to}.${process.pid}.tmp`
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.cpSync(dir, tmp, { recursive: true, dereference: true, filter: (src) => !LEFT_OUT.has(path.basename(src)) })
  fs.rmSync(to, { recursive: true, force: true })
  fs.renameSync(tmp, to)
  return name
}

// One of CLIque's own goes (never a CLI's: those are yours to keep where they are).
export function removeSkill(name, { library = LIBRARY } = {}) {
  if (!NAME.test(String(name))) throw new Error('no such skill')
  const dir = path.join(library, name)
  if (!fs.existsSync(path.join(dir, SKILL_FILE))) throw new Error(`"${name}" isn't one of the skills added in CLIque`)
  fs.rmSync(dir, { recursive: true, force: true })
}

// ---- agent packs: a skill travels with the agent that has it ---------------------------------------------------

// A skill's files, for a pack: { name, files: [{ path, data (base64), exec? }] }. A file too big, or past what a skill
// may carry, is left out and counted (skipped).
export function packSkill(skill) {
  const files = []
  let size = 0
  let skipped = 0
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      if (LEFT_OUT.has(entry.name)) continue
      const file = path.join(dir, entry.name)
      const at = rel ? `${rel}/${entry.name}` : entry.name
      let st
      try {
        st = fs.statSync(file) // (a link is taken as what it points at)
      } catch {
        continue
      }
      if (st.isDirectory()) walk(file, at)
      else if (st.isFile()) {
        if (st.size > PACK_FILE_MAX || size + st.size > PACK_SKILL_MAX || files.length >= PACK_FILES_MAX) {
          skipped++
          continue
        }
        size += st.size
        files.push({ path: at, data: fs.readFileSync(file).toString('base64'), ...(st.mode & 0o111 && { exec: true }) })
      }
    }
  }
  walk(fs.realpathSync(skill.dir), '')
  return { name: skill.name, ...(skill.description && { description: skill.description }), files, ...(skipped && { skipped }) }
}

// A skill from a pack, written into CLIque's own, unless this computer has one of that name already (yours is never
// replaced by a pack's). Its paths are taken as written inside its own folder and nowhere else. -> was it written?
export function unpackSkill(packed, { library = LIBRARY, have = () => false } = {}) {
  const name = String(packed?.name ?? '')
  if (!NAME.test(name) || !Array.isArray(packed.files)) throw new Error("that pack has a skill CLIque can't read")
  if (have(name)) return false
  if (!packed.files.some((f) => f?.path === SKILL_FILE)) throw new Error(`the skill "${name}" in that pack has no ${SKILL_FILE}`)
  const to = path.join(library, name)
  const tmp = `${to}.${process.pid}.tmp`
  fs.rmSync(tmp, { recursive: true, force: true })
  let size = 0
  for (const f of packed.files.slice(0, PACK_FILES_MAX)) {
    const parts = String(f?.path ?? '').split('/')
    if (!parts.length || parts.some((p) => !p || p === '.' || p === '..' || /[\\:\0]/.test(p))) continue
    const data = Buffer.from(String(f.data ?? ''), 'base64')
    size += data.length
    if (data.length > PACK_FILE_MAX || size > PACK_SKILL_MAX) continue
    const file = path.join(tmp, ...parts)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data, { mode: f.exec ? 0o755 : 0o644 })
  }
  fs.mkdirSync(library, { recursive: true })
  fs.rmSync(to, { recursive: true, force: true })
  fs.renameSync(tmp, to)
  return true
}
