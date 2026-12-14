import path from 'node:path'
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { HOME } from './home.js'
import { expand } from './sessions.js'
import { sourceDirs, listSkills, comesWith, readSkill, removeSkill, NAME, SOURCES } from './skills.js'
import { tree, overviewFiles, describe, edits, verify, differences, replace, revision } from './skill-files.js'

const idOf = (dir) => createHash('sha256').update(dir).digest('hex').slice(0, 20)
const inside = (root, dir) => dir === root || dir.startsWith(root + path.sep)
const label = (id) => SOURCES.find((s) => s.id === id)?.label
const special = (s) => ['project', 'plugins'].includes(s.from) || !!s.grant

function linkedFolder(dir) {
  try { return fs.lstatSync(dir).isSymbolicLink() ? fs.realpathSync(dir) : undefined }
  catch { return undefined }
}

function children(dir) {
  try { return fs.readdirSync(dir).filter((f) => NAME.test(f)).map((f) => readSkill(path.join(dir, f))).filter(Boolean) }
  catch { return [] }
}

export class SkillPage {
  constructor(hub, opts = {}) {
    this.hub = hub
    this.opts = opts
    this.dirs = sourceDirs(opts)
    this.catalog = new Map()
    this.drafts = new Map()
  }

  scan() {
    const h = this.hub
    const agents = [...h.agents.values()].filter((a) => !a.cloneOf).map((a) => ({
      name: a.name, cli: h.providerOf(a)?.cli ?? 'claude', cwd: path.resolve(expand(a.cwd || h.space.folder)), system: a.system,
    }))
    const projects = [...new Set([h.space.folder, ...agents.filter((a) => !a.system).map((a) => a.cwd)].filter(Boolean).map((p) => path.resolve(expand(p))))]
    this.projects = projects
    const all = []
    for (const root of projects) for (const source of ['claude', 'agents']) {
      for (const skill of children(path.join(root, '.' + source, 'skills'))) {
        all.push({ ...skill, from: 'project', source, root, label: 'This project' })
      }
    }
    const global = listSkills(this.opts)
    for (const { id } of SOURCES) for (const s of global) if (s.from === id) {
      all.push({ ...s, label: id === 'clique' ? 'Added in CLIque' : label(id) })
    }
    let plugins
    try { plugins = JSON.parse(fs.readFileSync(path.join(this.dirs.claude, '..', 'plugins', 'installed_plugins.json'), 'utf8')).plugins } catch {}
    for (const [key, installs] of Object.entries(plugins ?? {})) {
      if (!Array.isArray(installs)) continue
      for (const p of installs) {
        if (!p?.installPath || p.projectPath && !projects.some((d) => inside(p.projectPath, d))) continue
        for (const s of children(path.join(p.installPath, 'skills'))) {
          all.push({ ...s, name: key.split('@')[0] + ':' + s.name, from: 'plugins', root: p.projectPath, label: 'Plugins' })
        }
      }
    }
    const missing = new Map()
    for (const a of h.agents.values()) {
      for (const name of a.skills ?? []) if (!global.some((s) => s.name === name)) missing.set(name, { name })
      for (const x of a.skillFolders ?? []) if (x.workspace === h.ws && !all.some((s) => s.dir === x.dir)) missing.set(x.dir, { name: x.name, grant: x.dir })
    }
    for (const s of missing.values()) all.push({ ...s, from: 'missing', label: 'Missing' })
    this.catalog.clear()
    for (const s of all) {
      s.id = idOf(s.dir || s.grant || s.name)
      s.auto = []
      s.given = []
      if (s.file) {
        s.changed = fs.statSync(s.file, { throwIfNoEntry: false })?.mtimeMs
        s.linked = linkedFolder(s.dir)
      }
      for (const { name, cli, cwd } of agents) {
        const a = h.agents.get(name)
        const owns = s.from === 'plugins' ? cli === 'claude' : comesWith(s.source ? { from: s.source } : s, cli)
        if (owns && (!s.root || inside(s.root, cwd))) s.auto.push(name)
        else if (special(s) ? a.skillFolders?.some((x) => x.workspace === h.ws && x.dir === (s.dir || s.grant)) : a.skills?.includes(s.name)) s.given.push(name)
      }
      this.catalog.set(s.id, s)
    }
    return { agents, projects, skills: [...this.catalog.values()], drafts: [...this.drafts.keys()] }
  }

