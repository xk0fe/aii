// CLIque's side of an agent that runs on opencode (https://github.com/sst/opencode): a plugin opencode loads for the
// agent's session (its config names it, core/adapters.js). Claude Code and Codex tell CLIque what an agent is doing
// through hooks that run a command; opencode tells a plugin, in its own process. This passes it on in the shape those
// hooks have, so the hub (core/hub.js onHook, ask, lease) reads an opencode agent as it reads the others:
//
//   opencode                   CLIque
//   the plugin loading         SessionStart
//   chat.message               UserPromptSubmit (a prompt taken, and on which model; in another session than the last,
//                              a new conversation)
//   tool.execute.before        for a file tool: "is a teammate editing this file?" (one editor per file), which can stop it
//   tool.execute.after         PostToolUse
//   permission.asked           the permission card: opencode asks in its terminal too, and whichever is answered first counts
//   session.idle               Stop with its last message; Interrupt when you pressed Esc; StopFailure on an error
//   session.compacted          SessionStart (source: compact)
//
// Whether it asks before a command or an edit is opencode's own permission setting, which CLIque sets for the session
// (ask, unless the agent is in YOLO mode: core/adapters.js). A sub-agent's session (opencode's task tool) isn't the
// conversation: its tool calls count as the agent's steps, and its end isn't the turn's.
//
// The contract with CLIque is bin/clique.mjs's: CLIQUE_HOME (where its address and token are, read on every call, since
// an agent can outlive the CLIque that started it), CLIQUE_AGENT, CLIQUE_WORKSPACE, CLIQUE_BADGE. Started by hand without
// them, this does nothing. With CLIque closed, events go to the agent's spool and are replayed when it's back, and
// opencode's own question in its terminal is the only one there is.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const env = process.env
const agent = env.CLIQUE_AGENT ?? ''
const home = env.CLIQUE_HOME ?? ''
const BADGE = env.CLIQUE_BADGE ?? '' // the agent's own key, the same for as long as this process lives
const WORKSPACE = env.CLIQUE_WORKSPACE ?? ''
const ASK_WAIT = Number(env.CLIQUE_ASK_WAIT) || 86400 // seconds a card waits for your answer
const SPOOL_MAX = 4 * 1024 * 1024 // (core/keep.js, which this can't import: it runs inside opencode)

const kept = (name) => {
  try {
    return fs.readFileSync(path.join(home, name), 'utf8').replace(/\n+$/, '')
  } catch {
    return ''
  }
}

// One request to CLIque. -> what it answered (text), or null when CLIque isn't there, said no, took too long, or the
// request was given up (signal).
function post(route, payload, seconds = 3, signal) {
  return new Promise((resolve) => {
    let target
    try {
      target = new URL(`${kept('url') || env.CLIQUE_URL || ''}/${route}/${encodeURIComponent(agent)}`)
    } catch {
      return resolve(null)
    }
    const body = Buffer.from(JSON.stringify(payload))
    const done = (out) => (clearTimeout(timer), resolve(out))
    const req = http.request(target, { method: 'POST', agent: false, headers: { 'X-Clique': BADGE || kept('token'), 'X-Clique-Workspace': WORKSPACE, 'Content-Length': body.length } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => done(res.statusCode === 200 ? Buffer.concat(chunks).toString('utf8') : null))
      res.on('error', () => done(null))
    })
    const timer = setTimeout(() => (req.destroy(), done(null)), seconds * 1000)
    signal?.addEventListener('abort', () => (req.destroy(), done(null)), { once: true })
    req.on('error', () => done(null))
    req.end(body)
  })
}

// CLIque is closed: the event waits in the agent's spool, one line each, newest kept (as the other CLIs' hooks do it).
function spool(payload) {
  try {
    const dir = path.join(home, ...(WORKSPACE ? ['workspaces', WORKSPACE] : []), 'spool')
    const file = path.join(dir, `${agent}.jsonl`)
    fs.mkdirSync(dir, { recursive: true })
    try {
      if (fs.statSync(file).size > SPOOL_MAX) fs.renameSync(file, `${file}.1`)
    } catch {}
    fs.appendFileSync(file, `${JSON.stringify(payload)}\n`)
  } catch {}
}

const whole = (file, cwd) => path.resolve(cwd, String(file ?? '').replace(/^~(?=[\\/]|$)/, os.homedir()))
const clip = (text, max) => (String(text ?? '').length > max ? `${String(text).slice(0, max)}…` : String(text ?? ''))
// The tools that write a file, by opencode's names.
const WRITES = new Set(['write', 'edit', 'multiedit', 'patch', 'apply_patch'])

