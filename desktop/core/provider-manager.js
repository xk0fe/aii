// The desktop offers maintenance for installed CLIs. The renderer sends an id,
// never a command, executable path, registry URL or package name.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveCommand } from './launch.js'
import { newer } from './updates.js'
import { discoverCodex, discoverPi, discoverOpencode } from './providers.js'

export const packages = {
  claude: '@anthropic-ai/claude-code', codex: '@openai/codex',
  pi: '@earendil-works/pi-coding-agent', opencode: 'opencode-ai',
}
const label = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi', opencode: 'OpenCode' }
const cask = { claude: 'claude-code', codex: 'codex', opencode: 'opencode' }
const version = (s) => String(s).match(/\b\d+\.\d+\.\d+\b/)?.[0]
const runCLI = (id, args, timeout = 12000) => new Promise((resolve, reject) => {
  const cmd = resolveCommand(id, args)
  const child = execFile(cmd.file, cmd.args, { cwd: os.homedir(), timeout, windowsHide: true, maxBuffer: 2 ** 20 },
    (err, out) => err ? reject(new Error(`${id} did not finish. Check the installation and try again.`)) : resolve(out))
  child.stdin?.end()
})

export function installer(id, location) {
  if (!Object.hasOwn(packages, id)) throw new Error('Unknown provider')
  const file = location.replaceAll('\\', '/')
  if (cask[id] && file.includes(`/Caskroom/${cask[id]}/`)) return ['brew', 'upgrade', '--cask', cask[id]]
  if (file.includes(`/Cellar/${id}/`)) return ['brew', 'upgrade', id]
  if (file.includes(`/node_modules/${packages[id]}/`) && !/\/(?:pnpm|\.pnpm|\.yarn|\.bun)\//.test(file))
    return ['npm', 'install', '-g', packages[id] + '@latest']
  if (id === 'claude' && /\/claude\/versions\/|\/\.local\/bin\/claude(?:\.exe)?$/.test(file)) return ['claude', 'update']
  if (id === 'opencode' && file.includes('/.opencode/bin/')) return ['opencode', 'upgrade']
  return null
}

function location(id) {
  const cmd = resolveCommand(id, ['--version'])
  const file = cmd.args.find((arg) => typeof arg === 'string' && path.isAbsolute(arg)) ?? cmd.file
  return path.isAbsolute(file) ? fs.realpathSync(file) : null
}

async function latest(id, command) {
  const brew = command?.[0] === 'brew'
  const url = brew ? `https://formulae.brew.sh/api/${command.includes('--cask') ? 'cask' : 'formula'}/${command.at(-1)}.json`
    : `https://registry.npmjs.org/${packages[id].replace('/', '%2F')}/latest`
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error('Version service unavailable')
  const body = await res.json()
  return version(body.version ?? body.versions?.stable)
}

export class ProviderManager {
  rows = []
  constructor({ run = runCLI, locate = location, lookup = latest, change = () => {} } = {}) {
    Object.assign(this, { run, locate, lookup, change })
  }
  check(status = {}, online = true) {
    if (this.pending) return this.pending
    this.pending = Promise.all(Object.keys(packages).map(async (id) => {
      let file
      try { file = this.locate(id) } catch {}
      const row = { id, label: label[id], installed: !!file }
      if (!file) return row
      const cmd = installer(id, file)
      row.method = cmd?.join(' ')
      try {
        row.current = status.clis?.find((c) => c.id === id)?.version
        if (!row.current && id !== 'codex') row.current = version(await this.run(id, ['--version']))
        if (online && row.current) {
          row.latest = await this.lookup(id, cmd)
          row.update = Boolean(row.latest && newer(row.latest, row.current))
        }
      } catch { row.error = row.current ? 'Couldn’t check for updates' : 'Can’t read version' }
      return row
    })).then((rows) => {
      this.rows = rows
      this.change()
      return rows
    }).finally(() => { this.pending = null })
    return this.pending
  }
  async perform(id, install = false) {
    if (!Object.hasOwn(packages, id)) throw new Error('Unknown provider')
    if (this.busy) throw new Error('Another provider is updating')
    const row = this.rows.find((r) => r.id === id)
    let file
    try { file = this.locate(id) } catch {}
    const command = install && !file && row && !row.installed ? ['npm', 'install', '-g', packages[id] + '@latest']
      : (!install && file && row?.update && installer(id, file))
    if (!command || (!install && command.join(' ') !== row.method)) throw new Error('Check again or use the original installer.')
    this.busy = id
    this.change()
    try {
      await this.run(command[0], command.slice(1), 180000)
    } finally {
      this.busy = null
      this.change()
    }
  }
}

export async function refreshCatalog(cfg, id) {
  const probes = { pi: discoverPi, opencode: discoverOpencode, codex: discoverCodex }
  if (!Object.hasOwn(probes, id)) return
  const result = await probes[id]()
  if (result) {
    cfg.discovered[id] = result
    cfg.load()
  }
  return result?.models.length ?? 0
}