  get(id) {
    const s = this.catalog.get(id)
    if (!s) throw new Error('Open this skill again.')
    return s
  }

  // Only resolve the installed folder for preview or an explicit external open.
  // Never use the resolved path for imports, agent copies or writes.
  installedDir(id) {
    const s = this.get(id)
    if (!s.dir) throw new Error('This folder is missing.')
    if (s.linked !== linkedFolder(s.dir)) {
      if (s.linked && !fs.existsSync(s.dir)) throw new Error("This file's link points to something that no longer exists.")
      throw new Error('The linked folder changed. Refresh skills.')
    }
    return s.linked || s.dir
  }

  openFile(id) {
    const file = path.join(this.installedDir(id), 'SKILL.md')
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('SKILL.md is missing or is not a regular file.')
    return file
  }

  assign(changes) {
    const h = this.hub
    const pending = new Map()
    for (const { id, agent, on } of changes) {
      const a = h.agents.get(agent)
      const s = this.get(id)
      if (!a || a.cloneOf || s.auto.includes(agent) || !s.dir && on) throw new Error('This assignment is no longer available.')
      const p = pending.get(agent) ?? { names: new Set(a.skills), dirs: [...(a.skillFolders ?? [])] }
      if (special(s)) {
        p.dirs = p.dirs.filter((x) => x.workspace !== h.ws || x.dir !== (s.dir || s.grant))
        if (on) p.dirs.push({ workspace: h.ws, name: s.name, dir: s.dir })
      } else if (on) p.names.add(s.name)
      else p.names.delete(s.name)
      pending.set(agent, p)
    }
    for (const [agent, { names, dirs }] of pending) {
      h.space.set(agent, 'skills', names.size ? [...names] : undefined)
      h.space.set(agent, 'skillFolders', dirs.length ? dirs : undefined)
    }
    if (pending.size) h.saveConfig()
  }

  restart(s, alreadyRestarting = new Set()) {
    for (const name of [...s.given, ...s.auto]) {
      if (alreadyRestarting.has(name)) continue
      const a = this.hub.agents.get(name)
      if (a && this.hub.runner.running(name)) this.hub.relaunchWhenFree(a)
    }
  }

  preview({ dir, project, move }) {
    const name = path.basename(dir)
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new Error('This folder has no SKILL.md')
    if (!NAME.test(name)) throw new Error('Use a lowercase folder name with letters, numbers, dots, underscores or hyphens.')
    if (project && !this.projects.includes(project)) throw new Error('Choose a folder in this workspace.')
    const dest = path.join(project ? path.join(project, '.claude', 'skills') : this.dirs.clique, name)
    if (move && (!project || this.get(move).from !== 'clique' || this.get(move).dir !== dir)) throw new Error('Only CLIque skills can be moved to the project.')
    if (inside(dir, dest) || inside(dest, dir)) throw new Error('Choose a different destination.')
    const files = tree(dir)
    const old = fs.existsSync(dest) ? tree(dest) : null
    const data = describe(files)
    const token = randomUUID()
    this.adding = { token, dest, dir, move, name, version: data.version, previous: old && revision(old) }
    return { ...data, name, token, description: readSkill(dir).description, diff: old && differences(old, files) }
  }

  add({ token, agents = [] }) {
    const p = this.adding
    if (!p || p.token !== token) throw new Error('Review this folder again before adding it.')
    const files = tree(p.dir)
    if (revision(files) !== p.version) throw new Error('The folder changed. Read it again before adding it.')
    verify(files, p.name)
    const old = p.move && this.get(p.move)
    if (old) agents = [...new Set([...agents, ...old.given])]
    replace(p.dest, files, p.previous)
    this.adding = null
    if (old) removeSkill(old.name, this.opts)
    this.scan()
    const s = this.get(idOf(p.dest))
    const changes = agents.filter((n) => !s.auto.includes(n) && !s.given.includes(n)).map((agent) => ({ agent, id: s.id, on: true }))
    // Moving an assignment from a global name to a project path is one
    // config write, including for agents that now get it automatically.
    if (old) {
      this.catalog.set(old.id, old)
      for (const agent of old.given) changes.unshift({ agent, id: old.id, on: false })
    }
    try { this.assign(changes) }
    finally { if (old) this.catalog.delete(old.id) }
    if (p.previous || s.from === 'project') this.restart(s, new Set(changes.map((c) => c.agent)))
    return s.id
  }