// One of opencode's tool calls as Claude Code's hooks name them, which is what the hub reads: who edits which file,
// what a card shows, what "working" says.
function shaped(tool, args = {}, cwd = process.cwd()) {
  const file = args.filePath ?? args.path
  if (tool === 'bash') return { tool_name: 'Bash', tool_input: { command: String(args.command ?? ''), ...(args.description && { description: clip(args.description, 200) }) } }
  if (tool === 'read') return { tool_name: 'Read', tool_input: { file_path: whole(file, cwd) } }
  if (tool === 'write') return { tool_name: 'Write', tool_input: { file_path: whole(file, cwd), content: clip(args.content, 4000) } }
  if (tool === 'edit') return { tool_name: 'Edit', tool_input: { file_path: whole(file, cwd), old_string: clip(args.oldString, 2000), new_string: clip(args.newString, 2000) } }
  if (tool === 'multiedit') return { tool_name: 'MultiEdit', tool_input: { file_path: whole(file, cwd), edits: (Array.isArray(args.edits) ? args.edits : []).slice(0, 20).map((e) => ({ old_string: clip(e?.oldString, 2000), new_string: clip(e?.newString, 2000) })) } }
  // a patch names its files inside it, the way Codex's apply_patch does (the hub reads them out of it)
  if (tool === 'patch' || tool === 'apply_patch') return { tool_name: 'apply_patch', tool_input: { input: clip(args.patchText ?? args.patch ?? args.input, 20000) } }
  if (tool === 'grep') return { tool_name: 'Grep', tool_input: { pattern: String(args.pattern ?? ''), ...(args.path && { path: whole(args.path, cwd) }) } }
  if (tool === 'glob') return { tool_name: 'Glob', tool_input: { pattern: String(args.pattern ?? ''), ...(args.path && { path: whole(args.path, cwd) }) } }
  if (tool === 'list') return { tool_name: 'LS', tool_input: { path: whole(args.path ?? '.', cwd) } }
  if (tool === 'webfetch') return { tool_name: 'WebFetch', tool_input: { url: String(args.url ?? '') } }
  let small = {}
  try {
    small = JSON.parse(clip(JSON.stringify(args ?? {}), 4000))
  } catch {} // (too long to keep whole: the card and the chat do without its arguments)
  return { tool_name: String(tool), tool_input: small }
}

// What opencode asks leave for, as the card shows it: a command, an edit with its diff, or whatever else by its name.
function asked(p, cwd = process.cwd()) {
  const meta = p.metadata ?? {}
  if (p.permission === 'bash') return { tool_name: 'Bash', tool_input: { command: String(meta.command ?? p.patterns?.[0] ?? '') } }
  if (p.permission === 'edit') return { tool_name: 'Edit', tool_input: { file_path: whole(meta.filepath ?? p.patterns?.[0] ?? '', cwd), diff: clip(String(meta.diff ?? '').split('\n').filter((l) => !/^(Index: |={5,}|--- |\+\+\+ )/.test(l)).join('\n').trim(), 4000) } }
  if (p.permission === 'webfetch') return { tool_name: 'WebFetch', tool_input: { url: String(meta.url ?? p.patterns?.[0] ?? '') } }
  return { tool_name: String(p.permission ?? 'a tool'), tool_input: { ...(p.patterns?.length && { patterns: p.patterns.slice(0, 8) }) } }
}

// Its "always" for this request, in the shape Claude Code's are (what the card's button says): the patterns opencode
// would allow from now on in this session.
const CARD_TOOL = { bash: 'Bash', edit: 'Edit', webfetch: 'WebFetch' }
const always = (p) => (Array.isArray(p.always) && p.always.length ? [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: p.always.slice(0, 6).map((rule) => ({ toolName: CARD_TOOL[p.permission] ?? String(p.permission), ruleContent: String(rule) })) }] : [])

// (Nothing else is exported from here: opencode takes every export of a plugin's file for a plugin.)
const words = (parts) => (Array.isArray(parts) ? parts.filter((c) => c?.type === 'text' && typeof c.text === 'string' && !c.synthetic).map((c) => c.text).join('\n').trim() : '')

