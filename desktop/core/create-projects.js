import fs from 'node:fs/promises'
import path from 'node:path'
import { addWorkspace, dirOf } from './workspaces.js'
import { expand } from './sessions.js'
import { providersFrom } from './providers.js'
import { BROKEN } from './config.js'

export async function createProjects(cfg, { folders, agents, provider, model, archive = true }, projects = new Map()) {
  if (cfg.broken) throw new Error(BROKEN)
  if (!Array.isArray(folders) || !folders.length || !Array.isArray(agents) || !provider) throw new Error('Choose a folder and a provider.')
  const available = providersFrom(cfg.data,cfg.discovered)
  if (!Object.hasOwn(available,provider)) throw new Error('Choose a known provider.')
  if (model && !available[provider].models.includes(model)) throw new Error('That model is no longer available. Refresh the model list.')
  const choice = { provider, ...(model && { model }) }
  const paths = await Promise.all(folders.map(async (f) => {
    const dir = await fs.realpath(expand(f))
    if (!(await fs.stat(dir)).isDirectory()) throw new Error('Choose an existing folder.')
    return dir
  }))
  const initial = cfg.data
  const data = structuredClone(initial)
  const existing = new Set((data.workspaces ?? []).filter((w) => w.folder).map((w) => expand(w.folder)))
  const files = []
  const ids = []
  if (!['claude','codex'].includes(provider)) data.addedProviders = [...new Set([...(data.addedProviders ?? []), provider])]
  for (const folder of new Set(paths)) {
    if (existing.has(folder)) throw new Error(`${folder} already has a workspace.`)
    const id = addWorkspace(data, { name: path.basename(folder) || folder, folder }, { again: false })
    const w = data.workspaces.at(-1)
    w.parked = Boolean(ids.length)
    w.system = { ...choice }
    w.agents = agents.map(({ name, area, avatar }) => ({ name: name.toLowerCase(), area, avatar, ...choice }))
    ids.push(id)
    if (archive && projects.has(folder)) files.push([id, projects.get(folder).threads])
  }
  data.current = ids[0]
  const written = []
  try {
    for (const [id, threads] of files) {
      const dir = dirOf(path.dirname(cfg.file), id)
      await fs.mkdir(dir, { recursive: true })
      const file = path.join(dir, 'imported.json')
      await fs.writeFile(file, JSON.stringify(threads), { mode: 0o600, flag: 'wx' })
      written.push(file)
    }
    if (cfg.broken || cfg.data !== initial) throw new Error('Workspace settings changed. Try again.')
    cfg.data = data
    cfg.save()
  } catch (err) {
    if (cfg.data === data) cfg.data = initial
    await Promise.all(written.map((file) => fs.unlink(file).catch(() => {})))
    throw err
  }
  return ids
}