  ask(s, { agent, prompt }) {
    let d = this.drafts.get(s.id)
    if (!prompt?.trim()) throw new Error('Describe the change you want.')
    const a = this.hub.agents.get(d?.agent ?? agent)
    if (!a || a.off || a.cloneOf) throw new Error('Choose an available agent.')
    if (!d) {
      const dir = path.join(this.opts.run ?? path.join(HOME, 'run'), 'skill-edits', randomUUID())
      const files = tree(s.dir)
      replace(dir, files, null)
      d = { agent, dir, version: revision(files) }
      this.drafts.set(s.id, d)
    }
    if (d.msg && this.hub.busyWith(d.msg)) throw new Error('The agent is still editing.')
    const text = `Edit the copy of ${s.name} in ${d.dir}. Edit only the files in that folder. Don’t touch the live skill. Keep name: ${path.basename(s.dir)} in SKILL.md.\n\n${prompt.trim()}`
    try {
      const last = this.hub.feed.at(-1)
      this.hub.send({ from: 'you', to: d.agent, text, mentions: false, re: d.msg?.id })
      const msg = this.hub.feed.findLast((m) => m.kind === 'msg' && m.from === 'you' && m.text === text)
      if (!msg || msg === last) throw new Error('Couldn’t send the request.')
      d.msg = msg
    } catch (error) {
      if (!d.msg) {
        this.drafts.delete(s.id)
        fs.rmSync(d.dir, { recursive: true, force: true })
      }
      throw error
    }
    return { agent: d.agent, working: true }
  }

  proposal(s, d) {
    if (!d) return null
    const { agent, msg } = d
    if (msg && this.hub.busyWith(msg)) return { agent, working: true }
    const live = tree(s.dir)
    const files = tree(d.dir)
    const diff = differences(live, files)
    const reply = this.hub.feed.findLast((m) => m.kind === 'reply' && (m.re === msg?.id || m.also?.includes(msg?.id)))
    const error = revision(live) !== d.version ? 'The live skill changed. Discard the copy and start again.'
      : !diff.length || !reply ? reply?.text?.trim().split('\n').at(-1) || 'No changes were returned.' : ''
    return { ...describe(files), agent, diff, error }
  }

  action(op, arg = {}) {
    if (op === 'scan') return this.scan()
    if (op === 'assign') return this.assign(arg.changes)
    if (op === 'preview') return this.preview(arg)
    if (op === 'add') return this.add(arg)
    const s = this.get(arg.id)
    const d = this.drafts.get(s.id)
    if (op === 'detail') return overviewFiles(this.installedDir(s.id))
    if (s.from === 'plugins' || !s.dir) throw new Error('Duplicate to CLIque to change it.')
    if (op === 'ask') return this.ask(s, arg)
    if (op === 'proposal') return this.proposal(s, d)
    if (op === 'stop' && d?.msg) {
      const a = this.hub.agents.get(d.msg.to)
      if (a?.current === d.msg.id) this.hub.interrupt(a.name)
      else if (a?.inbox.includes(d.msg)) {
        a.inbox.splice(a.inbox.indexOf(d.msg), 1)
        d.msg.queued = false
        this.hub.changed()
      } else if (this.hub.busyWith(d.msg)) throw new Error('The agent is finishing the turn.')
      return
    }
    if (d?.msg && this.hub.busyWith(d.msg)) throw new Error('Stop the agent before changing the skill.')
    if (d && op === 'save' && !arg.proposal) throw new Error('Review or discard the waiting suggestion before saving.')
    if (op === 'discard' || op === 'apply' || op === 'save') {
      if (op !== 'discard') {
        const live = tree(s.dir)
        const copy = op === 'apply' || arg.proposal ? d && tree(d.dir) : null
        if ((op === 'apply' || arg.proposal) && (!copy || revision(copy) !== (arg.proposal || arg.version) || d.version !== revision(live))) throw new Error('Review the changes again before applying.')
        const proposed = op === 'apply' ? copy : edits(copy ?? live, arg.changes)
        const meta = verify(proposed, path.basename(s.dir))
        replace(s.dir, proposed, op === 'apply' ? d.version : arg.version)
        if (meta.description !== s.description) this.restart(s)
      }
      if (d) fs.rmSync(d.dir, { recursive: true, force: true })
      this.drafts.delete(s.id)
      return
    }
    if (op === 'remove' && s.from === 'clique') {
      removeSkill(s.name, this.opts)
      return
    }
    throw new Error('This skill can’t be changed here.')
  }
}
