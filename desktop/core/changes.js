// What a task changed, kept so its review can show it line by line (the hub calls these: core/hub.js lease, onHook,
// setStatus and ticket). Each file is kept twice: as it stood before the task touched it (its "before"), and as it
// stood when a turn on the task ended (its "after"). The review's diff is one against the other (core/diff.js).
//
// Two things say which files a task touched:
// - An agent's file tools, which ask CLIque before they write (Hub.lease): the file is copied as it stands right then.
//   That's exact, wherever the file is.
// - Git, for what an agent changes from the shell (a heredoc, sed -i, a formatter, a generator), which no file tool
//   announces. When a task's first turn begins, CLIque writes down where the folder's working tree stands: its commit,
//   and a copy of every file that already differs from it (changed or untracked, never an ignored one). When a turn
//   ends it asks git which files differ from that commit now, and whatever isn't as it stood at the start is the
//   task's. Only git's read commands run, without its optional locks, so nothing in the repository is touched. A
//   working tree an agent moves into along the way (a worktree it made for the task) is taken up the same way, from
//   the moment it's first seen; one that's gone by the end of the turn still shows what was committed in it.
//
// So the diff is what the task did to each file, whatever git's history says of it: uncommitted, committed, on another
// branch. In a folder that's no repository, only what the file tools wrote is known.
//
// A workspace keeps them in changes/<task>/: index.json, and each copy under the hash of what's in it. They go with
// the task (removed, or past the board's last 200 done). No Electron in here.
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { diffLines } from './diff.js'
import { replaceFile } from './keep.js'

export const FILE_MAX = 512 * 1024 // a bigger file is named, with its size, not shown
export const TASK_MAX = 16 * 1024 * 1024 // copies kept for one task: past it, more files are named, not shown
export const FILES_MAX = 60 // files kept for one task (the review lists as many: core/tasktime.js FILE_CAP)
export const DIRTY_MAX = 500 // files that already differ from the commit when a task starts, copied then
export const SHOWN_MAX = 2000 // lines of one file's diff sent to the page
export const SHOWN_ALL = 20000 // ...and of all of a task's files together (it may cross CLIque Link to get there)
const GIT_TIME = 20000

const hashOf = (buf) => crypto.createHash('sha1').update(buf).digest('hex')
const binary = (buf) => buf.subarray(0, 8000).includes(0)
const seen = (buf) => (binary(buf) ? { skip: 'binary', size: buf.length } : { buf })

// A file as it stands: { gone } when it isn't there, { skip, size } when it's no text or too big to keep, else { buf }.
function look(file) {
  let size
  try {
    const st = fs.statSync(file)
    if (!st.isFile()) return { gone: true }
    size = st.size
  } catch {
    return { gone: true }
  }
  if (size > FILE_MAX) return { skip: 'big', size }
  try {
    return seen(fs.readFileSync(file))
  } catch {
    return { gone: true }
  }
}

