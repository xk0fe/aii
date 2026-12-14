// Where an agent's brain comes from. A provider = which CLI adapter runs it (claude or codex),
// plus optional env/args, and the model + effort menus the editor offers.
// Add your own under "providers" in config.json; same shape as these, and they override built-ins by id.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveCommand } from './launch.js'

// What a provider's CLI reports of an agent's use, for the spend check-in (core/hub.js checkIn): its unit, and the
// values offered as one tap. Claude Code reports dollars (its own count at API rates); Codex reports tokens, cached
// reads included, which is why its values are large. A provider without a meter has no check-in: GLM runs through
// Claude Code, whose dollars are Anthropic's prices, not Z.ai's.
const METERS = {
  usd: { unit: 'usd', presets: [2, 5, 10, 25] },
  tokens: { unit: 'tokens', presets: [2e6, 5e6, 10e6, 25e6] },
}

// An Anthropic-compatible provider is scoped to its own child process. Never
// forward a second credential or a cached plan's model overrides to its endpoint.
function gateway(label, endpoint, key, models, useKey = false) {
  const token = '${' + key + '}'
  const env = {
    ANTHROPIC_BASE_URL: endpoint, ANTHROPIC_API_KEY: useKey ? token : '',
    ANTHROPIC_AUTH_TOKEN: useKey ? '' : token, CLAUDE_CODE_OAUTH_TOKEN: '',
    ANTHROPIC_MODEL: models[0], CLAUDE_CODE_SUBAGENT_MODEL: models[0],
  }
  for (const alias of ['HAIKU', 'SONNET', 'OPUS']) env['ANTHROPIC_DEFAULT_' + alias + '_MODEL'] = models[0]
  return { label, cli: 'claude', needs: [key], env, models, efforts: [] }
}

