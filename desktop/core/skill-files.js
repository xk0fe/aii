// Only the main process holds writable paths and the contents of binary files.
// A revision covers the entire tree, including additions and removals.
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { frontmatter, DESCRIPTION_MAX, PACK_FILES_MAX, PACK_SKILL_MAX, PACK_FILE_MAX } from './skills.js'
import { diffLines } from './diff.js'

function valid(file) {
  if (file.split('/').some((part) => !part || part === '.' || part === '..' || /[\\:\0]/.test(part) || /^\.git$/i.test(part))) throw new Error('Choose a file inside the skill folder.')
}

function size(files) {
  let bytes = 0
  for (const { data } of files.values()) {
    if (data.length > PACK_FILE_MAX) throw new Error('One file is over 1 MB.')
    bytes += data.length
  }
  if (files.size > PACK_FILES_MAX || bytes > PACK_SKILL_MAX) throw new Error('A skill can have up to 300 files and 4 MB.')
}

// Only Overview may keep a partial result. Copies and edits require a complete tree.
export function tree(dir) {
  return readTree(dir)
}

function readTree(dir, failed) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Choose the original folder instead of a link.')
  const files = new Map()
  let entries = 0
  function walk(root, prefix) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.name === '.git') throw new Error('Pick the skill folder inside the repository.')
      if (++entries > PACK_FILES_MAX * 2) throw new Error('Too many files in this folder.')
      const file = prefix + entry.name
      valid(file)
      const p = path.join(root, entry.name)
      if (entry.isDirectory()) {
        walk(p, file + '/')
        continue
      }
      if (!entry.isFile()) {
        if (!failed) throw new Error(`${file} is a link or special file. Only regular files can be copied or edited.`)
        const broken = entry.isSymbolicLink() && !fs.existsSync(p)
        failed.push({ file, error: broken ? "This file's link points to something that no longer exists." : 'Links and special files can’t be previewed.' })
        continue
      }
      try {
        const { mode, size: bytes } = fs.statSync(p)
        if (bytes > PACK_FILE_MAX) {
          if (!failed) throw new Error(`${file} is over 1 MB.`)
          failed.push({ file, error: 'This file is over 1 MB.' })
          continue
        }
        files.set(file, { data: fs.readFileSync(p), mode: mode & 0o777 })
      } catch (e) {
        if (!failed) throw e
        failed.push({ file, error: readError(e) })
      }
      size(files)
    }
  }
  walk(dir, '')
  if (!files.has('SKILL.md') && !failed?.some((f) => f.file === 'SKILL.md')) throw new Error('This folder has no SKILL.md')
  return files
}

function readError(e) {
  if (e.code === 'EACCES' || e.code === 'EPERM') return "Can't read this file: no permission."
  return "Couldn't open this file."
}

export function overviewFiles(dir) {
  const failed = []
  try {
    const result = describe(readTree(dir, failed))
    if (failed.length) {
      result.files.push(...failed)
      delete result.version
    }
    return result
  } catch (e) {
    return { files: [], error: e.code ? readError(e) : e.message }
  }
}

export function revision(files) {
  const hash = createHash('sha256')
  for (const file of [...files.keys()].sort()) {
    const { data, mode } = files.get(file)
    hash.update(JSON.stringify([file, mode, data.length])).update(data)
  }
  return hash.digest('hex')
}

const textOf = (data) => data && isUtf8(data) && !data.includes(0) ? data.toString() : null
export function describe(files) {
  return {
    version: revision(files),
    files: [...files].map(([file, { data, mode }]) => ({
      file, text: textOf(data), script: !!(mode & 0o111) || /\.(?:[cm]?js|ts|py|sh|bat|cmd|ps1|rb|exe|zsh|pl|php)$/i.test(file),
    })).sort((a, b) => Number(b.file === 'SKILL.md') - Number(a.file === 'SKILL.md') || a.file.localeCompare(b.file)),
  }
}

export function verify(files, name) {
  size(files)
  const meta = frontmatter(files.get('SKILL.md')?.data.toString() ?? '')
  if (meta.name !== name) throw new Error(`Set name to “${name}” in the SKILL.md frontmatter.`)
  if (!meta.description?.trim() || meta.description.length > DESCRIPTION_MAX) throw new Error(`Give SKILL.md a description of 1–${DESCRIPTION_MAX} characters.`)
  return meta
}

export function edits(before, changes) {
  const files = new Map(before)
  for (const { file, text } of changes) {
    valid(file)
    if (text === null) files.delete(file)
    else files.set(file, { data: Buffer.from(String(text)), mode: before.get(file)?.mode ?? 0o644 })
  }
  return files
}

export function differences(before, after) {
  const out = []
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(file), b = after.get(file)
    if (a?.data.equals(b?.data ?? Buffer.alloc(0)) && a.mode === b?.mode) continue
    const left = a ? textOf(a.data) : '', right = b ? textOf(b.data) : ''
    const state = !a ? 'new' : !b ? 'gone' : 'edited'
    const extra = left === null || right === null ? 'Binary file' : a && b && a.mode !== b.mode ? 'File permissions changed' : ''
    out.push({ file, state, extra, ...diffLines(left ?? '', right ?? '') })
  }
  return out
}

// Stage beside the destination. For a new skill one rename publishes the
// directory. For an existing one, replace each changed file atomically so
// readers never lose SKILL.md, or unrelated files and their metadata.
export function replace(dir, files, expected) {
  const parent = path.dirname(dir)
  fs.mkdirSync(parent, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(parent, '.skill-'))
  try {
    for (const [file, { data, mode }] of files) {
      valid(file)
      const target = path.join(tmp, file)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, data, { flag: 'wx', mode })
      fs.chmodSync(target, mode)
    }
    const old = fs.lstatSync(dir, { throwIfNoEntry: false }) ? tree(dir) : null
    if ((old && revision(old)) !== expected) throw new Error('The skill changed on disk. Reopen it and review the changes first.')
    if (!old) return fs.renameSync(tmp, dir)
    const changed = []
    try {
      for (const [file, { data, mode }] of files) {
        if (old.get(file)?.data.equals(data) && old.get(file).mode === mode) continue
        const target = path.join(dir, file)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.renameSync(path.join(tmp, file), target)
        changed.push(file)
      }
      for (const file of old.keys()) if (!files.has(file)) {
        fs.unlinkSync(path.join(dir, file))
        changed.push(file)
      }
    } catch (error) {
      for (const file of changed.reverse()) {
        const target = path.join(dir, file)
        const prior = old.get(file)
        if (!prior) fs.unlinkSync(target)
        else {
          const restore = path.join(tmp, randomUUID())
          fs.writeFileSync(restore, prior.data, { mode: prior.mode })
          fs.renameSync(restore, target)
        }
      }
      throw error
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
