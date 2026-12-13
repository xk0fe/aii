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

export function tree(dir) {
  const files = new Map()
  let entries = 0
  function walk(root, prefix) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.name === '.git') throw new Error('Pick the skill folder inside the repository.')
      if (++entries > PACK_FILES_MAX * 2) throw new Error('Too many files in this folder.')
      const file = prefix + entry.name
      valid(file)
      const p = path.join(root, entry.name)
      if (entry.isDirectory()) walk(p, file + '/')
      else {
        if (!entry.isFile()) throw new Error(`${file} is a link or special file. Only regular files can be copied or edited.`)
        const { mode, size: bytes } = fs.statSync(p)
        if (bytes > PACK_FILE_MAX) throw new Error(`${file} is over 1 MB.`)
        files.set(file, { data: fs.readFileSync(p), mode: mode & 0o777 })
        size(files)
      }
    }
  }
  walk(dir, '')
  if (!files.has('SKILL.md')) throw new Error('This folder has no SKILL.md')
  return files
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

// Stage the entire replacement beside its destination, on the same filesystem.
// A failed write cannot leave half an edit in the live folder.
export function replace(dir, files, expected) {
  const parent = path.dirname(dir)
  fs.mkdirSync(parent, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(parent, '.skill-'))
  const saved = path.join(parent, '.previous-' + randomUUID())
  try {
    for (const [file, { data, mode }] of files) {
      valid(file)
      const target = path.join(tmp, file)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, data, { flag: 'wx', mode })
    }
    const old = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (old && !old.isDirectory()) throw new Error('Duplicate linked skills to CLIque before editing.')
    if ((old ? revision(tree(dir)) : null) !== expected) throw new Error('The skill changed on disk. Reopen it and review the changes first.')
    if (old) {
      fs.chmodSync(tmp, old.mode & 0o777)
      fs.renameSync(dir, saved)
    }
    try { fs.renameSync(tmp, dir) }
    catch (error) {
      if (old) fs.renameSync(saved, dir)
      throw error
    }
    if (old) fs.rmSync(saved, { recursive: true, force: true })
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