export const BUILT_IN = {
  claude: {
    label: 'Claude',
    cli: 'claude',
    meter: METERS.usd,
    models: ['fable', 'opus', 'sonnet', 'haiku'],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  codex: {
    label: 'Codex',
    cli: 'codex',
    meter: METERS.tokens,
    models: [], // filled from `codex debug models` at startup
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  // Z.ai's Anthropic-compatible endpoint, driven by Claude Code. Needs ZAI_API_KEY in your shell env.
  glm: {
    label: 'GLM',
    cli: 'claude',
    env: { ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic', ANTHROPIC_AUTH_TOKEN: '${ZAI_API_KEY}' },
    needs: ['ZAI_API_KEY'],
    models: ['glm-5.1', 'glm-5-turbo', 'glm-4.7'],
    efforts: [],
  },
  // pi: an open-source coding agent (github.com/earendil-works/pi), with the models of every provider you signed it in
  // to. Its models are "provider/model", as pi lists them (filled from `pi --list-models` once it's added).
  pi: {
    label: 'Pi',
    cli: 'pi',
    models: [],
    efforts: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], // pi's thinking levels
  },
  // opencode: an open-source coding agent (github.com/sst/opencode), with free models of its own and those of every
  // provider you connect it to. Its models are "provider/model", as `opencode models` lists them.
  opencode: {
    label: 'opencode',
    cli: 'opencode',
    models: [],
    efforts: [], // (a model's variants are opencode's to pick, in its terminal)
  },
  deepseek: gateway('DeepSeek', 'https://api.deepseek.com/anthropic', 'DEEPSEEK_API_KEY', ['deepseek-flash', 'deepseek-v4-pro'], true),
  minimax: gateway('MiniMax', 'https://api.minimax.io/anthropic', 'MINIMAX_API_KEY', ['MiniMax-M4']),
  openrouter: gateway('OpenRouter', 'https://openrouter.ai/api', 'OPENROUTER_API_KEY', ['openrouter/auto', 'openrouter/pareto-code']),

  // Open-weight models on your machine through Ollama, driven by Codex.
  local: {
    label: 'Ollama',
    cli: 'codex',
    args: ['--oss', '--local-provider', 'ollama'],
    meter: METERS.tokens,
    models: ['gpt-oss:20b', 'gpt-oss:120b', 'qwen3-coder'],
    efforts: [],
  },
}

export function providersFrom(config, discovered = {}) {
  const all = {}
  for (const [id, p] of Object.entries({ ...BUILT_IN, ...config.providers })) {
    const found = discovered[id] ?? {}
    all[id] = { id, label: id, models: [], efforts: [], ...p, ...found, missing: (p.needs ?? []).filter((v) => !process.env[v]?.trim()) }
  }
  return all
}

// "${VAR}" in provider env values comes from your environment, so keys never live in config.json.
export const expandEnv = (env = {}) =>
  Object.fromEntries(Object.entries(env).map(([k, v]) => [k, String(v).replace(/\$\{(\w+)\}/g, (_, name) => process.env[name] ?? '')]))

// Codex knows its own model catalog, including which reasoning efforts each model supports.
export function discoverCodex() {
  return new Promise((resolve) => {
    let codex
    try {
      codex = resolveCommand('codex', ['debug', 'models']) // on Windows the program behind npm's codex.cmd
    } catch {
      return resolve(null)
    }
    const done = (err, stdout) => {
      if (err) return resolve(null)
      try {
        const list = JSON.parse(stdout).models ?? []
        const visible = list.filter((m) => m.visibility === 'list')
        const efforts = (m) => (m.supported_reasoning_levels ?? []).map((e) => e.effort ?? e)
        // Fast mode is Codex's "fast" service tier; agents without a setting follow your config.toml.
        let tier = 'default'
        try {
          tier = fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8').match(/^service_tier\s*=\s*"(\w+)"/m)?.[1] ?? 'default'
        } catch {}
        resolve({
          models: visible.map((m) => m.slug),
          modelEfforts: Object.fromEntries(visible.map((m) => [m.slug, efforts(m)])),
          fastByDefault: tier === 'fast',
        })
      } catch {
        resolve(null)
      }
    }
    // a codex that isn't a program the system can start (an empty or broken codex.exe on PATH) throws right here
    // rather than calling back, which took CLIque's start down with it
    try {
      execFile(codex.file, codex.args, { timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, done)
    } catch (e) {
      done(e)
    }
  })
}

// pi says which models it can run right now: the ones of the providers it's signed in to, a row each ("provider  model
// context  max-out  thinking  images"). -> { models: ['anthropic/claude-sonnet-5', …] } or null when pi isn't there.
export function discoverPi({ run = execFile, env = process.env } = {}) {
  return new Promise((resolve) => {
    let pi
    try {
      pi = resolveCommand('pi', ['--list-models'], env)
    } catch {
      return resolve(null)
    }
    const done = (err, stdout) => resolve(err ? null : { models: piModels(stdout) })
    try {
      const child = run(pi.file, pi.args, { timeout: 20000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...env, PI_OFFLINE: '1' } }, done)
      child?.stdin?.end() // (pi reads a prompt from its input when there is one)
    } catch (e) {
      done(e)
    }
  })
}

// opencode says which models it can run right now, one "provider/model" a line: its own free ones, and those of the
// providers you connected. -> { models } or null when opencode isn't there.
export function discoverOpencode({ run = execFile, env = process.env } = {}) {
  return new Promise((resolve) => {
    let oc
    try {
      oc = resolveCommand('opencode', ['models'], env)
    } catch {
      return resolve(null)
    }
    const done = (err, stdout) => resolve(err ? null : { models: opencodeModels(stdout) })
    try {
      const child = run(oc.file, oc.args, { timeout: 30000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env }, done)
      child?.stdin?.end()
    } catch (e) {
      done(e)
    }
  })
}
export const opencodeModels = (text) => [...new Set(String(text ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => /^[\w.-]+\/[\w.:@/-]+$/.test(line)))].slice(0, PI_MODELS_MAX)

// `pi --list-models`, read: every row after the header is a provider and a model.
export function piModels(text) {
  const rows = String(text ?? '').split(/\r?\n/).map((line) => line.trim().split(/\s+/))
  const head = rows.findIndex((r) => r[0] === 'provider' && r[1] === 'model')
  if (head < 0) return []
  return [...new Set(rows.slice(head + 1).filter((r) => r.length >= 2 && /^[\w.-]+$/.test(r[0]) && /^[\w.:@/-]+$/.test(r[1])).map((r) => `${r[0]}/${r[1]}`))].slice(0, PI_MODELS_MAX)
}
export const PI_MODELS_MAX = 200

// ---- which providers the model picker offers --------------------------------------------------------------------
// Claude and Codex always, and providers of your own (config.json "providers"). GLM, Ollama and Pi wait behind "Add
// provider…" until you add one (config.json "addedProviders": ["glm"]); one an agent of yours already runs on (a shared
// agent's, or a workspace's own) counts as added, so it stays where it was.
export const OPTIONAL = ['glm', 'local', 'pi', 'opencode', 'deepseek', 'minimax', 'openrouter']

const listOf = (v) => (Array.isArray(v) ? v : [])

// The providers your agents run on, as config.json has them.
export function providersInUse(config) {
  const agents = [...listOf(config.agents), ...listOf(config.workspaces).flatMap((w) => [w?.system, ...listOf(w?.agents)])]
  return new Set(agents.map((a) => a?.provider).filter((id) => typeof id === 'string'))
}

export const isOffered = (id, config) =>
  !OPTIONAL.includes(id) || Object.hasOwn(config.providers ?? {}, id) || listOf(config.addedProviders).includes(id) || providersInUse(config).has(id)

// A snapshot's providers, each saying whether the picker offers it (added) and, for GLM and Ollama, that "Add
// provider…" is where it's added (optional). Providers that came from a linked computer are offered as they are.
export const markOffered = (providers = {}, config = {}) =>
  Object.fromEntries(Object.entries(providers).map(([id, p]) => [id, { ...p, added: isOffered(id, config), ...(OPTIONAL.includes(id) && !Object.hasOwn(config.providers ?? {}, id) && { optional: true }) }]))

// Add provider…: GLM or Ollama in the picker from now on (saved in config.json).
export function addProvider(cfg, id) {
  if (!OPTIONAL.includes(id)) throw new Error('CLIque has no such provider to add')
  const added = listOf(cfg.data.addedProviders)
  if (added.includes(id)) return
  cfg.data.addedProviders = [...added, id]
  cfg.save()
}

// ...and out of it again, once no agent runs on it.
export function removeProvider(cfg, id) {
  if (providersInUse(cfg.data).has(id)) throw new Error(`An agent still runs on ${BUILT_IN[id]?.label ?? id}: give it another model first`)
  const added = listOf(cfg.data.addedProviders)
  if (!added.includes(id)) return
  cfg.data.addedProviders = added.filter((x) => x !== id)
  cfg.save()
}

// Once, as CLIque starts: GLM or Ollama, when an agent runs on it, is written down as added, so it stays in the picker
// after that agent goes. -> whether config.json changed.
export function keepProvidersInUse(cfg) {
  const added = listOf(cfg.data.addedProviders)
  const more = OPTIONAL.filter((id) => providersInUse(cfg.data).has(id) && !added.includes(id))
  if (!more.length) return false
  cfg.data.addedProviders = [...added, ...more]
  cfg.save()
  return true
}

// What GLM, Ollama or Pi needs, looked at now (Add provider… says it in words): GLM your Z.ai key in your environment;
// Pi itself, installed and signed in;
// Ollama the Ollama app running on this computer, where Codex reaches it (its port, unless CODEX_OSS_PORT or
// CODEX_OSS_BASE_URL moves it). The CLI each runs through is the first-run check's (core/setup.js).
export async function checkProvider(id, { env = process.env, fetch = globalThis.fetch, timeout = 1500, pi = discoverPi, opencode = discoverOpencode } = {}) {
  // opencode: installed (its free models need no sign-in, so it can always run something)
  if (id === 'opencode') {
    const found = await opencode({ env })
    return { id, installed: Boolean(found), models: found?.models.length ?? 0 }
  }
  if (OPTIONAL.includes(id) && BUILT_IN[id].needs) return { id, key: BUILT_IN[id].needs.every((k) => Boolean(env[k]?.trim())) }
  // Pi: installed, and signed in to at least one provider (it lists a model only when it could run it)
  if (id === 'pi') {
    const found = await pi({ env })
    return { id, installed: Boolean(found), models: found?.models.length ?? 0 }
  }
  if (id !== 'local') throw new Error('CLIque has no such provider to add')
  const base = String(env.CODEX_OSS_BASE_URL?.trim() || `http://127.0.0.1:${Number(env.CODEX_OSS_PORT) || 11434}`).replace(/\/$/, '').replace(/\/v1$/, '')
  try {
    const res = await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(timeout) })
    return { id, running: res.ok }
  } catch {
    return { id, running: false }
  }
}
