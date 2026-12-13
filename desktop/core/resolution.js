// Compare the pushed tree to Git's own merge of the reviewed revision into the new base.
// A conflicted merge-tree contains markers. Diffing from that tree shows only the resolution,
// excluding both the previously reviewed patch and unrelated changes on the base.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import { patchFile } from './repos.js'

const exec = promisify(execFile)
const oid = /^[0-9a-f]{40}$/
export async function resolution(cwd, reviewed, base, pushed) {
  if (![reviewed, base, pushed].every((s) => oid.test(s))) return null
  const dir = await mkdtemp(path.join(tmpdir(), 'clique-resolution-'))
  try {
    const opts = { cwd, timeout: 15000, maxBuffer: 4 * 1024 ** 2 }
    const objects = (await exec('git', ['rev-parse', '--path-format=absolute', '--git-path', 'objects'], opts)).stdout.trim()
    await exec('git', ['init', '--bare', '-q', dir], opts)
    // Read objects through an alternate. No fetch, checkout, index writes or project merge drivers.
    opts.cwd = dir
    opts.env = { ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull }
    const git = async (...args) => (await exec('git', args, opts)).stdout
    await git('merge-base', '--is-ancestor', base, pushed)
    let tree, conflict = false
    try {
      tree = await git('merge-tree', '--write-tree', base, reviewed)
    } catch (err) {
      if (err.code !== 1) throw err
      conflict = true
      tree = err.stdout.split('\n')[0]
    }
    tree = tree.trim()
    if (!oid.test(tree)) return null
    const files = (await git('diff', '--no-renames', '--name-only', '-z', tree, pushed)).split('\0').filter(Boolean)
    if (files.length > 100 || conflict && !files.length) return null
    const result = []
    for (const filename of files) {
      const patch = await git('--literal-pathspecs', 'diff', '--no-renames', '--no-ext-diff', tree, pushed, '--', filename)
      const file = patchFile({ filename, patch })
      if (file.cut || !file.hunks.length) return null
      result.push(file)
    }
    return result
  } catch {
    // Missing objects, binary files and older Git versions all require a new review.
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