// One of git's read commands. -> { ok, out (a Buffer), big (it printed more than `max`) }. Never throws: no git, no
// repository or a command that fails is { ok: false }. GIT_OPTIONAL_LOCKS=0: `git status` doesn't take the index's lock
// to save what it refreshed, so it can't get in the way of the agent's own git commands.
function git(cwd, args, { max = 16 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    try {
      execFile('git', args, { cwd, encoding: 'buffer', timeout: GIT_TIME, maxBuffer: max, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }, (err, out) =>
        resolve({ ok: !err, out: out ?? Buffer.alloc(0), big: err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }),
      )
    } catch {
      resolve({ ok: false, out: Buffer.alloc(0), big: false }) // (no such folder, or nothing called git)
    }
  })
}
const text = (r) => (r.ok ? r.out.toString('utf8').trim() : '')
const names = (r) => (r.ok ? r.out.toString('utf8').split('\0').filter(Boolean) : [])
// A path inside a working tree as git writes it (forward slashes), and back.
const relOf = (top, file) => path.relative(top, file).split(path.sep).join('/')
const absOf = (top, rel) => path.join(top, ...rel.split('/'))
const under = (top, file) => {
  const rel = path.relative(top, file)
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export class Changes {
  constructor(dir) {
    this.dir = dir
    this.tops = new Map() // a folder -> { at, top: Promise of its working tree's top folder (null: no repository) }
    this.taskTops = new Map() // task -> top lookups, including those still in flight when the report arrives
    this.rooting = new Map() // "task\0top" -> the Promise of that working tree being taken up for the task
  }

  at(id, ...parts) {
    return path.join(this.dir, String(id), ...parts)
  }

  // files: each file the task touched, by its absolute path -> { name, before, after, live, found }.
  // roots: each working tree it works in, by its top folder -> { head, common, last, at, loose }.
  // dirty: the files that already differed from a root's commit when the task got there -> as they stood then.
  index(id) {
    try {
      const index = JSON.parse(fs.readFileSync(this.at(id, 'index.json'), 'utf8'))
      return index && typeof index.files === 'object' ? index : { files: {} }
    } catch {
      return { files: {} }
    }
  }

  save(id, index) {
    fs.mkdirSync(this.at(id), { recursive: true })
    replaceFile(this.at(id, 'index.json'), JSON.stringify(index))
  }

  // A file's state, written down: null (it isn't there), { skip, size }, or { hash } with its copy kept beside the index.
  // `room`: how many bytes of copies this task may still keep.
  keep(id, state, room) {
    if (state.gone) return null
    if (state.skip) return { skip: state.skip, size: state.size }
    const hash = hashOf(state.buf)
    const blob = this.at(id, hash)
    if (!fs.existsSync(blob)) {
      if (state.buf.length > room) return { skip: 'full', size: state.buf.length }
      fs.mkdirSync(this.at(id), { recursive: true })
      fs.writeFileSync(blob, state.buf)
    }
    return { hash }
  }

  used(id) {
    let n = 0
    try {
      for (const f of fs.readdirSync(this.at(id))) if (f !== 'index.json') n += fs.statSync(this.at(id, f)).size
    } catch {}
    return n
  }

  // An agent is about to write `file` (an absolute path) for task `id`: as it stands now is the task's "before", unless
  // the task has one for it already (its first touch counts, through every round of Send back). Either way the file is
  // being written again, so until the turn ends its diff is against how it stands right then. `name`: the file as the
  // review lists it. -> whether its "before" was kept now
  before(id, file, name = file) {
    try {
      const index = this.index(id)
      const f = index.files[file]
      if (f) {
        if (!f.live || f.found) (Object.assign(f, { live: true }), delete f.found, delete f.fixed, this.save(id, index))
        return false
      }
      if (Object.keys(index.files).length >= FILES_MAX) return false
      // (one that already differed from its commit when the task started was copied then: that's how it stood before)
      const stood = index.dirty && file in index.dirty ? index.dirty[file] : this.keep(id, look(file), TASK_MAX - this.used(id))
      index.files[file] = { name, before: stood, live: true, at: Date.now() }
      this.save(id, index)
      return true
    } catch {
      return false // a full disk, a folder that can't be written: the review says there's nothing kept for it
    }
  }

  // ---- git: what was changed from the shell ----------------------------------------------------------------------

  // The top folder of the working tree a folder is in, or null when it's in no repository (asked once a folder; a
  // folder that wasn't in one is asked again after a minute: it may have become a worktree since).
  top(dir) {
    const had = this.tops.get(dir)
    if (had && (had.found || Date.now() - had.at < 60000)) return had.top
    const entry = { at: Date.now(), found: false }
    entry.top = (fs.existsSync(dir) ? git(dir, ['rev-parse', '--show-toplevel']) : Promise.resolve({ ok: false })).then((r) => {
      const top = r.ok ? text(r) : ''
      entry.found = Boolean(top)
      return top ? path.resolve(top) : null
    })
    this.tops.set(dir, entry)
    return entry.top
  }

  // watchTree always watches the configured folder, even when every step ran elsewhere. Prefer the
  // other trees, including ones recorded before a restart. An empty worktree must not pull in the default.
  async reviewTrees(id, cwd) {
    const [home, seen] = await Promise.all([this.top(cwd), Promise.all(this.taskTops.get(id) ?? [])])
    const trees = new Set([...Object.keys(this.index(id).roots ?? {}), ...seen])
    trees.delete(null)
    trees.delete(home)
    return trees.size ? [...trees] : home ? [home] : []
  }

  // Task `id` works in `dir`: the working tree it's in is one of the task's from now, as it stands at this moment (its
  // commit, and a copy of every file that already differs from it). Asked again for a tree the task has, it's nothing.
  // -> the tree's top folder, or null when `dir` is in no repository
  async root(id, dir) {
    const lookup = this.top(dir)
    if (!this.taskTops.has(id)) this.taskTops.set(id, new Set())
    this.taskTops.get(id).add(lookup)
    const top = await lookup
    if (!top) return null
    const key = `${id}\0${top}`
    if (!this.rooting.has(key)) this.rooting.set(key, this.takeUp(id, top).catch(() => {}))
    await this.rooting.get(key)
    return top
  }

  async takeUp(id, top) {
    if (this.index(id).roots?.[top]) return
    const [head, common, status] = await Promise.all([
      git(top, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']),
      git(top, ['rev-parse', '--git-common-dir']),
      git(top, ['status', '--porcelain=v1', '-z', '-uall', '--no-renames']),
    ])
    if (!status.ok) return
    // "XY path" each: changed, staged, deleted or untracked (never ignored)
    const all = names(status).map((line) => line.slice(3)).filter(Boolean)
    const index = this.index(id) // (read again: an edit may have been kept while git answered)
    if (index.roots?.[top]) return
    const dirty = (index.dirty ??= {})
    for (const rel of all.slice(0, DIRTY_MAX)) {
      const file = absOf(top, rel)
      if (!(file in dirty) && !index.files[file]) dirty[file] = this.keep(id, look(file), TASK_MAX - this.used(id))
    }
    ;(index.roots ??= {})[top] = { head: text(head) || null, common: common.ok ? path.resolve(top, text(common)) : null, at: Date.now(), ...(all.length > DIRTY_MAX && { loose: true }) }
    this.save(id, index)
  }

  // The files in `dir`'s working tree that git says differ from its commit (changed, staged or untracked) and
  // that were written after `since`, newest first: what a task changed there when none of its turns was seen to be on
  // it (it was done from a conversation that wasn't the task's). A teammate working in the same tree at the same time
  // shows up too, so the review says where the list came from. -> { top, files: absolute paths } or null (no repository)
  async changed(dir, since, max = FILES_MAX) {
    const top = await this.top(dir)
    if (!top) return null
    const status = await git(top, ['status', '--porcelain=v1', '-z', '-uall', '--no-renames'])
    if (!status.ok) return null
    const files = []
    for (const rel of names(status).map((line) => line.slice(3)).filter(Boolean)) {
      const file = absOf(top, rel)
      let at
      try {
        at = fs.statSync(file).mtimeMs
      } catch {
        continue // a missing file has no reliable deletion time
      }
      if (at >= since) files.push({ file, at })
    }
    return { top, files: files.sort((a, b) => b.at - a.at).slice(0, max).map((f) => f.file) }
  }

  // A shell command of the task's just ran in `dir`: the commit its working tree is on, in case the tree is gone by the
  // end of the turn (a worktree removed once its branch was pushed).
  async tip(id, dir) {
    const top = await this.top(dir)
    if (!top || !this.index(id).roots?.[top]) return
    const head = text(await git(top, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']))
    const index = this.index(id)
    const r = index.roots?.[top]
    if (!head || !r || r.last === head) return
    r.last = head
    this.save(id, index)
  }

  // A file in a commit, as look() would find it on disk.
  async blob(cwd, common, spec) {
    const r = await git(cwd, [...(common ? ['--git-dir', common] : []), 'cat-file', 'blob', spec], { max: FILE_MAX + 1 })
    if (r.big) return { skip: 'big', size: FILE_MAX + 1 }
    return r.ok ? seen(r.out) : { gone: true }
  }

  // Is a file, as it stands now, not as it stood? (stood: as keep() wrote it down, or as look() found it.)
  differs(stood, now) {
    const gone = (s) => s === null || s?.gone
    if (gone(stood) || gone(now)) return gone(stood) !== gone(now)
    if (stood.skip || now.skip) return stood.skip !== now.skip || stood.size !== now.size
    const hash = (s) => s.hash ?? hashOf(s.buf) // (written down, or just read)
    return hash(stood) !== hash(now)
  }

  // What the task's working trees say changed that no file tool announced: asked of git, and added to the task's files.
  // name(file): the file as the review lists it. skip(file, since): someone else's file tools wrote it since then, so
  // it's theirs. A turn on the task is ending, or its review wants to see how far it is.
  async find(id, { name = (file) => file, skip = () => false } = {}) {
    const first = this.index(id)
    const cands = []
    const lost = [] // files the task has in a working tree that's gone: { file, left: as its last commit there has it }
    for (const [top, r] of Object.entries(first.roots ?? {})) {
      if (fs.existsSync(top)) {
        const [diff, untracked] = await Promise.all([
          r.head ? git(top, ['diff', '--name-only', '-z', '--no-renames', r.head, '--']) : Promise.resolve({ ok: false }),
          git(top, ['ls-files', '-o', '--exclude-standard', '-z']),
        ])
        if (!untracked.ok) continue
        const tracked = new Set(names(diff))
        const loose = new Set(names(untracked))
        const stood = Object.keys(first.dirty ?? {}).filter((file) => under(top, file)).map((file) => relOf(top, file))
        for (const rel of new Set([...tracked, ...loose, ...stood])) cands.push({ top, r, rel, file: absOf(top, rel), git: tracked.has(rel), untracked: loose.has(rel) && !tracked.has(rel) })
      } else if (r.head && r.last && r.last !== r.head && r.common) {
        // the tree is gone: what was committed in it, from the commit it started on to the last one it was seen on
        const diff = await git(os.homedir(), ['--git-dir', r.common, 'diff', '--name-only', '-z', '--no-renames', r.head, r.last, '--'])
        for (const rel of names(diff)) cands.push({ top, r, rel, file: absOf(top, rel), git: true, lost: true })
      }
      // a file the task already has in a tree that's gone ends as the last commit seen there has it (what was never
      // committed went with the tree); with no commit seen there, as it was last copied
      if (!fs.existsSync(top)) {
        for (const [file, f] of Object.entries(first.files)) {
          if (f.fixed || !under(top, file)) continue
          lost.push({ file, left: r.last && r.common ? await this.blob(os.homedir(), r.common, `${r.last}:${relOf(top, file)}`) : null })
        }
      }
    }
    const fresh = cands.filter((c) => !first.files[c.file] && !skip(c.file, c.r.at))
    for (const c of fresh) {
      const dirty = first.dirty && c.file in first.dirty
      // untracked now, and not written down as untracked then: new, unless the tree had more such files than are kept
      if (!dirty && c.untracked && c.r.loose) c.unknown = true
      // how it stood: as copied when the task got here, or as its commit has it (a file git says differs from that is
      // changed for sure), or not there at all
      c.kept = Boolean(dirty)
      c.sure = c.git && !dirty
      c.stood = dirty ? first.dirty[c.file] : c.untracked || !c.r.head ? { gone: true } : await this.blob(c.lost ? os.homedir() : c.top, c.lost ? c.r.common : null, `${c.r.head}:${c.rel}`)
      if (c.lost) c.left = await this.blob(os.homedir(), c.r.common, `${c.r.last}:${c.rel}`)
    }
    try {
      const index = this.index(id) // (read again: git took a moment)
      for (const { file, left } of lost) {
        const f = index.files[file]
        if (!f || f.fixed) continue
        if (left) f.after = this.keep(id, left, TASK_MAX - this.used(id))
        else if (f.after === undefined) {
          delete index.files[file] // (never seen finished, and nowhere to look now)
          continue
        }
        Object.assign(f, { fixed: true })
        delete f.live
        if (f.found && !this.differs(f.before, left ?? { gone: f.after === null, ...(f.after ?? {}) })) delete index.files[file]
      }
      let n = Object.keys(index.files).length
      let more = 0
      for (const c of fresh) {
        if (index.files[c.file] || c.unknown) continue
        const now = c.lost ? c.left : look(c.file)
        if (!(c.sure && !c.lost) && !this.differs(c.stood, now)) continue
        if (n >= FILES_MAX) {
          more++
          continue
        }
        const room = () => TASK_MAX - this.used(id)
        const before = c.kept ? c.stood : this.keep(id, c.stood, room())
        index.files[c.file] = { name: name(c.file), before, found: true, at: Date.now(), ...(c.lost ? { after: this.keep(id, now, room()), fixed: true } : { live: true }) }
        n++
      }
      if (more) index.more = more
      else delete index.more
      this.save(id, index)
    } catch {}
  }

  // How many files changed beyond the ones a task keeps.
  more(id) {
    return this.index(id).more ?? 0
  }

  // ---- the end of a turn, and the diff ---------------------------------------------------------------------------

  // A turn on task `id` is over: each of its files as it stands now is its "after". A file git found that's back as it
  // stood (written and put back within the turn) was no change, and goes.
  // -> { name: [added, removed] } for the files that differ from their "before", or null when nothing is kept for it
  after(id) {
    const index = this.index(id)
    if (!Object.keys(index.files).length) return null
    try {
      for (const [file, f] of Object.entries(index.files)) {
        if (f.fixed) continue // (its working tree is gone: it's as its last commit there had it)
        const now = look(file)
        if (f.found && !this.differs(f.before, now)) {
          delete index.files[file]
          continue
        }
        f.after = this.keep(id, now, TASK_MAX - this.used(id))
        delete f.live
      }
      this.save(id, index)
      this.tidy(id, index)
    } catch {}
    return Object.fromEntries(this.diff(id, { lines: false }).filter((d) => d.added || d.removed || d.state === 'hidden').map((d) => [d.file, [d.added, d.removed]]))
  }

  // Copies no file of the task points at any more (an "after" from an earlier turn).
  tidy(id, index) {
    const live = new Set([...Object.values(index.files).flatMap((f) => [f.before?.hash, f.after?.hash]), ...Object.values(index.dirty ?? {}).map((s) => s?.hash)].filter(Boolean))
    try {
      for (const f of fs.readdirSync(this.at(id))) if (f !== 'index.json' && !live.has(f)) fs.rmSync(this.at(id, f), { force: true })
    } catch {}
  }

  text(id, state) {
    return state?.hash ? fs.readFileSync(this.at(id, state.hash), 'utf8') : null
  }

  // What task `id` changed, a file at a time, in the order it first touched them. A file that's being written (its turn
  // is still going) is compared with how it stands right now.
  // -> [{ file, state, added, removed, hunks, cut?, why?, size? }]
  //    state: 'new' (it wasn't there before), 'gone' (it's deleted), 'changed', 'same' (it ended up as it was),
  //           'hidden' (not shown: why is 'binary', 'big' or 'full', with its size)
  // lines: false leaves the hunks out (the counts are all that's wanted).
  diff(id, { lines = true } = {}) {
    const out = []
    let left = SHOWN_ALL
    for (const [file, f] of Object.entries(this.index(id).files)) {
      const before = f.before
      let after = f.after
      if (f.live) {
        const now = look(file)
        after = now.gone ? null : now.skip ? { skip: now.skip, size: now.size } : { text: now.buf.toString('utf8') }
      }
      const hidden = before?.skip ? before : after?.skip ? after : null
      if (hidden) {
        out.push({ file: f.name, state: 'hidden', why: hidden.skip, size: hidden.size, added: 0, removed: 0, hunks: [] })
        continue
      }
      let was, is
      try {
        was = this.text(id, before)
        is = after?.text ?? this.text(id, after)
      } catch {
        continue // its copy is gone (the folder was cleared by hand): nothing to show for it
      }
      const d = diffLines(was, is)
      const state = was === null && is === null ? 'same' : was === null ? 'new' : is === null ? 'gone' : d.hunks.length ? 'changed' : 'same'
      const entry = { file: f.name, state, added: d.added, removed: d.removed, hunks: [] }
      if (lines) {
        let room = Math.min(SHOWN_MAX, left)
        for (const h of d.hunks) {
          if (room <= 0) break
          entry.hunks.push(h.lines.length > room ? { ...h, lines: h.lines.slice(0, room) } : h)
          room -= h.lines.length
        }
        if (room < 0 || entry.hunks.length < d.hunks.length) entry.cut = true
        left -= entry.hunks.reduce((n, h) => n + h.lines.length, 0)
      }
      out.push(entry)
    }
    return out
  }

  // The task is gone from the board: so is what was kept for it.
  drop(id) {
    fs.rmSync(this.at(id), { recursive: true, force: true })
    this.taskTops.delete(id)
    for (const key of this.rooting.keys()) if (key.startsWith(`${id}\0`)) this.rooting.delete(key)
  }

  // Once, as a workspace opens: what's kept for tasks the board no longer has goes. ids: the tasks it has.
  sweep(ids) {
    const have = new Set([...ids].map(String))
    try {
      for (const d of fs.readdirSync(this.dir)) if (!have.has(d)) fs.rmSync(path.join(this.dir, d), { recursive: true, force: true })
    } catch {}
  }
}
