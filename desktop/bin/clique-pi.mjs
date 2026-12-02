// CLIque's side of an agent that runs on pi (https://github.com/earendil-works/pi): an extension pi loads for the
// agent's session (`pi -e …/bin/clique-pi.mjs`, core/adapters.js). Claude Code and Codex tell CLIque what an agent is
// doing through hooks that run a command; pi tells an extension, in its own process. This passes it on in the shape
// those hooks have, so the hub (core/hub.js onHook, ask, lease) reads a pi agent as it reads the others:
//
//   pi                         CLIque
//   session_start              SessionStart (source: startup, resume, or clear for /new)
//   before_agent_start         UserPromptSubmit (the prompt a turn begins with)
//   input, mid-run             UserPromptSubmit (something typed into the turn it's in)
//   tool_call                  the permission card for a command or an edit, unless the agent is in YOLO mode; and, for
//                              a file tool, "is a teammate editing this file?" (one editor per file). Either can stop it.
//   tool_result                PostToolUse
//   agent_settled              Stop with its last message; Interrupt when you pressed Esc; StopFailure on an error
//   session_compact            SessionStart (source: compact)
//   project_trust              the "trust this folder?" card
//   ui_prompt_start            Notification: another extension of yours is asking in its terminal
//
// pi has no permission prompts of its own: it runs what the model decides to. A CLIque agent that isn't in YOLO mode
// asks first all the same, for shell commands and file writes, with a card in the chat. "Always allow" there lasts for
// this process.
//
// The contract with CLIque is bin/clique.mjs's: CLIQUE_HOME (where its address and token are, read on every call, since
// an agent can outlive the CLIque that started it), CLIQUE_AGENT, CLIQUE_WORKSPACE, CLIQUE_BADGE. Started by hand without
// them, this does nothing. With CLIque closed, events go to the agent's spool and are replayed when it's back, and
// nothing is asked: a YOLO agent carries on, and one that asks first is told to wait.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const env = process.env
const agent = env.CLIQUE_AGENT ?? ''
const home = env.CLIQUE_HOME ?? ''
const BADGE = env.CLIQUE_BADGE ?? '' // the agent's own key, the same for as long as this process lives
const WORKSPACE = env.CLIQUE_WORKSPACE ?? ''
const YOLO = env.CLIQUE_YOLO === '1'
const ASK_WAIT = Number(env.CLIQUE_ASK_WAIT) || 86400 // seconds a card waits for your answer
const SPOOL_MAX = 4 * 1024 * 1024 // (core/keep.js, which this can't import: it runs inside pi)

const kept = (name) => {
  try {
    return fs.readFileSync(path.join(home, name), 'utf8').replace(/\n+$/, '')
  } catch {
    return ''
  }
}