export const CliqueForOpencode = async ({ client, directory }) => {
  if (!agent || !home) return {} // not one of CLIque's: opencode is just opencode
  const cwd = directory || process.cwd()
  let root = null // the conversation: the session you (or CLIque) type into, not a sub-agent's
  let turn = false // a prompt was taken, and its end hasn't been said yet
  let size = 0 // the model's context window, as opencode says when it calls it
  let refused = false // you said no to something this turn (opencode ends the turn there, without a word)
  const children = new Set() // sub-agents' sessions (opencode's task tool)
  const open = new Map() // permission id -> what gives its card up (it was answered in the terminal)

  // One after another, in the order they happened: a step's report mustn't land after the end of its turn. opencode
  // isn't kept waiting for any of them.
  let line = Promise.resolve()
  const hook = (name, more = {}) => {
    const payload = { hook_event_name: name, cwd, ...(root && { session_id: root }), ...more }
    line = line.then(async () => {
      if ((await post('hook', payload)) === null) spool(payload)
    })
    return line
  }

  // A turn is over: its last words are the reply. Stopped by you (Esc), there's none; ended on an error, that's said.
  const ended = async (sessionID) => {
    if (!turn) return
    turn = false
    let last = null
    try {
      const got = await client.session.messages({ path: { id: sessionID } })
      last = (got.data ?? []).findLast((m) => m?.info?.role === 'assistant') ?? null
    } catch {}
    const error = last?.info?.error
    const t = last?.info?.tokens
    // how full its conversation is, in the shape Claude Code's status line reports it (core/context.js fromStatusLine)
    const used = t ? (t.input ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0) : 0
    if (size && used) line = line.then(() => post('status', { cwd, context_window: { context_window_size: size, used_percentage: (used / size) * 100, current_usage: { input_tokens: used } } }))
    const said = words(last?.parts)
    // stopped by you: Esc, or a "no" that ended the turn with nothing said (your answer is on its card, not a reply)
    if (error?.name === 'MessageAbortedError' || (refused && !said)) return void hook('Interrupt')
    if (error) return void hook('StopFailure', { error: 'error', last_assistant_message: clip(error.data?.message || error.name, 2000) })
    hook('Stop', { last_assistant_message: said })
  }

  // opencode wants leave for something: the card in the chat, beside its own question in the terminal. Answered here,
  // opencode is told; answered there first, the card closes.
  const permission = async (p) => {
    if (!p?.id || open.has(p.id)) return
    const gone = new AbortController()
    open.set(p.id, gone)
    const said = await post('ask', { hook_event_name: 'PermissionRequest', cwd, session_id: p.sessionID, ...asked(p, cwd), permission_suggestions: always(p) }, ASK_WAIT, gone.signal)
    open.delete(p.id)
    if (gone.signal.aborted) return
    let d = null
    try {
      d = JSON.parse(said).hookSpecificOutput.decision
    } catch {}
    if (!d) return // no answer from the chat (CLIque closed, or the card handed to its terminal): its own question stands
    const response = d.behavior !== 'allow' ? 'reject' : d.updatedPermissions?.length ? 'always' : 'once'
    try {
      await client.postSessionIdPermissionsPermissionId({ path: { id: p.sessionID, permissionID: p.id }, body: { response } })
    } catch {}
  }

  hook('SessionStart', { source: 'startup' })
  return {
    event: async ({ event }) => {
      const p = event?.properties ?? {}
      if (event.type === 'session.created' && p.info?.parentID) children.add(p.info.id)
      if (event.type === 'permission.asked') void permission(p)
      if (event.type === 'permission.replied') {
        if (p.reply === 'reject' && p.sessionID === root) refused = true
        open.get(p.requestID ?? p.permissionID)?.abort()
      }
      if (event.type === 'session.compacted' && p.sessionID === root) hook('SessionStart', { source: 'compact' })
      if (event.type === 'session.idle' && p.sessionID === root) await ended(p.sessionID)
    },
    'chat.message': async (input, output) => {
      if (children.has(input.sessionID)) return // (what the agent told a sub-agent of its own)
      // another session than the last one: /new in its terminal, or a session picked there
      if (root && input.sessionID !== root) ((root = input.sessionID), hook('SessionStart', { source: 'clear' }))
      root = input.sessionID
      turn = true
      refused = false
      // (with the model that takes it: opencode picks another without a word when it can't run the one it was started on)
      const m = input.model
      hook('UserPromptSubmit', { prompt: words(output?.parts), ...(m?.providerID && m.modelID && { model: `${m.providerID}/${m.modelID}` }) })
    },
    'chat.params': async (input) => {
      if (input.sessionID === root && input.agent !== 'title') size = Number(input.model?.limit?.context) || size
    },
    'tool.execute.before': async (input, output) => {
      if (!WRITES.has(input.tool)) return
      // one editor per file: a teammate that's editing it has it until its turn ends
      const said = await post('lease', { hook_event_name: 'PreToolUse', cwd, session_id: input.sessionID, ...shaped(input.tool, output?.args, cwd) })
      let d = null
      try {
        d = said && JSON.parse(said).hookSpecificOutput
      } catch {}
      if (d?.permissionDecision === 'deny') throw new Error(String(d.permissionDecisionReason ?? 'A teammate is editing that file.'))
    },
    'tool.execute.after': async (input) => void hook('PostToolUse', shaped(input.tool, input.args, cwd)),
  }
}