// One request to CLIque. -> what it answered (text), or null when CLIque isn't there, said no, or took too long.
function post(route, payload, seconds = 3) {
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

// One of pi's tool calls as Claude Code's hooks name them, which is what the hub reads: who edits which file, what a
// card shows, what "working" says.
function shaped(tool, input = {}, cwd) {
  if (tool === 'bash') return { tool_name: 'Bash', tool_input: { command: String(input.command ?? '') } }
  if (tool === 'read') return { tool_name: 'Read', tool_input: { file_path: whole(input.path, cwd) } }
  if (tool === 'write') return { tool_name: 'Write', tool_input: { file_path: whole(input.path, cwd), content: clip(input.content, 4000) } }
  if (tool === 'edit') {
    const edits = (Array.isArray(input.edits) ? input.edits : [input]).slice(0, 20).map((e) => ({ old_string: clip(e?.oldText, 2000), new_string: clip(e?.newText, 2000) }))
    // one change is Claude Code's Edit, several its MultiEdit: what a card shows, and what "working" says
    return edits.length === 1 ? { tool_name: 'Edit', tool_input: { file_path: whole(input.path, cwd), ...edits[0] } } : { tool_name: 'MultiEdit', tool_input: { file_path: whole(input.path, cwd), edits } }
  }
  if (tool === 'grep') return { tool_name: 'Grep', tool_input: { pattern: String(input.pattern ?? ''), ...(input.path && { path: whole(input.path, cwd) }) } }
  if (tool === 'find') return { tool_name: 'Glob', tool_input: { pattern: String(input.pattern ?? ''), ...(input.path && { path: whole(input.path, cwd) }) } }
  if (tool === 'ls') return { tool_name: 'LS', tool_input: { path: whole(input.path ?? '.', cwd) } }
  let small = {}
  try {
    small = JSON.parse(clip(JSON.stringify(input ?? {}), 4000))
  } catch {} // (too long to keep whole: the card and the chat do without its arguments)
  return { tool_name: String(tool), tool_input: small }
}

// What an assistant message says, as text.
const words = (message) => (Array.isArray(message?.content) ? message.content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n').trim() : '')

// Is this one command, with nothing joined on (&&, |, ;), sent elsewhere (>) or put in by the shell ($(…), backticks)?
// What's inside quotes doesn't count, except a substitution inside double quotes, which the shell still runs.
export function oneCommand(command) {
  let line = String(command ?? '').trim()
  if (!line || /[\n\r]/.test(line)) return false
  line = line.replace(/'[^']*'/g, "''")
  if (/"(?:[^"\\]|\\.)*(?:\$\(|`)(?:[^"\\]|\\.)*"/.test(line)) return false
  line = line.replace(/"(?:[^"\\]|\\.)*"/g, '""')
  return !/[;&|`<>]|\$\(/.test(line)
}

// The start of a command, which "always allow" goes by: `npm test -- cart` -> "npm test", `ls -la src` -> "ls". A
// program with commands of its own (git, npm) is allowed one command at a time. Never: a command joined to another,
// or one that runs whatever it's handed (a shell, sudo, an interpreter given code), which would allow everything.
const WITH_COMMANDS = new Set(['git', 'gh', 'npm', 'pnpm', 'yarn', 'bun', 'npx', 'cargo', 'go', 'docker', 'kubectl', 'brew', 'pip', 'pip3', 'uv', 'dotnet', 'swift', 'gradle', 'mvn', 'make', 'xcrun'])
const RUNS_ANYTHING = new Set(['bash', 'sh', 'zsh', 'fish', 'dash', 'env', 'sudo', 'doas', 'xargs', 'eval', 'exec', 'time', 'nohup', 'command', 'nice', 'watch', 'ssh'])
export function prefixOf(command) {
  if (!oneCommand(command)) return null
  const [first, second] = String(command).trim().split(/\s+/)
  if (!/^[\w./@+-]+$/.test(first) || RUNS_ANYTHING.has(path.basename(first))) return null
  if (/^-(e|c|-eval|-command)$/.test(second ?? '')) return null // node -e, python -c: code, not a file
  return WITH_COMMANDS.has(first) && second && /^[a-z][\w:-]*$/i.test(second) ? `${first} ${second}` : first
}

export default function cliqueForPi(pi) {
  if (!agent || !home) return // not one of CLIque's: pi is just pi
  let last = null // the last assistant message of the run that's ending
  const allowed = { prefixes: new Set(), edits: false } // what you said "always" to, for this process
  const at = (ctx) => {
    let id, file
    try {
      id = ctx.sessionManager.getSessionId()
      file = ctx.sessionManager.getSessionFile()
    } catch {}
    return { ...(id && { session_id: id }), ...(file && { transcript_path: file }), cwd: ctx.cwd }
  }
  // One after another, in the order they happened: a step's report mustn't land after the end of its turn. pi isn't
  // kept waiting for any of them.
  let line = Promise.resolve()
  const hook = (name, ctx, more = {}) => {
    const payload = { hook_event_name: name, ...at(ctx), ...more }
    line = line.then(async () => {
      if ((await post('hook', payload)) === null) spool(payload)
    })
    return line
  }
  // A card in the chat, and your answer to it. -> { allow, always (which "always" you picked), why } or null when no
  // answer came (CLIque closed, or the wait ran out).
  const ask = async (ctx, tool, suggestions = []) => {
    const said = await post('ask', { hook_event_name: 'PermissionRequest', ...at(ctx), ...tool, permission_suggestions: suggestions }, ASK_WAIT)
    try {
      const d = JSON.parse(said).hookSpecificOutput.decision
      return { allow: d.behavior === 'allow', always: d.updatedPermissions?.[0] ?? null, why: String(d.message ?? '') }
    } catch {
      return null
    }
  }
  // How full its conversation is, in the shape Claude Code's status line reports it (core/context.js fromStatusLine).
  const context = (ctx) => {
    let usage
    try {
      usage = ctx.getContextUsage()
    } catch {}
    if (!usage?.contextWindow) return
    const said = at(ctx)
    line = line.then(() => post('status', { ...said, context_window: { context_window_size: usage.contextWindow, used_percentage: usage.percent, current_usage: { input_tokens: usage.tokens ?? 0 } } }))
  }

  pi.on('session_start', (event, ctx) => void hook('SessionStart', ctx, { source: event.reason === 'new' ? 'clear' : event.reason === 'startup' ? 'startup' : 'resume' }))
  pi.on('session_compact', (_event, ctx) => void hook('SessionStart', ctx, { source: 'compact' }))
  pi.on('before_agent_start', (event, ctx) => {
    last = null
    hook('UserPromptSubmit', ctx, { prompt: String(event.prompt ?? '') })
  })
  // typed while it works: pi takes it into the run it's in (a new run has before_agent_start, above)
  pi.on('input', (event, ctx) => {
    if (event.streamingBehavior === 'steer' && event.source !== 'extension') hook('UserPromptSubmit', ctx, { prompt: String(event.text ?? '') })
  })

  pi.on('tool_call', async (event, ctx) => {
    const tool = shaped(event.toolName, event.input, ctx.cwd)
    const writes = event.toolName === 'write' || event.toolName === 'edit'
    const runs = event.toolName === 'bash'
    if (!YOLO && (writes || runs)) {
      const command = runs ? String(event.input?.command ?? '') : ''
      const prefix = runs ? prefixOf(command) : null
      // `clique …` is how it talks to its teammates: never asked, as for the other CLIs
      const free = runs ? (/^\s*clique(\s|$)/.test(command) && oneCommand(command)) || (prefix !== null && allowed.prefixes.has(prefix)) : allowed.edits
      if (!free) {
        const suggestions = runs
          ? prefix ? [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: `${prefix}:*` }] }] : []
          : [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
        const answer = await ask(ctx, tool, suggestions)
        if (!answer) return { block: true, reason: 'CLIque, which asks the user before this runs, could not be reached. Wait, and try again once it is back.' }
        if (!answer.allow) return { block: true, reason: answer.why || 'The user said no.' }
        if (answer.always) (runs ? prefix && allowed.prefixes.add(prefix) : (allowed.edits = true))
      }
    }
    if (!writes) return
    // one editor per file: a teammate that's editing it has it until its turn ends
    const said = await post('lease', { hook_event_name: 'PreToolUse', ...at(ctx), ...tool })
    try {
      const d = said && JSON.parse(said).hookSpecificOutput
      if (d?.permissionDecision === 'deny') return { block: true, reason: String(d.permissionDecisionReason ?? 'A teammate is editing that file.') }
    } catch {}
  })
  pi.on('tool_result', (event, ctx) => void hook('PostToolUse', ctx, { ...shaped(event.toolName, event.input, ctx.cwd), ...(event.isError && { tool_error: true }) }))

  pi.on('agent_end', (event, ctx) => {
    last = (event.messages ?? []).findLast((m) => m?.role === 'assistant') ?? last
    context(ctx)
  })
  // pi won't go on by itself now (no retry, no compaction, nothing queued): the turn is over
  pi.on('agent_settled', (_event, ctx) => {
    const said = words(last)
    if (last?.stopReason === 'aborted') return void hook('Interrupt', ctx)
    if (last?.stopReason === 'error') return void hook('StopFailure', ctx, { error: 'error', last_assistant_message: clip(last.errorMessage || said, 2000) })
    hook('Stop', ctx, { last_assistant_message: said })
  })

  // A folder with settings, extensions or skills of its own for pi: whether to load them is yours to say, in the chat.
  // A decision pi already has for the folder stands. With no answer, they're left out this time.
  pi.on('project_trust', async (event, ctx) => {
    try {
      // (trust.json: { "<folder>": true or false }, and the closest one on the way up counts)
      const dirs = Object.keys(JSON.parse(fs.readFileSync(path.join(env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent'), 'trust.json'), 'utf8')) ?? {})
      const cwd = fs.realpathSync(event.cwd)
      if (dirs.some((dir) => cwd === dir || cwd.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep))) return { trusted: 'undecided' }
    } catch {}
    const answer = await ask(ctx, { tool_name: 'TrustFolder', tool_input: { folder: event.cwd } }) // (no session yet: at() does without)
    if (!answer) return { trusted: 'no' }
    return { trusted: answer.allow ? 'yes' : 'no', remember: true }
  })

  // another extension of yours put up a question of its own: the hub looks at its screen and makes a card of it
  pi.on('ui_prompt_start', (event, ctx) => void hook('Notification', ctx, { notification_type: 'ui_prompt', message: String(event.title || 'asks something in its terminal') }))
}
