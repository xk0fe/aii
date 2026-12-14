// The brain: agents, their status, inboxes, the shared feed and routing. No Electron in here.
import { EventEmitter } from 'node:events'
import { Worker } from 'node:worker_threads'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { vibeReminder } from './vibe.js'
import { SYSTEM_AGENT, SYSTEM_AGENT_CHOICES, systemAgentHello } from './system-agent.js'
import { adapters, ASK_WAIT, RESUME_ASK, TRUST } from './adapters.js'
import { providersFrom, expandEnv, discoverCodex, discoverPi, discoverOpencode, isOffered } from './providers.js'
import { accountsIn, accountOf, accountEnv, accountArgs, accountDir, prepare as prepareAccount } from './accounts.js'
import { sessionOf, sessionRoot } from './sessions.js'
import { generatePrompt, quickAsk } from './promptgen.js'
import { pathKey, resolveCommand, which, withTools } from './launch.js'
import { Tickets, ticketLine, ticketText, fixPrompt, triagePrompt, quickTriagePrompt, readTriage, TASK_HELP, KINDS, priorityOf, PRIORITY_NAME, doneLine, jargonIn, REPORT_MAX } from './tickets.js'
import { Schedules, inRepo } from './schedules.js'
import { Memory, memoryPrompt, memoryNews, textsOf, keptBy } from './memory.js'
import { taskPolicy, budgetReason, effortRank, policyText } from './task-policy.js'
import { addSpan, addStep, addFile, clearGitFiles, addCheck, addShare, addHelper, renameWho, inFolder, isCheck } from './tasktime.js'
import { reviewTicket, readReviewPull } from './taskreview.js'
import { recoverMerges } from './merges.js'
import { Pulls } from './pulls.js'
import { Changes } from './changes.js'
import { SOURCES, NAME as SKILL_NAME, listSkills, resolveSkills, readSkill, pluginFor, skillsIndex, sourceDirs, addSkill, removeSkill } from './skills.js'
import { fromStatusLine, fromCodexLog, codexLog, againstLimit, tokens as tokenCount, limitsFrom, codexLimitsFrom, limitName, spentFrom, codexSpent } from './context.js'
import { callResult } from './transcript.js'
import { screenOf, dialogOf, keyToward, screenTail } from './screen.js'
import { asksSomething, echoOf, familyOf as familyName, forClients, gistOf, inThread, nothingNew, stampAll, threadDigest, threadFields } from './threads.js'
import { processes, tree, groupsOf, noteworthy, readGroups, readSpans, leftovers, exempt, gitBash, prefixWorks, stop as stopProcesses, summary } from './procs.js'
import { Config } from './config.js'
import { HOME, movedPath, movedImages } from './home.js'
import { ROOT, GENERAL, channelName, dirOf, space, forget, renameShared, sharedNames, settle } from './workspaces.js'
import { keepFeed, keepLines, lineSize, rewriteAt, replaceFile, replaceFileAsync, BOARD_KEEP, BOARD_MAX } from './keep.js'
import { CANVAS_HELP, CANVAS_LINES, asCanvas, canvasLines, canvasTitle, typedLines, withCanvas } from './canvas.js'
import { ATTACH_USAGE, CAPTION_MAX, check as checkFiles, store as storeFiles, makeRoom, filesInBracket, sizeWords, timeWords, kindOf, ownName, shownName } from './attachments.js'
import { REACT_MAX, REACT_USAGE, REACT_WINDOW, emojiOf, justAnAck, saidWith } from './reactions.js'
import { REACTIONS_MAX } from 'clique-shared/protocol.js'
import { saversFrom, modeOf, Ledger, RESTART, writePrice, HOUR } from './savers.js'
import { defused, inBracket, pasteable, relayed } from './framing.js'
import { agentKey } from './keys.js'
import { onModelOutOf, ranOut, familyOf as modelFamily, standInFor, withModel } from './standin.js'

export { HOME } // ~/.clique (core/home.js)
export const CONFIG = path.join(HOME, 'config.json')
export const ATTACHMENTS = path.join(HOME, 'attachments')
const localDay = (t = Date.now()) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
// Files about you or this computer. A workspace's own files are in its folder (Hub.at).
const at = (file) => path.join(HOME, file)
// Where each agent's CLI writes down the process groups of the commands it runs, a file per launch (core/procs.js), in
// its workspace's folder.
const GROUPS = path.join('run', 'groups')
// How often an agent's process tree is looked at for groups bin/clique-sh doesn't see (Codex, the CLI's own children).
const TREE_CHECK = 15000
// Hook events an agent's CLI couldn't deliver while CLIque was closed (adapters.js), replayed when it's back. In the
// agent's workspace's folder.
const SPOOL = 'spool'
// What CLIque remembers of each agent at work, so it can pick them up after a restart while their terminals carried on in
// the terminal host (core/ptyhost.js): saved as things change, read back by adopt(). In the workspace's folder.
const RUNTIME = 'runtime.json'
// How far back the first look through the agents' logs goes for what their work cost (Hub.lookBack, core/backfill.js).
const LOOK_BACK_DAYS = 30
const KEEP = ['run', 'status', 'since', 'sessionId', 'transcript', 'ranOn', 'current', 'replyDue', 'turnStart', 'background', 'activity', 'readyAfter', 'resumed',
  'freshPending', 'freshWhy', 'freshLimit', 'freshFor', 'wrapUp', 'wrapFor', 'wrapNote', 'relaunch', 'promptAt', 'retrying', 'apiRetries', 'cloneOf', 'clone', 'checks',
  'trustAsk', 'trustAt', 'round', 'keyed', 'halted', 'taskNow', 'ranModel', 'ranFamily', 'saidStand', 'carry', 'outWait']

const DEFAULTS = { autopilot: true, vibe: { enabled: false, mode: 'ide' }, theme: 'system', hotkey: 'Alt+Shift+Space', agents: [] }
// What you attach yourself is copied whole, in one call (from the page, from a linked computer): this much at most.
// A bigger file isn't attached: the message box puts its path in the message instead (ui/common.js mountAttach).
export const OWN_MAX = 20 * 1024 * 1024
// An image saved with this computer's attachments, whichever workspace it's for. -> where
export function saveImage(name, type, bytes) {
  const ext = Object.hasOwn(IMAGE_TYPES, type) && IMAGE_TYPES[type]
  if (!ext) throw new Error('only PNG, JPEG, GIF and WebP images')
  if (bytes.length > OWN_MAX) throw new Error(`${name || 'image'} is over 20 MB`)
  fs.mkdirSync(ATTACHMENTS, { recursive: true })
  const file = path.join(ATTACHMENTS, `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}.${ext}`)
  fs.writeFileSync(file, Buffer.from(bytes))
  return file
}
// Any other file you attach (a document, a log, a recording), saved there too under the name it had, so the agent that
// opens it and you in Finder can tell what it is: <day>-<8 hex>_<name> (core/attachments.js ownName).
// Not a phone's to call: a phone sends pictures (core/remote.js). -> where
export function saveFile(name, bytes) {
  if (!(bytes instanceof Uint8Array)) throw new Error('send the file as bytes')
  if (bytes.length > OWN_MAX) throw new Error(`${shownName(String(name ?? ''))} is over 20 MB`)
  fs.mkdirSync(ATTACHMENTS, { recursive: true })
  const file = path.join(ATTACHMENTS, `${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}_${ownName(name ?? '')}`)
  fs.writeFileSync(file, Buffer.from(bytes))
  return file
}
// What a message's attachments are called when it has no words of its own, and to the agent that gets them: images
// when every one is a picture, files otherwise.
const attachedAs = (files) => (files.every((p) => kindOf(p) === 'image') ? 'image' : 'file')

// config.json, for every workspace's hub to share. A file from before today's layout (core/workspaces.js settle) is
// copied once as it was, and reads in today's: the first save writes it.
const BEFORE = at('config.before-layout-2.json')
export const openConfig = (also) => new Config(CONFIG, DEFAULTS, {
  settle: (data) => {
    if (settle(data, { hadFiles: fs.existsSync(at('feed.jsonl')) }) && !fs.existsSync(BEFORE)) {
      try {
        fs.copyFileSync(CONFIG, BEFORE)
      } catch {}
    }
    also?.(data)
  },
})
const AGENT_KEYS = ['system', 'area', 'prompt', 'images', 'skills', 'skillFolders', 'mention', 'provider', 'cli', 'model', 'effort', 'tier', 'cwd', 'args', 'yolo', 'off', 'avatar', 'contextLimit', 'onContextLimit', 'clones', 'shared', 'account', 'memory']
const RESERVED = new Set(['you', 'any', 'clique', 'crew']) // (crew: what the app called itself in chats before its rename)
// an unquoted # starts a comment in the shell, and `clique post` is all that arrives
const POST_USAGE = 'usage: clique post <channel> "message" (the name alone: an unquoted # starts a shell comment)'
const SUB_TOOLS = new Set(['Agent', 'Task']) // Claude Code's sub-agent tool ("Task" in older versions)
// The tools that run a shell command (Claude Code's Bash and PowerShell, Codex's shell): what they change, no file tool announces.
const SHELL_TOOLS = /^(Bash|PowerShell|shell|exec_command|local_shell)$/i
const SUB_LINGER = 6000 // a finished sub-agent stays in the live view this long
// A clone with nothing to do waits this long before it goes away, in case a teammate's answer is on its way.
const CLONE_LINGER = 5 * 60000
export const MAX_CLONES = 5
// An idle CLI draws nothing; one still starting up or finishing a turn (a hook's spinner) keeps drawing. A message
// waits for this much quiet before it's typed, but never longer than SETTLE_MAX.
const SETTLE_QUIET = 700
const SETTLE_MAX = 20000
// A question answered from the chat is still up in the agent's terminal until the answer has reached its CLI, which
// then takes it down. Nothing is typed into that terminal until this long after: what's typed in the same instant is
// lost under the question (seen with Claude Code 2.1.326: a message sent now, typed as the card was answered, never
// reached the turn).
const ANSWER_SETTLE = 1500
// Enter again until the CLI reports the prompt, then call for help: about three minutes in all.
const PICKUP_WAITS = [2500, 3000, 5000, 10000, 20000, 30000, 60000, 60000]
// How long `clique ask` holds on for the answer before the asker carries on (the answer then comes as a message).
// Under Claude Code's two minutes for a shell command, so the command ends on its own terms.
export const ASK_HOLD = 100000
// A file an agent edits is its own until its turn ends. One it hasn't touched for this long is free again, in case
// a turn's end went unreported.
const LEASE_STALE = 30 * 60000
// A turn an API error cut short: the errors that pass, which CLIque answers with "continue", and how long it waits
// before each try. After the last one it calls you.
const PASSING_ERRORS = new Set(['server_error', 'overloaded', 'unknown', 'max_output_tokens'])
const API_RETRY = [20000, 60000, 180000]
// A model that ran out (core/standin.js): one that didn't say when it's back is tried again after this long, and one that
// did a moment after its reset time (a clock that's a little behind the server's mustn't get the same refusal again).
const OUT_UNKNOWN = 24 * 3600000
const RESET_SLACK = 60000
// (setTimeout's longest: a wait past it is made in steps)
const TIMER_MAX = 2 ** 31 - 1
// How often an open question looks at its agent's transcript, in case Claude Code settled it by itself (see watchAsk).
const ASK_CHECK = 5000
// Answering a trust question from the chat (Hub.pickTrust): not before this long after it asked, a look at its screen
// this long after it last drew, again after PICK_WAIT if it doesn't, and at most PICK_KEYS arrow keys.
const TRUST_SETTLE = 1500
const PICK_SETTLE = 300 // (Claude Code ignores keys for 150 ms after it draws)
const PICK_WAIT = 1000
const PICK_KEYS = 4
// Questions in an agent's terminal that no hook brings (see screenTick): looked for every SCREEN_LOOK, in a terminal
// that has drawn nothing for SCREEN_QUIET while its agent is at work, starting or waiting on you; looked at again
// SCREEN_SETTLE after it draws while one is up; a Notification hook's dialog is drawn by NOTE_LOOK after it.
const SCREEN_LOOK = 2500
const SCREEN_QUIET = 4000
const SCREEN_SETTLE = 700
const NOTE_LOOK = 600
// A menu answered from the chat is still on screen until its CLI redraws: no card for it again this soon.
const SCREEN_DONE = 10000
// What a card for a terminal with no menu on it offers (screenAsk with force), besides a line to type into it
const SCREEN_KEYS = [
  { label: 'Press Enter', description: 'As if you pressed it in its terminal' },
  { label: 'Press Esc', description: 'Backs out of what it shows' },
]
const CONTINUE = 'continue'
// An account's usage limits: crossing these (percent of a window) is said once each, in the chat and as a notification.
// At NEAR_LIMIT of its 5-hour or weekly window, routing prefers agents on other providers among equal area matches.
const LIMIT_WARN = [80, 95]
const NEAR_LIMIT = 90
// The spend check-in (see Hub.checkIn), as config.json has it: checkIn: { at: { claude: 5, codex: 5000000 }, then: 'tell' }.
// at: per provider, in the unit its CLI reports (core/providers.js meter); a provider that isn't there never checks in,
// and nothing is there until you pick it. then: 'ask' (a card, and hand-offs wait for your answer) or 'tell' (a line
// and a notification, nothing held). -> { at: { id: value > 0 }, then }
export const checkInOf = (config) => {
  const c = config?.checkIn
  const at = Object.fromEntries(Object.entries(c?.at && typeof c.at === 'object' ? c.at : {}).filter(([, v]) => typeof v === 'number' && v > 0 && Number.isFinite(v)))
  return { at, then: c?.then === 'tell' ? 'tell' : 'ask' }
}
// Said to an agent whose hand-off waits for your answer to a check-in, or was stopped by it.
const CHECK_IN_HELD = "CLIque is checking with the user before this work uses more. It goes on if they say keep going, so don't send it again: finish your turn."
const CHECK_IN_STOPPED = 'the user stopped this work at the spend check-in. Finish your turn and wait for them.'
// The pace forecast (paceOf): readings this recent give the 5-hour window's pace right now; the heads-up that a window
// runs out before it resets comes once it's less than a quarter of the window away (weekly: under 42 hours).
const RECENT = 20 * 60000
const PACE_WARN = 0.25
// What can take a reaction (Hub.react): something somebody said.
const REACTABLE = new Set(['msg', 'reply', 'note'])
// What the chat shows for a turn that answered a message without a word (see Stop).
const NO_WORDS = 'Finished without a final message. Its terminal shows what it did.'
// Asked before a new conversation that the context limit starts (see freshWhenDone).
const WRAP_UP = "[clique] Your conversation passed its context limit, so a new one starts after this reply. If your task isn't finished, write down where it stands for your next conversation: the worktree and branch, what's done, what's left, and anything you had running. Under 80 words. If it's all finished, reply with just: done"
// A task in progress counts as stalled once the agent on it has been idle this long (stallMinutes in config.json, 0 for
// never) with no word on the task. Three times as long when it left something running in the background, which calls
// it back when it's done. Looked at once a minute.
const STALL_MINUTES = 10
// boardNew: a conversation's first `clique board` shows this many of the newest notes, and a note is kept to this many
// characters (one decision, interface or gotcha).
const BOARD_FIRST = 20
const NOTE_MAX = 800
const STALL_CHECK = 60000
// An agent with nothing to do gives up its terminal after this long (restMinutes in config.json, 0 to keep them up).
// That costs no tokens: a resumed conversation reads the cache as the running one would have (measured 2026-11-06 on
// Claude Code 2.1.319 and Codex 0.166, across rests, new commits, new teammates and edited instructions files).
const REST_MINUTES = 10
// What a CLI itself keeps going once it has taken a prompt: it goes when the CLI goes (see leftRunning).
const HELPER = /^(caffeinate|codex-code-mode-host|conhost|OpenConsole)(\.exe)?$/i
// A CLI that doesn't say when it's up (Codex) but hasn't drawn anything yet is given this long before it counts as ready
// anyway: what's typed before its trust question shows answers that question.
const READY_MAX = 30000
// A CLI that hasn't said it's up this long after it started, with no question CLIque knows on its screen, is held up by
// something there (a question a newer CLI asks first, say): the chat says so once (watchStart).
const START_QUIET = 60000
// Stop (Hub.interrupt): the key that ends a turn in Claude Code and in Codex, and how CLIque makes sure it did. A CLI at
// work keeps drawing (its spinner, several times a second); one that stopped falls silent. So a turn counts as stopped
// once its terminal has been quiet for STOP_QUIET, no sooner than STOP_SETTLE after the key (Claude Code redraws its
// prompt box about a second after it's interrupted), or at once when the CLI says so itself (Codex's Interrupt hook).
// Still drawing STOP_AGAIN after the key: it's pressed again, up to STOP_PRESSES times in all.
const ESC = '\x1b'
const CTRL_C = '\x03'
const STOP_TICK = 300
const STOP_SETTLE = 1200
const STOP_QUIET = 700
const STOP_AGAIN = 2500
const STOP_PRESSES = 3
// Claude Code quits on a second Ctrl+C within a moment of the first: CLIque never sends two this close together, nor one
// right after you typed in its terminal.
const CLEAR_APART = 5000
const STOP_WORDS = new Set(
  'a an and are as at be but by can could do for from has have if in into is it me my no not of on or our please should so that the this to up us we with would you your'.split(' '),
)

// One workspace's clique (core/workspaces.js): its agents as they work there, its chat, notes and tasks. CLIque runs one
// per workspace, all on the one config.json (config) and local server (token).
export class Hub extends EventEmitter {
  agents = new Map() // name -> agent; clones too (iris.2), with cloneOf: 'iris'
  pinned = new WeakSet() // messages that only one particular clone (or the original) should take
  url = null
  parked = false // started, but its agents only run once it's opened (see start)
  carryOn = new Set() // renamed while running: starts again under the new name even here parked (see renameAgent)

  // config, token, usage, samples, locks: what every workspace's hub shares (one of each of its own when it's the only
  // hub).
  constructor(runner, { bin, workspace = ROOT, config, token, usage, samples, locks }) {
    super()
    this.ws = workspace
    this.dir = dirOf(HOME, workspace)
    fs.mkdirSync(ATTACHMENTS, { recursive: true })
    fs.mkdirSync(this.at(GROUPS), { recursive: true })
    this.bin = bin
    this.token = token ?? randomBytes(16).toString('hex')
    this.sessions = readJSON(this.at('sessions.json')) ?? {}
    // Every conversation this workspace's agents have had: session id -> the agent's name (ran.json). The Usage view
    // goes by it to say which workspace a log's tokens were used in (sessionsRun): a shared agent works in several,
    // and its logs don't say which.
    this.ran = readJSON(this.at('ran.json')) ?? {}
    // The logs that came here with an agent moved from another computer: path -> how long each was when it arrived
    // (arrived.json). That much was used on the computer it came from, which counts it: the Usage view here doesn't.
    this.arrived = readJSON(this.at('arrived.json')) ?? {}
    this.stats = readJSON(this.at('stats.json')) ?? {}
    // The chat (core/keep.js says how much of it is kept). feedFile: how much feed.jsonl holds, amendments included,
    // and when it's written anew (see save); sizes: each line's length there, worked out once.
    const { feed, lines, bytes } = loadFeed(this.at('feed.jsonl'), runtimeIds(readJSON(this.at(RUNTIME))))
    this.feed = feed
    this.sizes = new WeakMap()
    this.feedFile = { lines, bytes, at: rewriteAt(feed.length, feed.reduce((n, e) => n + this.sizeOf(e), 0)) }
    this.asks = new Map() // feed id of an open question -> { resolve, name, cli, input }
    // Right of way (see question): what each `clique ask` is still owed, and which agent edits which file.
    this.calls = new Map() // id (the question's feed id) -> { id, msg, from, to, parent, at, hold, remote }
    this.openThreads = new Map() // thread id -> when something was last said in it, until it goes quiet (threadTick)
    // A file, or a simulator, is one thing whichever workspace's agent uses it: every workspace's hub shares these, and
    // each entry says whose workspace (ws) its holder works in (see hubOf).
    this.locks = locks ?? { files: new Map(), held: new Map(), waits: [] }
    this.leases = this.locks.files // absolute path (see fileKey) -> { name, ws, at }
    this.held = this.locks.held // a thing only one agent can use at a time (clique lease), lowercased -> { thing, name, ws, why, at }
    this.leaseWaits = this.locks.waits // `clique lease`s waiting for a thing someone else has: { key, from, ws, thing, why, resolve }
    this.runs = new Map() // launch id -> { name, file, pid, at }: each CLI process and the file of groups it started
    this.turnedAway = new Set() // "who:file" told this turn that a file is taken, so the chat says it once
    this.saving = Promise.resolve() // feed.jsonl appends, one after another (an answer must land after its card)
    this.tickets = new Tickets(this.at('tickets.json'))
    recoverMerges(this.tickets)
    // Older tracked messages already recorded their delivery ids.
    for (const t of this.tickets.all) {
      if (!t.origin && t.messages?.length) t.origin = this.taskOrigin(t.messages[0])
    }
    // what each task changed, for its review (core/changes.js): kept as long as the task is on the board
    this.changes = new Changes(this.at('changes'))
    this.changes.sweep(this.tickets.all.map((t) => t.id))
    this.wrote = new Map() // a file (see fileKey) -> { task, at }: the last file tool to write it, and for which task
    this.keeping = Promise.resolve() // what tasks changed, written down one turn's end after another (see keepAfter)
    this.schedules = new Schedules(this.at('schedules.json')) // messages to send later, or on a repeat (core/schedules.js)
    this.memory = new Memory(this.at('memory.json')) // what the workspace keeps for every conversation (core/memory.js)
    this.stalls = new Map() // task id -> { at, told }: CLIque reminded its agent at `at`, or (told) called you
    // Each agent's current conversation: when it started, tasks in it, compactions, and how full it is.
    this.convos = readJSON(this.at('conversations.json')) ?? {}
    // Unread replies: up to when you've read each agent's. A first run starts from now, so old history isn't "new".
    this.reads = readJSON(this.at('reads.json')) ?? { since: Date.now(), agents: {} }
    // Each provider's usage limits, as its agents' status lines last reported them (see setUsage). Your accounts', so
    // every workspace's hub shares them.
    this.usage = usage ?? readJSON(at('usage.json')) ?? {}
    // ...and the recent readings of each window, for its pace (see sample): every workspace's agents add to the one record
    this.samples = samples ?? {}
    // What this workspace's work has cost: the last running totals of each CLI process and of each session (so nothing
    // is counted twice), and its spend per hour of each day (for "usual by now"). See countSpend.
    this.spend = { runs: {}, sessions: {}, hours: {}, ...readJSON(this.at('spend.json')) }
    // What the token savers did, and spend under each mix of them that was on (core/savers.js).
    this.ledger = new Ledger(this.at('savers.json'))
    this.fellBack = new Set() // tasks quick triage handed to the triage agent after all
    this.useRunner(runner)
    // the only hub (no CLIque around it): its config.json has this workspace, and what's wrong with the file is said here
    this.cfg = config ?? openConfig((data) => {
      if (space(data, workspace)) return
      data.workspaces = [{ id: workspace, name: 'Workspace', members: {} }, ...(Array.isArray(data.workspaces) ? data.workspaces : [])]
    })
    this.onConfig = () => this.apply()
    this.onProblem = (text) => this.post({ kind: 'event', from: 'clique', text })
    this.cfg.on('change', this.onConfig)
    if (!config) this.cfg.on('problem', this.onProblem)
    if (!this.cfg.tried) this.cfg.load()
    if (!this.space) this.apply() // read before this hub was made, or unreadable: as it is
    this.resumeCheckIns()
  }

  // The workspace is gone from config.json (apply has stopped its agents already): what's pending is saved, and this
  // hub stops listening.
  dispose() {
    this.cfg.off('change', this.onConfig)
    this.cfg.off('problem', this.onProblem)
    this.pulls?.merges.dispose()
    this.runner.dispose?.()
    clearInterval(this.stallTimer)
    clearInterval(this.threadTimer)
    clearInterval(this.screenWatch)
    clearTimeout(this.modelsTimer)
    if (this.statsTimer) this.saveStats()
    this.saveTaskTime()
    this.saveConvos(true)
    this.saveSpend(true)
    this.ledger.save(true)
    // its agents were just stopped (apply), but their CLIs end after this hub stops listening: what they left running
    // is swept once they've had a moment to go
    const runs = [...this.runs.keys()]
    if (runs.length) setTimeout(() => runs.forEach((id) => this.sweep(id)), 4000).unref?.()
    for (const t of ['statsTimer', 'readsTimer', 'runtimeTimer', 'usageTimer', 'ticketsTimer', 'lookTimer']) clearTimeout(this[t])
    for (const a of this.agents.values()) for (const t of ['ack', 'timer', 'readyTimer', 'startTimer', 'steerTimer', 'retryTimer', 'reapTimer']) clearTimeout(a[t])
  }

  // A file of this workspace's, in its folder.
  at(...parts) {
    return path.join(this.dir, ...parts)
  }

  // config.json as it is (core/config.js). What's this workspace's in it is this.space.
  get config() {
    return this.cfg.data
  }

  // Which token savers are on (core/savers.js): config.json's `savers`, or CLIQUE_SAVERS for a benchmark run.
  get savers() {
    return saversFrom(this.config)
  }

  // The terminals: in this process (core/runner.js), or in the terminal host, where they outlive CLIque (core/ptyclient.js).
  useRunner(runner) {
    this.runner = runner
    runner.on('exit', (name, code, ms) => this.onExit(name, code, ms))
    runner.on('data', (name, data) => this.onOutput(name, data))
    runner.on('ended', (name, run) => this.sweep(run))
  }

  // survivors: terminals still running from before CLIque restarted ([{ name, tag, pid }], from the terminal host). Their
  // agents carry on where they are. The rest are resting: no terminal until there's work for them (see pump), and what
  // was still queued for them wakes them now. A parked workspace's wait until it's opened.
  start(url, { survivors = [] } = {}) {
    this.url = url
    const park = (this.parked = this.space.parked)
    this.startedAt = Date.now()
    // where agents' hooks and `clique` find CLIque: every workspace's, told apart by the X-Clique-Workspace header
    fs.writeFileSync(at('url'), url)
    fs.writeFileSync(at('token'), this.token)
    fs.chmodSync(at('token'), 0o600)
    this.keepRuntime = Boolean(this.runner.survivors)
    const adopted = this.adopt(survivors)
    this.replaySpool()
    this.sweepStale()
    if (!park) {
      for (const a of [...this.agents.values()]) {
        if (a.off || adopted.has(a.name)) continue
        if (a.cloneOf) this.dismiss(a.name) // its terminal wasn't the one CLIque knew: what it had goes back to its original
        else this.standBy(a)
      }
    }
    this.toolsLost()
    this.settleRounds() // a check-in about work that ended with the last run closes
    for (const name of adopted) {
      const a = this.agents.get(name)
      if (a?.status === 'idle') this.pump(a)
      if (a?.status === 'working') this.steer(a)
    }
    this.followModels()
    this.cfg.watch()
    this.resumeThreads()
    this.greet()
    this.stallTimer = setInterval(() => {
      this.checkStalls()
      this.restIdle().catch(() => {})
    }, STALL_CHECK)
    this.stallTimer.unref?.()
    this.threadTimer = setInterval(() => this.threadTick(), THREAD_LOOK)
    this.threadTimer.unref?.()
    this.screenWatch = setInterval(() => this.screenTick(), SCREEN_LOOK)
    this.screenWatch.unref?.()
    // the agents' logs don't say which workspace they worked in: one workspace counts what came before (the first to
    // start on a computer where none has yet)
    if (!this.spend.lookedBack && !this.others().some((h) => h.spend.lookedBack || h.lookingBack)) {
      this.lookingBack = true
      this.lookTimer = setTimeout(() => this.lookBack(), 5000)
      this.lookTimer.unref?.()
    }
    this.cfg.discovering ??= discoverCodex().then((codex) => {
      if (!codex) return
      this.cfg.discovered.codex = codex
      this.loadConfig()
    })
  }

  // ---- config ------------------------------------------------------------

  // config.json read again: every workspace's hub applies it.
  loadConfig() {
    this.cfg.load()
  }

  // This workspace's part of config.json, put into effect: agents come, go, change, start and stop to match it.
  apply() {
    const before = new Map([...this.agents].map(([n, a]) => [n, [this.launchKey(a), a.contextLimit, a.onContextLimit]]))
    this.providers = providersFrom(this.config, this.cfg.discovered)
    // Pi, once it's added (or an agent runs on it): the models it can run are asked of it, once
    if (this.url && isOffered('pi', this.config)) {
      this.cfg.discoveringPi ??= discoverPi().then((pi) => {
        if (!pi?.models.length) return void (this.cfg.discoveringPi = null) // (not there, or signed in to nothing yet: asked again next time)
        this.cfg.discovered.pi = pi
        this.loadConfig()
      })
    }
    // ...and opencode the same
    if (this.url && isOffered('opencode', this.config)) {
      this.cfg.discoveringOpencode ??= discoverOpencode().then((oc) => {
        if (!oc?.models.length) return void (this.cfg.discoveringOpencode = null)
        this.cfg.discovered.opencode = oc
        this.loadConfig()
      })
    }
    this.space = space(this.config, this.ws) ?? space({ workspaces: [{ id: this.ws, of: 'gone' }] }, this.ws) // no agents once it's gone from config.json
    // whether each CLI keeps its own memory, as last put into effect: launchKey goes by it, so the keys from before this
    // change (above) have what it was (the setting itself is changed in config.json before this runs). In a linked
    // computer's workspace there's no memory here to have instead: they do as your own settings say.
    this.cliMemory = this.space.hosted || this.space.cliMemory
    const list = this.space.agents
    for (const c of list) if (c.system) this.dressSystemAgent(c)
    const names = new Set(list.map((c) => c.name))
    for (const [name, a] of this.agents) {
      if (a.cloneOf || names.has(name)) continue // clones follow their original, below
      this.forgetAsks(name, { gone: true })
      this.forgetCalls(name, 'went away before it answered')
      this.runner.stop(name)
      this.agents.delete(name)
    }
    for (const c of list) {
      let a = this.agents.get(c.name)
      if (!a) this.agents.set(c.name, (a = { status: 'off', since: Date.now(), activity: '', inbox: [], holdUntil: 0, hookAt: 0 }))
      const home = a.name && sessionHome(a)
      for (const k of AGENT_KEYS) delete a[k]
      Object.assign(a, c)
      // A session belongs to one CLI and one folder: changing either (here, in another workspace it's in, or by hand)
      // starts a fresh conversation.
      if (home && home !== sessionHome(a)) this.saveSession(a.name, null)
      // config.json decides on/off, whether it was toggled in the UI or edited by hand.
      if (a.off && a.status !== 'off') {
        this.runner.stop(a.name)
        this.setStatus(a, 'off')
      } else if (!a.off && a.status === 'off' && this.url && (!this.parked || this.carryOn.has(a.name))) {
        // on again, or new: it rests until there's work for it. One renamed while it ran carries on under its new name.
        if (this.carryOn.delete(a.name)) this.launch(a)
        else this.standBy(a)
        this.startWaiting(a)
      }
    }
    // Clones work with their original's settings. One whose original was removed, renamed or turned off goes too.
    for (const c of this.clones()) {
      const base = this.agents.get(c.cloneOf)
      if (!base || base.off) this.dismiss(c.name)
      else this.dress(c, base)
    }
    // New launch settings (from the UI, another workspace the agent is in too, or by hand): a running agent and its
    // clones start again with them, each resuming its conversation, as soon as they're free. And a lower context limit
    // may be passed already.
    for (const [n, [key, limit, onLimit]] of before) {
      const a = this.agents.get(n)
      if (!a) continue
      if (this.runner.running(n) && this.launchKey(a) !== key) this.relaunchWhenFree(a)
      if (a.contextLimit !== limit || a.onContextLimit !== onLimit) this.checkLimit(a)
    }
    // busyCheck switched on or off: what a running agent checks before building is in its system prompt, so it starts
    // again with the new one once it's free. A teammate coming or going doesn't count (a lone agent's 'none' and 'busy'):
    // that would rewrite its whole cache for one line, so it waits for its next launch.
    for (const a of this.agents.values()) if (a.checks && this.runner.running(a.name) && (a.checks === 'full') !== (this.checksFor(a) === 'full')) this.relaunchWhenFree(a)
    // parked or opened in config.json, from the app or by hand
    if (this.url && this.space.parked !== this.parked) this.space.parked ? this.park() : this.unpark()
    if (this.url) this.followModels() // ("When a model runs out" changed by hand, say)
    this.changed()
  }

  // Opened: its agents that are on rest, and each picks up its conversation once there's work for it. What waited for
  // them while it was parked wakes them now.
  unpark() {
    if (!this.parked) return
    this.parked = false
    this.greet()
    for (const a of [...this.agents.values()].filter((x) => !x.off && !x.cloneOf && !this.runner.running(x.name))) {
      this.standBy(a)
      this.startWaiting(a)
    }
    this.changed()
  }

  // Parked: its agents stop, and their conversations wait for it to open again. Clones go home first, so what they had
  // queued waits with their original.
  park() {
    const running = [...this.agents.values()].filter((a) => !a.cloneOf && (a.status !== 'off' || this.runner.running(a.name)))
    if (this.parked && !running.some((a) => this.runner.running(a.name))) return
    this.parked = true
    // the agents first, so what their clones had queued waits with them instead of being typed into a terminal that's
    // about to stop
    const stopping = running.filter((a) => a.status !== 'resting')
    for (const a of running) {
      this.forgetAsks(a.name)
      this.forgetCalls(a.name, 'its workspace was parked before it answered')
      // what it leaves running is stopped as always, without a line each: parking stops everything on purpose
      const run = this.runs.get(a.run)
      if (run) run.quiet = true
      this.runner.stop(a.name)
      this.setStatus(a, 'off')
    }
    for (const c of this.clones()) {
      const run = this.runs.get(c.run)
      if (run) run.quiet = true
      this.dismiss(c.name)
    }
    if (stopping.length) this.post({ kind: 'event', from: 'clique', text: `went to sleep: ${atNames(stopping.map((a) => a.name))} stopped, and pick up their conversations when it wakes` })
    this.changed()
  }

  // How this workspace is doing, for the switcher: its agents, who's at work or waiting on you, the replies you haven't
  // read (as its chat counts them), and a few faces.
  // An agent counts as working while it or any of its clones does; each one waiting on you counts.
  summary() {
    const all = this.ordered().filter((a) => !a.cloneOf)
    const agents = all.filter((a) => !a.system) // who you've put here: every workspace has Q
    const live = all.filter((a) => !a.off && (!this.parked || this.runner.running(a.name)))
    // an agent tool's card still up needs you, even once its agent has carried on with other work
    const carded = new Set([...this.asks.values()].filter((q) => q.plan).map((q) => q.name))
    const needs = (x) => x.status === 'waiting' || carded.has(x.name)
    return {
      agents: agents.length,
      on: agents.filter((a) => !a.off).length,
      working: live.filter((a) => [a, ...this.clonesOf(a)].some((x) => x.status === 'working')).length,
      waiting: live.flatMap((a) => [a, ...this.clonesOf(a)]).filter(needs).length,
      unread: forClients(this.feed).filter((e) => e.kind === 'reply' && e.from !== 'you' && !inThread(e) && e.ts > this.readTo(e)).length,
      faces: agents.filter((a) => !a.off).slice(0, 4).map((a) => ({ name: a.name, avatar: a.avatar, status: this.parked ? 'parked' : a.status })),
      // who's waiting on you there, so another workspace can say so
      needs: live.flatMap((a) => [a, ...this.clonesOf(a)]).filter(needs).slice(0, 4).map((x) => ({ name: x.name, avatar: x.avatar ?? (x.cloneOf && this.agents.get(x.cloneOf)?.avatar), activity: x.activity })),
    }
  }

  saveConfig() {
    this.cfg.save()
  }

  // ---- Q, the system agent (core/system-agent.js) ------------------------------------------------------------------

  // His folder and, the first time, his brain: what the clique here runs on, or else whichever CLI this computer has. On
  // the first he picks, a mid-size model at low effort: he talks and hands on, and he's the one you wait for each time.
  dressSystemAgent(c) {
    c.cwd = this.at(SYSTEM_AGENT)
    try {
      fs.mkdirSync(c.cwd, { recursive: true })
    } catch {
      c.cwd = os.tmpdir() // something else has that name there: an empty folder is all he needs
    }
    c.args = this.systemAgentFlags(c)
    const mine = this.space.def(c.name)
    if (mine.name !== c.name) {
      mine.name = c.name
      // new under this name: anything kept here for an agent that had it before him isn't his
      if (this.sessions[c.name]) this.saveSession(c.name, null)
      delete this.stats[c.name]
    }
    if (c.provider || c.cli) return
    const ready = (id) => {
      const p = this.providers[id]
      return p && !p.missing?.length && path.isAbsolute(which(p.cli ?? id, process.env[pathKey(process.env)] ?? ''))
    }
    const clique = this.space.agents.filter((a) => !a.system).map((a) => a.provider ?? a.cli ?? 'claude')
    const found = [...clique, 'claude', 'codex'].find(ready)
    const id = found ?? 'claude'
    const brain = { provider: id, ...(id === 'claude' && { model: 'sonnet' }), ...(this.providers[id]?.efforts?.includes('low') && { effort: 'low' }) }
    // (no CLI found yet: nothing's decided, so he looks again next time)
    if (found) for (const [k, v] of Object.entries(brain)) this.space.set(c.name, k, v)
    Object.assign(c, brain, { args: this.systemAgentFlags({ ...c, ...brain }) })
  }

  // On Claude Code he has a shell for `clique` and nothing else: no file tools, no sub-agents, none of your tool servers. So
  // he can't quietly edit something, and every message of his costs less, with far fewer tool definitions to keep in its
  // cache. (Codex has no such switch: there it's his empty folder and his instructions.)
  systemAgentFlags(c) {
    if ((this.providers[c.provider ?? c.cli ?? 'claude']?.cli ?? 'claude') !== 'claude') return []
    return ['--tools', process.platform === 'win32' ? 'Bash,PowerShell' : 'Bash', '--strict-mcp-config']
  }

  systemAgent() {
    return [...this.agents.values()].find((a) => a.system) ?? null
  }

  // Whether what you send without naming anyone should go to him now. Not while he can't take it soon: asking you something
  // in his terminal, stuck starting, or with his account at its limit. Auto picks then, as it does with him off.
  systemAgentReady(now = Date.now()) {
    const a = this.systemAgent()
    if (!a || a.off || a.moving || a.resumeAsk || (a.trustAsk && !a.trustPick)) return false
    if (a.status === 'stopped' || a.status === 'away' || a.status === 'waiting' || a.status === 'off') return false
    if (a.status === 'starting' && now - a.since > SYSTEM_AGENT_START_MAX) return false
    if (a.status === 'resting' && !this.canStart(a)) return false
    return !this.nearLimit(this.usageKey(a))
  }

  // He can't take what's waiting for him (his CLI won't start, he was turned off, he's stuck): your messages go to whoever
  // Auto would have picked, instead of sitting in his queue while a teammate is free.
  systemAgentHandOver(a) {
    const moved = []
    for (const m of a.inbox.filter((x) => x.from === 'you' && !x.clique)) {
      const to = this.route(m.text, 'you', m.channel)
      if (!to || to === a) continue
      a.inbox.splice(a.inbox.indexOf(m), 1)
      this.amend(m, { to: to.name, auto: true, queued: true })
      moved.push(to.name)
      this.enqueue(to, m)
    }
    if (moved.length) this.post({ kind: 'event', from: a.name, text: `couldn't take what you sent, so it went to ${[...new Set(moved)].map((n) => `@${n}`).join(' ')}` })
  }

  // He says hello once, in a workspace that was going before he came along. It costs no tokens, and it's no news that needs
  // a badge: nothing's running yet. (A new workspace's chat has its welcome, which introduces him.)
  greet() {
    const a = this.systemAgent()
    if (!a || a.off || this.parked || this.space.def(a.name).greeted) return
    const going = this.feed.some((e) => (e.kind === 'msg' || e.kind === 'reply') && e.from !== a.name)
    const said = this.feed.some((e) => e.from === a.name)
    this.space.def(a.name).greeted = true
    try {
      this.cfg.save()
    } catch {
      return // settings that can't be read: nothing to keep it in, so he says it another time
    }
    if (!going || said) return
    const hi = this.post({ kind: 'reply', from: a.name, text: systemAgentHello(!this.space.agents.some((x) => !x.system)) })
    this.read({ [a.name]: hi.ts })
  }

  // The hubs of the other workspaces, for what's kept about a shared agent in each (CLIque sets this).
  others() {
    return []
  }

  // shared: whether the new agent is one of your shared ones, or this workspace's own.
  addAgent({ name, shared, ...fields }) {
    name = this.freeName(name, shared ? (n) => this.agents.has(n) || sharedNames(this.config, n).has(n) : undefined)
    const def = JSON.parse(JSON.stringify({ name, ...clean(fields) }))
    if (!shared) this.space.add(def)
    else {
      // where it works here, and whether it's on, are this workspace's
      const { cwd, off, ...who } = def
      this.space.add(who, { shared: true, member: { ...(cwd && { folder: cwd }), ...(off && { off }) } })
    }
    this.saveConfig()
    return name
  }

  freeName(raw, taken = (n) => this.agents.has(n)) {
    const name = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
    if (!name || RESERVED.has(name)) throw new Error('pick another name')
    if (taken(name)) throw new Error(`"${name}" already exists`)
    return name
  }

  // An agent out of this workspace. Its own is gone for good, and so is what this workspace kept about it. A shared one is
  // still yours, and still in the others.
  // everywhere: a shared agent off the roster and out of every workspace (Agents, or a move that didn't go through,
  // core/move.js).
  removeAgent(name, { everywhere = false } = {}) {
    if (this.agents.get(name)?.system) throw new Error(`${name} comes with every workspace, so it can't be removed. You can turn it off`)
    const kept = everywhere ? this.keptBy(name) : [this]
    if (everywhere) forget(this.config, name)
    else this.space.remove(name)
    for (const h of kept) h.forgetAgent(name)
    this.saveConfig()
  }

  // The workspaces that may have kept something about a shared agent: all but one whose own agent has that name, which is
  // another agent. (Asked before the change: renaming one changes its definition where they read it.)
  keptBy(name) {
    return [this, ...this.others()].filter((h) => h.space.shared(name) || !h.space.has(name))
  }

  // What this workspace kept about an agent that's gone: its conversation and experience here.
  forgetAgent(name) {
    this.saveSession(name, null)
    delete this.stats[name]
    this.saveStats()
  }

  // The one edit path: a patch for one agent or many at once (bulk edit in the collection).
  // `off` is saved, so it survives restarts. Launch settings restart a running agent, resuming its
  // session, as soon as it's free (see apply).
  update(names, patch) {
    names = [].concat(names)
    if (names.length === 1 && patch.name !== undefined && patch.name !== names[0]) names = [this.rename(names[0], patch.name)]
    const { name, ...fields } = clean(patch)
    for (const n of names) {
      if (!this.space.has(n)) continue
      const sys = this.agents.get(n)?.system
      for (const [k, v] of Object.entries(fields)) if (!sys || SYSTEM_AGENT_CHOICES.has(k)) this.space.set(n, k, v)
      if (sys && 'provider' in fields && !('model' in fields)) this.space.set(n, 'model', undefined) // one brain's model is nothing to another
      if ('provider' in fields) this.space.set(n, 'cli', undefined)
    }
    this.saveConfig()
  }

  // A shared agent's new name is its name in every workspace; one of a workspace's own is renamed there.
  rename(from, to) {
    if (!this.space.has(from)) throw new Error(`no agent named "${from}"`)
    if (this.agents.get(from)?.system) throw new Error(`${from} comes with every workspace, and keeps its name`)
    const shared = this.space.shared(from)
    to = this.freeName(to, shared ? (n) => this.agents.has(n) || sharedNames(this.config, from).has(n) : undefined)
    const kept = shared ? this.keptBy(from) : [this]
    if (shared) renameShared(this.config, from, to)
    else {
      this.space.def(from).name = to
      this.space.renamed(from, to)
      if (this.space.triage === from) this.space.triage = to
    }
    for (const h of kept) h.renameAgent(from, to)
    this.saveConfig() // stops `from`, starts `to` resuming the same conversation
    return to
  }

  // What this workspace keeps about an agent, under its new name: its conversation, experience, the conversation's
  // numbers, and the tasks it owns or is working on.
  renameAgent(from, to) {
    if (this.runner.running(from)) this.carryOn.add(to)
    for (const q of this.asks.values()) if ((q.plan || q.spend) && q.name === from) q.name = to // an agent tool's card: its answer finds it
    if (this.sessions[from]) this.sessions[to] = this.sessions[from]
    this.saveSession(from, null) // also writes the moved session
    for (const [id, name] of Object.entries(this.ran)) if (name === from) this.ran[id] = to // what it used before is its too
    this.saveRan()
    if (this.stats[from]) [this.stats[to], this.stats[from]] = [this.stats[from], undefined]
    this.saveStats()
    if (this.convos[from]) [this.convos[to], this.convos[from]] = [this.convos[from], undefined]
    this.saveConvos()
    for (const t of this.tickets.all) for (const k of ['owner', 'fixer']) if (t[k] === from) t[k] = to
    for (const t of this.tickets.all) if (t.contributors) t.contributors = t.contributors.map((n) => n === from ? to : n)
    for (const t of this.tickets.all) renameWho(t, from, to) // its part of each task's time too (core/tasktime.js)
    this.tickets.save()
    this.schedules.rename(from, to)
  }

  // ---- scheduled messages (core/schedules.js): what a run of one is doing now --------------------------------------

  // Is a message still being worked on? Waiting in a queue or for your OK, in the turn of an agent that's working or
  // waiting on you, or handed on to a teammate who is.
  busyWith(msg, depth = 0) {
    if (!msg || msg.dropped) return false
    // (waiting in a queue only while there's still someone to take it: an agent removed with it queued never will)
    if (msg.held || (msg.queued && Boolean(this.agents.get(msg.to) ?? this.agents.get(this.baseOf(msg.to))))) return true
    for (const a of this.agents.values()) {
      if (!['working', 'waiting', 'starting'].includes(a.status)) continue
      const has = [...(a.inbox ?? []), ...(a.serving ?? []), ...(a.expect?.msgs ?? []), ...(a.steering?.msgs ?? [])].some((m) => m?.id === msg.id)
      if (has || a.current === msg.id) return true
    }
    if (depth >= 4) return false
    return this.feed.some((e) => e.re === msg.id && e.kind === 'msg' && e.from !== 'you' && e.ts >= msg.ts && this.busyWith(e, depth + 1))
  }

  // Is a scheduled message's last run (the one sent at `at`) still going here?
  scheduleBusy(id, at) {
    return this.feed.some((e) => e.scheduled?.id === id && e.scheduled.at === at && this.busyWith(e))
  }

  // Is this agent's turn part of a scheduled message's run? The message itself, or a hand-off that came of it.
  inScheduledRun(name) {
    const a = this.agents.get(name)
    if (!a) return false
    const from = [...(a.serving ?? []), a.current && this.feed.findLast((e) => e.id === a.current)].filter(Boolean)
    for (let m of from) {
      for (let i = 0; m && i < 12; i++) {
        // (or a task that a scheduled run added: whoever picks it up is still on that run's errand)
        if (m.scheduled || (m.ticket !== undefined && this.tickets.all.find((t) => t.id === m.ticket)?.scheduled)) return true
        m = m.re ? this.feed.findLast((e) => e.id === m.re) : null
      }
    }
    return false
  }

  launchKey(a) {
    return a && JSON.stringify([this.providerOf(a)?.id, this.modelOf(a), a.effort, a.tier, a.cwd, a.args, a.yolo, a.area, a.prompt, a.images, this.accountOf(a)?.id ?? '', a.skills ?? [], a.skillFolders?.filter((x) => x.workspace === this.ws), this.cliMemoryFor(a)])
  }

  relaunchWhenFree(a) {
    // stopped on its model's limit, and given another model (by you, or by "When a model runs out"): on it goes now
    if (a.outWait && a.status === 'waiting' && this.familyOf(a, this.modelOf(a)) !== a.outWait.model) return this.carryTurn(a)
    if (a.status === 'working' || a.status === 'waiting') a.relaunch = true
    else this.launch(a)
    this.changed()
  }

  // A first draft of an agent's instructions, written by its own brain from its name and area.
  draftPrompt(agent) {
    const provider = this.providers[agent.provider ?? 'claude']
    if (!provider) throw new Error(`CLIque doesn't know how to run "${agent.provider}": pick another model for it`)
    if (provider.missing.length) throw new Error(`${provider.label} needs ${provider.missing.join(', ')} in your shell environment`)
    const teammates = [...this.agents.values()].filter((a) => a.name !== agent.name && !a.cloneOf).map((a) => `${a.name} (${a.area || 'general'})`).join(', ')
    return generatePrompt(agent, provider, teammates)
  }

  providerOf(a) {
    return this.providers[a.provider ?? a.cli ?? 'claude']
  }

  // You've seen an agent's replies up to `ts` (the chat marks what's been on screen): { name: ts }, or { 'name#channel':
  // ts } for its replies in one channel (#general's are the plain name's). A plain name from a chat that shows every
  // channel at once (a phone) is read in all of them. Names can be agents on other computers (iris@workstation): what
  // you've read is this computer's to remember.
  read(seen) {
    let moved = false
    const raise = (book, name, ts) => {
      if (!(ts > (book[name] ?? 0))) return
      book[name] = ts
      moved = true
    }
    for (const [key, at] of Object.entries(seen ?? {})) {
      const ts = Number(at)
      const [name, channel] = key.split('#')
      if (!name) continue
      if (channel && channel !== GENERAL) raise((this.reads.channels ??= {})[channel] ??= {}, name, ts)
      else raise(this.reads.agents, name, ts)
      if (channel !== undefined) continue
      const everywhere = new Set([...Object.keys(this.reads.channels ?? {}), ...this.feed.map((e) => e.channel).filter(Boolean)])
      for (const ch of everywhere) raise((this.reads.channels ??= {})[ch] ??= {}, name, ts)
    }
    if (!moved) return
    this.saveReads()
    this.changed()
  }

  // Up to when you've read an agent's replies where this one is: its channel's, or #general's.
  readTo(e) {
    const book = e.channel && e.channel !== GENERAL ? this.reads.channels?.[e.channel] : this.reads.agents
    return Math.max(this.reads.since ?? 0, book?.[e.from] ?? 0)
  }

  saveReads() {
    clearTimeout(this.readsTimer)
    this.readsTimer = setTimeout(() => {
      try {
        fs.writeFileSync(this.at('reads.json'), JSON.stringify(this.reads))
      } catch {}
    }, 500)
  }

  setAutopilot(on) {
    this.space.autopilot = on
    this.saveConfig()
  }

  // ---- lifecycle ---------------------------------------------------------

  launch(a, fresh = false) {
    this.forgetAsks(a.name)
    if (a.serving?.length) this.settleCalls(a, null, 'restarted before it answered')
    this.release(a.name)
    this.letGo(a.name)
    a.relaunch = false
    clearTimeout(a.retryTimer)
    clearTimeout(a.stopTimer)
    Object.assign(a, { stopping: null, halted: null }) // a new process: nothing of a stopped turn is left to come back
    a.retrying = false
    a.subs = new Map() // sub-agents don't outlive their process
    a.background = 0 // nor does anything else it ran
    a.subPending = []
    clearTimeout(a.readyTimer)
    clearTimeout(a.screenTimer) // (what was on the last one's screen went with it: forgetAsks closed its card)
    this.stopScreenPick(a)
    if (fresh) this.saveSession(a.name, null)
    if (fresh) this.setCarry(a, null) // (a "continue" is for the conversation a limit cut short, not a new one)
    else this.restoreCarry(a) // (one renamed, say, keeps what it was owed)
    const provider = this.providerOf(a)
    const adapter = adapters[provider?.cli]
    const fail = (text) => {
      this.runner.stop(a.name)
      this.setStatus(a, 'stopped')
      this.post({ kind: 'event', from: a.name, text })
    }
    if (!adapter) return fail(`can't start: it's set to run "${a.provider}", which CLIque doesn't know how to run. Pick another model for it in its settings`)
    if (provider.missing.length) return fail(`${provider.label} needs ${provider.missing.join(', ')} in your shell environment`)
    // the account it runs on (core/accounts.js): its CLI is pointed at that sign-in's folder
    const account = this.accountOf(a)
    if (account && this.signedIn?.(account.id) === false) return fail(`can't start: ${this.usageLabel(this.usageKey(a))} isn't signed in. Sign it in under Accounts, or pick another account for @${a.name}`)
    try {
      if (account) prepareAccount(account, provider)
    } catch (e) {
      return fail(`can't start: its account's folder couldn't be made (${e.message})`)
    }
    // its conversation lives in the folder of the account it was had on: it goes with it to the one it runs on now
    const lives = this.convos[a.name]?.account ?? ''
    if (!fresh && this.sessions[a.name] && lives !== (account?.id ?? '')) {
      const carried = this.carrySession(a, provider, lives, account)
      if (carried.ok) (this.convoOf(a).account = account?.id), this.saveConvos()
      else {
        this.saveSession(a.name, null)
        this.post({ kind: 'event', from: a.name, text: `starts a new conversation on ${this.usageLabel(this.usageKey(a))}: the one it had stayed behind (${carried.why})`, fresh: true })
      }
    }
    const resume = this.sessions[a.name]
    const session = randomUUID()
    a.checks = this.checksFor(a) // what it checks before building, as its system prompt says (see apply)
    // the model it runs on: its own, or a stand-in while its own is out (see modelRanOut)
    const model = this.modelOf(a)
    this.sayStandIn(a)
    a.ranModel = model
    a.outWait = null
    // waited for its model on an account, and has another model or account now: no more waiting
    if (a.carry?.until && (this.familyOf(a, model) !== a.carry.model || this.usageKey(a) !== a.carry.key)) this.setCarry(a, { id: a.carry.id, msgs: a.carry.msgs ?? [] })
    // the workspace's memory as this conversation has it in its instructions (see memoryAtLaunch)
    const memory = this.memoryAtLaunch(a, resume)
    const { file, args, readyAfter, trust, env: extraEnv, write } = adapter(model === a.model ? a : { ...a, model }, { resume, session, attachments: ATTACHMENTS, bin: this.bin, checks: a.checks, skills: this.skillsFor(a, provider), scratch: path.join(HOME, 'run', 'told', this.ws), memory: memory.prompt, cliMemory: this.cliMemoryFor(a) })
    // what its CLI reads from a file rather than its command line (opencode's instructions)
    try {
      for (const [to, text] of write ?? []) (fs.mkdirSync(path.dirname(to), { recursive: true }), fs.writeFileSync(to, text))
    } catch (e) {
      return fail(`can't start: its instructions couldn't be written (${e.message})`)
    }
    // the conversation this process runs (see onStatusLine). opencode names a new one itself: known from its first prompt
    a.sessionId = resume ?? (provider.cli === 'opencode' ? null : session)
    this.stopPick(a, { stale: true })
    Object.assign(a, { readyAfter, trust, trustAsk: false, trustNo: false, boot: '', upAt: 0, resumeAsk: null, promptAt: 0 }) // see onOutput
    a.resumeWatch = resume && RESUME_ASK[provider.cli] ? { ask: RESUME_ASK[provider.cli], screen: '' } : null
    a.resumed = Boolean(resume)
    // the account this process runs on: every conversation it starts (now, or after a /clear) lives in that one's folder
    a.ranOn = account?.id ?? ''
    if (!resume) this.newConvo(a)
    a.memoryLaunched = memory // (what its instructions say, whichever conversation it has: /clear starts another under them)
    if (!this.convoOf(a).memory) (this.convoOf(a).memory = memory), this.saveConvos()
    try {
      const cwd = expand(a.cwd)
      if (!fs.existsSync(cwd)) throw new Error(`folder not found: ${cwd}`)
      const run = randomUUID().slice(0, 8)
      const groups = this.at(GROUPS, `${a.name}.${run}`)
      // CLIque's tools first on PATH (on Windows under the name Windows gave PATH, so there's one), and CLIque's own runtime
      // for them (bin/clique.mjs): never ELECTRON_RUN_AS_NODE itself, which would make every Electron app the agent starts
      // run as Node.
      const env = {
        ...expandEnv(provider.env), ...extraEnv, ...accountEnv(account, provider), ...withTools(process.env, this.bin), CLIQUE_NODE: process.execPath, CLIQUE_AGENT: a.name, CLIQUE_URL: this.url, CLIQUE_BADGE: this.keyOf(a.name), CLIQUE_HOME: HOME,
        CLIQUE_GROUPS: groups, ...(provider.cli === 'claude' && shellPrefix(this.bin)),
        // CLIQUE_BADGE: its own key for CLIque's server, which says who's calling (core/keys.js). Not the token every
        // caller used to share, which is no longer in an agent's environment. (Named so that no CLI takes it for a
        // credential of yours and keeps it from the commands the agent runs: Codex's shell environment policy can leave
        // out names with KEY, SECRET or TOKEN in them.)
        // which workspace its hooks and `clique` talk to: empty for the default (as for agents started before workspaces),
        // whatever CLIque itself was started with
        CLIQUE_WORKSPACE: this.ws === ROOT ? '' : this.ws, // ROOT's files are in CLIQUE_HOME itself, where its hooks' spool is (core/adapters.js)
      }
      // the program itself on Windows, through the .cmd npm installs it as (core/launch.js)
      const command = resolveCommand(file, [...args, ...(provider.args ?? []), ...accountArgs(account, provider), ...(a.args ?? [])], { ...process.env, ...env })
      this.runner.start(a.name, { file: command.file, args: command.args, cwd, env, tag: run })
      // its own group first: what the CLI starts without a group of its own lands there
      const pid = this.runner.pid?.(a.name)
      if (pid) fs.writeFileSync(groups, `${pid} ${Math.floor(Date.now() / 1000)}\n`)
      // (helpers: pi's extensions start programs of their own as it starts, a broker that several pi sessions share,
      // say. Those aren't the agent's to be stopped with it: see noteGroups)
      this.runs.set(run, { name: a.name, file: groups, pid, at: 0, ...(provider.cli === 'pi' && { helpers: new Set() }) })
      a.run = run
      a.keyed = run // this CLI has a key of its own (see legacy)
      a.launchedAt = Date.now()
      this.setStatus(a, 'starting')
      this.readyIn(a)
      this.watchStart(a)
    } catch (e) {
      this.setStatus(a, 'stopped')
      this.post({ kind: 'event', from: a.name, text: `failed to start: ${e.message}` })
    }
  }

  // ---- skills (core/skills.js): each agent's own, on top of the ones its CLI gives every agent ----------------------

  // An agent's own skills, as its CLI takes them at launch: for Claude Code a plugin made for this agent alone (a folder
  // of links, made anew each time), for Codex a list in its instructions. One its CLI gives every agent anyway needs
  // nothing; one that's no skill on this computer is said once in the chat, and the agent starts without it.
  // -> { plugin, dirs } or { index } for the adapter, or undefined when there's nothing to hand over
  skillsFor(a, provider) {
    const names = a.skills ?? []
    const key = `${this.ws}-${a.name}`
    const cli = provider.cli ?? 'claude'
    let r = { give: [], has: [], missing: [] }
    try {
      if (names.length) r = resolveSkills(names, cli) // (an agent with none of its own: nothing is looked for)
      // Explicit shares from this project's folders or a plugin. Never scan
      // the Skills page catalogue on launch.
      for (const grant of a.skillFolders ?? []) {
        if (grant.workspace !== this.ws) continue
        const skill = readSkill(grant.dir)
        if (!skill) r.missing.push(grant.name)
        else if (![...r.give, ...r.has].some((s) => s.name === skill.name)) r.give.push(skill)
      }
    } catch {}
    const missing = r.missing.join(', ')
    if (missing && a.skillsMissing !== missing) {
      this.post({ kind: 'event', from: a.name, text: `starts without ${r.missing.length === 1 ? `its skill ${missing}, which isn't` : `${r.missing.length} of its skills (${missing}), which aren't`} on this computer. Add ${r.missing.length === 1 ? 'it' : 'them'} under Skills in its sheet, or take ${r.missing.length === 1 ? 'it' : 'them'} off its list` })
    }
    a.skillsMissing = missing
    if (cli === 'pi') return r.give.length ? { paths: r.give.map((s) => s.dir) } : undefined // (pi takes a skill's folder: --skill)
    if (cli !== 'claude') return r.give.length ? { index: skillsIndex(r.give) } : undefined
    try {
      const plugin = pluginFor(key, r.give)
      // dirs: where it may read their files. A skill is read through its link in the plugin (that's the folder Claude Code
      // names to the agent as the skill's own), and the folder it really is counts too.
      return plugin ? { plugin, dirs: [plugin, ...r.give.map((s) => fs.realpathSync(s.dir))] } : undefined
    } catch {
      return r.give.length ? { index: skillsIndex(r.give) } : undefined // no plugin could be made: they're listed for it instead
    }
  }

  // Every skill on this computer, for an agent's sheet: where each comes from, and which CLIs give it to every agent
  // by themselves (their own folder's). Read when asked: a skill added in Finder a moment ago is there.
  skillsHere() {
    const dirs = sourceDirs()
    return {
      skills: listSkills().map(({ name, description, from, also }) => ({ name, description, from, also })),
      sources: SOURCES.map((s) => ({ id: s.id, label: s.label, owns: s.owns, dir: dirs[s.id] })),
    }
  }

  // Add skill…: a folder with a SKILL.md, copied into CLIque's own (~/.clique/skills). -> its name
  addSkill(dir) {
    return addSkill(dir)
  }

  // One of CLIque's own skills goes. Agents that had it keep its name on their list, and start without it.
  removeSkill(name) {
    removeSkill(name)
  }

  // ---- memory (core/memory.js): what the workspace keeps for every conversation its agents have here ----------------

  // The workspace's memory as an agent gets it: { items, learn }, or null when it gets none (the workspace's is off, the
  // agent ignores it, or the workspace is a linked computer's, whose memory is kept there).
  memoryFor(a) {
    if (!a || a.memory === 'ignore' || this.space?.hosted || this.memory.broken) return null
    const mode = this.space?.memory ?? 'use'
    return mode === 'off' ? null : { items: this.memory.items, learn: mode === 'learn' }
  }

  // Does its CLI keep a memory of its own as well (Claude Code's auto memory, Codex's memories)? Only where the workspace
  // says so (or keeps none here: a linked computer's), and never for an agent that goes without memory.
  cliMemoryFor(a) {
    return Boolean(this.cliMemory) && a?.memory !== 'ignore'
  }

  // What a conversation's instructions say of the memory. A new one: the memory as it is now. One picked up again: what
  // it started with, word for word, so its instructions stay as they were (its cache stays good, and Codex reads them
  // only at the start anyway); what changed since comes with its next message (memoryNews). One from before there was a
  // memory had none in them.
  // -> { prompt, start, startLearn, has, learn }: start is what its instructions have (id -> text), has what it has been
  // told since; learn and startLearn, whether it may add to it
  memoryAtLaunch(a, resume) {
    const had = resume && this.convos[a.name]?.memory
    if (had && typeof had.prompt === 'string') return had
    if (resume) return { prompt: '', start: {}, startLearn: false, has: {}, learn: false }
    const now = this.memoryFor(a)
    const has = textsOf(now?.items)
    const learn = Boolean(now?.learn)
    return { prompt: now ? memoryPrompt(now.items, now) : '', start: has, startLearn: learn, has, learn }
  }

  // What changed in the memory since this conversation last heard, as a line on top of the next message it gets (pump).
  // -> { text: the line ('' when nothing's new), heard: what the conversation has heard once that message goes in }.
  // It counts as told only then (memoryHeard, when its CLI says it took the prompt): a message that never goes in (lost
  // to a question, stopped before it was taken) takes its news back to the queue with it, and it's said again.
  memoryNews(a) {
    const had = this.memoryHad(a)
    const now = this.memoryFor(a)
    const text = memoryNews(had, now)
    return { text, heard: text ? { prompt: had?.prompt ?? '', start: had?.start ?? {}, startLearn: Boolean(had?.startLearn), has: textsOf(now?.items), learn: Boolean(now?.learn) } : null }
  }

  // What this conversation has heard of the memory: its record, or what its instructions say (the launch's).
  memoryHad(a) {
    const l = a.memoryLaunched
    return this.convoOf(a).memory ?? (l ? { ...l, has: l.start ?? {}, learn: Boolean(l.startLearn) } : null)
  }

  memoryHeard(a, heard) {
    this.convoOf(a).memory = heard
    this.saveConvos()
  }

  // A conversation its CLI summarized: what it was told of the memory since it started may have gone with the rest, so
  // it's told again. (Its instructions aren't summarized: what they say stays.)
  memorySummarized(c) {
    if (c.memory) c.memory = { ...c.memory, has: c.memory.start ?? {}, learn: Boolean(c.memory.startLearn) }
  }

  // `clique remember "…"`, Remember on a message: kept in the memory, for every conversation here from now on. An agent
  // can only where the workspace learns; you always can. Said in the chat, where Forget takes it out again.
  remember(from, text, { msg } = {}) {
    if (this.space.hosted) throw new Error("this workspace is a linked computer's: its memory is kept there")
    const a = this.agents.get(from)
    if (a && !this.memoryFor(a)?.learn) {
      throw new Error(this.memoryFor(a)
        ? "not kept: in this workspace the memory is the user's to keep. If it's for now, clique note it; if it should last, suggest it to the user"
        : "not kept: memory is off for you here. If it's for now, clique note it")
    }
    if (!a && from !== 'you') throw new Error(`there's no agent "${from}" here`)
    const by = a ? this.baseOf(from) : 'you'
    const m = this.memory.add({ text, by, from: msg })
    // where it was said: the channel the agent is working in, or the one of the message you kept it from
    const channel = a ? this.channelFor(from) : this.channelFor('you', this.feed.findLast((e) => e.id === msg)?.channel)
    this.post({ kind: 'event', from: a ? from : 'you', text: `kept “${m.text}” in memory`, memory: m.id, ...(channel && { channel }) })
    // it knows this one, having said it, and only this one: what else changed is still to be told
    const had = a && this.memoryHad(a)
    if (had) this.memoryHeard(a, { ...had, has: { ...had.has, [m.id]: m.text } })
    return `kept in this workspace's memory (#${m.id}): every conversation here has it from now on\n`
  }

  // A memory taken out (Forget on its line in the chat). Conversations hear of it with their next message.
  forget(id) {
    if (this.space.hosted) throw new Error("this workspace is a linked computer's: its memory is kept there")
    const m = this.memory.remove(id)
    if (!m) throw new Error('already forgotten')
    this.forgotten([m.id])
    this.changed()
    return m
  }

  // Its lines in the chat say it's forgotten, and lose their Forget.
  forgotten(ids) {
    const gone = new Set(ids)
    for (const e of this.feed) if (e.kind === 'event' && gone.has(e.memory) && !e.forgot) this.amend(e, { forgot: true })
  }

  // For the Memory place (ui/memory.js): how the memory is used, and what's kept.
  memoryState() {
    this.memory.retry()
    return {
      mode: this.space.memory, cli: this.space.cliMemory, hosted: this.space.hosted, broken: this.memory.broken,
      items: this.memory.items.map(({ id, text, by, at }) => ({ id, text, by, at })),
    }
  }

  // A change from the Memory place: how it's used, whether each CLI keeps its own, what changed in the list (add: words,
  // edit: id -> words, remove: ids; see Memory.change). Checked before anything changes. A running agent whose CLI's
  // memory changed starts again once it's free (launchKey); the rest hear of what changed with their next message.
  setMemory({ mode, cli, add, edit, remove } = {}) {
    if (this.space.hosted) throw new Error("this workspace is a linked computer's: its memory is kept there")
    if (add !== undefined || edit !== undefined || remove !== undefined) this.forgotten(this.memory.change({ add, edit, remove }).removed)
    if (mode !== undefined) this.space.memory = mode
    if (cli !== undefined) this.space.cliMemory = cli
    this.saveConfig()
  }

  // `clique memory`: what's kept, and how it's used here. Only a read: what was taken out since its conversation heard
  // still comes with its next message, said as taken out.
  memoryText(from = 'you') {
    const a = this.agents.get(from)
    const mode = this.space.memory
    const now = a ? this.memoryFor(a) : { items: this.memory.items, learn: mode === 'learn' }
    if (!now) return "memory is off for you here\n"
    const how = { off: 'off: agents start without it', use: 'on: agents get it, and only the user adds to it', learn: 'on: agents get it and add to it with clique remember' }[mode]
    const list = now.items.map((m) => `#${m.id} ${keptBy(m)}: ${m.text}`).join('\n')
    return `${list || '(nothing kept yet)'}\n(this workspace's memory is ${how})\n`
  }

  // ---- accounts (core/accounts.js): which sign-in an agent runs on ----------------------------------------------

  // The account an agent runs on: the one its definition names, or null for its provider's own sign-in.
  accountOf(a) {
    return accountOf(this.config, a, this.providerOf(a)?.id)
  }

  // Whose usage limits an agent counts against: its provider's (claude), or one account of it (claude@claude-work).
  // usage, the samples and the heads-ups all go by this.
  usageKey(a) {
    const id = this.providerOf(a)?.id ?? a.provider ?? 'claude'
    const account = this.accountOf(a)
    return account ? `${id}@${account.id}` : id
  }

  // ...and what that's called: "Claude", "Claude · Work".
  usageLabel(key) {
    const at = String(key).indexOf('@')
    const id = at < 0 ? String(key) : String(key).slice(0, at)
    const label = this.providers[id]?.label ?? id
    if (at < 0) return label
    const account = String(key).slice(at + 1)
    return `${label} · ${accountOf(this.config, { provider: id, account }, id)?.name ?? account}`
  }

  // An agent's conversation, moved from one account's folder to another's so it can be picked up there (its CLI looks
  // for it in the folder it's pointed at). from: the account id it lives in ('' the provider's own); to: the account
  // (null: the provider's own). The CLI isn't running: launch calls this before it starts it. -> { ok } or { ok: false, why }
  carrySession(a, provider, from, to) {
    const env = (id) => ({ ...process.env, ...expandEnv(provider.env), ...accountEnv(id ? { id } : null, provider) })
    const there = env(from)
    // (where its hooks said it is counts only for the folder they said it in)
    const session = sessionOf(provider.cli, this.sessions[a.name], { cwd: a.cwd, env: there, transcript: a.transcript })
    if (!session.files) return { ok: false, why: session.reason }
    try {
      const root = provider.cli === 'codex' ? sessionRoot(provider.cli, a.cwd, env(to?.id)) : path.join(path.dirname(sessionRoot(provider.cli, a.cwd, env(to?.id))), path.basename(session.root))
      for (const f of session.files) {
        const dest = path.join(root, ...f.rel.split('/'))
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        try {
          fs.renameSync(f.path, dest)
        } catch {
          fs.copyFileSync(f.path, dest) // another disk: copied, then the original goes
          fs.rmSync(f.path, { force: true })
        }
      }
      if (a.transcript?.id === session.id) a.transcript = null // (it's somewhere else now: its next hook says where)
      return { ok: true }
    } catch (e) {
      return { ok: false, why: e.message }
    }
  }

  // An agent's key for CLIque's server (core/keys.js): the same every time, so a CLI that outlives CLIque keeps it.
  keyOf(name) {
    return agentKey(this.ws, name)
  }

  // Its CLI is still the one an older CLIque started, before agents had keys: its hooks and its `clique` can only show
  // the token everyone shared, and say who they are. They're taken at their word until that CLI ends (it rests, is
  // restarted, starts a new conversation): the next one has a key.
  legacy(name) {
    const a = this.agents.get(name)
    return Boolean(a?.run && a.keyed !== a.run && this.runner.running(name))
  }

  // A CLI that doesn't say when it's up (Codex) counts as ready this long after it starts.
  readyIn(a) {
    clearTimeout(a.readyTimer)
    if (!a.readyAfter) return
    a.readyTimer = setTimeout(() => {
      if (a.status !== 'starting') return
      if (a.trust && !flat(a.boot) && Date.now() - a.launchedAt < READY_MAX) return this.readyIn(a) // nothing on its screen yet
      this.setStatus(a, 'idle')
    }, a.readyAfter)
  }

  // Its CLI hasn't come up a while after it started, and nothing CLIque knows is on its screen (its trust question and
  // the one about resuming have cards and alerts of their own): something else there is in the way, a question a newer
  // CLI asks before it starts, say, and what's queued for it waits. Said once for this start, so you look at its
  // terminal. Its status stays "starting": answered there, it comes up and takes its messages as ever.
  watchStart(a) {
    clearTimeout(a.startTimer)
    const run = a.run
    a.startTimer = setTimeout(() => {
      if (this.agents.get(a.name) !== a || a.run !== run || a.status !== 'starting' || a.trustAsk || a.resumeAsk || !this.runner.running(a.name)) return
      this.screenAsk(a, { force: true, why: `hasn't started after ${spanOf(START_QUIET)}, and messages for it wait. Its terminal shows this` })
    }, START_QUIET)
    a.startTimer.unref?.()
  }

  // The first time a CLI runs in a folder it asks whether you trust it, YOLO or not, and nothing typed reaches its
  // prompt until that's answered: Codex would take the Enter after the first message as "Trust and continue" and lose
  // the message, and Claude Code doesn't even say it started. So until it's up and has taken its first prompt, CLIque
  // watches its screen for that question and hands it to you, as a card in the chat (trustCard). Messages wait in its
  // queue meanwhile. While it's up the screen is still read: answering from the chat picks by what's selected there.
  onOutput(name, data) {
    const a = this.agents.get(name)
    if (a?.screenPick) this.screenPickSoon(a)
    else if (a?.screenAsk) this.screenSoon(a) // its question may have gone: answered in its terminal
    if (a?.resumeWatch) this.watchResume(a, data)
    if (!a?.trust) return
    a.boot = (a.boot + data).slice(-6000)
    if (a.trustAsk) return a.trustPick && this.pickSoon(a)
    if (!a.trust.ask.test(flat(a.boot))) return
    clearTimeout(a.readyTimer)
    Object.assign(a, { trustAsk: true, trustAt: Date.now() })
    this.trustCard(a)
  }

  // Until it has taken its first prompt, a CLI picking up a conversation can ask whether to (RESUME_ASK). It's about your
  // usage limit, so it's yours to answer: in its terminal, and what's queued waits. A message that went in just before
  // the question showed was lost to it, so it goes back in the queue.
  watchResume(a, data) {
    const watch = a.resumeWatch
    watch.screen = (watch.screen + data).slice(-6000)
    if (a.resumeAsk || !watch.ask.test(flat(watch.screen))) return
    a.resumeAsk = true
    clearTimeout(a.timer)
    if (a.expect?.again) {
      // "continue" for a turn that was cut short: still owed once it's answered (its messages went in long ago)
      clearTimeout(a.ack)
      this.setCarry(a, { id: a.expect.id, msgs: a.expect.msgs })
      a.expect = null
    } else if (a.expect) {
      clearTimeout(a.ack)
      this.unbrief(a, a.expect.msgs)
      for (const m of [...a.expect.msgs].reverse()) (a.inbox.unshift(m), (m.queued = true))
      a.expect = null
    }
    const share = flat(watch.screen).match(/about(\d+)%of/)?.[1]
    this.setStatus(a, 'waiting') // (nothing goes in meanwhile: its card comes once the question is drawn)
    this.screenSoon(a, NOTE_LOOK, { force: true, why: `asks before resuming its long conversation: it would use ${share ? `about ${share}%` : 'a good part'} of your 5-hour limit. Messages wait until you answer` })
  }

  // Answered in its terminal: on it goes, and what's queued goes in.
  resumeAnswered(a) {
    Object.assign(a, { resumeAsk: null, resumeWatch: null })
    this.screenClose(a)
    hold(a, 1500)
    this.setStatus(a, a.upAt ? 'idle' : 'starting')
  }

  // Its trust question as a card in the chat, like a permission prompt's: Trust or Don't trust there answers it in
  // its terminal for you (pickTrust), and answering in the terminal itself closes the card.
  trustCard(a) {
    if (a.system) return this.pickTrust(a, true, null) // Q's own empty folder: nothing there to ask you about
    const cli = this.providerOf(a)?.cli ?? 'claude'
    const folder = String(a.cwd ?? '')
    const base = path.basename(expand(folder)) || folder
    const alert = `asks whether to trust its folder, ${folder}. Messages wait until you answer`
    const ask = { type: 'permission', trust: true, title: 'Trust this folder', detail: folder, say: `First time in ${base}. Can I trust this folder?`, always: [], alert }
    const e = this.post({ kind: 'ask', from: a.name, to: 'you', ask, cli })
    this.asks.set(e.id, { name: a.name, cli, input: {}, entry: e, trust: true, resolve() {} })
    this.record(a.name, { waits: 1 })
    this.emit('alert', a, alert)
    this.setStatus(a, 'waiting')
  }

  // Your answer from the chat (or a phone). Trusting it answers the same question from every agent on the same CLI in
  // that folder: it's the folder that's trusted, and they all started before it was.
  answerTrust(id, q, reply) {
    const a = this.agents.get(q.name)
    if (reply.terminal || !a?.trustAsk) return this.settle(id, '', { by: 'terminal', handedOver: true }, true)
    const yes = Boolean(reply.allow)
    const same = yes ? [...this.asks].filter(([, x]) => x.trust && x.name !== q.name && x.cli === q.cli && folderOf(this.agents.get(x.name)) === folderOf(a)) : []
    for (const [other, x] of [[id, q], ...same]) {
      const b = this.agents.get(x.name)
      this.settle(other, '', { by: 'you', allow: yes }, true)
      if (b?.trustAsk) this.pickTrust(b, yes, x.entry)
    }
  }

  // Answering it for you: its selection moves one arrow key at a time, and Enter goes in only once its screen shows
  // your answer selected. (Claude Code redraws the question right after drawing it, back on "No, exit", so keys sent
  // blind can quit it; not before TRUST_SETTLE has passed since it asked, either.) The card says your answer meanwhile;
  // if it can't be picked, the card says what became of it instead, and the question goes back to you in its terminal.
  pickTrust(a, yes, entry) {
    this.stopPick(a)
    a.trustPick = { want: yes ? 'yes' : 'no', keys: 0, due: 0, entry }
    a.trustPick.timer = setTimeout(() => this.stepTrust(a), Math.max(0, (a.trustAt ?? 0) + TRUST_SETTLE - Date.now()))
  }

  // Its screen changed while CLIque is picking: look again once it has settled, but no later than PICK_WAIT after the last
  // key (a CLI can keep drawing for a while: Codex animates its title for half a minute after it starts). Before the
  // first look, TRUST_SETTLE stands.
  pickSoon(a) {
    const p = a.trustPick
    if (!p.due) return
    clearTimeout(p.timer)
    p.timer = setTimeout(() => this.stepTrust(a), Math.max(0, Math.min(PICK_SETTLE, p.due - Date.now())))
  }

  stepTrust(a) {
    const p = a.trustPick
    if (!p) return
    clearTimeout(p.timer)
    if (!a.trustAsk || !this.runner.running(a.name)) return this.stopPick(a, { stale: true })
    const screen = flat(a.boot)
    if (trustSelected(screen, a.trust) === p.want) {
      this.stopPick(a)
      this.runner.write(a.name, '\r')
      return this.trustAnswered(a)
    }
    const key = trustKey(screen, a.trust, p.want)
    if (!key || p.keys >= PICK_KEYS) {
      this.stopPick(a, { by: 'terminal', handedOver: true })
      return this.screenAsk(a, { force: true, why: 'asks whether to trust its folder. Messages wait until you answer' })
    }
    p.keys += 1
    p.due = Date.now() + PICK_WAIT
    this.runner.write(a.name, key)
    p.timer = setTimeout(() => this.stepTrust(a), PICK_WAIT) // in case it doesn't redraw
  }

  // The pick ends: with Enter in (its card already says your answer), or without, and then its card says `answer`.
  stopPick(a, answer) {
    const p = a.trustPick
    if (!p) return
    clearTimeout(p.timer)
    a.trustPick = null
    if (answer && p.entry) this.amend(p.entry, { answer: { ...answer, at: Date.now() } })
  }

  // Enter on its trust question, from its terminal or from the chat: it's starting up now, or quitting if "no" was
  // selected (onExit then knows it wasn't a failed resume). A card still up was answered in the terminal.
  trustAnswered(a) {
    const no = trustSelected(flat(a.boot), a.trust) === 'no'
    Object.assign(a, { trustAsk: false, trustNo: no, boot: '' })
    this.screenClose(a)
    for (const [id, q] of this.asks) if (q.trust && q.name === a.name) this.settle(id, '', { by: 'terminal' }, true)
    this.setStatus(a, 'starting')
    this.readyIn(a)
  }

  // It exited or was turned off with its question up: the question went with it.
  dropTrust(a) {
    this.stopPick(a, { stale: true })
    a.trustAsk = false
    for (const [id, q] of this.asks) if (q.trust && q.name === a.name) this.settle(id, '', { stale: true }, true)
  }

  // ---- questions in its terminal (core/screen.js) -----------------------------------------------------------------
  // What a CLI asks that no hook brings to CLIque: a menu of its own (Claude Code's "Resume this conversation?", "Session
  // paused", an MCP server to approve, a question a newer version asks before it starts; Codex's own approval once its
  // hook has stopped waiting), or anything else it sits waiting on. CLIque reads it off the agent's screen and makes it a
  // card in the chat: the question as the CLI put it, and its choices. The one you pick, CLIque picks in its terminal for
  // you, an arrow key at a time until the screen shows it selected, then Enter. Answered in the terminal instead, or gone
  // by itself, the card says so. CLIque looks when the terminal of an agent at work, starting or waiting on you has gone
  // still (screenTick), when a hook says something is up (Notification), and whenever it knows the agent waits on
  // something it can't see (screenAsk with force: it hasn't started, a message didn't go in).

  screenLines(a) {
    return screenOf(this.runner.buffer?.(a.name) ?? {})
  }

  // Each agent whose terminal has drawn nothing for SCREEN_QUIET while it's at work, starting, or waiting on you with
  // no card, is looked at once per still screen. Not while a card of CLIque's is up for it (its own dialog is that
  // card's: a permission prompt), its trust question is being answered, it's being stopped, or you're typing there.
  screenTick(now = Date.now()) {
    for (const a of this.agents.values()) {
      if (!['working', 'starting', 'waiting'].includes(a.status) || !this.runner.running(a.name)) continue
      if (a.screenAsk || a.screenPick || a.trustAsk || a.trustPick || a.stopping || a.retrying || now - (a.typedAt ?? 0) < SCREEN_QUIET) continue
      if ([...this.asks.values()].some((q) => q.name === a.name && !q.spend)) continue
      const quiet = this.runner.quietFor?.(a.name) ?? 0
      if (quiet < SCREEN_QUIET) continue
      const still = Math.round((now - quiet) / 1000) // when it last drew: one look per still screen
      if (a.screenSeen === still) continue
      a.screenSeen = still
      this.screenAsk(a)
    }
  }

  // Look at its screen in a moment, once what it's drawing has settled (a hook that says a dialog is up comes as it
  // draws it).
  // force (see screenAsk) holds only while it's still waiting by then: answered in its terminal meanwhile, or moved on,
  // there's nothing to show.
  screenSoon(a, ms = SCREEN_SETTLE, opts = {}) {
    clearTimeout(a.screenTimer)
    a.screenTimer = setTimeout(() => this.agents.get(a.name) === a && this.screenAsk(a, { ...opts, force: opts.force && a.status === 'waiting' }), ms)
    a.screenTimer.unref?.()
  }

  // Its screen, looked at: a menu there becomes a card (or stays the one it is), and the card of one that went closes
  // (answered in its terminal). force: it's waiting on something whatever the screen shows, so with no menu there the
  // card shows what is, with Enter, Esc and a line to type into it. why: what CLIque knows of it, for that card.
  // -> whether a card is up for it now
  screenAsk(a, { force = false, why = '' } = {}) {
    if (!this.runner.running(a.name) || a.screenPick) return false
    const lines = this.screenLines(a)
    const d = dialogOf(lines)
    const open = a.screenAsk && this.asks.get(a.screenAsk.id)
    if (d && open?.screen.key === d.key) return true
    if (!d && open?.screen.snapshot) return true // (that one stays until you answer it, or the agent moves on)
    const fresh = d && !(a.screenDone?.key === d.key && Date.now() - a.screenDone.at < SCREEN_DONE)
    // the question it had went: answered in its terminal. Another one in its place keeps it waiting (nothing goes in
    // between the two), and it goes back to what it was doing once that's answered too.
    if (open && fresh) this.screenClose(a)
    else if (open) this.screenGone(a)
    if (fresh) return this.screenCard(a, d, why, open?.screen.was)
    if (d || !force) return false
    return this.screenCard(a, { snapshot: true, title: why ? sentence(why) : 'Waiting in its terminal', text: screenTail(lines), options: SCREEN_KEYS, key: 'snapshot' }, why)
  }

  screenCard(a, d, why = '', was = a.status === 'waiting' ? 'working' : a.status) {
    const cli = this.providerOf(a)?.cli ?? 'claude'
    const question = d.text || d.title || 'It asks something in its terminal'
    const options = d.options.map(({ label, description }) => ({ label, ...(description && { description }) }))
    // what it says, in a line: the menu's own question, the last one in it ("Do you want to proceed?", Codex's "Reason: Do
    // you approve running … outside the sandbox?" without its label), else its title
    const asked = question.split('\n').findLast((l) => /\?$/.test(l))?.replace(/^[A-Z][a-z]+: (?=\S)/, '')
    const say = d.snapshot ? 'I need you in my terminal. This is what it shows.' : clip(asked ?? d.title, 200)
    const ask = { type: 'question', screen: true, ...(d.snapshot && { snapshot: true }), title: d.title, say, questions: [{ question, header: '', multiSelect: false, options }], alert: d.snapshot ? why || 'is waiting in its terminal' : `asks in its terminal: ${clip(d.title, 120)}` }
    const e = this.post({ kind: 'ask', from: a.name, to: 'you', ask, cli, ...(a.current && { re: a.current }) })
    // was: what it was doing before it stopped on this, to go back to once it's answered (one that came while it was
    // waiting on you anyway: it was at work)
    this.asks.set(e.id, { name: a.name, cli, input: {}, entry: e, screen: { key: d.key, options: d.options, snapshot: Boolean(d.snapshot), was }, resolve() {} })
    a.screenAsk = { id: e.id }
    this.record(a.name, { waits: 1 })
    this.emit('alert', a, ask.alert)
    this.setStatus(a, 'waiting')
    return true
  }

  // Its card's question isn't on its screen any more: answered in its terminal, or it went by itself. answer: what the
  // card says became of it.
  screenGone(a, answer = { by: 'terminal' }) {
    const id = a.screenAsk?.id
    const q = id && this.asks.get(id)
    a.screenAsk = null
    if (!q) return
    this.settle(id, '', answer, true)
    this.screenBack(a, q)
  }

  // A question CLIque holds the agent for (its trust question, the one about resuming) was answered in its terminal: a
  // card it had from the screen closes with it.
  screenClose(a) {
    const id = a.screenAsk?.id
    clearTimeout(a.screenTimer)
    this.stopScreenPick(a)
    a.screenAsk = null
    if (id) this.settle(id, '', { by: 'terminal' }, true)
  }

  // ...so it goes back to what it was doing, unless something else of its still waits on you.
  screenBack(a, q) {
    if (a.status !== 'waiting' || this.asking(a.name) || a.trustAsk || a.resumeAsk) return
    hold(a, ANSWER_SETTLE)
    const was = q.screen.was === 'waiting' ? 'working' : q.screen.was
    this.setStatus(a, was)
    if (was === 'starting') this.readyIn(a) // (a CLI that doesn't say when it's up counts as up a while after this)
  }

  // Your answer from the chat (or a phone). A choice of its menu: picked in its terminal (stepScreen). On a card that
  // shows what its terminal does, Enter or Esc goes in as the key, anything else as you'd type it, with Enter after.
  answerScreen(id, q, reply) {
    const a = this.agents.get(q.name)
    if (reply.terminal) throw new Error('this one is answered here, in the chat')
    if (!a || !this.runner.running(a.name)) {
      if (a?.screenAsk?.id === id) a.screenAsk = null
      this.settle(id, '', { stale: true }, true)
      throw new Error(`${q.name} isn't running any more`)
    }
    const question = q.entry.ask.questions[0].question
    const v = reply.answers?.[question]
    const text = String((Array.isArray(v) ? v[0] : v) ?? '').trim()
    if (!text) throw new Error('pick an answer first')
    if (q.screen.snapshot) {
      const key = { 'Press Enter': '\r', 'Press Esc': ESC }[text]
      if (key) this.runner.write(a.name, key)
      else this.runner.submit(a.name, text)
      a.typedAt = Date.now() // (as you'd type it there: see afterStop)
      this.screenGone(a, { by: 'you', answers: { [question]: text } })
      // ...and as it would there, it answers the question CLIque was holding the agent for (see input)
      if (a.trustAsk && key !== ESC) return this.trustAnswered(a)
      if (a.resumeAsk) return this.resumeAnswered(a)
      return this.screenSoon(a, SCREEN_SETTLE * 2) // a question that comes next gets its card
    }
    const want = q.screen.options.findIndex((o) => o.label === text)
    if (want < 0) throw new Error(`pick one of its choices: that's all its terminal takes here`)
    if (a.screenPick) throw new Error('CLIque is picking that answer in its terminal already')
    a.screenPick = { id, want, text, question, key: q.screen.key, keys: 0, due: 0 }
    this.stepScreen(a)
  }

  // One step of picking it: Enter once the screen shows your choice selected, else the arrow toward it. Its menu gone or
  // changed meanwhile: it was answered in its terminal, and the screen is looked at again.
  stepScreen(a) {
    const p = a.screenPick
    if (!p) return
    clearTimeout(p.timer)
    const q = this.asks.get(p.id)
    if (!q || !this.runner.running(a.name)) return this.stopScreenPick(a)
    const d = dialogOf(this.screenLines(a))
    if (!d || d.key !== p.key) {
      this.stopScreenPick(a)
      return this.screenAsk(a)
    }
    const key = keyToward(d, p.want)
    if (!key) {
      this.stopScreenPick(a)
      this.runner.write(a.name, '\r')
      a.screenDone = { key: p.key, at: Date.now() }
      a.screenAsk = null
      this.settle(p.id, '', { by: 'you', answers: { [p.question]: p.text } }, true)
      return this.screenAnswered(a, q)
    }
    if (p.keys >= d.options.length + PICK_KEYS) {
      // the selection doesn't move: the card stays up for another try, and the chat says so
      this.stopScreenPick(a)
      return this.post({ kind: 'event', from: a.name, text: `didn't take “${clip(p.text, 80)}” from the chat: the selection in its terminal didn't move to it. Try again`, alert: true })
    }
    p.keys += 1
    p.due = Date.now() + PICK_WAIT
    this.runner.write(a.name, key)
    p.timer = setTimeout(() => this.stepScreen(a), PICK_WAIT) // in case it doesn't redraw
  }

  // Its screen changed while CLIque picks: look again once it has settled, no later than PICK_WAIT after the last key.
  screenPickSoon(a) {
    const p = a.screenPick
    if (!p.due) return
    clearTimeout(p.timer)
    p.timer = setTimeout(() => this.stepScreen(a), Math.max(0, Math.min(PICK_SETTLE, p.due - Date.now())))
  }

  stopScreenPick(a) {
    clearTimeout(a.screenPick?.timer)
    a.screenPick = null
  }

  // Enter went in on your choice. A question CLIque was holding the agent for (its trust question, or the one about
  // resuming) is answered; otherwise it goes back to what it was doing. A question that comes right after gets its card.
  screenAnswered(a, q) {
    if (a.trustAsk) return this.trustAnswered(a)
    if (a.resumeAsk) return this.resumeAnswered(a)
    this.screenBack(a, q)
    this.screenSoon(a, SCREEN_SETTLE * 2)
  }

  // Its CLI has moved on (a hook says so: a prompt taken, a step done, its turn over): what a card of its said it was
  // waiting for isn't, any more.
  movedOn(a) {
    if (a.screenAsk && !a.screenPick && !a.trustAsk && !a.resumeAsk) this.screenGone(a)
    for (const [id, q] of this.asks) if (q.stuck && q.name === a.name) this.settle(id, '', { by: 'terminal' }, true)
  }

  // ---- stopped, and yours to say how it goes on ---------------------------------------------------------------------
  // An API error that doesn't pass, or a model that ran out: its turn is cut short and nothing else goes in until you
  // say. A card with the ways on: Continue types "continue" for it, as you would; Leave it ends the turn there, and what
  // waits for it goes in. Typing in its terminal, or giving it another model, does as ever (the card closes).
  stuckCard(a, kind, text) {
    const options = [
      { label: 'Continue', description: kind === 'limit' ? 'Once its model is back: CLIque types "continue" for it' : 'CLIque types "continue" for it, and it picks up where it stopped' },
      { label: 'Leave it', description: "Its turn ends here, and what's waiting for it goes in" },
    ]
    const question = `${sentence(text)}.`
    const say = kind === 'limit' ? 'My model ran out. How should I go on?' : 'An API error stopped me. How should I go on?'
    const ask = { type: 'question', stuck: kind, title: question, say, questions: [{ question, header: '', multiSelect: false, options }], alert: text }
    const e = this.post({ kind: 'ask', from: a.name, to: 'you', ask, cli: 'clique', ...(a.current && { re: a.current }) })
    this.asks.set(e.id, { name: a.name, cli: 'clique', input: {}, entry: e, stuck: kind, resolve() {} })
    this.record(a.name, { waits: 1 })
    this.emit('alert', a, text)
    this.setStatus(a, 'waiting')
  }

  answerStuck(id, q, reply) {
    const a = this.agents.get(q.name)
    const question = q.entry.ask.questions[0].question
    const v = reply.answers?.[question]
    const text = String((Array.isArray(v) ? v[0] : v) ?? '').trim()
    if (text !== 'Continue' && text !== 'Leave it') throw new Error('pick Continue or Leave it')
    if (!a || !this.runner.running(a.name)) {
      this.settle(id, '', { stale: true }, true)
      throw new Error(`${q.name} isn't running any more`)
    }
    this.settle(id, '', { by: 'you', answers: { [question]: text } }, true)
    if (text === 'Continue') {
      a.retrying = true
      a.apiRetries = 0
      this.setStatus(a, 'working')
      return this.resumeTurn(a)
    }
    a.outWait = null
    a.replyDue = false
    this.settleCalls(a, null, 'was stopped before it answered')
    hold(a, 600)
    this.setStatus(a, 'idle')
  }

  restart(name, fresh = false) {
    const a = this.agents.get(name)
    if (a && this.parked && !this.runner.running(name)) throw new Error(`${this.space.name} is asleep: send a message there to wake it`)
    if (a) this.launch(a, fresh)
  }

  // ---- resting: no terminal while there's nothing to do -------------------------------------------------
  // An agent that's on doesn't need its CLI running to be there: a message, a task or a teammate's question starts it
  // (pump) and it picks up its conversation. So nobody starts with the app, and one that has been idle gives its terminal
  // up. Unlike off, resting takes work: you see a free agent.

  // On, with nothing to do yet: it rests. One that couldn't start says why now, as it would have at launch, rather than
  // when the first message finds out.
  standBy(a) {
    this.restoreCarry(a) // (one that waited for its model's reset before CLIque started again, or a rename, waits on)
    if (this.canStart(a)) this.setStatus(a, 'resting')
    else this.launch(a)
  }

  canStart(a) {
    const provider = this.providerOf(a)
    return Boolean(adapters[provider?.cli]) && !provider.missing.length && fs.existsSync(expand(a.cwd))
  }

  // Can Auto give it work? Not one on its way to another computer, nor one resting that couldn't start.
  workable(a) {
    return !a.moving && !a.carry?.until && (a.status !== 'resting' || this.canStart(a)) // (nor one waiting for its model to reset)
  }

  // Nothing it's doing, waiting for or looking after would end with its CLI. You typing in its terminal counts as doing.
  mayRest(a, now, after) {
    if (a.cloneOf || a.off || a.moving || a.status !== 'idle' || !this.runner.running(a.name)) return false
    if (a.inbox.length || a.background || a.retrying || a.freshPending || a.relaunch || a.steering || a.expect || a.resumeAsk || (a.carry && !a.carry.until)) return false
    if (this.clonesOf(a).length || [...(a.subs?.values() ?? [])].some((x) => !x.ended)) return false
    if (this.asking(a.name) || this.owed(a) || this.holdsOf(a.name).length) return false
    return now - Math.max(a.since, a.typedAt ?? 0, a.hookAt ?? 0) >= after
  }

  // Each minute: those with nothing to do rest, unless stopping them would end something they started. Without a list of
  // what's running (it couldn't be read) nobody can tell, so nobody rests.
  async restIdle(now = Date.now()) {
    const after = Number(this.config.restMinutes ?? REST_MINUTES) * 60000
    if (!(after > 0) || this.parked) return
    if (![...this.agents.values()].some((a) => this.mayRest(a, now, after))) return
    const procs = await processes({ maxAge: TREE_CHECK / 2 })
    if (!procs.length) return
    for (const a of this.agents.values()) if (this.mayRest(a, now, after) && !this.leftRunning(a, procs)) this.rest(a)
  }

  // Would stopping its CLI end something it started: the dev server it left behind with &, or a command its CLI still
  // holds on to (Codex runs them as its own children, with no shell around them)? So: anything under the CLI that started
  // since its first prompt (give or take the second process times are rounded to), bar its known helpers. What came up
  // before that is its tool servers, and whatever those start. On Windows the CLI itself is under a wrapper that came up
  // before its first prompt too, so everything is looked through. Something else of the CLI's own only keeps the agent up,
  // which does no harm; stopping a dev server would.
  leftRunning(a, procs) {
    const run = this.runs.get(a.run)
    if (!run) return false
    if (this.strays(procs, readGroups(run.file), readSpans(run.file)).length) return true
    if (!a.promptAt) return false
    const since = a.promptAt / 1000 + 1
    const going = (pid) => procs.some((p) => p.ppid === pid && (p.start > since ? !HELPER.test(p.name) || going(p.pid) : process.platform === 'win32' && going(p.pid)))
    return going(run.pid)
  }

  rest(a) {
    const run = this.runs.get(a.run)
    if (run) run.quiet = true
    this.runner.stop(a.name)
    this.setStatus(a, 'resting')
  }

  // ---- clones: one agent on several tasks at once ---------------------------------------------------
  // An agent with `clones: n` doesn't make a message wait while it's busy. A clone takes it: the same agent (its
  // settings, instructions, folder and look) in a terminal and conversation of its own, named iris.2, iris.3… up to
  // n of them. A clone with nothing left to do goes away after CLONE_LINGER, and its work counts as the agent's.

  clones() {
    return [...this.agents.values()].filter((a) => a.cloneOf)
  }

  clonesOf(a) {
    return this.clones().filter((c) => c.cloneOf === a.name).sort((x, y) => x.clone - y.clone)
  }

  // Every agent with its clones right after it.
  ordered() {
    const all = [...this.agents.values()].filter((a) => !a.cloneOf)
    return [...all.filter((a) => a.system), ...all.filter((a) => !a.system)].flatMap((a) => [a, ...this.clonesOf(a)])
  }

  // The agent a name belongs to: a clone's original, or the agent itself. A clone that went away still names its
  // original (iris.2 -> iris), and so does one on another computer (iris.2@laptop -> iris@laptop).
  baseOf(name) {
    const a = this.agents.get(name)
    return a ? (a.cloneOf ?? a.name) : String(name).replace(/\.\d+(?=@|$)/, '')
  }

  maxClones(a) {
    if (a?.system) return 0
    return Math.min(Math.max(0, Math.floor(Number(a?.clones) || 0)), MAX_CLONES)
  }

  // A clone takes its original's settings (and follows them when they change).
  dress(c, base) {
    for (const k of AGENT_KEYS) delete c[k]
    for (const k of AGENT_KEYS) if (base[k] !== undefined) c[k] = structuredClone(base[k])
  }

  // Which of an agent and its clones takes a message. One meant for a particular one goes to it: a clone addressed
  // by name, or whichever asked what this answers (its conversation has the context). Otherwise whoever is free,
  // then a new clone if there's room for one, and failing that the agent's queue, which the first of them to
  // finish takes from (takeOver).
  placeFor(a, msg) {
    if (a.cloneOf || !this.maxClones(a) || !this.runner.running(a.name) || this.pinned.has(msg)) return a
    const family = [a, ...this.clonesOf(a)]
    const asked = msg.re && this.feed.find((e) => e.id === msg.re)
    const asker = asked && family.find((x) => x.name === asked.from)
    if (asker) {
      this.pinned.add(msg)
      return asker
    }
    const free = family.find((x) => x.status === 'idle' && !x.inbox.length && !x.carry && this.runner.running(x.name)) ?? family.find((x) => x.status === 'starting' && !x.inbox.length)
    if (free) return free
    if (family.length - 1 >= this.maxClones(a)) return a
    const c = this.spawnClone(a, msg)
    if (c.status === 'starting') return c
    this.dismiss(c.name) // it couldn't start (it said why in the feed)
    return a
  }

  spawnClone(base, msg) {
    let n = 2
    while (this.agents.has(`${base.name}.${n}`)) n++
    const c = { name: `${base.name}.${n}`, cloneOf: base.name, clone: n, status: 'off', since: Date.now(), activity: '', inbox: [], holdUntil: 0, hookAt: 0 }
    this.dress(c, base)
    this.agents.set(c.name, c)
    if (msg.fresh) c.freshFor = msg.id // it starts in a new conversation anyway
    this.launch(c, true)
    return c
  }

  // A free clone takes the first message waiting for its original that isn't the original's own to answer.
  takeOver(c) {
    const base = this.agents.get(c.cloneOf)
    if (!base || this.surplus(c)) return
    const i = base.inbox.findIndex((m) => !this.pinned.has(m))
    if (i < 0) return
    const [msg] = base.inbox.splice(i, 1)
    this.amend(msg, { to: c.name })
    c.inbox.push(msg)
  }

  // More clones than the agent may have now (its number went down), or its original is gone or off.
  surplus(c) {
    const base = this.agents.get(c.cloneOf)
    return !base || base.off || this.clonesOf(base).indexOf(c) >= this.maxClones(base)
  }

  // A clone with nothing to do waits a while, in case more work or a teammate's answer comes its way.
  linger(c) {
    clearTimeout(c.reapTimer)
    c.reapTimer = setTimeout(() => this.reap(c), this.surplus(c) ? 0 : CLONE_LINGER)
  }

  reap(c) {
    if (this.agents.get(c.name) !== c || c.status !== 'idle' || c.inbox.length || this.asking(c.name)) return // busy again: it lingers once it's done
    if ([...(c.subs?.values() ?? [])].some((x) => !x.ended)) return this.linger(c) // its sub-agents are still at it
    if (this.owed(c) && !this.surplus(c)) return this.linger(c)
    this.dismiss(c.name)
  }

  // Is a teammate still working on something this clone asked for? Its answer should find the clone still there.
  owed(c) {
    const from = (id) => this.feed.find((e) => e.id === id)?.from
    return this.feed.some((e) => e.held && e.from === c.name) || [...this.calls.values()].some((call) => call.from === c.name) ||
      [...this.agents.values()].some((x) => x.inbox.some((m) => m.from === c.name) || ((x.status === 'working' || x.status === 'waiting') && from(x.current) === c.name))
  }

  // A clone goes away: its terminal stops and its conversation ends with it. Anything still queued for it goes
  // back to its original's queue.
  dismiss(name) {
    const c = this.agents.get(name)
    if (!c?.cloneOf) throw new Error(`@${name} isn't a clone`)
    for (const t of ['reapTimer', 'timer', 'ack', 'readyTimer', 'startTimer', 'steerTimer', 'stopTimer']) clearTimeout(c[t])
    this.forgetAsks(name)
    this.runner.stop(name)
    this.setStatus(c, 'off')
    this.agents.delete(name)
    delete this.sessions[name]
    delete this.convos[name]
    // a question it was answering, or had put aside while it asked a teammate, won't get its answer from it
    for (const call of [...this.calls.values()]) if (this.ownerOf(call) === name && !c.inbox.includes(call.msg)) this.respond(call, { by: name, why: 'went away before it answered' })
    const base = this.agents.get(c.cloneOf)
    if (base && c.inbox.length) {
      for (const msg of c.inbox) {
        this.amend(msg, { to: base.name })
        const call = msg.ask && base.off && this.calls.get(msg.id)
        if (call) this.respond(call, { by: base.name, why: "was turned off, so it can't answer" })
        else this.queue(base, msg)
      }
      this.pump(base)
      this.steer(base)
      for (const x of this.clonesOf(base)) this.pump(x)
    }
    this.changed()
  }

  // How an agent looks to routing: free when it, a clone of it, or a clone it could start can take work now.
  lineup(a) {
    const family = [a, ...this.clonesOf(a)]
    const room = family.some((x) => (x.status === 'idle' || x.status === 'resting') && !x.inbox.length) || (this.maxClones(a) > family.length - 1 && this.runner.running(a.name))
    return { name: a.name, area: a.area, status: room ? 'idle' : a.status, queue: room ? 0 : family.reduce((n, x) => n + x.inbox.length, 0), nearLimit: this.nearLimit(this.usageKey(a)) }
  }

  // ---- conversations: starting fresh, and how full the current one is ------------------------------

  // A new conversation for an agent, so a new task doesn't share its context with the last ten. Its
  // instructions, folder and the clique's notes stay; the old conversation stays in the CLI's history.
  // A busy agent finishes what it's doing first.
  freshStart(name) {
    const a = this.agents.get(name)
    if (!a) throw new Error(`no agent named "${name}"`)
    if (a.off) {
      this.saveSession(name, null)
      this.newConvo(a)
      this.post({ kind: 'event', from: name, text: 'starts a new conversation when it comes back on', fresh: true })
      return
    }
    if (a.status === 'working' || a.status === 'waiting') {
      a.freshPending = true
      return this.changed()
    }
    // parked or resting: the next time it starts, it starts fresh
    if ((this.parked || a.status === 'resting') && !this.runner.running(name)) {
      this.saveSession(name, null)
      this.newConvo(a)
      if (a.status === 'resting') this.post({ kind: 'event', from: name, text: 'starts a new conversation with its next message', fresh: true })
      return this.changed()
    }
    this.startFresh(a)
  }

  startFresh(a, why = a.freshWhy ?? '') {
    const note = String(a.wrapNote ?? '').trim()
    const carry = note && !/^\W*done\W*$/i.test(note) ? { text: note, for: a.wrapFor } : null
    Object.assign(a, { freshPending: false, freshWhy: undefined, freshLimit: false, wrapUp: false, wrapNote: undefined, wrapFor: undefined, toldBackground: false })
    if (a.inbox[0]?.fresh) a.freshFor = a.inbox[0].id // this new conversation is the one that task waits for
    this.post({ kind: 'event', from: a.name, text: `started a new conversation${why}${carry ? `, and picks up where it left off: ${gist(carry.text, 160)}` : ''}`, fresh: true })
    this.launch(a, true)
    // where it left off, in its own words: the first thing in the new conversation, threaded to the task it was on
    if (carry) a.inbox.unshift(cliquePrompt(a, `[clique] Your last conversation passed its context limit, so this is a new one. You hadn't finished. Where you left off, in your own words:\n\n${relayed(a.name, carry.text)}\n\nCheck where things stand, then carry on.`, carry.for))
  }

  // A new conversation once the agent is free. One you asked for starts right away. One for its context limit
  // can't take the end of a turn on trust: a turn also ends while the agent waits on what it started in the
  // background (a build, a server, a sub-agent), and a restart then drops the task half-way. So CLIque waits for those
  // (or for its next task), asks the agent where things stand, and the new conversation starts from its answer.
  freshWhenDone(a) {
    if (!a.freshLimit || a.wrapNote !== undefined) return this.startFresh(a)
    // you stopped it: it isn't asked where things stand now (that's a turn, and its answer would carry the stopped work
    // into the new conversation by itself). Its next message asks (pump).
    if (a.halted && !a.wrapUp) return this.changed()
    if (a.wrapUp && a.inbox.some((m) => m.wrapUp)) return this.pump(a) // asked, not taken up yet: it's next in its queue
    if (a.wrapUp) return this.startFresh(a) // asked, and its turn ended without an answer (you stopped it)
    if (a.background && !a.inbox.length) {
      if (!a.toldBackground) {
        a.toldBackground = true
        this.post({ kind: 'event', from: a.name, text: `waits for ${a.background === 1 ? 'the task' : `the ${a.background} tasks`} it left running in the background, then starts a new conversation` })
      }
      return this.changed()
    }
    this.askWrapUp(a)
  }

  askWrapUp(a) {
    a.wrapUp = true
    a.wrapFor = a.current
    a.inbox.unshift({ ...cliquePrompt(a, WRAP_UP), wrapUp: true })
    this.pump(a)
    this.changed()
  }

  // ---- token savers: what the clique does to keep its agents from spending tokens they don't need to (core/savers.js) ----

  // How long this agent's cache lasts after its last request: Claude Code's is an hour on a subscription and 5 minutes on
  // an API key, which its transcript says (the kind of its last cache write). Codex doesn't say: an hour, as it held in
  // real sessions.
  cacheTTL(a) {
    if (this.providerOf(a)?.cli !== 'claude' || !a.transcript?.path) return HOUR
    const tail = tailOf(a.transcript.path)
    const last = (key) => Number([...tail.matchAll(new RegExp(`"${key}":(\\d+)`, 'g'))].at(-1)?.[1] ?? 0)
    return last('ephemeral_5m_input_tokens') > 0 && !last('ephemeral_1h_input_tokens') ? 5 * 60000 : HOUR
  }

  // How cheap an agent is to wake: how big its conversation is, whether its cache is still there, and what its next
  // request costs to read (or, cold, to write) all of it, in input tokens.
  // One with no conversation yet has the whole project to find its way around, as a new conversation does (RESTART).
  warmth(a) {
    const c = this.convos[a.name]
    const used = c?.context?.used ?? 0
    if (!used || !this.sessions[a.name]) return { used: 0, warm: false, wake: RESTART }
    const last = c?.lastAt ?? mtimeOf(a.transcript?.path)
    const ttl = this.cacheTTL(a)
    const warm = Boolean(last) && Date.now() - last < ttl
    return { used, warm, wake: Math.round(used * (warm ? 0.1 : writePrice({ cli: this.providerOf(a)?.cli, ttl }))) }
  }

  // coldStart: the messages that would wake a conversation whose cache has gone cold (what goes in next: peek). { used,
  // idle, recache } when picking it back up (rewriting all of its cache) costs more than starting fresh (RESTART), after
  // an hour or more away; null otherwise. Never when one of them follows on from that conversation (followsOn), nor for
  // a clone (it goes away when it's done), one that moved here with its conversation and hasn't been told yet, or an
  // agent with something still running in the background or a question out.
  coldFor(a, msgs) {
    const c = this.convos[a.name]
    if (a.cloneOf || !this.sessions[a.name] || a.background || a.freshPending || c?.note || msgs.some((m) => this.followsOn(a, m))) return null
    const used = c?.context?.used
    const last = c?.lastAt ?? mtimeOf(a.transcript?.path)
    if (!(used > 0) || !last) return null
    const ttl = this.cacheTTL(a)
    const idle = Date.now() - last
    const recache = Math.round(used * writePrice({ cli: this.providerOf(a)?.cli, ttl }))
    if (idle < Math.max(ttl, HOUR) || recache < RESTART) return null
    if ([...this.calls.values()].some((call) => call.from === a.name)) return null
    return { used, idle, recache }
  }

  // A message that belongs in the conversation it finds: one you sent this agent yourself (in its chat, or by name: Auto's
  // picks don't count), an answer to its question, a teammate's question, CLIque's own prompt, the task it was on sent
  // back, or a reply to something it said there. Those never start a new conversation.
  followsOn(a, m) {
    const c = this.convos[a.name]
    // (what goes to Q wasn't meant for his conversation in particular: he can start afresh like any Auto pick)
    if (m.clique || m.fresh || m.answers || m.ask || (m.from === 'you' && !m.auto && !a.system)) return true
    if (m.ticket !== undefined && m.ticket === c?.ticket) return true
    const re = m.re && this.feed.findLast((e) => e.id === m.re)
    return Boolean(re && re.ts >= (c?.since ?? 0) && (re.from === a.name || re.to === a.name))
  }

  // A new conversation instead of a cold one, and on top of the message, a note of where the last one stood, from what
  // CLIque already has: the task it was on and the last thing it said. Nothing for the agent to write first.
  coldStart(a, { used, idle, recache }) {
    const c = this.convos[a.name]
    const t = typeof c.ticket === 'number' && this.tickets.all.find((x) => x.id === c.ticket)
    const said = this.feed.findLast((e) => e.kind === 'reply' && e.from === a.name && e.ts >= (c.since ?? 0) && !e.empty)
    this.ledger.add('coldStart', true, { n: 1, tokens: recache })
    a.freshFor = a.inbox[0].id
    this.startFresh(a, `: the last one had sat idle ${spanOf(idle)}, and picking it back up would have re-read its ${tokenCount(used)} tokens`)
    this.convoOf(a).note = [
      `[clique] This is a new conversation. Your last one sat idle ${spanOf(idle)}, so CLIque started fresh rather than have you re-read all of it.`,
      t && `You were on #${t.id} "${defused(t.title)}".`,
      said && `The last thing you said in it: "${defused(gist(said.text, 400))}"`,
    ].filter(Boolean).join(' ')
    this.saveConvos()
  }

  // What the agent is told to check before it builds something (adapters.js): the board, PRs and branches, as before;
  // with busyCheck on, clique busy, or nothing at all when it works alone (no teammate in this workspace, no clones of its
  // own, no linked computer's). Decided at launch: it's in the system prompt, and a new one rewrites the whole cache.
  checksFor(a) {
    if (a.system) return 'none' // he doesn't build anything
    if (!this.savers.busyCheck) return 'full'
    const base = (a.cloneOf && this.agents.get(a.cloneOf)) || a
    const alone = !a.cloneOf && !this.maxClones(base) && ![...this.agents.values()].some((x) => !x.cloneOf && !x.system && x.name !== base.name) && !(this.directory?.() ?? []).some((x) => !x.system)
    return alone ? 'none' : 'busy'
  }

  // Auto's pick among `lineups` (lineup(), with warmth() for agents here). With warmRoute on, a tie on area, limits, being
  // free and queue goes to the agent that's cheaper to wake. Either way the ledger hears when that changes the pick.
  pick(text, lineups) {
    const on = this.savers.warmRoute
    const plain = bestFor(text, lineups)
    const warm = bestFor(text, lineups, { warm: true })
    if (plain && warm && plain.name !== warm.name) this.ledger.add('warmRoute', on, { n: 1, tokens: Math.max(0, (plain.wake ?? 0) - (warm.wake ?? 0)) })
    return on ? warm : plain
  }

  // quickTriage: a new task triaged in one short call to the triage agent's provider, on its small model, with the open
  // tasks and the clique written into the prompt (tickets.js), instead of a turn in the triage agent's own long
  // conversation. What it decides goes through `clique task triage` or `clique task dup`, as the agent's would. If the call
  // fails or what it says doesn't hold (an owner who's off, a task that isn't there), the triage agent gets it as before.
  async quickTriage(t, name) {
    const a = this.agents.get(name)
    let r = null
    try {
      r = await this.oneShot(this.providerOf(a), { prompt: quickTriagePrompt(t, this.tickets.open().filter((x) => x.id !== t.id), this.teammates()) })
      this.quickSpend(a, t, r)
      if (t.triaged || t.status !== 'new') return // you got to it first
      const d = readTriage(r.text)
      if (!d) throw new Error("its answer wasn't a triage")
      if (d.dup) this.taskCommand(name, ['dup', String(t.id), String(d.dup)])
      else this.taskCommand(name, ['triage', String(t.id), ...(d.owner ? ['--owner', d.owner] : []), '--priority', d.priority, '--kind', d.kind, '--title', d.title, ...(d.short ? ['--short', d.short] : []), ...(d.summary ? ['--summary', d.summary] : []), '--details', d.details])
      this.ledger.add('quickTriage', true, { n: 1, cost: r.cost, tokens: r.tokens })
    } catch {
      this.ledger.add('quickTriage', true, { n: 1, failed: 1, cost: r?.cost, tokens: r?.tokens })
      if (!t.triaged && t.status === 'new') this.triageByAgent(t, true)
    }
  }

  // The triage agent triages it in its own conversation, as without quick triage (fellBack: the saver handed it over, so
  // the turn's cost is the saver's to count). If that can't be (it's off, gone or moving), the agent whose area it is
  // gets it, as with no triage agent; failing that, it waits in To do.
  triageByAgent(t, fellBack) {
    const to = this.triager()
    try {
      if (!to) throw new Error('no triage agent')
      if (fellBack) this.fellBack.add(t.id)
      this.send({ from: 'you', to, text: triagePrompt(t, t.id), images: t.images, mentions: false, ticket: t.id, title: t.title, type: t.kind, triage: true })
    } catch {
      this.fellBack.delete(t.id)
      const owner = ownerFor(`${t.title} ${t.body}`, this.teammates())
      if (owner) this.tickets.edit(t.id, { owner: owner.name }, 'clique')
      this.post({ kind: 'event', from: 'clique', text: owner ? `couldn't triage #${t.id}, so it goes to @${owner.name}, whose area it is` : `couldn't triage #${t.id}: it waits in To do for you` })
      if (owner && this.space.autofix) this.autoDispatch(t)
    }
  }

  // What a quick call cost: the triage agent's spend and the clique's, and the task's it was about (not whatever the triage
  // agent's own conversation is on, as addSpend would have it).
  quickSpend(a, t, r) {
    const cost = r?.cost > 0 ? r.cost : 0
    const tokens = this.providerOf(a)?.cli === 'codex' && r?.tokens > 0 ? r.tokens : 0
    if (!cost && !tokens) return
    this.record(a.name, { ...(cost && { cost }), ...(tokens && { tokens }) })
    if (cost) (this.spend.hours[localDay()] ??= Array(24).fill(0))[new Date().getHours()] += cost
    this.saveSpend()
    t.spent = { cost: (t.spent?.cost ?? 0) + cost, tokens: (t.spent?.tokens ?? 0) + tokens, added: t.spent?.added ?? 0, removed: t.spent?.removed ?? 0 }
    this.tickets.save()
  }

  // One short call to a provider (core/promptgen.js). Tests put a stand-in here.
  oneShot(provider, opts) {
    return quickAsk(provider, opts)
  }

  // Every way a new conversation starts (fresh start, no session to resume, /clear) comes through here,
  // so what the old one was about (a bug it was fixing) never carries over.
  newConvo(a) {
    this.convos[a.name] = this.blankConvo(a)
    this.saveConvos()
  }

  convoOf(a) {
    return (this.convos[a.name] ??= this.blankConvo(a))
  }

  // A conversation that's just begun. account: the account whose folder its files are in (core/accounts.js), the one its
  // CLI runs on (none: the provider's own sign-in). launch goes by it to take the conversation along to another account.
  blankConvo(a) {
    return { since: Date.now(), tasks: 0, compactions: 0, ...(a.ranOn && { account: a.ranOn }) }
  }

  // Debounced: the status line reports often. `now` on quit, so the last numbers aren't lost.
  saveConvos(now = false) {
    clearTimeout(this.convoTimer)
    // only the context gauges' memory: a failed write (the folder gone) must never take anything down
    const write = () => {
      try {
        fs.writeFileSync(this.at('conversations.json'), JSON.stringify(this.lasting(this.convos)))
      } catch {}
    }
    if (now) write()
    else this.convoTimer = setTimeout(write, 1000)
  }

  setContext(a, context) {
    const c = this.convoOf(a)
    if (JSON.stringify(c.context) === JSON.stringify(context)) return
    // much smaller than it was: the CLI compacted it (Codex says so nowhere else), and the briefs went with the rest
    if (c.context?.used > 0 && context?.used < c.context.used / 2) delete c.briefs, delete c.boardSeen, this.memorySummarized(c)
    c.context = context
    this.saveConvos()
    this.checkLimit(a)
    this.changed()
  }

  // An agent's own context limit (contextLimit, in tokens), for a model whose window is bigger than you want
  // it to use: once its conversation passes the limit, it starts a new one as soon as it's free (the default),
  // or CLIque just tells you (onContextLimit: 'notify'). Once per conversation; it re-arms if the conversation
  // shrinks back under the limit (the CLI compacted it).
  checkLimit(a) {
    const c = this.convoOf(a)
    const limit = Number(a.contextLimit)
    if (!(limit > 0) || !c.context || a.off || a.status === 'stopped') return
    if (c.context.used < limit) {
      if (c.limitHit) delete c.limitHit
      return
    }
    if (c.limitHit === limit) return
    c.limitHit = limit
    this.saveConvos()
    const passed = `passed its ${tokenCount(limit)} context limit (${tokenCount(c.context.used)} used)`
    if (a.onContextLimit === 'notify') {
      this.post({ kind: 'event', from: a.name, text: `${passed}. Start a new conversation when it suits you`, alert: true })
      this.emit('notice', { title: `@${a.name} ${passed}`, body: 'Start a new conversation from its terminal or its card when it suits you.', focus: a.name })
      return this.changed()
    }
    a.freshPending = true
    a.freshWhy = ` (it passed its ${tokenCount(limit)} context limit)`
    a.freshLimit = true
    if (a.status === 'idle') return this.freshWhenDone(a)
    this.post({ kind: 'event', from: a.name, text: `${passed}, so it starts a new conversation ${a.status === 'resting' ? 'with its next message' : 'when it finishes this task'}` })
    this.changed()
  }

  // opencode says which model takes each prompt. Not the one the agent was started on: opencode couldn't run that one
  // (its provider isn't connected, there's no such model) and took another without a word, or you picked one in its
  // terminal. Either way its settings say one thing and its answers come from another: said once.
  sayOtherModel(a, model) {
    if (this.providerOf(a)?.cli !== 'opencode' || !a.ranModel || model === a.ranModel) return void (a.otherModel = null)
    if (a.otherModel === model) return
    a.otherModel = model
    this.post({ kind: 'event', from: a.name, text: `is answering on ${model}, not ${a.ranModel} as it's set: opencode took another model. If that wasn't you in its terminal, it can't run ${a.ranModel} here: connect its provider there (/connect), or pick another model in its settings` })
  }

  // Claude Code's status line: remember how full the context is, and answer with the line it shows.
  onStatusLine(name, s) {
    const a = this.agents.get(name)
    if (!a) return ''
    // A report from another conversation: the process a new conversation just replaced, still drawing its status line
    // on its way out. Taken as the new conversation's, it would count the old one's tokens against the new one's limit.
    if (s?.session_id && a.sessionId && s.session_id !== a.sessionId) return ''
    const context = fromStatusLine(s)
    // Before the first message of a resumed session there's no usage yet: keep what we knew.
    if (context && (s.context_window.current_usage || !this.convoOf(a).context)) this.setContext(a, context)
    const id = this.usageKey(a)
    const limits = limitsFrom(s)
    if (limits) this.setUsage(id, limits)
    this.countSpend(a, s?.session_id, spentFrom(s))
    const c = this.convoOf(a)
    if (!c.context) return ''
    const { pct, used, size, limit } = againstLimit(c.context, a.contextLimit)
    const color = (p) => (p >= 85 ? '31' : p >= 60 ? '33' : '2')
    const five = this.liveUsage(id).find((w) => w.id === 'five_hour')
    return `\x1b[${color(pct)}mcontext ${pct}% · ${tokenCount(used)} of ${tokenCount(size)}${limit ? ' limit' : ''}\x1b[0m\x1b[2m · ${c.tasks} task${c.tasks === 1 ? '' : 's'} in this conversation\x1b[0m${
      five ? `\x1b[2m · \x1b[0m\x1b[${color(five.pct)}m5h limit ${five.pct}%\x1b[0m` : ''}`
  }

  // ---- usage limits: how much of its account's 5-hour and weekly windows a provider has used ---------------
  // Agents on one provider share its account, so the newest reading from any of them is the account's: Claude Code's
  // status line, or Codex's session log (readCodexContext). A window that has reset is gone until the next reading.
  // credits: what Codex says is left on the account ({ balance, unlimited }), shown with its windows.
  // The account is yours, not a workspace's: whichever workspace's agent reports it, it's said once, where you are
  // (aboutAccount), and its notification belongs to no workspace.

  // A line in the chat about your accounts. CLIque puts it in the workspace on screen; on its own, a hub keeps it. A
  // window's line takes the place of the one before it, wherever that is (CLIque looks in every workspace).
  aboutAccount(entry) {
    this.unsayLimit(entry.limit)
    this.post(entry)
  }

  // A usage window's earlier lines leave the chat: its newer line says what they said, and more.
  unsayLimit(limit) {
    if (limit) for (const e of this.feed.filter((x) => sameWindow(x.limit, limit))) this.unsay(e)
  }

  setUsage(id, windows, credits) {
    const before = JSON.stringify([this.liveUsage(id), this.usage[id]?.credits])
    const u = (this.usage[id] ??= { told: {} })
    Object.assign(u, { at: Date.now(), windows, credits: credits ?? undefined })
    for (const w of windows) {
      this.sample(id, w)
      this.warnUsage(id, u, w)
    }
    this.saveUsage()
    if (JSON.stringify([this.liveUsage(id), u.credits]) === before) return
    this.changed()
    this.emit('usage') // the account's, not this workspace's: CLIque tells linked computers through the default's state
  }

  liveUsage(id) {
    const now = Date.now()
    return (this.usage[id]?.windows ?? []).filter((w) => w.resetsAt > now)
  }

  // Close to running out: new work goes to agents elsewhere when they're as good a match (see bestFor).
  nearLimit(id) {
    return this.liveUsage(id).some((w) => (w.id === 'five_hour' || w.id === 'seven_day') && w.pct >= NEAR_LIMIT)
  }

  // Crossing 80%, then 95%, of a window (each said once; that survives a restart, usage.json, and a new window, another
  // reset time, starts over), or heading to run out before it resets once that's close enough to plan around (PACE_WARN
  // of the window away; said once per window): one line in the chat and one notification, however many of those come
  // at once. The line says all of it (limit, for the chat to draw), so it takes the place of the window's line before it.
  warnUsage(id, u, w) {
    u.told ??= {}
    if (u.told[w.id] && Math.abs(u.told[w.id].resetsAt - w.resetsAt) > 60000) delete u.told[w.id]
    const level = LIMIT_WARN.findLast((l) => w.pct >= l) ?? 0
    const crossed = level > (u.told[w.id]?.level ?? 0)
    const p = this.pace(id, w)
    const runsOut = p?.runsOut && p.runsOut - Date.now() <= windowMs(w) * PACE_WARN ? p.runsOut : null
    const pace = `pace:${w.id}`
    const forecast = runsOut && u.told[pace]?.resetsAt !== w.resetsAt
    if (!crossed && !forecast) return
    if (crossed) u.told[w.id] = { level, resetsAt: w.resetsAt }
    if (forecast) u.told[pace] = { resetsAt: w.resetsAt }
    const label = this.usageLabel(id)
    const at = `${label} is at ${w.pct}% of its ${limitName(w)}`
    const when = resetsWhen(w.resetsAt)
    const out = runsOut && `At this pace it runs out ${resetsWhen(runsOut)}, before it resets ${when}`
    const limit = { account: id, label, window: w.id, name: limitName(w), pct: w.pct, resetsAt: w.resetsAt, ...(runsOut && { runsOut }) }
    this.aboutAccount({ kind: 'event', from: 'clique', text: out ? `${at}. ${out}` : `${at}, resets ${when}`, limit, ...((level >= 95 || runsOut) && { alert: true }) })
    // (with accounts of your own for this provider, an agent on another of them will do; otherwise it's another provider's)
    const others = accountsIn(this.config).some((x) => x.provider === String(id).split('@')[0]) ? 'accounts' : 'providers'
    const routing = w.pct >= NEAR_LIMIT ? ` Until then, new work goes to agents on other ${others} when they cover the same area.` : ''
    if (crossed) this.emit('notice', { title: at, body: `${out ? `${out}.` : `It resets ${when}.`}${routing}`, focus: '', account: true })
    else this.emit('notice', { title: `At this pace, ${label}'s ${limitName(w)} runs out ${resetsWhen(runsOut)}`, body: `It's at ${w.pct}% and resets ${when}.${routing}`, focus: '', account: true })
  }

  // Readings of a window over the last RECENT minutes, for its pace right now. A drop or a new reset time is a new window.
  sample(id, w) {
    const list = (this.samples[id] ??= {})[w.id] ?? []
    const last = list.at(-1)
    const now = Date.now()
    const keep = last && last[1] <= w.pct && last[2] === w.resetsAt ? list.filter(([t]) => now - t <= RECENT) : []
    this.samples[id][w.id] = [...keep, [now, w.pct, w.resetsAt]]
  }

  pace(id, w) {
    return paceOf(w, this.samples[id]?.[w.id])
  }

  // Debounced like the context gauges; `now` on quit.
  saveUsage(now = false) {
    clearTimeout(this.usageTimer)
    const write = () => {
      const t = Date.now()
      for (const u of Object.values(this.usage)) {
        for (const [k, told] of Object.entries(u.told ?? {})) if (told.resetsAt <= t) delete u.told[k]
        for (const [m, o] of Object.entries(u.models ?? {})) if (o.until <= t) delete u.models[m]
      }
      try {
        fs.writeFileSync(at('usage.json'), JSON.stringify(this.usage))
      } catch {}
    }
    if (now) return write()
    this.usageTimer = setTimeout(write, 1000)
    this.usageTimer.unref?.()
  }

  // ---- spend: what each agent's work costs ------------------------------------------------------------------
  // Claude Code tells its status line what it has cost so far (priced as /cost prices it), the lines it changed and its
  // time on the API; Codex's log has the tokens it has used. Those are running totals: what grew since the last report
  // goes to the agent (a clone's to its original), the task its conversation is on, and the hour. Totals are kept per
  // CLI process (its launch), where they only grow or start over from zero. A process's first report is measured against
  // what its session last said (a resumed session can pick its total up again), and a resumed session CLIque has never
  // seen only counts from here on. So nothing is counted twice.

  countSpend(a, session, now) {
    if (!now || !(a.run || session)) return
    const run = a.run ?? session
    const less = (x, y) => Object.keys(x).some((k) => x[k] < (y[k] ?? 0))
    const minus = (x, y) => Object.fromEntries(Object.keys(x).map((k) => [k, x[k] - (y[k] ?? 0)]))
    const seen = this.spend.runs[run]
    const before = !seen && session ? this.spend.sessions[session] : null
    // a session already under way when CLIque started counts from here on while the look back covers what came before
    const unseen = a.resumed || (this.lookingBack && !(a.launchedAt >= this.startedAt)) ? null : now
    // a session the look back counted (baseline) counts from its next report on
    const sinceBefore = before && (before.baseline ? null : less(now, before) ? now : minus(now, before))
    const grew = seen ? (less(now, seen) ? now : minus(now, seen)) : before ? sinceBefore : unseen
    const stamp = { ...now, at: Date.now() }
    this.spend.runs[run] = stamp
    if (session) this.spend.sessions[session] = stamp
    this.saveSpend()
    if (grew && Object.values(grew).some((v) => v > 0)) this.addSpend(a, grew)
  }

  addSpend(a, { cost = 0, added = 0, removed = 0, apiMs = 0, tokens = 0 }) {
    const counts = Object.fromEntries(Object.entries({ cost, linesAdded: added, linesRemoved: removed, apiMs, tokens }).filter(([, v]) => v > 0))
    this.record(a.name, counts)
    this.roundSpend(a, { cost, tokens })
    // a triage turn in the triage agent's conversation: what quick triage would save (or, after it fell back, spent)
    const triage = (a.serving ?? []).find((m) => m.triage)
    if (triage) this.ledger.add('quickTriage', this.fellBack.has(triage.ticket), { cost, tokens })
    if (cost) (this.spend.hours[localDay()] ??= Array(24).fill(0))[new Date().getHours()] += cost
    // the task its conversation is about (one that lives on this computer)
    // ...or the task this turn is for, when it's a teammate's it is helping with (see taskFor)
    // (what a turn spent is often reported just after it ended: that's still the turn's task)
    const turn = a.taskNow === undefined ? a.taskLast : a.taskNow
    const id = turn?.kind === 'work' ? turn.id : this.convos[a.name]?.ticket
    const t = typeof id === 'number' && this.tickets.all.find((x) => x.id === id)
    if (t) {
      t.spent = { cost: (t.spent?.cost ?? 0) + cost, tokens: (t.spent?.tokens ?? 0) + tokens, added: (t.spent?.added ?? 0) + added, removed: (t.spent?.removed ?? 0) + removed }
      addShare(t, a.name, { tokens, added, removed }) // whose part it was (several agents can be on one task)
      this.checkTaskBudget(t)
      this.saveTicketsSoon()
    }
    this.changed()
  }

  // ---- the spend check-in: work that followed your last message stops to ask before it uses more -----------------
  // With Autopilot on, agents hand work to each other for as long as they like. A check-in is a soft limit on that, per
  // provider and in the unit that provider's CLI really reports (its meter, core/providers.js): dollars for Claude Code
  // (its own count at API rates), tokens for Codex. Nothing is converted, and agents on different providers are never
  // added up. It's off until you pick a value for a provider (checkIn in config.json).
  // What's counted: a round is everything that follows from one message of yours: the agents it went to, and whoever
  // they handed on to (each hand-off carries its round, see post; a turn works in the round of the message it took up,
  // see joinRound). Within a round, the agents of one provider are a group, and what they report adds up per group.
  // Past its provider's value, a group either gets one line and a notification ("Just tell me"), or one card asks you:
  // who, how much, since when; Keep going or Stop.
  // What a pause is, honestly: CLIque can't refuse a CLI's tool calls, so a turn that is already running finishes.
  // Nothing new starts: hand-offs and questions to and from the group's agents wait in the chat (paused) instead of
  // being delivered. Keep going delivers them and allows another full value. Stop drops them and interrupts the turns
  // still running (interrupt). You speaking to one of them is Keep going: there's no counter to reset, because the
  // next round is the one your new message starts. A message of yours is never held.
  // Only this computer's agents count here: a hand-off to a linked computer starts a round of its own there, checked
  // against that computer's values and asked in its chat.

  // A provider's check-in: { at, unit, then } or null (no meter, or no value picked).
  checkInFor(id) {
    const unit = this.providers[id]?.meter?.unit
    const set = checkInOf(this.config)
    return unit && set.at[id] ? { at: set.at[id], unit, then: set.then } : null
  }

  // A turn begins: it works in the round of what it took up (yours first, when hand-offs came with it). Answers to
  // its own questions and CLIque's own prompts don't move it.
  joinRound(a) {
    const msgs = (a.serving ?? []).filter((m) => m && !m.clique && !m.answers)
    const m = msgs.find((x) => x.from === 'you') ?? msgs[0]
    if (m) a.round = roundId(m)
  }

  // The group an agent is in: its round's agents on its provider.
  groupOf(a, round = a?.round) {
    return a && round ? this.spend.rounds?.[`${round}|${this.providerOf(a)?.id}`] : undefined
  }

  inGroup(a, r) {
    return a.round === r.round && this.providerOf(a)?.id === r.provider
  }

  roundSpend(a, { cost = 0, tokens = 0 }) {
    const id = this.providerOf(a)?.id
    const limit = this.checkInFor(id)
    if (!a.round || !limit) return
    const used = limit.unit === 'usd' ? cost : tokens // what its CLI reports, as it reports it
    if (!(used > 0)) return
    const rounds = (this.spend.rounds ??= {})
    const key = `${a.round}|${id}`
    if (!rounds[key]) {
      const root = this.feed.find((e) => e.kind === 'msg' && (e.id === a.round || e.sendId === a.round))
      // base: where the count stood when it last checked in (the next one is a full value past it)
      rounds[key] = { id: key, round: a.round, provider: id, unit: limit.unit, at: root?.ts ?? Date.now(), from: root?.from ?? 'you', ...(root && { msg: root.id }), used: 0, by: {}, base: 0 }
    }
    const r = rounds[key]
    const name = this.baseOf(a.name)
    r.used += used
    r.by[name] = (r.by[name] ?? 0) + used
    r.last = Date.now()
    this.checkIn(r)
  }

  // Is anyone still on it: a turn running, something of it queued, or hand-offs held by its check-in?
  roundBusy(r) {
    const mine = (a) => this.providerOf(a)?.id === r.provider
    return [...this.agents.values()].some((a) => (this.inGroup(a, r) && !a.ending && (a.status === 'working' || a.status === 'waiting' || a.status === 'starting')) || (mine(a) && a.inbox.some((m) => !m.clique && roundId(m) === r.round))) ||
      this.feed.some((e) => e.paused === r.id)
  }

  // "@ada has used $5.40 at API rates since you last spoke", "@theo and @june have used 5.2M tokens since …"
  checkInWords(r, who) {
    const names = Object.keys(r.by).sort((x, y) => r.by[y] - r.by[x])
    who ??= `${atNames(names)} ${names.length > 1 ? 'have' : 'has'}`
    return `${who} used ${meterText(r.unit, r.used)}${r.unit === 'usd' ? ' at API rates' : ''} ${r.from === 'you' ? 'since you last spoke' : `since @${r.from} handed this over`}`
  }

  // Past its provider's value. Just tell me: one line in the chat and one notification, and the count goes on from
  // here. Ask me, with work still going: one card, in the needs-you queue like a permission prompt's. Its agent (who
  // used most) isn't waiting on it, and no hook is: it stays up until you answer, across a restart too.
  checkIn(r) {
    const limit = this.checkInFor(r.provider)
    if (!limit || r.ask || r.stopped || r.used - r.base < limit.at) return
    const who = Object.keys(r.by).sort((x, y) => r.by[y] - r.by[x])
    const top = this.agents.get(who[0]) ?? [...this.agents.values()].find((a) => this.inGroup(a, r))
    const root = r.msg && this.feed.find((x) => x.id === r.msg)
    if (limit.then === 'tell') {
      r.base = r.used
      const text = this.checkInWords(r)
      this.post({ kind: 'event', from: 'clique', text, spend: { provider: r.provider, unit: r.unit, used: r.used, at: limit.at }, ...(root?.channel && { channel: root.channel }) })
      this.emit('notice', { title: 'Spend check-in', body: `${text}. Nothing is held: they carry on.`, focus: top?.name ?? '' })
      return this.saveSpend()
    }
    if (!top || !this.roundBusy(r)) return
    const ask = {
      type: 'permission', tool: 'clique spend', title: this.checkInWords(r), say: `${this.checkInWords(r, who.length > 1 ? "We've" : "I've")}. Keep going?`,
      detail: 'Nothing new starts until you answer. Turns already running finish first.', always: [], alert: `checks in: ${this.checkInWords(r)}. Keep going?`,
      spend: { group: r.id, provider: r.provider, label: this.providers[r.provider]?.label ?? r.provider, unit: r.unit, who, by: { ...r.by }, used: r.used, since: r.at, from: r.from, at: limit.at },
    }
    const e = this.post({ kind: 'ask', from: top.name, to: 'you', ask, cli: 'clique', ...(root && { re: root.id }) })
    r.ask = e.id
    this.asks.set(e.id, { name: top.name, cli: 'clique', input: {}, entry: e, spend: r.id, resolve() {} })
    // what was queued for its agents and hasn't gone in yet waits with the card
    for (const a of this.agents.values()) {
      for (const m of a.inbox.filter((x) => this.roundHolding(x, a))) {
        a.inbox.splice(a.inbox.indexOf(m), 1)
        this.amend(m, { paused: this.roundHolding(m, a).id, queued: false })
      }
    }
    this.emit('alert', top, ask.alert)
    this.saveSpend(true)
    this.changed()
  }

  // A message that waits for a check-in's answer: a hand-off or a question from or to an agent of a group whose card
  // is up. Never one of yours, an answer on its way back to a turn that's waiting for it, or CLIque's own prompts.
  roundHolding(m, to) {
    if (!m?.round || m.kind !== 'msg' || m.from === 'you' || m.answers || m.clique) return null
    return [this.groupOf(this.agents.get(m.from), m.round), this.groupOf(to, m.round)].find((r) => r?.ask) ?? null
  }

  // Before an agent sends work on: not from a group you stopped, and not to another computer while its card is up
  // (CLIque holds what's delivered here; what's sent there is out of its hands).
  checkInGate(from, away = []) {
    const r = this.groupOf(this.agents.get(from))
    if (r?.stopped) throw new Error(`not sent: ${CHECK_IN_STOPPED}`)
    if (r?.ask && away.length) throw new Error(`not sent: ${atNames(away)} ${away.length > 1 ? 'are' : 'is'} on another computer, and CLIque is checking with the user before this work uses more. Finish your turn; send it again if you're asked to carry on.`)
  }

  // reply: { allow: true } keeps going, { allow: false } stops.
  answerCheckIn(q, reply) {
    if (reply.terminal) throw new Error('this one is answered here, in the chat')
    const r = this.spend.rounds[q.spend]
    if (reply.allow) this.keepGoing(r, { by: 'you', allow: true })
    else this.stopRound(r)
  }

  closeCheckIn(r, answer) {
    const q = this.asks.get(r.ask)
    this.asks.delete(r.ask)
    r.ask = null
    if (q) this.amend(q.entry, { answer: { ...answer, used: r.used, at: Date.now() } })
    return this.feed.filter((e) => e.paused === r.id)
  }

  // Another full value from here, and what waited goes to its agents (one that's been turned off since: dropped).
  keepGoing(r, answer) {
    if (!r?.ask) return
    const waiting = this.closeCheckIn(r, answer)
    r.base = r.used
    for (const m of waiting) {
      const a = this.agents.get(m.to) ?? this.agents.get(this.baseOf(m.to)) // for a clone that went away: its original
      if (a && !a.off) {
        this.amend(m, { paused: false, queued: true })
        this.enqueue(a, m)
      } else this.dropPaused(m, 'never got it: it was turned off')
    }
    this.saveSpend(true)
    this.changed()
  }

  dropPaused(m, why) {
    this.amend(m, { paused: false, dropped: true })
    const call = this.calls.get(m.id) // a question: its asker hears so, instead of waiting
    if (call) this.respond(call, { by: m.to, why })
  }

  // That work ends: nothing of it is delivered any more, questions between its agents are off, the turns still running
  // are interrupted, and its agents can't send anything on until you speak to them again.
  stopRound(r) {
    if (!r?.ask) return
    const waiting = this.closeCheckIn(r, { by: 'you', allow: false })
    r.stopped = Date.now()
    const on = [...this.agents.values()].filter((a) => this.inGroup(a, r))
    const names = new Set(on.map((a) => a.name))
    for (const c of [...this.calls.values()]) {
      if (!names.has(c.from) || !names.has(this.ownerOf(c))) continue
      this.calls.delete(c.id)
      c.hold?.resolve(`The user stopped this work at the spend check-in, so @${this.ownerOf(c)} won't answer.\n`)
    }
    for (const m of waiting) this.dropPaused(m, 'never got it: the user stopped this work at the spend check-in')
    for (const a of this.agents.values()) {
      if (this.providerOf(a)?.id !== r.provider) continue
      for (const m of a.inbox.filter((x) => !x.clique && roundId(x) === r.round)) {
        a.inbox.splice(a.inbox.indexOf(m), 1)
        this.amend(m, { queued: false, dropped: true })
      }
    }
    for (const a of on) this.interrupt(a.name)
    this.saveSpend(true)
    this.changed()
  }

  // You spoke to these agents: a check-in about work they're part of is answered, keep going.
  spoke(names) {
    const said = new Set(names.map((n) => this.baseOf(n)))
    for (const r of Object.values(this.spend.rounds ?? {})) {
      if (!r.ask) continue
      const part = new Set([...Object.keys(r.by), ...[...this.agents.values()].filter((a) => this.inGroup(a, r)).map((a) => this.baseOf(a.name))])
      if ([...said].some((n) => part.has(n))) this.keepGoing(r, { by: 'you', allow: true, spoke: true })
    }
  }

  // A card about work that's over (every turn done, nothing queued or held) closes by itself.
  settleRounds() {
    for (const r of Object.values(this.spend.rounds ?? {})) {
      if (!r.ask || this.roundBusy(r)) continue
      this.closeCheckIn(r, { stale: true, done: true })
      this.saveSpend()
    }
  }

  // The check-in changed: cards of a provider that no longer asks (off, or "Just tell me") are answered, keep going.
  checkInChanged() {
    for (const r of Object.values(this.spend.rounds ?? {})) if (this.checkInFor(r.provider)?.then !== 'ask') this.keepGoing(r, { by: 'you', allow: true, off: true })
  }

  // CLIque started again with a check-in still up: it's still yours to answer. (One whose round wasn't saved: closed.)
  resumeCheckIns() {
    for (const [key, r] of Object.entries(this.spend.rounds ?? {})) {
      if (!r?.provider) {
        delete this.spend.rounds[key]
        continue
      }
      const e = r.ask && this.feed.find((x) => x.id === r.ask)
      if (e && !e.answer) this.asks.set(e.id, { name: e.from, cli: 'clique', input: {}, entry: e, spend: r.id, resolve() {} })
      else r.ask = null
    }
    for (const e of this.feed) if (e.kind === 'ask' && !e.answer && e.ask?.spend && !this.asks.has(e.id)) this.amend(e, { answer: { stale: true, at: Date.now() } })
  }

  // Debounced like the context gauges; `now` on quit. Sessions not heard from in 60 days and days older than that go.
  saveSpend(now = false) {
    clearTimeout(this.spendTimer)
    const write = () => {
      const cutoff = Date.now() - 60 * 864e5
      for (const k of ['runs', 'sessions']) for (const [id, s] of Object.entries(this.spend[k])) if (!(s.at > cutoff)) delete this.spend[k][id]
      for (const d of Object.keys(this.spend.hours)) if (d < localDay(cutoff)) delete this.spend.hours[d]
      // rounds: a week after their last spend (one with its check-in still up, or hand-offs held, stays)
      for (const r of Object.values(this.spend.rounds ?? {})) if (!r.ask && !(r.last > Date.now() - 7 * 864e5) && !this.feed.some((e) => e.paused === r.id)) delete this.spend.rounds[r.id]
      try {
        fs.writeFileSync(this.at('spend.json'), JSON.stringify(this.spend))
      } catch {}
    }
    if (now) return write()
    this.spendTimer = setTimeout(write, 2000)
    this.spendTimer.unref?.()
  }

  // The first time CLIque counts spend, it looks back through the agents' logs for the last LOOK_BACK_DAYS (core/backfill.js,
  // in a worker thread), up to when it started counting: when this CLIque started, or the first hour live counting ever
  // saw. Sessions it counted are a baseline from then on, so the live count only adds what comes after.
  lookBack() {
    const counted = Object.entries(this.spend.hours).filter(([, h]) => h.some((v) => v > 0)).map(([d, h]) => new Date(`${d}T${String(h.findIndex((v) => v > 0)).padStart(2, '0')}:00`).getTime())
    const until = Math.min(this.startedAt ?? Date.now(), ...counted)
    const claude = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects')
    const codex = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions')
    const names = this.space.agents.map((c) => c.name)
    const worker = new Worker(new URL('./backfill.js', import.meta.url), { workerData: { lookBack: { claude: [claude], codex, names, since: until - LOOK_BACK_DAYS * 864e5, until } } })
    worker.unref()
    worker.once('message', (r) => {
      worker.terminate()
      if (r.error) return void (this.lookingBack = false)
      this.mergeLookBack(r, until)
    })
    worker.once('error', () => (this.lookingBack = false))
  }

  // What the look back found, added to each agent's days, the clique's hours and the tasks. -> { cost, tokens }
  mergeLookBack({ agents, hours, tickets, sessions }, until) {
    let cost = 0
    let tokens = 0
    for (const [name, days] of Object.entries(agents)) {
      if (!this.agents.has(name)) continue
      const s = (this.stats[name] ??= { first: Date.now(), days: {} })
      for (const [d, v] of Object.entries(days)) {
        const day = (s.days[d] ??= {})
        if (v.cost) (day.cost = (day.cost ?? 0) + v.cost), (s.cost = (s.cost ?? 0) + v.cost), (cost += v.cost)
        if (v.tokens) (day.tokens = (day.tokens ?? 0) + v.tokens), (s.tokens = (s.tokens ?? 0) + v.tokens), (tokens += v.tokens)
      }
    }
    for (const [d, h] of Object.entries(hours)) {
      const mine = (this.spend.hours[d] ??= Array(24).fill(0))
      h.forEach((v, i) => (mine[i] += v))
    }
    for (const [id, v] of Object.entries(tickets)) {
      const t = this.tickets.all.find((x) => x.id === Number(id))
      if (t) t.spent = { cost: (t.spent?.cost ?? 0) + v.cost, tokens: (t.spent?.tokens ?? 0) + v.tokens, added: t.spent?.added ?? 0, removed: t.spent?.removed ?? 0 }
    }
    for (const id of sessions) this.spend.sessions[id] ??= { baseline: true, at: Date.now() }
    this.spend.lookedBack = { at: Date.now(), until, cost, tokens }
    this.lookingBack = false
    this.saveStats()
    this.saveSpend(true)
    this.tickets.save()
    if (cost >= 0.005 || tokens) {
      const what = [cost >= 0.005 && `$${cost < 10 ? cost.toFixed(2) : Math.round(cost).toLocaleString('en-US')} at API prices`, tokens && `${tokenCount(tokens)} Codex tokens`].filter(Boolean).join(' and ')
      this.post({ kind: 'event', from: 'clique', text: `added up what the clique's work cost before CLIque counted it: ${what} over the last ${LOOK_BACK_DAYS} days` })
    }
    this.changed()
    return { cost, tokens }
  }

  // The clique's spend for the dashboard: today, and what it usually is by this time of day (on the days the clique spent
  // anything, over the last four weeks); the last 7 and 30 days, and the 7 before.
  spendNow() {
    const day = (n) => localDay(Date.now() - n * 864e5)
    const on = (d) => Object.values(this.stats).reduce((sum, s) => sum + (s?.days?.[d]?.cost ?? 0), 0)
    const days = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => on(day(from + i))).reduce((x, y) => x + y, 0)
    const now = new Date()
    const byNow = (h) => h.slice(0, now.getHours()).reduce((x, y) => x + y, 0) + h[now.getHours()] * (now.getMinutes() / 60)
    const past = Object.entries(this.spend.hours).filter(([d, h]) => d < day(0) && d >= day(28) && h.some((v) => v > 0)).map(([, h]) => byNow(h))
    return { today: on(day(0)), usual: past.length >= 3 ? past.reduce((x, y) => x + y, 0) / past.length : null, week: days(0, 6), weekBefore: days(7, 13), month: days(0, 29) }
  }

  // Codex writes its token counts to its session log, and its account's usage limits with them; read the newest after
  // each step.
  readCodexContext(a, e) {
    if (this.providerOf(a)?.cli !== 'codex') return
    const now = Date.now()
    if (e.hook_event_name === 'PostToolUse' && now - (a.contextAt ?? 0) < 5000) return
    a.contextAt = now
    const file = e.transcript_path || codexLog(e.session_id ?? this.sessions[a.name], this.accountOf(a) ? accountDir(this.accountOf(a).id) : undefined)
    const context = file && fromCodexLog(file)
    if (context) this.setContext(a, context)
    const limits = file && codexLimitsFrom(file)
    if (limits) this.setUsage(this.usageKey(a), limits.windows, limits.credits)
    if (file) this.countSpend(a, e.session_id ?? this.sessions[a.name], codexSpent(file))
  }

  onExit(name, code, ms) {
    const a = this.agents.get(name)
    if (!a) return
    this.forgetAsks(name)
    this.setStatus(a, 'stopped')
    // (quitting because its folder wasn't trusted is no failed resume: its conversation stays)
    if (a.resumed && code !== 0 && ms < 5000 && !a.trustNo) {
      this.post({ kind: 'event', from: name, text: "couldn't resume the previous session, starting a fresh one" })
      return this.launch(a, true)
    }
    this.post({ kind: 'event', from: name, text: a.trustNo ? "quit: its folder wasn't trusted" : code ? `exited (code ${code})` : 'exited' })
    if (a.cloneOf) this.dismiss(name) // a clone isn't restarted: what it had queued goes back to its original
  }

  // ---- what an agent leaves running ---------------------------------------------------------------------
  // Each launch writes down its process groups (core/procs.js): bin/clique-sh adds every command Claude Code runs, and
  // noteGroups what turns up in the CLI's process tree. When the CLI ends (it exits, is turned off, or restarts for a new
  // conversation), whatever is still in those groups is stopped: the dev server it started with &, the simulator helpers.

  // Groups bin/clique-sh doesn't see: what the CLI starts itself, and every command of a CLI without a shell prefix (Codex).
  noteGroups(a, event) {
    const run = this.runs.get(a.run)
    if (run && !run.pid) run.pid = this.runner.pid?.(a.name) // the terminal host says it a moment after the start
    // A CLI whose own extensions start programs (pi): whatever its tree has before its first prompt was taken is the
    // CLI's, not something the agent ran, and is left alone when the agent's CLI ends. Looked at as the session starts
    // and, whatever the last look, once more as the first prompt comes in: no tool has run yet.
    const early = run?.helpers && !run.prompted
    if (early && event === 'UserPromptSubmit') run.prompted = true
    if (!run?.pid || (Date.now() - run.at < TREE_CHECK && !early)) return
    run.at = Date.now()
    // listing them is slow on Windows: every agent's look shares one list for a while
    processes({ maxAge: early ? 0 : TREE_CHECK / 2 }).then((procs) => {
      if (early) {
        for (const g of groupsOf(procs, run.pid).keys()) if (g !== run.pid) run.helpers.add(g)
        return
      }
      const known = readGroups(run.file)
      for (const g of run.helpers ?? []) if (!known.has(g)) known.set(g, 1) // (its CLI's own: never written down as the agent's)
      const lines = noteworthy(procs, run.pid, known)
      if (lines) fs.appendFile(run.file, lines, () => {})
    })
  }

  // A CLI is gone: what's left in its groups is stopped, with one line in the chat saying what. CLIque itself, and what
  // other agents run, are never touched (CLIque started from an agent's terminal sits in one of its groups).
  async sweep(id) {
    const run = this.runs.get(id)
    if (!run) return
    this.runs.delete(id)
    const groups = readGroups(run.file)
    const spans = readSpans(run.file)
    fs.rm(run.file, { force: true }, () => {})
    for (const g of run.helpers ?? []) groups.delete(g) // (what its CLI had running before the agent did anything)
    if (!groups.size) return
    // the CLI was there until a moment ago (Windows: what it started meanwhile is still its own)
    if (run.pid) for (const span of spans.get(run.pid) ?? []) span[1] = Math.max(span[1], Date.now() / 1000)
    const left = this.strays(await processes(), groups, spans)
    if (!left.length) return
    stopProcesses(left)
    // Windows starts a console host for a console program that has no console: that program's window, not something
    // the agent left, so it goes without a word
    const said = left.filter((p) => !/^(conhost|OpenConsole)$/i.test(p.name))
    const n = said.length
    if (!run.quiet && n) this.post({ kind: 'event', from: run.name, text: `left ${n === 1 ? 'a process' : `${n} processes`} running (${summary(said)}), so CLIque stopped ${n === 1 ? 'it' : 'them'}` })
  }

  // What's in these groups that isn't CLIque's or part of a running CLI's own tree.
  strays(procs, groups, spans) {
    const keep = new Set(tree(procs, process.pid).map((p) => p.pid))
    for (const r of this.runs.values()) if (r.pid) for (const p of tree(procs, r.pid)) keep.add(p.pid)
    for (const g of exempt(procs, process.pid)) groups.delete(g), spans.delete(g)
    return leftovers(procs, groups, keep, spans)
  }

  // Launches that ended while CLIque wasn't there to see it (it quit, or crashed): swept now.
  sweepStale() {
    let files = []
    try {
      files = fs.readdirSync(this.at(GROUPS))
    } catch {}
    for (const f of files) {
      const m = f.match(/^(.+)\.([0-9a-f]{8})$/)
      if (!m || this.runs.has(m[2])) continue
      this.runs.set(m[2], { name: m[1], file: this.at(GROUPS, f), at: 0 })
      this.sweep(m[2])
    }
  }

  saveSession(name, id) {
    if (id) this.sessions[name] = id
    else delete this.sessions[name]
    if (this.agents.get(name)?.cloneOf) return // a clone's conversation goes away with it
    fs.writeFileSync(this.at('sessions.json'), JSON.stringify(this.lasting(this.sessions), null, 2) + '\n')
  }

  // A conversation one of this workspace's agents is having, written down once (see ran): a clone's is its original's.
  noteSession(name, id) {
    const who = this.baseOf(name)
    if (this.ran[id] === who) return
    this.ran[id] = who
    this.saveRan()
  }

  saveRan() {
    writeWhole(this.at('ran.json'), JSON.stringify(this.ran)) // (CLIque's folder gone: its logs still name the agent)
  }

  // A conversation's file that came with a moved agent (core/move.js moveIn), as long as it is now.
  noteArrived(file) {
    try {
      this.arrived[file] = fs.statSync(file).size
      writeWhole(this.at('arrived.json'), JSON.stringify(this.arrived))
    } catch {}
  }

  // The sessions this workspace's agents ran, for the Usage view (core/history.js placer): { session id: [workspace,
  // name?] }. What was written down as they ran, the conversation each agent has now, and the sessions whose spend was
  // counted here (from before sessions were written down; kept 60 days, and they don't say whose).
  sessionsRun() {
    return sessionsIn(this.ws, { ran: this.ran, sessions: this.sessions, spend: this.spend }, (name) => this.baseOf(name))
  }

  // What's worth saving of a per-agent record: clones come and go.
  lasting(byName) {
    return Object.fromEntries(Object.entries(byName).filter(([name]) => !this.agents.get(name)?.cloneOf))
  }

  // ---- status, from Claude Code hooks ------------------------------------

  onHook(name, e) {
    const a = this.agents.get(name)
    if (!a) return
    if (a.status === 'resting' && !this.runner.running(name)) return // the last word of the CLI it just gave up
    a.hookAt = Date.now()
    this.noteGroups(a, e.hook_event_name)
    // when its conversation last went to the API (its cache lasts from then: see coldFor). A sub-agent's steps don't count.
    if (!e.agent_id && ['UserPromptSubmit', 'PostToolUse', 'Stop', 'StopFailure'].includes(e.hook_event_name)) (this.convoOf(a).lastAt = a.hookAt), this.saveConvos()
    // a card for what it was stuck on (a menu in its terminal, a stop) closes: it's past that now
    // (not SessionStart: a question can come up after it, and stay)
    if (!e.agent_id && ['UserPromptSubmit', 'PostToolUse', 'Stop', 'StopFailure'].includes(e.hook_event_name)) this.movedOn(a)
    if ((a.stopping || a.halted) && !e.agent_id && this.afterStop(a, e)) return // you stopped it: see interrupt
    if (e.hook_event_name === 'UserPromptSubmit' && e.model && !e.agent_id) this.sayOtherModel(a, String(e.model))
    if (e.hook_event_name === 'SessionStart' || e.hook_event_name === 'UserPromptSubmit') {
      // past any trust question: one still up was answered after all (a late redraw can bring its card back)
      if (a.trustAsk && !e.agent_id) this.stopPick(a, { by: 'terminal' }), this.trustAnswered(a)
      Object.assign(a, { trust: null, trustNo: false, boot: '' })
    }
    // where its CLI keeps this conversation, so a move to another computer can take it along (core/move.js)
    if (e.transcript_path && e.session_id && !e.agent_id) a.transcript = { id: e.session_id, path: String(e.transcript_path) }
    if (e.hook_event_name === 'SessionStart' && e.session_id && !e.agent_id) a.sessionId = e.session_id // /clear starts another
    switch (e.hook_event_name) {
      case 'SessionStart': // Claude: at launch. Codex: with the first prompt, so only "starting" counts.
        if (e.source === 'compact') {
          // The CLI summarized the conversation to make room: older details are now fuzzy.
          this.convoOf(a).compactions += 1
          delete this.convoOf(a).briefs // summarized with the rest: each channel's brief comes again with its next message
          delete this.convoOf(a).boardSeen // and the notes it had read: clique board shows the newest again
          this.memorySummarized(this.convoOf(a)) // and what changed in the memory since it started: it's told again
          this.saveConvos()
          this.post({ kind: 'event', from: name, text: 'ran out of room and compacted its conversation (older details are summarized now)' })
          return
        }
        if (e.source === 'clear') {
          // /clear typed in its terminal. The new session has no prompt yet, so it can't be resumed: stopped before it
          // has one, this agent starts a new conversation rather than go back to the one you cleared.
          this.saveSession(name, null)
          const was = this.convoOf(a).memory
          this.newConvo(a)
          // what its instructions say of the memory (the same process's, so the old conversation's say it too): the new
          // one starts having heard that, and a resume later gives it the same instructions
          const l = a.memoryLaunched ?? was
          if (l) this.memoryHeard(a, { prompt: l.prompt ?? '', start: l.start ?? {}, startLearn: Boolean(l.startLearn), has: l.start ?? {}, learn: Boolean(l.startLearn) })
          this.setCarry(a, null) // (what the old one was owed isn't this one's)
          this.post({ kind: 'event', from: name, text: 'started a new conversation (/clear)', fresh: true })
          return this.setStatus(a, 'idle')
        }
        a.upAt = Date.now()
        // up, with a question of its CLI's still on its screen (its card in the chat): free once that's answered
        if (a.screenAsk && this.asks.get(a.screenAsk.id)?.screen.was === 'starting') this.asks.get(a.screenAsk.id).screen.was = 'idle'
        if (a.status !== 'starting') return
        hold(a, 2000) // the prompt box isn't ready the moment the session starts
        return this.setStatus(a, 'idle')
      case 'UserPromptSubmit': {
        a.resumeWatch = null // it's taking prompts: no question about resuming comes now
        a.promptAt ||= Date.now()
        // a "continue" CLIque owes it after an API error: this prompt (CLIque's, or anything you typed) takes its place
        clearTimeout(a.retryTimer)
        a.retrying = false
        this.setCarry(a, null) // (as is one owed after its model ran out)
        a.outWait = null
        const again = Boolean(a.expect?.again) && samePrompt(e.prompt, a.expect.text)
        // Remembered only once it has a prompt: Claude Code doesn't save empty sessions, so they can't be resumed.
        if (e.session_id && this.sessions[name] !== e.session_id) this.saveSession(name, e.session_id)
        if (typeof e.session_id === 'string' && e.session_id && !e.agent_id) this.noteSession(name, e.session_id)
        // Claude Code's own prompt: something the agent left running in the background finished. It's not a message
        // from you, nor a new task. It comes in mid-turn, or starts a turn of its own once the last one is over; either
        // way the agent is still on what it was answering, and its reply threads there.
        if (isNotice(e.prompt)) {
          if (a.status !== 'working') (a.activity = ''), (a.turnStart = a.turnBegan = a.stepAt = Date.now())
          return this.setStatus(a, 'working')
        }
        // A question or an answer CLIque typed into the turn it's in (steer): it's part of this turn now. (A turn that
        // ended before it got there starts with it instead, as any other turn does.)
        if (a.steering && samePrompt(e.prompt, a.steering.text)) {
          const { msgs } = a.steering
          clearTimeout(a.steerTimer)
          a.steering = null
          if (a.status === 'working') {
            a.serving = [...(a.serving ?? []), ...msgs]
            // something you said is part of this turn now: it ends with a reply in the chat, even a turn that began by
            // itself (word that something it left running finished) and would have ended without one
            if (msgs.some((m) => m.now && m.from === 'you')) a.replyDue = true
            this.changed()
            return this.steer(a)
          }
          a.expect = { id: msgs[0].id, text: e.prompt, msgs }
        }
        clearTimeout(a.ack)
        a.activity = ''
        // Remember what the agent is answering, so its reply (and any hand-off it makes) can point back to it.
        // A prompt typed straight into its terminal joins the feed too, so replies to it have something to point at.
        const taken = Boolean(a.expect && samePrompt(e.prompt, a.expect.text)) // CLIque's own prompt, with the messages it carries
        if (taken) {
          a.current = a.expect.id
          a.serving = a.expect.msgs // what this turn answers (several, when hand-offs came in together)
          if (a.expect.memory) this.memoryHeard(a, a.expect.memory) // what it said of the memory is heard now
          a.expect = null
          this.joinRound(a)
        } else if (e.prompt && !e.prompt.startsWith('/')) {
          // typed in its terminal: you spoke to it, so it's a round of its own, and a check-in it was part of is answered
          a.round = a.current = this.post({ kind: 'msg', from: 'you', to: name, text: e.prompt.slice(0, 4000), via: 'terminal' }).id
          this.spoke([name])
        }
        a.replyDue = Boolean(e.prompt && !e.prompt.startsWith('/')) // a message, not a /command
        a.slash = Boolean(e.prompt?.startsWith('/')) // ...whose output is no part of what it was on before
        if (!again) {
          this.record(name, { tasks: 1 })
          if (!e.prompt?.startsWith('/')) (this.convoOf(a).tasks += 1), this.saveConvos()
        }
        a.turnStart = a.turnBegan = a.stepAt = Date.now()
        a.turnTools = 0
        // the task this turn is for (see taskFor): what it answers says so; one you typed in its terminal is its
        // conversation's. The turn's time is that task's (CLIque typing the prompt already counted as the turn's start).
        // Something typed into a turn that's under way (your "continue" after an API error) is still that turn's.
        if (taken || a.taskNow === undefined || (a.status !== 'working' && a.status !== 'waiting')) this.startTaskTurn(a, taken ? (a.serving ?? []) : [])
        this.watchTree(a, e.cwd) // (a turn on a task: its folder's working tree, as it stands before the turn touches it)
        this.readCodexContext(a, e)
        return this.setStatus(a, 'working')
      }
      case 'PreToolUse': // only for the Agent tool (see adapters.js): what the next sub-agent is for
        if (SUB_TOOLS.has(e.tool_name) && !e.agent_id) (a.subPending ??= []).push({ description: String(e.tool_input?.description ?? ''), type: String(e.tool_input?.subagent_type ?? '') })
        return
      case 'SubagentStart':
        return this.subStart(a, e)
      case 'SubagentStop':
        return this.subStop(a, e)
      case 'PostToolUse':
        if (e.agent_id) return this.subTool(a, e) // a sub-agent's own step: it's the sub-agent that's busy
        if (SUB_TOOLS.has(e.tool_name)) this.subLaunched(a, e)
        a.turnTools = (a.turnTools ?? 0) + 1
        a.activity = describe(e)
        this.clockStep(a, e)
        this.record(name, { tools: 1 })
        this.readCodexContext(a, e)
        return this.setStatus(a, 'working')
      case 'Notification': {
        // Permission prompts come with a card in the chat (see ask), which alerts on its own; both hooks fire at
        // the same moment, so this one may even arrive first. Any other is a dialog of its own ("Session paused", an
        // MCP server's question, a sandboxed command asking for the network…), or it sits waiting with none: once it's
        // drawn, what its screen shows becomes a card. Only "waiting for your input" of one that's free is nothing.
        if (['permission_prompt', 'auth_success'].includes(e.notification_type) || this.asking(name) || a.retrying) return
        const stuck = a.status === 'working'
        if (e.notification_type === 'idle_prompt' && !stuck) return
        if (stuck) this.setStatus(a, 'waiting') // (it says it waits on you: nothing goes in, and its card comes once it's drawn)
        return this.screenSoon(a, NOTE_LOOK, { force: stuck, why: String(e.message || 'needs your input') })
      }
      case 'Interrupt':
        clearTimeout(a.retryTimer)
        a.retrying = false
        a.replyDue = false
        a.activity = ''
        a.turnStart = null
        return this.setStatus(a, 'idle')
      case 'Stop': {
        a.ending = true // (what its turn's last report adds can't start a check-in about a turn that's over: see roundBusy)
        this.closeAsks(a)
        a.activity = ''
        a.apiRetries = 0
        this.readCodexContext(a, e)
        if (a.turnStart) this.record(name, { turns: 1, turnMs: Date.now() - a.turnStart })
        a.turnStart = null
        const subs = this.subsThisTurn(a, e.background_tasks)
        // what it left running in the background (a build, a server, a sub-agent): it's called back when they finish
        a.background = Array.isArray(e.background_tasks) ? e.background_tasks.filter((t) => t?.status === 'running' || t?.status === 'pending').length : 0
        // its answer to where things stand, before a new conversation (see freshWhenDone): for CLIque, not the chat
        if ((a.serving ?? []).some((m) => m.wrapUp)) {
          a.wrapNote = String(e.last_assistant_message ?? '')
          a.serving = []
          a.replyDue = false
          hold(a, 600)
          return this.setStatus(a, 'idle')
        }
        // asked for a thread's closing line, and its last message already said it all: that one comes out instead
        const closing = (a.serving ?? []).find((m) => m.closes)
        if (closing && (!String(e.last_assistant_message ?? '').trim() || nothingNew(e.last_assistant_message))) {
          this.bringOut(closing.closes, a.name)
          this.settleCalls(a, null)
          a.serving = []
          a.replyDue = false
          hold(a, 600)
          return this.setStatus(a, 'idle')
        }
        // It reacted to what it was asked (clique react) and did nothing else: the emoji is its answer, and the word or
        // two it ends on ("Noted.") stay with the reaction instead of taking a line in the chat. Anything it did or
        // found out after reacting, a question, bad news or more than a line is a message as always.
        const reacted = a.reacted
        a.reacted = null
        // (not when a message of yours joined the turn, see joined below: that one is answered in words)
        if (reacted && reacted.began === a.turnBegan && !closing && !reacted.tools && (a.turnTools ?? 0) <= 1 && justAnAck(e.last_assistant_message) && !(a.serving ?? []).some((m) => (m.ask && this.calls.has(m.id)) || (m.now && m.id !== a.current))) {
          const words = saidWith(e.last_assistant_message, reacted.emoji)
          if (words) for (const m of reacted.on) if (m.reactions?.some((r) => r.by === name)) this.amend(m, { reactions: m.reactions.map((r) => (r.by === name ? { ...r, said: words } : r)) })
          a.replyDue = false
          this.settleCalls(a, null)
          hold(a, 600)
          return this.setStatus(a, 'idle')
        }
        // one turn can answer several messages that came in together: the reply threads to the first, and the rest
        // (the first too, when it's one of yours that joined a turn CLIque didn't start: one typed in its terminal)
        const also = (a.serving ?? []).filter((m, i) => i > 0 || (m.now && m.id !== a.current)).map((m) => m.id)
        // A turn can also end without a word (Codex does, after a task that was all tool calls). It was asked
        // something, so the chat still says it's done instead of leaving your message hanging.
        const said = String(e.last_assistant_message ?? '')
        const reply = said || a.replyDue
          ? this.post({ kind: 'reply', from: name, text: said ? clip(said, REPLY_MAX) : NO_WORDS, ...(!said && { empty: true }), ...(closing ? { re: closing.closeRe } : !a.slash && a.current ? { re: a.current } : {}), ...(also.length && { also }), ...(subs.length && { subs }) })
          : null
        a.replyDue = false
        this.settleCalls(a, said ? reply : null) // a teammate who asked hears it finished without an answer, as before
        hold(a, 600)
        return this.setStatus(a, 'idle')
      }
      case 'StopFailure':
        this.closeAsks(a)
        return this.apiError(a, e)
    }
  }

  // A turn an API error cut short (Claude Code's StopFailure, in place of Stop). A dropped connection or a busy
  // server passes: CLIque types "continue" for it, as you would, waiting longer each time. A usage limit, a login or
  // a billing problem doesn't, so that one is for you. Its turn isn't over meanwhile: nothing else is typed in.
  apiError(a, e) {
    a.activity = ''
    if (a.turnStart) this.record(a.name, { turns: 1, turnMs: Date.now() - a.turnStart })
    a.turnStart = null
    const error = String(e.error || 'unknown')
    const out = !PASSING_ERRORS.has(error) && ranOut(e.last_assistant_message, this.providerOf(a)?.models ?? [])
    if (out) return this.modelRanOut(a, out)
    const tries = a.apiRetries ?? 0
    if (!PASSING_ERRORS.has(error) || tries >= API_RETRY.length) {
      a.apiRetries = 0
      const said = gist(e.last_assistant_message, 160).replace(/[.\s]+$/, '')
      const sign = /auth|login|oauth|credential/i.test(error) ? `. Sign it in again under Accounts first` : ''
      return this.stuckCard(a, 'api', `stopped on an API error (${error})${said ? `: ${said}` : ''}${sign}`)
    }
    const ms = API_RETRY[tries]
    a.apiRetries = tries + 1
    a.retrying = true
    clearTimeout(a.retryTimer)
    a.retryTimer = setTimeout(() => this.resumeTurn(a), ms)
    this.post({ kind: 'event', from: a.name, text: `lost its turn to an API error (${error}), so CLIque types "continue" for it in ${ms < 60000 ? `${ms / 1000}s` : `${ms / 60000} min`}` })
    this.changed()
  }

  // ---- when a model runs out (core/standin.js) -----------------------------------------------------------------
  // A model with a limit of its own (Fable's) can run out while the account has plenty left. Which models are out is the
  // account's (usage[key].models: { fable: { name, until } }), so every agent on it knows, in every workspace. What
  // happens to an agent on one is yours to pick ("When a model runs out" in Settings): it goes on with a stand-in model
  // and back to its own once the limit resets (switch), waits for the reset (wait), or stops and tells you (tell).
  // A turn the limit cut short is owed a "continue" (a.carry: { id, msgs, until?, model?, key? }); one that waits for a
  // reset keeps that with its conversation, so a rest, a rename or CLIque starting again doesn't lose it.

  // The model of its provider's list an agent runs: what it's set to, or, for a model the list doesn't know (the CLI's
  // default, an alias like "default"), what it turned out to be when it ran out.
  familyOf(a, model = a.model) {
    return modelFamily(model, this.providerOf(a)?.models ?? []) ?? (model === a.model ? (a.ranFamily ?? null) : null)
  }

  // The models out on an account that haven't reset yet: { fable: { name, until } }.
  modelsOut(key) {
    const now = Date.now()
    return Object.fromEntries(Object.entries(this.usage[key]?.models ?? {}).filter(([, o]) => o.until > now))
  }

  // The stand-in an agent runs on while its own model is out, when "When a model runs out" says switch: { family, name,
  // model (its alias), as (what it's passed as), until }, or null.
  standInOf(a) {
    if (onModelOutOf(this.config) !== 'switch') return null
    const family = this.familyOf(a)
    const out = family && this.modelsOut(this.usageKey(a))
    if (!out?.[family]) return null
    const model = standInFor(family, this.providerOf(a)?.models ?? [], new Set(Object.keys(out)))
    return model && { family, name: out[family].name, model, as: withModel(a.model, family, model), until: out[family].until }
  }

  // What an agent's CLI is started with: its model, or its stand-in's.
  modelOf(a) {
    return this.standInOf(a)?.as ?? a.model
  }

  // The chat says when an agent starts on a stand-in, and when it's back on its own model: once each.
  sayStandIn(a) {
    const s = this.standInOf(a)
    const now = s ? { model: s.model, family: s.family, name: s.name } : null
    if (JSON.stringify(now) === JSON.stringify(a.saidStand ?? null)) return
    const was = a.saidStand
    a.saidStand = now
    if (s) return this.post({ kind: 'event', from: a.name, text: `goes on with ${upFirst(s.model)} while ${s.name} is out (it's back ${resetsWhen(s.until)})` })
    // (back because you picked another way for a model that's still out, or because it reset)
    const still = this.modelsOut(this.usageKey(a))[was.family]
    this.post({ kind: 'event', from: a.name, text: still ? `goes back to ${was.name}, which is still out: "When a model runs out" no longer switches models` : `is back on ${was.name}` })
  }

  // What a turn its model's limit cut short is owed, set or dropped: kept with its conversation while it waits for a
  // reset (conversations.json), only in memory while it starts again on another model.
  setCarry(a, carry) {
    a.carry = carry ?? null
    const convo = this.convos[a.name]
    if (carry?.until) this.convoOf(a).carry = { id: carry.id, until: carry.until, model: carry.model, key: carry.key }
    else if (convo?.carry) delete convo.carry
    else return
    this.saveConvos(true) // (now: it may be days until it's needed, and a crash in between mustn't lose it)
  }

  // ...and picked up again from its conversation, by an agent that doesn't have it (its terminal didn't survive CLIque
  // starting again, or it was renamed). One whose reset has passed carries on now.
  restoreCarry(a) {
    const c = this.convos[a.name]?.carry
    if (a.carry || !c || a.cloneOf || a.off) return
    a.carry = { id: c.id, msgs: [], until: c.until, model: c.model, key: c.key }
  }

  // Its turn ended on a model's limit. Written down for the account, then as "When a model runs out" says.
  modelRanOut(a, out) {
    a.apiRetries = 0
    const key = this.usageKey(a)
    const resets = out.resetsAt > Date.now() ? out.resetsAt : null
    const until = resets ? resets + RESET_SLACK : Date.now() + OUT_UNKNOWN
    const u = (this.usage[key] ??= { told: {} })
    ;(u.models ??= {})[out.model] = { name: out.name, until }
    this.saveUsage()
    const models = this.providerOf(a)?.models ?? []
    if (!modelFamily(a.model, models)) a.ranFamily = out.model // what a model the list doesn't know (the CLI's default) is
    const how = onModelOutOf(this.config)
    const when = resets ? `it resets ${resetsWhen(resets)}` : "it didn't say when it's back"
    // The same model ran out again in the same turn, after CLIque moved it off it: something in its work still asks for
    // that model (a sub-agent set to it, say), and going round again won't help.
    const again = a.outTurn?.id === a.current && a.outTurn.models.includes(out.model)
    a.outTurn = { id: a.current, models: [...(a.outTurn?.id === a.current ? a.outTurn.models : []), out.model] }
    const own = this.familyOf(a)
    const stand = !again && how === 'switch' && this.standInOf(a)
    if (again) this.stopAtLimit(a, out, `ran out of ${out.name} again (${when}), though it was moved off it: something in its work still asks for ${out.name}, a sub-agent set to it, say. Give that another model, or continue once ${out.name} is back`)
    else if (own && own !== out.model && how !== 'tell') {
      // its own model isn't the one that ran out (it was switched in its terminal, or a sub-agent ran on it): back to its own
      this.post({ kind: 'event', from: a.name, text: `ran out of ${out.name} (${when}), so it goes on with its own model, ${upFirst(own)}` })
      this.carryTurn(a)
    } else if (stand) {
      a.saidStand = { model: stand.model, family: stand.family, name: stand.name }
      this.post({ kind: 'event', from: a.name, text: `ran out of ${out.name} (${when}), so it goes on with ${upFirst(stand.model)} until then` })
      this.carryTurn(a)
    } else if (how === 'wait' && resets) this.waitForReset(a, out.model, out.name, until)
    else {
      const other = how === 'switch' && own === out.model ? `No other ${this.providerOf(a)?.label ?? ''} model is left to go on with. ` : ''
      this.stopAtLimit(a, out, `ran out of ${out.name} (${when}). ${other}Give it another model and it goes on with that, or continue once ${out.name} is back`)
    }
    this.modelsChanged()
  }

  // It stops there, and it's yours (tell, or nothing else to do): giving it another model carries its turn on.
  stopAtLimit(a, out, text) {
    a.outWait = { model: out.model }
    this.stuckCard(a, 'limit', text)
  }

  // Its turn is over until its model resets, when CLIque types "continue" for it. Whoever asked it something hears so now
  // (it could be days), and nothing else goes in meanwhile.
  waitForReset(a, model, name, until) {
    a.outWait = null
    this.setCarry(a, { id: a.current, msgs: [], until, model, key: this.usageKey(a) })
    this.post({ kind: 'event', from: a.name, text: `ran out of ${name}, which resets ${resetsWhen(until - RESET_SLACK)}: CLIque types "continue" for it then. Messages for it wait until then` })
    this.setStatus(a, 'idle')
  }

  // The turn a model's limit cut short goes on in a new process (on its stand-in now): its CLI starts again with the same
  // conversation, and once it's up CLIque types "continue" for it (continueTurn), as after an API error that passes.
  carryTurn(a) {
    this.setCarry(a, { id: a.current, msgs: a.serving ?? [] })
    a.serving = []
    this.launch(a)
  }

  // Free (or resting) with a turn to carry on: "continue" goes in, threaded to what the turn was answering, once it's
  // time (wait: the reset) and its CLI has settled. Before anything else in its queue.
  continueTurn(a) {
    const c = a.carry
    clearTimeout(a.timer)
    const wait = Math.max((c.until ?? 0) - Date.now(), a.holdUntil - Date.now())
    if (wait > 0) {
      a.timer = setTimeout(() => this.pump(a), Math.min(wait, TIMER_MAX))
      return
    }
    if (a.status === 'resting') return this.launch(a)
    if (a.status !== 'idle' || !this.runner.running(a.name)) return
    const drawing = SETTLE_QUIET - (this.runner.quietFor?.(a.name) ?? Infinity)
    if (drawing > 0 && Date.now() - (c.settleFrom ??= Date.now()) < SETTLE_MAX) {
      a.timer = setTimeout(() => this.pump(a), drawing)
      return
    }
    this.setCarry(a, null)
    a.halted = null
    a.turnBegan = Date.now()
    this.runner.submit(a.name, CONTINUE)
    a.promptAt ||= Date.now()
    a.expect = { id: c.id, text: CONTINUE, msgs: c.msgs ?? [], again: true }
    this.awaitPickup(a)
    this.setStatus(a, 'working')
  }

  // Which models are out changed (an agent ran into a limit, one reset, or you picked another way to handle it): every
  // workspace's hub looks at its agents (CLIque wires this to all of them; on its own, a hub looks at its own).
  modelsChanged() {
    this.followModels()
  }

  // A running agent whose model should be another now starts again on it: onto a stand-in when its own ran out, back to
  // its own once that's reset. One at work does when its turn is over; a free one only while nothing would be lost by it
  // (what it left running, what you're typing in its terminal), else it's looked at again in a minute. One stopped at a
  // limit follows the way you picked since. And a look again at the next reset.
  followModels() {
    clearTimeout(this.modelsTimer)
    const now = Date.now()
    const how = onModelOutOf(this.config)
    let next = Infinity
    for (const u of Object.values(this.usage)) for (const [m, o] of Object.entries(u.models ?? {})) o.until > now ? (next = Math.min(next, o.until)) : delete u.models[m]
    for (const a of this.agents.values()) {
      if (a.off || !this.runner.running(a.name)) continue
      // stopped at the limit under Tell me, and Wait picked since: it waits for the reset now
      const out = a.outWait && a.status === 'waiting' && how === 'wait' && this.modelsOut(this.usageKey(a))[a.outWait.model]
      if (out) {
        this.waitForReset(a, a.outWait.model, out.name, out.until)
        continue
      }
      // (not one already starting again on it: a carry without a wait)
      if ((a.carry && !a.carry.until) || a.ranModel === undefined || (a.ranModel ?? '') === (this.modelOf(a) ?? '')) continue
      if (a.status === 'idle' && !this.freeToRestart(a, now)) {
        next = Math.min(next, now + 60000)
        continue
      }
      this.relaunchWhenFree(a)
    }
    if (next === Infinity) return
    this.modelsTimer = setTimeout(() => this.followModels(), Math.min(Math.max(next - now, 0) + 1000, TIMER_MAX))
    this.modelsTimer.unref?.()
  }

  // A free agent whose CLI can start again now without losing anything: nothing it left running or started (a sub-agent,
  // a clone), nothing CLIque typed that it hasn't taken yet, and you haven't typed in its terminal in the last minute.
  // (Its queue is CLIque's: that waits for the new CLI.)
  freeToRestart(a, now = Date.now()) {
    if (a.background || a.steering || a.expect || a.resumeAsk || this.clonesOf(a).length) return false
    if ([...(a.subs?.values() ?? [])].some((x) => !x.ended) || this.asking(a.name) || this.holdsOf(a.name).length) return false
    return now - (a.typedAt ?? 0) >= 60000
  }

  resumeTurn(a) {
    if (!a.retrying) return
    if (!this.runner.running(a.name)) return void (a.retrying = false)
    const wait = a.holdUntil - Date.now() // you're typing in its terminal
    if (wait > 0) return void (a.retryTimer = setTimeout(() => this.resumeTurn(a), wait))
    a.retrying = false
    this.runner.submit(a.name, CONTINUE)
    a.expect = { id: a.current, text: CONTINUE, msgs: a.serving ?? [], again: true }
    this.awaitPickup(a)
  }

  // ---- sub-agents: Claude Code's Agent tool ------------------------------------------------------
  // An agent can hand parts of its work to sub-agents, several at once, and they may keep running after its turn
  // ends (in the background). Its hooks tell CLIque: PreToolUse for Agent says what one is for, SubagentStart and
  // SubagentStop bracket it (agent_id), and each tool the sub-agent uses arrives with that agent_id. Each agent
  // keeps a.subs: agent_id -> { id, type, description, started, ended, tools, activity, result }.

  subStart(a, e) {
    const subs = (a.subs ??= new Map())
    const known = subs.get(e.agent_id)
    if (known) {
      Object.assign(known, { ended: null, told: false, started: Date.now() }) // resumed
      return this.changed()
    }
    // the oldest Agent call of this type that hasn't started yet is this one
    const pending = a.subPending ?? []
    const i = pending.findIndex((p) => !p.type || p.type === e.agent_type)
    const call = i >= 0 ? pending.splice(i, 1)[0] : pending.shift()
    subs.set(e.agent_id, { id: e.agent_id, type: String(e.agent_type || call?.type || 'agent'), description: call?.description ?? '', started: Date.now(), ended: null, tools: 0, activity: '', result: '' })
    this.changed()
  }

  subOf(a, id, type) {
    const subs = (a.subs ??= new Map())
    if (!subs.has(id)) subs.set(id, { id, type: String(type || 'agent'), description: '', started: Date.now(), ended: null, tools: 0, activity: '', result: '' })
    return subs.get(id)
  }

  subTool(a, e) {
    const sub = this.subOf(a, e.agent_id, e.agent_type)
    sub.tools += 1
    sub.activity = describe(e)
    this.record(a.name, { tools: 1 })
    this.changed()
  }

  // The Agent call returns with the sub-agent's id: when it runs in the background, right away; otherwise once
  // it's done. Either way it names the sub-agent for sure.
  subLaunched(a, e) {
    const r = e.tool_response ?? {}
    if (!r.agentId) return
    const sub = this.subOf(a, r.agentId, e.tool_input?.subagent_type)
    if (!sub.description) sub.description = String(e.tool_input?.description ?? r.description ?? '')
    if (r.status === 'completed' && !sub.ended) sub.ended = Date.now()
  }

  subStop(a, e) {
    const sub = this.subOf(a, e.agent_id, e.agent_type)
    const was = sub.ended
    sub.ended = Date.now()
    sub.activity = ''
    sub.result = String(e.last_assistant_message ?? '').slice(0, 600)
    // a helper of a turn that's for a task: one of the task's steps, and one more helper it took
    const t = !was && a.taskNow?.kind === 'work' && this.tickets.all.find((x) => x.id === a.taskNow.id)
    if (t) {
      addHelper(t)
      addStep(t, a.name, `Agent · ${sub.description || sub.type}`, sub.ended - sub.started)
      this.saveTicketsSoon()
    }
    this.changed()
    setTimeout(() => this.changed(), SUB_LINGER + 100) // so a finished one leaves the live view
  }

  // The sub-agents for this turn's reply in the feed: the ones still running, and the ones that finished since the
  // last reply. Stop lists those still running in the background: any other that never reported its end is over.
  subsThisTurn(a, background) {
    const subs = a.subs
    if (!subs?.size) return []
    if (Array.isArray(background)) {
      const running = new Set(background.filter((t) => t?.type === 'subagent' && t.status === 'running').map((t) => t.id))
      for (const t of background) if (t?.type === 'subagent' && t.status === 'running' && !subs.has(t.id)) subs.set(t.id, { id: t.id, type: String(t.agent_type || 'agent'), description: String(t.description ?? ''), started: Date.now(), ended: null, tools: 0, activity: '', result: '' })
      for (const sub of subs.values()) if (!sub.ended && !running.has(sub.id)) sub.ended = Date.now()
    }
    const now = Date.now()
    for (const [id, sub] of subs) if (sub.ended && now - sub.ended > 10 * 60000) subs.delete(id) // long gone
    return [...subs.values()]
      .filter((sub) => !sub.ended || !sub.told)
      .map((sub) => {
        if (sub.ended) sub.told = true
        return { type: sub.type, description: sub.description, tools: sub.tools, ms: (sub.ended ?? now) - sub.started, running: !sub.ended }
      })
  }

  // ---- questions, answered in the chat ----------------------------------------------------------
  // Permission prompts, AskUserQuestion and plan approvals reach the agent's PermissionRequest hook, which waits
  // on the /ask route (core/server.js) for your answer: a card in the feed here, and answer() sends it back.
  // Claude keeps its own dialog up meanwhile, so either place works: the first answer wins, and answering in
  // the terminal cancels the hook (`closed`). Codex waits on the hook instead, so its card can hand the
  // question back to the terminal (and typing there does too). Agents on other computers answer through
  // core/clique.js, by the card's id; so would a phone.
  ask(name, payload, closed) {
    const a = this.agents.get(name)
    if (!a) return ''
    const cli = this.providerOf(a)?.cli ?? 'claude'
    const input = { ...payload, tool_input: payload?.tool_input ?? {}, permission_suggestions: payload?.permission_suggestions ?? [] }
    let ask
    try {
      ask = askOf(input, cli)
    } catch {
      return '' // something we can't show: the agent asks in its terminal as usual
    }
    if (a.screenAsk && !input.agent_id) this.screenClose(a) // (what was on its screen gave way to this)
    const e = this.post({ kind: 'ask', from: name, to: 'you', ask, cli, ...(a.current && { re: a.current }) })
    this.record(name, { waits: 1 })
    this.emit('alert', a, ask.alert)
    // (asked before it was up: pi's "trust this folder?". Once answered, it's still starting, not in a turn)
    const was = a.status === 'starting' ? 'starting' : 'working'
    this.setStatus(a, 'waiting')
    const started = Date.now()
    return new Promise((resolve) => {
      this.asks.set(e.id, { resolve, name, cli, input, entry: e, was })
      this.watchAsk(e.id, input.transcript_path ?? a.transcript?.path)
      // The hook went away before you answered. Claude: mostly you answered its dialog (it cancels the hook);
      // after a day of waiting, its dialog is simply still up. Codex: its hook ran out, or it was interrupted,
      // and either way it's its terminal's turn now.
      closed?.addEventListener('abort', () => {
        const ranOut = Date.now() - started > ((ASK_WAIT[cli] ?? 0) - 15) * 1000
        // pi asks nowhere else: its question went with the turn that asked it (you stopped it, or it exited)
        if (cli === 'pi') return void this.settle(e.id, '', { stale: true }, true)
        if (cli === 'codex' || ranOut) this.settle(e.id, '', { by: 'terminal', handedOver: true }, true)
        else this.settle(e.id, '', { by: 'terminal' })
      }, { once: true })
    })
  }

  // reply: { allow, always?, note? } for a permission or plan, { answers: { question: label(s) or text } } for
  // questions, or { terminal: true } to answer in the agent's terminal instead.
  answer(id, reply = {}) {
    const q = this.asks.get(id)
    if (!q) throw new Error('that question has already been answered')
    if (q.plan) return this.answerTool(id, q, reply)
    if (q.trust) return this.answerTrust(id, q, reply)
    if (q.spend) return this.answerCheckIn(q, reply)
    if (q.screen) return this.answerScreen(id, q, reply)
    if (q.stuck) return this.answerStuck(id, q, reply)
    if (reply.terminal) return this.settle(id, '', { by: 'terminal', handedOver: true }, true)
    const { output, answer } = decide(q.entry.ask, q.input, q.cli, reply)
    this.settle(id, JSON.stringify(output), { by: 'you', ...answer })
    // opencode's "no" carries no words: what you wrote with it goes to the agent as your next message instead
    if (q.cli === 'opencode' && !answer.allow && answer.note) Promise.resolve().then(() => this.send({ from: 'you', to: q.name, text: answer.note, mentions: false })).catch(() => {})
  }

  settle(id, output, answer, stillWaiting = false) {
    const q = this.asks.get(id)
    if (!q) return
    this.asks.delete(id)
    clearInterval(q.timer)
    q.resolve(output)
    this.amend(q.entry, { answer: { ...answer, at: Date.now() } })
    const a = this.agents.get(q.name)
    if (a?.screenAsk?.id === id) a.screenAsk = null
    if (a?.screenPick?.id === id) this.stopScreenPick(a)
    if (a?.status === 'waiting' && !stillWaiting && !this.asking(q.name)) {
      hold(a, ANSWER_SETTLE) // what waits to go into its turn (steer) goes once its terminal has taken the question down
      this.setStatus(a, q.was ?? 'working')
    }
  }

  // (an agent tool's card that the agent's command has stopped waiting on doesn't keep the agent waiting)
  asking(name) {
    return [...this.asks.values()].some((q) => q.name === name && !q.spend && (!q.plan || q.held))
  }

  // Claude Code can settle a question without anyone answering it: its built-in safety check turns a risky command
  // down after two minutes and the agent carries on, but the hook waiting on the card is never cancelled, and no hook
  // says so. Its transcript does: the call gets its result. So while one of its own questions is up (a sub-agent's
  // lives in another file), CLIque looks there every few seconds, and the card closes once the call has a result.
  watchAsk(id, file) {
    const q = this.asks.get(id)
    if (q.cli !== 'claude' || q.input.agent_id || !file) return
    let from = 0
    try {
      from = fs.statSync(file).size
    } catch {}
    q.watch = { file, from }
    q.timer = setInterval(() => this.checkAsk(id), ASK_CHECK)
    q.timer.unref?.()
  }

  // Has the call behind this question got its result? It ran: you allowed it in its terminal. Turned down, with no
  // answer from you: Claude Code's own decision.
  checkAsk(id, stillWaiting = false) {
    const q = this.asks.get(id)
    const r = q?.watch && callResult(q.watch, q.input.tool_name, q.input.tool_input)
    if (!r) return false
    const denied = r.error && /\b(denied|blocked|rejected)\b/i.test(r.text.slice(0, 400))
    this.settle(id, '', denied ? { by: 'cli', why: /safety check/i.test(r.text) ? 'its safety check' : '' } : { by: 'terminal' }, stillWaiting)
    return true
  }

  // Its turn is over, so nothing it asked in that turn is waiting any more. (A sub-agent's question can outlive the
  // turn: those stay. So does an agent tool's card: what you decide comes to the agent as a message.)
  closeAsks(a) {
    for (const [id, q] of this.asks) if (q.name === a.name && !q.plan && !q.trust && !q.spend && !q.input.agent_id && !this.checkAsk(id, true)) this.settle(id, '', { stale: true }, true)
  }

  // An agent that exits, restarts or goes away isn't waiting on its questions any more (even if a hook
  // process outlives it, nothing would read the answer). An agent tool's card stays up for you to answer, unless its
  // agent is gone for good: what you decide reaches the agent as a message once it's back (a clone's, its original).
  forgetAsks(name, { gone = false } = {}) {
    for (const [id, q] of this.asks) {
      if (q.name !== name) continue
      // a spend check-in is about the round, not this agent's terminal: it stays, unless the agent is gone for good
      if (q.spend) {
        if (gone) this.keepGoing(this.spend.rounds[q.spend], { stale: true })
        continue
      }
      if (q.plan && !gone) q.resolve('')
      else this.settle(id, '', { stale: true }, true)
    }
  }

  // ---- agent tools (core/tools.js): a change to CLIque that waits for your OK -----------------------------------
  // `clique app …` asking first is a card like a permission prompt's, in the chat where the agent is working. Its
  // command waits for your answer, up to `hold`, and prints what came of it. Past that the agent carries on, the card
  // stays up, and what you decide comes to it as a message. What asks and what doesn't is Clique.tool's (core/clique.js),
  // which sets appTool.
  appTool() {
    throw new Error("this CLIque can't change itself for agents")
  }

  toolAsk(from, plan, closed, hold = ASK_HOLD) {
    const a = this.agents.get(from)
    const ask = { type: 'permission', tool: 'clique app', app: true, ...(plan.offer && { offer: plan.offer }), title: plan.title, ...(plan.code && { code: plan.code }), ...(plan.detail && { detail: plan.detail }), say: plan.say, always: [], alert: plan.alert }
    const e = this.post({ kind: 'ask', from, to: 'you', ask, cli: 'clique', ...(a.current && { re: a.current }) })
    this.record(from, { waits: 1 })
    this.emit('alert', a, ask.alert)
    this.setStatus(a, 'waiting')
    return new Promise((resolve) => {
      const q = { name: from, cli: 'clique', input: {}, entry: e, plan, held: true }
      // The command lets go: with what came of it, with where things stand, or with nothing (it was closed, or the
      // agent went away). -> whether it was still waiting
      q.resolve = (text) => {
        if (!q.held) return false
        q.held = false
        clearTimeout(q.holdTimer)
        resolve(text)
        const b = this.agents.get(from)
        if (b?.status === 'waiting' && !this.asking(from)) this.setStatus(b, 'working')
        this.changed()
        return true
      }
      q.holdTimer = setTimeout(() => q.resolve("The user hasn't answered yet: the card waits for them in CLIque. Don't ask again. Carry on with other work, and what they decide comes to you as a message.\n"), hold)
      q.holdTimer.unref?.()
      closed?.addEventListener('abort', () => q.resolve(''), { once: true })
      this.asks.set(e.id, q)
    })
  }

  // Your answer to an agent tool's card. Allowed, the change is made now; either way, what came of it goes back into
  // the agent's command if that's still waiting, else to the agent as a message.
  async answerTool(id, q, reply) {
    if (reply.terminal) throw new Error('this one is answered here, in the chat')
    this.asks.delete(id) // the first answer wins: the app and a phone can both answer
    let answer
    let text
    if (reply.allow) {
      try {
        text = `The user allowed it: ${await q.plan.run()}.`
        answer = { by: 'you', allow: true }
      } catch (e) {
        answer = { by: 'you', allow: true, failed: clip(e?.message ?? String(e), 300) }
        text = `The user allowed it, but it didn't work: ${answer.failed}`
      }
    } else {
      const note = String(reply.note ?? '').trim().slice(0, 2000)
      answer = { by: 'you', allow: false, ...(note && { note }) }
      text = note ? `The user said no: ${note}` : 'The user said no.'
    }
    this.amend(q.entry, { answer: { ...answer, at: Date.now() } })
    this.toolReply(q, text)
  }

  // What came of an agent tool's card: into the agent's command while that waits, else a message to the agent (a
  // clone that's gone: its original).
  toolReply(q, text) {
    if (q.resolve(`${text}\n`)) return
    const a = this.agents.get(q.name) ?? this.agents.get(this.baseOf(q.name))
    if (!a) return
    this.queue(a, cliquePrompt(a, `[clique] You asked to ${defused(q.plan.title.charAt(0).toLowerCase() + q.plan.title.slice(1))} (clique app). ${text}`, q.entry.id))
    this.pump(a)
  }

  // Agent tools turned off: the cards still up close, and their agents hear why.
  dropTools(text) {
    for (const [id, q] of this.asks) {
      if (!q.plan) continue
      this.asks.delete(id)
      this.amend(q.entry, { answer: { stale: true, at: Date.now() } })
      this.toolReply(q, text)
    }
  }

  // CLIque restarted while an agent tool's card was up (loadFeed closed it): its agent hears that nothing was made.
  toolsLost() {
    for (const e of this.feed) {
      if (!e.answer?.lost) continue
      this.amend(e, { answer: { stale: true, at: e.answer.at } })
      const a = this.agents.get(e.from) ?? this.agents.get(this.baseOf(e.from))
      if (!a) continue
      const title = String(e.ask?.title ?? 'change CLIque')
      this.queue(a, cliquePrompt(a, `[clique] CLIque restarted before the user answered when you asked to ${defused(title.charAt(0).toLowerCase() + title.slice(1))} (clique app), so it wasn't made. If it's still needed, ask again.`, e.id))
      this.pump(a)
    }
  }

  // Automatic: an agent tool's change went through without asking, and the chat says so where the agent is working.
  toolDone(from, plan) {
    const current = this.agents.get(from)?.current
    const channel = current && this.feed.findLast((x) => x.id === current)?.channel
    this.post({ kind: 'event', from, text: plan.did, app: true, ...(channel && { channel }) })
  }

  needsYou(a, text) {
    this.record(a.name, { waits: 1 })
    this.post({ kind: 'event', from: a.name, text, alert: true })
    this.emit('alert', a, text)
    this.setStatus(a, 'waiting')
  }

  setStatus(a, status) {
    a.ending = false
    if ((status === 'stopped' || status === 'off') && (a.trustAsk || a.trustPick)) this.dropTrust(a)
    // turned off, parked or exited: a "continue" its model's limit left owed goes with it, as an API error's retry does
    if ((status === 'stopped' || status === 'off') && (a.carry || a.outWait)) (this.setCarry(a, null), (a.outWait = null))
    if (a.status !== status) {
      const now = Date.now()
      const spent = now - a.since
      if (a.status === 'working') this.record(a.name, { activeMs: spent })
      if (a.status === 'waiting') this.record(a.name, { waitMs: spent })
      // the task this was for gets the time too: at work on it, or waiting on you (see clockTask)
      this.clockTask(a, a.status, a.since, now)
      if (a.status === 'waiting') a.stepAt = now // (the wait is no part of its next step)
      Object.assign(a, { status, since: now })
      // taskNow: the task its turn is for ({ id, kind }), null when it's for none, undefined between turns
      if (status === 'working' || status === 'waiting') {
        // A submitted prompt may still be queued in the terminal. Wait for pickup before
        // starting a new task. A turn with no prompt belongs to the conversation.
        if (a.taskNow === undefined && !a.expect) this.startTaskTurn(a)
      } else if (a.taskNow !== undefined) {
        a.taskLast = a.taskNow // its turn is over (what it spent in it can still be reported: see addSpend)
        a.taskNow = undefined
        if (a.taskLast?.kind === 'work') this.keepAfter(a.taskLast.id) // ...and what it changed is as it left it
      }
    }
    if (a.system && (status === 'stopped' || status === 'off')) this.systemAgentHandOver(a)
    // Its turn is over, whichever way it ended: the files it edited are free again, and whoever asked it something
    // this turn hears that no answer is coming (a Stop has settled those already). Turned off, it won't get to the
    // questions in its queue either, so their askers hear that now rather than wait. (A clone's queue goes back to
    // its original instead, see dismiss.)
    if (status === 'idle' || status === 'stopped' || status === 'off') {
      this.release(a.name)
      if (status !== 'idle' || !a.background) this.letGo(a.name) // what it left running may still be using a lease
      if (a.steering && status === 'idle' && !a.freshPending && !a.relaunch) {
        // what CLIque typed mid-turn wasn't taken in yet: give the CLI a moment to start a turn with it (see unsteer)
        hold(a, 5000)
        clearTimeout(a.steerTimer)
        a.steerTimer = setTimeout(() => this.unsteer(a), 5000)
      } else if (a.steering) this.unsteer(a) // gone: it's back in the queue, for what happens to that below
      if (a.serving?.length) this.settleCalls(a, null, { idle: 'stopped before it answered', stopped: 'exited before it answered', off: 'was turned off before it answered' }[status])
      if (status === 'off' && !a.cloneOf) this.forgetCalls(a.name, "was turned off, so it can't answer")
    }
    if (status !== 'working' && status !== 'waiting' && status !== 'starting') this.settleRounds()
    if (status === 'idle' && a.freshPending) return this.freshWhenDone(a)
    if (status === 'idle' && a.relaunch) return this.launch(a)
    if (status === 'idle' || status === 'resting') this.pump(a)
    if (status === 'working') this.steer(a)
    this.changed()
  }

  // Questions and answers don't wait for the end of a turn. A busy agent gets them typed into the turn it's in: its
  // CLI takes them in at its next step (Claude Code and Codex both do, between two tool calls), so a teammate waiting
  // on its answer waits seconds rather than the rest of a task. It answers with `clique answer` and carries on.
  // So does a message of yours you said not to hold back (Send now, see sendNow): it goes in as you'd type it in
  // the agent's terminal, and the agent takes it into what it's doing.
  // Never while a dialog is up in its terminal (a permission prompt), while you're typing there, or while the last
  // thing CLIque typed hasn't been taken in yet; then as soon as that clears.
  steer(a) {
    if (a.status !== 'working' || !this.runner.running(a.name) || a.expect || a.steering || a.retrying || this.asking(a.name)) return
    const msgs = a.inbox.filter((m) => m.ask || m.answers || this.joins(a, m))
    if (!msgs.length) return
    clearTimeout(a.steerTimer)
    const wait = a.holdUntil - Date.now()
    if (wait > 0) return void (a.steerTimer = setTimeout(() => this.steer(a), wait))
    for (const m of msgs) {
      a.inbox.splice(a.inbox.indexOf(m), 1)
      m.queued = false
      this.record(a.name, { [m.now && !m.ask && !m.answers ? 'fromYou' : 'fromTeam']: 1, delivered: 1, queuedMs: Date.now() - m.ts })
    }
    const text = pasteable(msgs.map((m) => this.framed(a, m, { busy: true })).join('\n\n'))
    this.runner.submit(a.name, withImages(text, msgs.flatMap((m) => m.images ?? [])))
    a.steering = { text, msgs, at: Date.now() }
    // Enter again in case the first was lost on a stalled CLI (an empty prompt box ignores it)
    const retry = (waits) => {
      a.steerTimer = setTimeout(() => {
        if (!a.steering || a.status !== 'working' || a.typedAt > a.steering.at) return // you've typed there since
        this.runner.write(a.name, '\r')
        if (waits.length > 1) retry(waits.slice(1))
      }, waits[0])
    }
    retry([3000, 8000])
    this.changed()
  }

  // Can this message of yours, sent now, go into the turn the agent is in? Not one that starts on its own (a task, a new
  // conversation). Not into a turn of CLIque's own asking (where things stand before a new conversation, a thread's
  // closing line): what the agent says there isn't a reply in the chat, so yours would go unanswered. And one you said
  // in a thread only into a turn on that thread: the turn's reply goes where the turn is, as when hand-offs are taken
  // together (peek). Then it waits, first in line, for the turn to end.
  joins(a, m) {
    if (!m.now || m.fresh || m.ticket !== undefined) return false
    const serving = a.serving ?? []
    if (serving.some((x) => x.wrapUp || x.closes)) return false
    if (!m.thread) return true
    const on = serving[0] ?? this.feed.findLast((e) => e.id === a.current)
    return Boolean(on) && m.thread === (on.thread ?? on.id)
  }

  // The turn ended before its CLI took in what CLIque typed into it. If the CLI doesn't start a turn with it by itself
  // in a few seconds, it goes back to the front of the queue and in as the next prompt.
  unsteer(a) {
    clearTimeout(a.steerTimer)
    if (!a.steering) return
    const { msgs } = a.steering
    a.steering = null
    this.unbrief(a, msgs)
    for (const m of [...msgs].sort((x, y) => rank(y) - rank(x))) (a.inbox.unshift(m), (m.queued = true))
    this.pump(a)
  }

  // Messages that went back to the queue: the briefs they carried weren't given after all.
  unbrief(a, msgs) {
    const briefs = this.convos[a.name]?.briefs
    for (const m of msgs) {
      const was = briefs && BRIEFED.get(m)
      if (!was) continue
      if (was.had === undefined) delete briefs[was.id]
      else briefs[was.id] = was.had
      BRIEFED.delete(m)
    }
  }

  // ---- Send now -------------------------------------------------------------------------------------------------
  // A message of yours for a busy agent waits until the turn it's in is over, and then gets a turn of its own. Send now
  // is for the one that shouldn't wait (the agent is waiting on something only you know, or heading the wrong way):
  // - into the turn: typed into what the agent is doing, as you would in its terminal. Its CLI takes it in at its next
  //   step (steer) and the agent goes on, with your message in mind. With a dialog up in its terminal it goes in the
  //   moment that's answered. Not for a task or a new conversation: those have no part in the turn it's in.
  // - stop: the turn ends here, as Stop ends it, and this message is what it does next. Unlike Stop, nothing that waits
  //   behind it is withdrawn: the rest goes in after it, as after any turn.
  // -> what happened, in a line
  sendNow(id, { stop = false } = {}) {
    const m = this.feed.find((e) => e.id === id && e.kind === 'msg' && e.from === 'you' && e.queued)
    const a = m && [...this.agents.values()].find((x) => x.inbox.includes(m))
    if (!a) throw new Error("that message isn't waiting any more")
    if (!stop && (m.fresh || m.ticket !== undefined)) throw new Error(`${m.fresh ? 'a new conversation' : 'a task'} starts on its own, so it can't join what @${a.name} is doing. Stop and send ends that and starts it`)
    // It's for the agent it waits for (a clone of it that comes free doesn't take it), and first in line from here on:
    // an answer or a teammate's question that comes in meanwhile goes behind it (rank).
    this.pinned.add(m)
    a.inbox.splice(a.inbox.indexOf(m), 1)
    this.amend(m, { now: true })
    if (!stop) {
      this.queue(a, m)
      this.pump(a) // (free after all: it simply goes in)
      this.steer(a)
      if (!m.queued) return `sent to @${a.name}\n`
      return `it goes to @${a.name} as soon as ${this.asking(a.name) ? 'the question in its terminal is answered' : this.joins(a, m) ? 'its terminal can take it' : "it's done with what it's on"}\n`
    }
    // ahead of whatever else waits, others you sent now included (but not of a new conversation that's starting up)
    a.inbox.splice(this.startingFresh(a) ? 1 : 0, 0, m)
    if (!this.stoppable(a)) {
      this.pump(a) // no turn to end (starting up, resting, already free): it's next
      return m.queued ? `it's the next thing @${a.name} gets\n` : `sent to @${a.name}\n`
    }
    // What CLIque had typed and its CLI hasn't taken in goes back in line behind it, to be typed again: into the turn
    // (steer), or as the prompt that was to begin one (pump). Esc and the emptied prompt box take it away otherwise,
    // and it would show as delivered. (Not the "continue" CLIque owes it after an API error: that's the turn itself.)
    const typed = [...(a.steering?.msgs ?? []), ...(a.expect && !a.expect.again ? a.expect.msgs : [])]
    if (a.steering) this.unbrief(a, a.steering.msgs)
    clearTimeout(a.steerTimer)
    a.steering = null
    if (a.expect && !a.expect.again) a.expect = null
    for (const x of typed) x.clique ? (x.queued = true) : this.amend(x, { queued: true }) // (CLIque's own prompts aren't lines in the chat)
    a.inbox.splice(1, 0, ...typed.sort((x, y) => rank(x) - rank(y)))
    this.interrupt(a.name) // the queue goes in once the turn has really ended (stopDone)
    // the line says so where you said the message
    this.post({ kind: 'event', from: 'clique', text: `you stopped @${a.name} to send your message now`, stop: true, about: [a.name], ...(m.channel && m.channel !== GENERAL && this.channel(m.channel) && { channel: m.channel }) })
    return `stopped @${a.name}: your message goes in now\n`
  }

  // ---- work experience: what each agent actually did, kept across restarts -----

  record(name, counts) {
    name = this.baseOf(name) // a clone's work is its original's experience
    const s = (this.stats[name] ??= { first: Date.now(), days: {} })
    const day = (s.days[localDay()] ??= {})
    for (const [k, v] of Object.entries(counts)) {
      s[k] = (s[k] ?? 0) + v
      if (['tasks', 'activeMs', 'cost', 'tokens'].includes(k)) day[k] = (day[k] ?? 0) + v
    }
    s.last = Date.now()
    clearTimeout(this.statsTimer)
    this.statsTimer = setTimeout(() => this.saveStats(), 2000)
    // the same work, filed under the savers that are on, for comparing cost per turn with them on and off
    const { cost, tokens, turns, tasks, tools } = counts
    if (cost || tokens || turns || tasks || tools) this.ledger.spend(modeOf(this.savers), { cost, tokens, turns, tasks, tools })
  }

  saveStats() {
    const cutoff = localDay(Date.now() - 60 * 864e5)
    for (const s of Object.values(this.stats)) if (s) for (const d of Object.keys(s.days)) if (d < cutoff) delete s.days[d]
    fs.writeFileSync(this.at('stats.json'), JSON.stringify(this.stats))
  }

  statsOf(a) {
    const s = this.stats[a.cloneOf ?? a.name] ?? { days: {} }
    const days = Array.from({ length: 14 }, (_, i) => {
      const d = localDay(Date.now() - (13 - i) * 864e5)
      return { day: d, tasks: s.days[d]?.tasks ?? 0, cost: s.days[d]?.cost ?? 0 }
    })
    return {
      tasks: s.tasks ?? 0,
      turns: s.turns ?? 0,
      activeMs: (s.activeMs ?? 0) + (a.status === 'working' ? Date.now() - a.since : 0),
      avgTurnMs: s.turns ? s.turnMs / s.turns : 0,
      tools: s.tools ?? 0,
      waits: s.waits ?? 0,
      waitMs: s.waitMs ?? 0,
      avgQueueMs: s.delivered ? s.queuedMs / s.delivered : 0,
      fromYou: s.fromYou ?? 0,
      fromTeam: s.fromTeam ?? 0,
      handoffs: s.handoffs ?? 0,
      // what its work cost (Claude, priced as Claude Code prices it) or used (Codex reports tokens), and the lines it changed
      cost: s.cost ?? 0,
      costToday: s.days[localDay()]?.cost ?? 0,
      costPerTask: s.cost && s.tasks ? s.cost / s.tasks : 0,
      tokens: s.tokens ?? 0,
      linesAdded: s.linesAdded ?? 0,
      linesRemoved: s.linesRemoved ?? 0,
      apiMs: s.apiMs ?? 0,
      first: s.first,
      last: s.last,
      days,
    }
  }

  markIdle(name) {
    const a = this.agents.get(name)
    if (a && this.runner.running(name)) this.setStatus(a, 'idle')
  }

  // ---- Stop -----------------------------------------------------------------------------------------------------
  // Stopping an agent ends the turn it's in. It stays on and keeps its conversation; it just isn't working any more, and
  // nothing of the stopped request carries on by itself. To continue, ask again.
  //
  // What ends a turn, as tried on Claude Code 2.1.325 and Codex 0.166:
  // - Esc, in both. Claude Code fires no hook when it's interrupted, so CLIque watches its terminal go quiet. Codex fires
  //   Interrupt at once.
  // - With a question up (a permission prompt, AskUserQuestion, a plan), Esc turns it down and ends the turn, in both.
  //   Its card in the chat closes as stopped.
  // - Sub-agents running in the turn end with it. Claude Code's background sub-agents end on the Ctrl+C below; a
  //   background shell command (a dev server) keeps running, as it does when you press Esc yourself.
  // - A prompt the CLI had queued (one CLIque typed into the turn) starts a turn of its own the moment Esc lands, in
  //   both. So does Claude Code when something it left running in the background finishes. A turn that begins by
  //   itself after a stop is stopped again (afterStop), until you ask for something.
  // - Claude Code puts the stopped prompt back in its prompt box when it had answered nothing yet, where the next
  //   message would be typed after it. One Ctrl+C empties the box (and only says "press again to exit" when it was
  //   empty). Codex quits on Ctrl+C when it's free, so it never gets one.

  // In a turn that can be stopped: at work, or waiting on you mid-turn (not on whether to trust its folder, or to pick
  // up its conversation: Esc there quits the CLI).
  stoppable(a) {
    if (a?.carry?.until && (a.status === 'idle' || a.status === 'resting')) return true // waiting for its model to reset (see interrupt)
    return Boolean(a && !a.stopping && !a.trustAsk && !a.resumeAsk && (a.status === 'working' || a.status === 'waiting') && this.runner.running(a.name))
  }

  // End this agent's turn now. -> whether there was one to end.
  // Only the turn: its queue is the caller's business (stopTurns empties it; anything left in it goes in once the agent
  // is free, as after any turn).
  interrupt(name) {
    const a = this.agents.get(name)
    if (!this.stoppable(a)) return false
    if (a.carry?.until && (a.status === 'idle' || a.status === 'resting')) {
      // waiting for its model's reset: no "continue" then, and anything still queued for it goes in now
      this.setCarry(a, null)
      this.pump(a)
      this.changed()
      return true
    }
    for (const t of ['ack', 'steerTimer', 'retryTimer', 'stopTimer']) clearTimeout(a[t])
    Object.assign(a, { retrying: false, apiRetries: 0 })
    // a prompt CLIque typed that the CLI hasn't reported taking yet is this turn's too: whoever asked hears it stopped
    if (a.expect) a.serving = [...new Set([...(a.serving ?? []), ...a.expect.msgs])]
    a.expect = null
    this.runner.write(name, ESC)
    // its questions in the chat close with the turn (the hook behind each gets no decision: Esc has turned it down)
    // (not a spend check-in's card: that one is about what it has spent, and stays yours to answer)
    for (const [id, q] of [...this.asks]) if (q.name === name && !q.plan && !q.trust && !q.spend && !q.entry?.spend && !q.entry?.ask?.spend) this.settle(id, '', { by: 'you', stopped: true }, true)
    const now = Date.now()
    if (a.turnStart) this.record(name, { turns: 1, turnMs: now - a.turnStart })
    // its sub-agents end with the turn (Claude Code says nothing of them when it's interrupted; one that goes on says so)
    for (const sub of a.subs?.values() ?? []) if (!sub.ended) Object.assign(sub, { ended: now, activity: '' })
    Object.assign(a, { replyDue: false, activity: '', turnStart: null, halted: { at: now }, stopping: { pressed: now, presses: 1, heard: false } })
    this.setStatus(a, 'idle') // what it was editing is free, and whoever waited on its answer hears it was stopped
    this.watchStop(a)
    return true
  }

  watchStop(a, ms = STOP_TICK) {
    clearTimeout(a.stopTimer)
    a.stopTimer = setTimeout(() => this.checkStop(a), ms)
    a.stopTimer.unref?.()
  }

  // Has its turn really ended? Nothing is typed into its terminal until it has (pump waits on a.stopping).
  checkStop(a, now = Date.now()) {
    const s = a.stopping
    if (!s) return
    if (this.agents.get(a.name) !== a || !this.runner.running(a.name)) return void (a.stopping = null)
    const since = now - s.pressed
    const quiet = this.runner.quietFor?.(a.name) ?? Infinity
    if (s.heard || (since >= STOP_SETTLE && quiet >= STOP_QUIET)) return this.stopDone(a, now)
    if (since < STOP_AGAIN) return this.watchStop(a)
    if (s.presses >= STOP_PRESSES) {
      // still at it after three tries: it's working, and the chat says so rather than show it free
      a.stopping = null
      a.halted = null
      this.post({ kind: 'event', from: a.name, text: "didn't stop when asked. Press Stop again", alert: true })
      this.emit('alert', a, "didn't stop when asked")
      return this.setStatus(a, 'working')
    }
    s.presses += 1
    s.pressed = now
    this.runner.write(a.name, ESC)
    this.watchStop(a)
  }

  stopDone(a, now = Date.now()) {
    a.stopping = null
    clearTimeout(a.stopTimer)
    if (this.providerOf(a)?.cli === 'claude' && now - Math.max(a.clearedAt ?? 0, a.typedAt ?? 0) > CLEAR_APART) {
      this.runner.write(a.name, CTRL_C)
      a.clearedAt = now
      hold(a, 800) // its prompt box redraws: the next message goes in after that
    }
    this.pump(a)
    this.changed()
  }

  // A hook from an agent you stopped. -> true when it's been dealt with here.
  afterStop(a, e) {
    const s = a.stopping
    switch (e.hook_event_name) {
      case 'Interrupt':
      case 'Stop': // (its turn ended by itself as you pressed: its last message still shows)
        if (s) (s.heard = true), this.watchStop(a, 50)
        return false
      case 'StopFailure': // an API error: no "continue" is typed for a turn you stopped
        if (s) (s.heard = true), this.watchStop(a, 50)
        return true
      case 'UserPromptSubmit':
      case 'PostToolUse': {
        const began = e.hook_event_name === 'UserPromptSubmit'
        // a step of the turn being stopped: if it goes on, its terminal keeps drawing and Esc goes in again (checkStop)
        if (s && !began) return true
        // you typed in its terminal since: that's you asking again (a prompt of yours, or a step of the turn it started)
        if ((a.typedAt ?? 0) > (a.halted?.at ?? 0)) {
          clearTimeout(a.stopTimer)
          Object.assign(a, { stopping: null, halted: null })
          return false
        }
        // a turn that began by itself: a prompt its CLI had queued, or word that something it left running finished.
        // One that Esc can't end (six tries in a row) is working, and the chat says so.
        const tries = (a.halted.again = (a.halted.again ?? 0) + 1)
        if (tries > 2 * STOP_PRESSES) {
          clearTimeout(a.stopTimer)
          Object.assign(a, { stopping: null, halted: null })
          this.post({ kind: 'event', from: a.name, text: "started again after you stopped it, and didn't stop when asked. Press Stop again", alert: true })
          this.emit('alert', a, "didn't stop when asked")
          return false
        }
        const st = (a.stopping ??= { pressed: 0, presses: 0, heard: false })
        if (st.presses < STOP_PRESSES) {
          Object.assign(st, { pressed: Date.now(), presses: st.presses + 1, heard: false })
          this.runner.write(a.name, ESC)
        }
        this.watchStop(a)
        return true
      }
      case 'PreToolUse':
      case 'Notification':
        return Boolean(s)
    }
    return false
  }

  // Stop, as you press it: these agents' turns end, and everything lined up behind each one is withdrawn rather than
  // delivered the moment it's free. One line in the chat says who you stopped. -> { stopped: [names], dropped }
  // channel: where you pressed it, for the line.
  stopTurns(names, { channel } = {}) {
    const stopped = []
    let dropped = 0
    let where
    for (const name of new Set([].concat(names ?? []).map(String))) {
      const a = this.agents.get(name)
      if (!this.stoppable(a)) continue
      where ??= this.channelFor(a.name)
      dropped += this.withdraw(a)
      this.interrupt(name)
      stopped.push(name)
    }
    if (!stopped.length) return { stopped, dropped }
    const ch = this.channel(channel) ? channel : where
    const who = stopped.map((n) => `@${n}`)
    const list = who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0]
    const left = dropped ? `. ${dropped === 1 ? "A waiting message wasn't" : `${dropped} waiting messages weren't`} delivered` : ''
    this.post({ kind: 'event', from: 'clique', text: `you stopped ${list}${left}`, stop: true, about: stopped, ...(ch && ch !== GENERAL && { channel: ch }) })
    return { stopped, dropped }
  }

  // Everything lined up behind the turn you're stopping, taken back: what waits in its queue (your messages, teammates'
  // hand-offs and questions, answers to what it asked, CLIque's own follow-ups), what CLIque was typing into the turn, the
  // questions it has out with teammates, and the hand-offs it made this turn that nobody has started on. Each stays in
  // the chat, marked as not delivered. -> how many.
  withdraw(a) {
    const mine = [...(a.steering?.msgs ?? []), ...a.inbox]
    if (a.steering) this.unbrief(a, a.steering.msgs)
    clearTimeout(a.steerTimer)
    a.steering = null
    a.inbox = []
    // hand-offs it made in this turn, still waiting in a teammate's queue
    const since = a.turnBegan ?? Infinity
    const sent = []
    for (const b of this.agents.values()) {
      if (b === a) continue
      for (const m of b.inbox.filter((m) => m.from === a.name && !m.answers && !m.clique && m.ts >= since)) {
        b.inbox.splice(b.inbox.indexOf(m), 1)
        sent.push(m)
      }
    }
    let n = 0
    // a teammate's question it had put aside while it asked someone else in turn: with that answer gone, so is its own
    const parents = new Set()
    for (const m of [...mine, ...sent]) {
      m.queued = false
      if (m.answers && m.for) parents.add(m.for)
      if (m.clique) {
        // CLIque's own prompt, not a message in the chat. A thread's closing line it was to write: its last report stands in
        if (m.closes) this.bringOut(m.closes)
        if (m.wrapUp) a.wrapUp = false
        continue
      }
      n += 1
      this.amend(m, { queued: false, dropped: true, stopped: true })
      // a question (to it, or one of its own to a teammate): nobody waits on the answer any more
      const call = m.ask && this.calls.get(m.id)
      if (call && m.to === a.name) this.respond(call, { by: a.name, why: "was stopped by the user, so it won't answer" })
      else if (call) (this.calls.delete(call.id), call.hold?.resolve(''))
      // a task sent to it that it never started goes back to the board
      try {
        if (m.ticket !== undefined && !m.triage && this.tickets.get(m.ticket)?.status === 'fixing') this.tickets.move(m.ticket, 'new', 'you', `stopped @${a.name} before it started this`)
      } catch {} // (a task that's gone, or another computer's)
    }
    // what it asked teammates and is still waiting to hear: the answers would start it again
    for (const call of [...this.calls.values()]) {
      if (call.from !== a.name) continue
      if (call.parent) parents.add(call.parent)
      this.calls.delete(call.id)
      call.hold?.resolve('')
    }
    for (const id of parents) {
      const call = this.calls.get(id)
      if (call && this.ownerOf(call) === a.name) this.respond(call, { by: a.name, why: "was stopped by the user, so it won't answer" })
    }
    return n
  }

  // Keystrokes typed into an agent's terminal in the dashboard.
  input(name, data) {
    const a = this.agents.get(name)
    if (!a) return
    // Codex waits on its hook while a question is in the chat: typing in its terminal hands the question over.
    // Only real keys count, not what the terminal reports by itself (focus in/out, cursor position, mouse).
    if (typed(data)) for (const [id, q] of this.asks) if (q.name === name && q.cli === 'codex' && !q.trust) this.answer(id, { terminal: true })
    if (typed(data)) a.typedAt = Date.now()
    if (typed(data) && !a.stopping) a.halted = null // you're at its terminal yourself: what you start there runs
    if (typed(data)) this.stopPick(a, { by: 'terminal' }) // you're answering its trust question yourself
    if (typed(data)) this.stopScreenPick(a) // ...or the question a card has from its screen
    hold(a, 3000)
    this.runner.write(name, data)
    if (a.resumeAsk && (data.includes('\r') || data === '\x1b')) return this.resumeAnswered(a)
    if (a.trustAsk && data.includes('\r')) return this.trustAnswered(a)
    if (a.status === 'waiting' && data === '\r') this.setStatus(a, 'working')
    // Esc / Ctrl+C interrupt Claude without a Stop hook, so assume idle unless a hook says otherwise.
    if ((data === '\x1b' || data === '\x03') && (a.status === 'working' || a.status === 'waiting')) {
      const pressed = Date.now()
      setTimeout(() => a.hookAt < pressed && a.status !== 'idle' && this.setStatus(a, 'idle'), 1500)
    }
  }

  // ---- messages ----------------------------------------------------------

  // What's pasted, dropped or picked in the UI becomes files that agents open by path: pictures, and any other file.
  saveImage(name, type, bytes) {
    return saveImage(name, type, bytes)
  }
  saveFile(name, bytes) {
    return saveFile(name, bytes)
  }

  // Who gets a message: the `to` field (a name, several names, or "any") plus every @name in the text.
  // Explicit recipients skip routing. All of them are checked before anything is posted, so one unknown,
  // turned-off or self recipient rejects the whole send rather than reaching half the clique.
  // Names on another computer (iris@workstation) go to `relay`, which main.js wires to CLIque Link; `mentions: false`
  // means `to` is final (the message was already addressed on another computer).
  // `fresh`: deliver into a new conversation (started when it's this message's turn). `ticket`: the bug it's about.
  // `re`: the message you're replying to (a feed id here); the copy links to it, so the feed threads it. `quote`
  // ({ from, text }): the same for a message that lives on another computer, which can only be quoted.
  // From a linked computer, `ask` is a question asked there (its id there: the answer goes back with it), and
  // `answers` the answer to one asked here.
  // `scheduled` ({ id, at, late? }): one of your scheduled messages going out (core/schedules.js); the chat marks it.
  // now (from you): don't wait for a busy agent's turn to end. It's typed into the turn it's in (see sendNow).
  send({ from = 'you', to, text, images = [], mentions = true, fresh = false, ticket, title, type, triage = false, re: replyTo, quote, ask, answers, auto = false, channel, channelName, brief, newWork = false, thread, scheduled, now = false, pin = false, vibe = false, forwarded = false }) {
    text = String(text ?? '').trim()
    images = [].concat(images).map((p) => movedPath(p)).filter((p) => typeof p === 'string' && p.startsWith(ATTACHMENTS + path.sep))
    if (!text && images.length) text = images.length > 1 ? `Have a look at these ${attachedAs(images)}s.` : `Have a look at this ${attachedAs(images)}.`
    if (!text) throw new Error('nothing to send')
    if (answers) {
      const call = this.calls.get(answers)
      if (call) this.respond(call, { by: from, text })
      return 'answered\n'
    }
    // a clone that went away means its original; a bare name that isn't here but is on exactly one linked
    // computer means that agent
    const local = (n) => [n, this.baseOf(n)].find((x) => this.agents.has(x))
    const all = addressees(to, mentions ? text : '').map((n) => (n.includes('@') ? n : (local(n) ?? this.elsewhere?.(n) ?? n)))
    const away = all.filter((n) => n.includes('@'))
    const names = all.filter((n) => !n.includes('@'))
    if (away.length && !this.relay) throw new Error(`${away.map((n) => `@${n}`).join(', ')} is on another computer, and CLIque Link isn't on`)
    const sched = from === 'you' && scheduled && typeof scheduled === 'object' && typeof scheduled.id === 'string' ? { id: scheduled.id.slice(0, 16), at: Number(scheduled.at) || Date.now(), ...(Number(scheduled.late) > 0 && { late: Number(scheduled.late) }) } : null
    // (a new conversation and a task each start a turn of their own: there's no turn of theirs to join)
    const urgent = Boolean(now) && from === 'you' && !fresh && ticket === undefined
    const extra = { ...(vibe && { vibe: true }), ...(forwarded && { forwarded }), ...(fresh && { fresh: true }), ...(ticket !== undefined && { ticket, title, ...(type && { type }) }), ...(triage && { triage: true }), ...(sched && { scheduled: sched }), ...(urgent && { now: true }) }
    // the channel it's said in: the one you said it in, or the one an agent's working in. One from another computer that
    // this workspace doesn't have keeps its name and brief, so its agents get the brief all the same.
    const remote = channelName && channel !== GENERAL && /^[a-z0-9][a-z0-9-]{0,39}$/.test(String(channel))
    const ch = remote ? channel : this.channelFor(from, channel)
    const carried = remote && { channelName: String(channelName).slice(0, 40), ...(brief && { brief: String(brief).slice(0, 4000) }) }
    // to agents on other computers: with the channel's name and brief, for their hubs to give it
    const there = ch && (carried || (this.channel(ch) && { channelName: this.channel(ch).name, ...(this.channel(ch).brief && { brief: this.channel(ch).brief }) }))
    const awayExtra = there ? { ...extra, channel: ch, ...there } : extra
    this.checkInGate(from, away)
    const active = this.agents.get(from)?.taskNow
    const taskId = ticket ?? (active?.kind === 'work' ? active.id : undefined)
    const budget = !triage && taskId !== undefined && this.tickets.all.find((t) => t.id === taskId && t.policy)
    if (budget && away.length && !names.length) this.allowTask(budget, away)
    if (away.length && !names.length) return this.relay(from, away, text, images, awayExtra)
    const targets = names.length ? this.recipients(names, from) : [this.route(text, from, ch)]
    if (!targets[0]) throw new Error('no agents to send to')
    // Q hands on inside the channel it came from, as Auto picks from its members, and what you attached goes along
    const sender = this.agents.get(from)
    if (sender?.system) {
      const room = this.channel(ch)
      const outside = room?.members?.length ? targets.find((x) => !room.members.includes(this.baseOf(x.name))) : null
      if (outside) throw new Error(`not sent: #${room.name} is for ${room.members.map((n) => `@${n}`).join(' ')}, and @${outside.name} isn't in it. Hand it to one of them, or tell the user nobody there fits`)
      const asked = [...(sender.serving ?? []), this.feed.findLast((e) => e.id === sender.current)]
      if (!images.length) images = [...new Set(asked.flatMap((m) => m?.images ?? []))]
    }
    // nobody named: the clique picked who takes it (here, or in Clique.send for you), and the chat says so rather than that
    // you chose them
    const routed = (auto || !names.length) && { auto: true }
    // Work can't go back to a teammate that's waiting on your answer: your final message goes back to it by itself.
    for (const t of this.agents.has(from) ? targets : []) {
      const answering = this.agents.get(from).serving ?? []
      const call = [...this.calls.values()].find((c) => this.ownerOf(c) === from && (c.from === t.name || this.baseOf(c.from) === t.name) && (c.hold || answering.includes(c.msg)))
      if (!call) continue
      this.ruling('back', from, call.from)
      throw new Error(`@${call.from} is waiting for your answer to "${gist(call.text, 80)}". Don't hand it back: put what you'd send it in your answer. Your final message goes back to @${call.from} by itself.${targets.length > 1 ? ' (nothing was sent)' : ''}`)
    }

    if (budget) this.allowTask(budget, [...away,...targets.map((a) => a.name)])
    const held = from !== 'you' && !this.space.autopilot && !this.agents.get(from)?.system // (you asked Q: his hand-off is your request going on)
    if (ask) {
      const msg = this.post({ kind: 'msg', from, to: targets[0].name, text, ask: true, ...(images.length && { images }), ...(ch && { channel: ch }), ...carried, queued: !held, held })
      this.open({ id: msg.id, msg, from, text, back: ask })
      if (!held) this.enqueue(targets[0], msg)
      return `asked @${targets[0].name}\n`
    }
    // noReportBack: a report to the teammate whose hand-off this agent is on. That teammate needs nothing back, and the
    // agent's final message shows in the chat by itself. New work for it goes with `clique send <name> --new`.
    // Only a teammate named in `to` (not one @mentioned in the text, nor Auto's pick), and not when its hand-off asked
    // something (a question the old way, by clique send: the answer goes back to it).
    const handers = new Set((newWork ? [] : sender?.serving ?? []).filter((m) => m.from !== 'you' && !m.ask && !m.answers && !m.clique && !/\?\s*$/m.test(m.text ?? '')).map((m) => this.baseOf(m.from)))
    const named = new Set(addressees(to, '').map((n) => this.baseOf(local(n) ?? n)))
    const back = targets.find((t) => handers.has(this.baseOf(t.name)) && named.has(this.baseOf(t.name)))
    if (back) {
      this.ledger.add('noReportBack', this.savers.noReportBack, { n: 1, tokens: this.warmth(back).wake })
      if (this.savers.noReportBack) throw new Error(`not sent: @${back.name} handed you this and needs nothing back. Your final message shows in the chat by itself. If this is new work for @${back.name}, send it with: clique send ${back.name} --new "…"${targets.length > 1 ? ' (nothing was sent)' : ''}`)
    }
    const quoted = replyTo ? this.feed.find((e) => e.id === replyTo) : undefined
    const re = quoted?.id ?? this.agents.get(from)?.current // a hand-off points at the request that led to it
    if (this.agents.has(from)) this.record(from, { handoffs: targets.length })
    // Copies of one send share `cc` and `sendId`, so the feed can show them as one message. Each copy keeps its own
    // id, queue state and approval.
    const group = targets.length > 1 && { cc: targets.map((a) => a.name), sendId: randomUUID().slice(0, 8) }
    const said = quoted ? { from: quoted.from, text: quoted.ticket !== undefined ? `#${quoted.ticket} ${quoted.title ?? ''}` : quoted.text } : quote
    const msgs = targets.map((a) => {
      const replying = said && this.replyTag(a, said, quoted)
      return this.post({ kind: 'msg', from, to: a.name, text, ...group, ...routed, ...extra, ...(images.length && { images }), ...(re && { re }), ...(thread && { thread }), ...((ch || channel !== undefined) && { channel: ch }), ...carried, ...(replying && { replying }), queued: !held, held })
    })
    if (held) return `waiting for the user to approve this hand-off to ${targets.map((a) => `@${a.name}`).join(' ')}\n`
    if (pin && ticket !== undefined) for (const m of msgs) this.pinned.add(m)
    const here = targets.map((a, i) => this.enqueue(a, msgs[i])).join('')
    // you spoke to them: that's your OK for another round (a task sent from the board isn't a word about their work)
    if (from === 'you' && ticket === undefined) this.spoke(targets.map((a) => a.name))
    return away.length ? this.relay(from, away, text, images, awayExtra).then((there) => here + there) : here
  }

  // What the agent is told about the message you're replying to, so it knows which one: "replying to your message
  // "…"". Nothing when that's simply the last thing it said, or when you're following up on your own message.
  replyTag(a, said, quoted) {
    const who = String(said.from ?? '')
    if (!who || who === 'you') return ''
    const last = this.feed.findLast((e) => e.kind === 'reply' && e.from === a.name)
    if (quoted && who === a.name && last?.id === quoted.id) return ''
    const line = String(said.text ?? '').replace(/```[\s\S]*?```/g, '[code]').replace(/\s+/g, ' ').trim()
    const snip = line.length > 160 ? `${line.slice(0, 157)}…` : line
    // (a message with files an agent attached: which files, so one with no words is still told apart)
    const files = filesInBracket(said.files)
    if (files && !snip) return `replying to ${who === a.name ? 'the files you attached' : `the files @${who} attached`} (${files})`
    return `replying to ${who === a.name ? 'your message' : `@${who}'s message`} "${inBracket(snip)}"${files ? ` (with ${files})` : ''}`
  }

  recipients(names, from) {
    const list = (xs) => xs.map((n) => `@${n}`).join(', ')
    const after = names.length > 1 ? ' (nothing was sent)' : ''
    const unknown = names.filter((n) => !this.agents.has(n))
    if (unknown.length) throw new Error(`no agent named ${unknown.map((n) => `"${n}"`).join(', ')} (try: clique who)${after}`)
    // an agent and its clones are one agent
    const me = names.find((n) => this.baseOf(n) === this.baseOf(from))
    if (me) throw new Error(`${names.length > 1 ? `@${me} is you, leave yourself off` : "that's you, pick a teammate (clique who)"}${me === from ? '' : ` (@${me} and @${from} are the same agent)`}${after}`)
    const off = names.filter((n) => this.agents.get(n).off)
    if (off.length) throw new Error(`${list(off)} ${off.length > 1 ? 'are' : 'is'} turned off, turn ${off.length > 1 ? 'them' : 'it'} on first${after}`)
    const moving = names.filter((n) => this.agents.get(n).moving)
    if (moving.length) throw new Error(`${list(moving)} ${moving.length > 1 ? 'are' : 'is'} moving to another computer, send it again in a moment${after}`)
    return names.map((n) => this.agents.get(n))
  }

  // An agent's queue, in the order it takes things up: answers to its own questions first (they unblock work it's in
  // the middle of), then teammates' questions (someone is waiting), then everything else as it came.
  queue(a, msg) {
    let i = a.inbox.findIndex((m) => rank(m) > rank(msg))
    // one sent now doesn't go ahead of the message a new conversation is being started for: that conversation is its,
    // and whatever went in first would open it instead
    if (i === 0 && msg.now && this.startingFresh(a)) i = a.inbox.findIndex((m, k) => k > 0 && rank(m) > rank(msg))
    if (i < 0) a.inbox.push(msg)
    else a.inbox.splice(i, 0, msg)
  }

  // A new conversation is on its way up for the message at the head of its queue (pump).
  startingFresh(a) {
    return Boolean(a.inbox[0]) && a.freshFor === a.inbox[0].id
  }

  enqueue(a, msg) {
    // its round is checking in with you (see checkIn): it waits, in the chat, for your answer
    const paused = this.roundHolding(msg, a)
    if (paused) {
      this.amend(msg, { paused: paused.id, queued: false })
      return `held for @${a.name}: ${CHECK_IN_HELD}${msg.ask ? ` @${a.name}'s answer will come to you as a message.` : ''}\n`
    }
    // sent now: it's for the turn this agent is in, not a turn of its own with a clone
    if (msg.now) this.pinned.add(msg)
    const to = this.placeFor(a, msg)
    if (to !== a) this.amend(msg, { to: to.name })
    this.queue(to, msg)
    const busy = (to.status !== 'idle' && to.status !== 'resting') || to.inbox.length > 1
    const starting = to.status === 'starting'
    this.pump(to)
    this.steer(to) // a question or an answer for a busy agent goes into the turn it's in
    if (to.cloneOf === a.name && !this.pinned.has(msg)) return `@${a.name} is busy, so ${starting ? `a clone, @${to.name}, is starting up to take this` : `its clone @${to.name} took this`}\n`
    // (one you sent with Send now is in already: typed into the turn it's in)
    return busy && msg.queued ? `queued for @${to.name} (${to.status}, ${to.inbox.length} waiting)\n` : `sent to @${to.name}\n`
  }

  // Hand-offs between agents wait here for you when autopilot is off.
  approve(id) {
    const msg = this.feed.find((m) => m.id === id && m.held)
    const a = msg && (this.agents.get(msg.to) ?? this.agents.get(this.baseOf(msg.to))) // for a clone that went away: its original
    if (!a) return
    Object.assign(msg, { held: false, queued: true, ...(msg.thread && { out: false }) }) // settled: it goes to its thread
    this.enqueue(a, msg)
    this.changed()
  }

  drop(id) {
    const msg = this.feed.find((m) => m.id === id && m.held)
    if (!msg) return
    Object.assign(msg, { held: false, dropped: true })
    const call = this.calls.get(id) // a question you dropped: its asker hears so, instead of waiting
    if (call) this.respond(call, { by: msg.to, why: 'never got it: the user dropped the question' })
    this.changed()
  }

  // ---- right of way: questions that come back, and who goes first -------------------------------------------
  // Agents that need each other can stall a clique: two of them each waiting for the other, an answer that never finds
  // its way back, work handed back and forth, two editors in one file. CLIque settles these by rule instead of leaving
  // the agents to sort it out between them:
  // - `clique ask` holds the asker's shell until the answer comes. The question reaches the teammate even mid-task (it's
  //   typed into the turn it's in, see steer), and its `clique answer`, or else its final message, comes straight back
  //   into the asker's turn (or into the turn it's in by then, if it gave up waiting). Nobody has to remember to
  //   reply, and nobody polls.
  // - Whoever is being waited on never waits on its waiter: an ask that would close a loop is refused on the spot.
  //   And work can't be handed back to an agent that's waiting on your answer: the answer goes back by itself.
  // - Answers go in first, then questions, then the rest; hand-offs that piled up go in together, in one turn.
  // - One file, one editor (lease).

  // `clique ask <name> "…"`. Resolves with the answer, or after `hold` ms with where things stand.
  async question({ from = 'you', to, text, images = [], closed, hold = ASK_HOLD }) {
    text = String(text ?? '').trim()
    images = [].concat(images).map((p) => movedPath(p)).filter((p) => typeof p === 'string' && p.startsWith(ATTACHMENTS + path.sep))
    if (!text) throw new Error('usage: clique ask <name> "what you need"')
    const named = addressees(to, '')
    if (named.length > 1) throw new Error('ask one teammate at a time: clique ask <name> "…"')
    const local = (n) => [n, this.baseOf(n)].find((x) => this.agents.has(x))
    const name = named.length ? (named[0].includes('@') ? named[0] : (local(named[0]) ?? this.elsewhere?.(named[0]) ?? named[0])) : this.route(text, from, this.channelFor(from))?.name
    if (!name) throw new Error('no agents to ask')
    const asker = this.agents.get(from)
    this.mayWait(from, name)
    this.checkInGate(from, name.includes('@') ? [name] : [])
    if (name.includes('@')) return this.questionElsewhere({ from, name, text, images, closed, hold })
    const [target] = this.recipients([name], from)
    // the same question again (a retry after a "hasn't answered yet"): wait on the one already asked
    const same = [...this.calls.values()].find((c) => c.from === from && this.baseOf(this.ownerOf(c)) === target.name && squash(c.text) === squash(text))
    if (same) return this.hold([same], hold, closed)
    const held = from !== 'you' && !this.space.autopilot && !this.agents.get(from)?.system // (you asked Q: his hand-off is your request going on)
    const msg = this.post({ kind: 'msg', from, to: target.name, text, ask: true, ...(images.length && { images }), ...(asker?.current && { re: asker.current }), queued: !held, held })
    const call = this.open({ id: msg.id, msg, from, text, parent: this.workingOn(asker) })
    if (asker) this.record(from, { handoffs: 1 })
    const out = held ? '' : this.enqueue(target, msg)
    if (msg.paused) return out // held by a spend check-in: its asker doesn't wait on it
    return this.hold([call], hold, closed)
  }

  // A question for an agent on a linked computer: asked there (where it's queued and answered by the same rules), and
  // waited on here. Its answer comes back through send({ answers }).
  async questionElsewhere({ from, name, text, images, closed, hold }) {
    if (!this.relay) throw new Error(`@${name} is on another computer, and CLIque Link isn't on`)
    // from your own terminal there's no one there to send the answer back to: it shows in the chat
    if (from === 'you') return `${await this.relay(from, [name], text, images, {})}(its answer will show in the chat)\n`
    const call = this.open({ id: randomUUID().slice(0, 8), to: name, from, text, parent: this.workingOn(this.agents.get(from)) })
    let out
    try {
      out = await this.relay(from, [name], text, images, { ask: call.id })
    } catch (e) {
      this.calls.delete(call.id)
      throw e
    }
    if (!/^asked /.test(out)) {
      // a computer on an older CLIque took it as a hand-off: no answer will come back by itself
      this.calls.delete(call.id)
      return `${out}(its computer runs an older CLIque, so this went as a hand-off: the answer won't come back by itself)\n`
    }
    if (this.agents.has(from)) this.record(from, { handoffs: 1 })
    return this.hold([call], hold, closed)
  }

  open(call) {
    // a question that never got its answer back (its computer went away for good) is forgotten after a day
    for (const [id, c] of this.calls) if (!c.hold && Date.now() - c.at > 864e5) this.calls.delete(id)
    this.calls.set(call.id, { at: Date.now(), hold: null, ...call })
    this.changed()
    return this.calls.get(call.id)
  }

  // `name` won't answer any more (turned off, removed, renamed, moved to another computer): whoever is waiting on it
  // hears so now, whether its question was queued, being answered or put aside while it asked a teammate. What it
  // asked itself isn't waited on any more either.
  forgetCalls(name, why) {
    const a = this.agents.get(name)
    for (const m of a?.inbox.filter((m) => m.ask) ?? []) a.inbox.splice(a.inbox.indexOf(m), 1)
    for (const call of [...this.calls.values()]) {
      if (this.ownerOf(call) === name) this.respond(call, { by: name, why })
      else if (call.from === name) {
        this.calls.delete(call.id)
        call.hold?.resolve('')
      }
    }
  }

  // Who owes a question its answer: whoever took it (a clone, maybe), or the agent on another computer it went to.
  ownerOf(call) {
    return call.msg?.to ?? call.to
  }

  // The question `a` is answering right now, if any: anything it asks in turn is part of answering that one.
  workingOn(a) {
    for (const m of a?.serving ?? []) {
      const id = m.ask ? m.id : m.for
      if (id && this.calls.has(id)) return id
    }
    return undefined
  }

  // Whoever is being waited on never waits on its waiter. `from` may wait on `to` unless `to` is already waiting on
  // `from`, directly or down a line of teammates: `from` would then wait forever, so it's told to answer first.
  mayWait(from, to) {
    const line = this.waitPath(to, from)
    if (!line) return
    this.ruling('loop', from, to, { line })
    const via = line.slice(1, -1).map((n) => `@${n}`)
    const why = via.length ? `@${to} is waiting on ${via.join(', which is waiting on ')}, which is waiting for your answer` : `@${to} is waiting for your answer`
    throw new Error(`${why}, so it can't answer you until you answer. Don't wait on it: finish with what you know, say what you couldn't check, and your answer unblocks it.`)
  }

  // [start, …, goal] when `start` is stuck waiting on `goal`, through whoever it waits on in turn. null when it isn't.
  waitPath(start, goal) {
    const prev = new Map([[start, null]])
    const todo = [start]
    while (todo.length) {
      const n = todo.shift()
      for (const m of this.blockedOn(n)) {
        if (prev.has(m)) continue
        prev.set(m, n)
        if (m === goal) {
          const line = [m]
          for (let x = n; x !== null; x = prev.get(x)) line.unshift(x)
          return line
        }
        todo.push(m)
      }
    }
    return null
  }

  // The teammates `name` is stuck waiting on right now: whoever owes an answer to a `clique ask` of its that's still
  // holding on. An agent on a linked computer: as its computer reports it.
  blockedOn(name) {
    if (this.agents.has(name)) return [...this.calls.values()].filter((c) => c.from === name && c.hold).map((c) => this.ownerOf(c))
    return (this.directory?.() ?? []).find((a) => a.name === name)?.waitingOn?.map((w) => w.name) ?? []
  }

  // The asker waits in its shell for the first of `calls` to be answered, for up to `ms`. Then it's told where
  // things stand and to carry on, and the answers come to it as messages instead. The shell command ending early
  // (Esc, a timeout) lets go the same way.
  hold(calls, ms, closed) {
    return new Promise((resolve) => {
      const h = {}
      const timer = setTimeout(() => h.resolve(this.stillWaiting(calls)), ms)
      h.resolve = (text) => {
        clearTimeout(timer)
        for (const c of calls) if (c.hold === h) c.hold = null
        this.changed()
        resolve(text)
      }
      h.since = Date.now()
      for (const c of calls) {
        c.hold?.resolve(this.stillWaiting([c])) // a second wait on it takes over from the first
        c.hold = h
      }
      closed?.addEventListener('abort', () => h.resolve(''), { once: true })
      this.changed()
    })
  }

  stillWaiting(calls) {
    const lines = calls.map((c) => {
      const to = this.ownerOf(c)
      const b = this.agents.get(to)
      const at = b ? b.inbox.indexOf(c.msg) : -1
      const where = !b ? '' : b.serving?.includes(c.msg) ? "it's on it now" : b.steering?.msgs.includes(c.msg) ? 'it gets your question at its next step' : at === 0 ? (b.status === 'idle' ? "it's about to start on it" : 'your question is next, once it finishes what it is doing') : at > 0 ? `${at} message${at > 1 ? 's' : ''} ahead of yours` : ''
      return `@${to} hasn't answered yet${where ? ` (${where})` : ''}.`
    })
    return `${lines.join('\n')}\nDon't ask again. Carry on with other work and the answer comes to you as a message, or wait more with: clique wait\n`
  }

  // `clique wait`: hold on for the answers to the questions you asked. One that came in while you were busy (queued
  // for your next turn) is handed over right here instead.
  wait({ from = 'you', closed, hold = ASK_HOLD } = {}) {
    const a = this.agents.get(from)
    const arrived = a ? a.inbox.filter((m) => m.answers) : []
    if (arrived.length) {
      for (const m of arrived) {
        a.inbox.splice(a.inbox.indexOf(m), 1)
        this.amend(m, { queued: false })
      }
      a.serving = [...(a.serving ?? []), ...arrived] // this turn takes them up now
      return arrived.map((m) => `@${m.from} answered${m.question ? ` "${m.question}"` : ''}:${m.unanswered || m.from === 'you' ? `\n\n${m.text}` : `\n${relayed(m.from, m.text)}`}`).join('\n\n') + '\n'
    }
    const open = [...this.calls.values()].filter((c) => c.from === from)
    if (!open.length) return 'Nothing to wait for: every question you asked has been answered.\n'
    for (const c of open) this.mayWait(from, this.ownerOf(c)) // the same rule as clique ask: never wait on your waiter
    return this.hold(open, hold, closed)
  }

  // `clique answer [@name] "…"`: answer a question you were asked, right away, without ending what you're doing (the
  // oldest still open, or the one from `to`). It shows in the chat as your reply to it, and the asker has it now.
  answerNow({ from, to, text }) {
    text = String(text ?? '').trim()
    if (!text) throw new Error('usage: clique answer "your answer"')
    const a = this.agents.get(from)
    const asked = (to ? [to] : []).map((n) => String(n).replace(/^@/, '').toLowerCase())
    const all = (a?.serving ?? []).filter((m) => m.ask && this.calls.has(m.id))
    const open = all.filter((m) => !asked.length || asked.includes(m.from) || asked.includes(this.baseOf(m.from)))
    if (!open.length) throw new Error(asked.length ? `@${asked[0]} hasn't asked you anything that's still open` : 'No question to answer: nobody is waiting on you (or it was answered already).')
    const m = open[0]
    const reply = this.post({ kind: 'reply', from, text: clip(text, REPLY_MAX), re: m.id })
    this.respond(this.calls.get(m.id), { by: from, text, reply })
    const left = all.length - 1
    return `@${m.from} has your answer.${left ? ` ${left} more question${left > 1 ? 's' : ''} waiting: clique answer "@name" "…"` : ''}\n`
  }

  // An agent's turn is over: the questions it was answering get its final message (or why there isn't one). One it
  // asked a teammate about in turn, still unanswered, stays open: the turn in which that answer comes in settles it.
  settleCalls(a, reply, why) {
    const served = a.serving ?? []
    a.serving = []
    for (const id of new Set(served.map((m) => (m.ask ? m.id : m.for)))) {
      const call = id && this.calls.get(id)
      if (!call || this.ownerOf(call) !== a.name) continue
      if (!why && [...this.calls.values()].some((c) => c.from === a.name && c.parent === id)) continue
      this.respond(call, { by: a.name, text: reply?.text, reply, why: why ?? (reply ? undefined : 'finished without an answer') })
    }
  }

  // A question's answer, whichever way it comes: back into the asker's `clique ask` if that's still waiting, else to the
  // asker as its next message (ahead of anything else in its queue), or back to its computer if it's on another.
  respond(call, { by, text, reply, why }) {
    this.calls.delete(call.id)
    const said = why ? `(@${by} ${why}.)` : String(text ?? '').trim()
    if (call.msg) this.amend(call.msg, { answered: { by, at: Date.now(), ...(reply && { reply: reply.id }), ...(why && { why }) } })
    // what `clique ask` prints: the answer in its fence, as it would be in a message (framed)
    if (call.hold) return call.hold.resolve(why || by === 'you' ? `@${by} answered:\n\n${said}\n` : `@${by} answered:\n${relayed(by, said)}\n`)
    if (call.back) return this.sendBack(by, call, said)
    const asker = this.agents.get(call.from) ?? this.agents.get(this.baseOf(call.from))
    if (!asker || asker.off) return this.changed()
    const msg = this.post({ kind: 'msg', from: by, to: asker.name, text: said, answers: call.id, ...(why && { unanswered: true }), question: gist(call.text), re: call.msg?.id ?? call.id, ...(reply && { reply: reply.id }), ...(call.parent && { for: call.parent }), ...(call.msg?.forTask !== undefined && { forTask: call.msg.forTask }), queued: true })
    this.pinned.add(msg) // its asker's, not a clone's that happens to be free
    this.enqueue(asker, msg)
  }

  // An answer for a question asked on another computer goes back there. If that computer can't be reached right now,
  // it tries again for a minute before giving up (the asker there is told where things stand by its own hold).
  sendBack(by, call, said, tries = 0) {
    Promise.resolve(this.relay?.(by, [call.from], said, [], { answers: call.back })).catch(() => {
      if (tries < 5) setTimeout(() => this.sendBack(by, call, said, tries + 1), 12000)
    })
  }

  // CLIque stepping in, as a line in the chat: who was stopped from what, and why. The same one twice in a row (an
  // agent trying again) shows once.
  ruling(rule, from, to, extra = {}) {
    const last = this.feed.findLast((e) => e.kind === 'rule')
    if (last && last.rule === rule && last.from === from && last.to === to && last.file === extra.file && last.ticket === extra.ticket && Date.now() - last.ts < 120000) return
    this.post({ kind: 'rule', rule, from, to, ...extra })
  }

  // One file, one editor. An agent's file tools check here before they write (Claude Code's Edit, Write, MultiEdit
  // and NotebookEdit; Codex's apply_patch): the first agent to edit a file holds it until its turn ends, and anyone
  // else is turned away, told who has it. So an agent and its clones, or two agents in one folder, never write over
  // each other. An agent answering the holder's question may edit its files: the holder is waiting on it, not
  // editing. The answer is the PreToolUse hook's output: '' lets the edit through.
  // An agent in another workspace holds files and things too: two workspaces in one folder, or a shared agent at work in
  // both, still edit a file one at a time. It can't be asked (clique ask stays in a workspace), so it's named with its
  // workspace.
  lease(name, e) {
    const a = this.agents.get(name)
    if (!a || !e) return ''
    const files = editedFiles(e, expand(a.cwd))
    for (const [key, file] of files) {
      const held = this.leases.get(key)
      if (!held || this.mine(held, name)) continue
      const there = this.hubOf(held.ws ?? this.ws)
      const holder = there?.agents.get(held.name)
      if (!holder || !there.holding(holder, held) || (there === this && this.waitPath(holder.name, name))) continue
      const short = path.basename(file)
      const away = there !== this && there.space.name
      if (!this.turnedAway.has(`${name}:${key}`)) {
        this.turnedAway.add(`${name}:${key}`)
        this.ruling('file', name, holder.name, { file: short, ...(away && { in: away }) })
      }
      const reason = away
        ? `${short} is being edited by ${holder.name} in your ${away} workspace right now, and CLIque lets one agent edit a file at a time, whichever workspace it works in. Leave it be and do the rest of your work: the file is free again once ${holder.name} there finishes its turn.`
        : `${short} is being edited by @${holder.name} right now, and CLIque lets one agent edit a file at a time. Leave it to @${holder.name} and do the rest of your work: the file is free again once @${holder.name} finishes its turn. If you need a change in it, clique ask ${holder.name}.`
      return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })
    }
    for (const key of files.keys()) {
      const held = this.leases.get(key)
      const there = held && this.hubOf(held.ws ?? this.ws)
      // free, or its own already: it's this agent's now (one answering the holder edits under the holder's lease)
      if (!held || this.mine(held, name) || !there?.holding(there.agents.get(held.name), held)) this.leases.set(key, { name, ws: this.ws, at: Date.now() })
    }
    this.keepBefore(a, files)
    return ''
  }

  // ---- what a task changed, for its review (core/changes.js) -----------------------------------------------------

  // What a turn on a task is about to write, as it stands: the task's review shows each file against how it ends up.
  // files: editedFiles' answer, the files the tool call names. Whoever writes a file with its file tools is written
  // down too, so what one task's agent wrote isn't taken for another's that works in the same folder (see findChanges).
  keepBefore(a, files) {
    const task = a.taskNow?.kind === 'work' ? a.taskNow.id : null
    for (const key of files.keys()) {
      this.wrote.delete(key) // (the newest last: the oldest go first once there are too many)
      this.wrote.set(key, { task, at: Date.now() })
    }
    for (const key of this.wrote.keys()) {
      if (this.wrote.size <= 5000) break
      this.wrote.delete(key)
    }
    if (task === null) return
    const cwd = expand(a.cwd)
    for (const file of files.values()) {
      this.changes.before(task, file, inFolder(file, cwd))
      this.changes.root(task, path.dirname(file)).catch(() => {}) // a worktree it made for the task: what its shell changes there counts too
    }
  }

  // A turn on a task began, or took a step: the working tree it's in is the task's from now, as it stands at this
  // moment, so what the agent changes there from the shell can be told from what was there (core/changes.js). `dir`:
  // where a step ran, when its hook says (an agent that moved into a worktree).
  watchTree(a, dir) {
    if (a.taskNow?.kind !== 'work') return
    this.changes.root(a.taskNow.id, expand(a.cwd)).catch(() => {})
    if (typeof dir === 'string' && dir && path.isAbsolute(dir)) this.changes.root(a.taskNow.id, dir).catch(() => {})
  }

  // What a task's working trees say changed that no file tool announced (a heredoc, sed -i, a formatter). A file some
  // other task's file tools wrote since this one got there is that task's, not this one's.
  findChanges(t) {
    const who = this.agents.get(t.fixer ?? t.owner)
    const cwd = who ? expand(who.cwd) : ''
    return this.changes.find(t.id, {
      name: (file) => inFolder(file, cwd),
      skip: (file, since) => {
        const w = this.wrote.get(fileKey(file))
        return Boolean(w && w.task !== t.id && w.at >= since)
      },
    })
  }

  // A turn on a task is over: its files as they stand now are what it changed them to. The task keeps how many lines
  // came and went in each (time.lines), so the review's list says so before anything is opened. One task's after
  // another's: git is asked first, which takes a moment.
  keepAfter(id) {
    this.keeping = this.keeping.then(async () => {
      const t = this.tickets.all.find((x) => x.id === id)
      if (!t) return
      await this.findChanges(t)
      const lines = this.changes.after(id)
      if (!lines || JSON.stringify(t.time?.lines ?? {}) === JSON.stringify(lines)) return
      if (Object.keys(lines).length) clearGitFiles(t)
      ;(t.time ??= { spans: [] }).lines = lines
      this.saveTicketsSoon()
      this.changed()
    }).catch(() => {})
    return this.keeping
  }

  // The hub of the workspace a lease's holder works in. CLIque sets this, to find any workspace's; on its own, a hub knows
  // only itself.
  hubOf(ws) {
    return ws === this.ws ? this : null
  }

  // A lease of this agent's: one of this workspace's (the same name in another workspace is another agent), or yours
  // from any of them.
  mine(entry, name) {
    return entry.name === name && (name === 'you' || (entry.ws ?? this.ws) === this.ws)
  }

  // Is an agent still holding a file it edited? Only mid-turn, and only for so long without touching it.
  holding(a, lease) {
    return Boolean(a) && this.runner.running(a.name) && (a.status === 'working' || a.status === 'waiting') && Date.now() - lease.at < LEASE_STALE
  }

  release(name) {
    let freed = false
    for (const [file, l] of this.leases) if (this.mine(l, name)) (this.leases.delete(file), (freed = true))
    for (const k of this.turnedAway) if (k.startsWith(`${name}:`)) this.turnedAway.delete(k)
    if (freed) this.changed()
  }

  // One user at a time, for things that aren't files: a simulator, a device, a dev server's port, an API that rate-limits
  // the whole office. `clique lease <thing>` takes it before using it; someone else has it, and it waits for it like
  // `clique ask` waits for an answer, then says who has it. It's the holder's until it gives it back (`clique release`), its
  // turn ends with nothing of its left running in the background, or its CLI stops. An agent answering the holder's
  // question may use it: the holder is waiting on it, not using it. From your own terminal it's yours until you release it.
  async claim({ from = 'you', words = [], closed, hold = ASK_HOLD }) {
    const [thing = '', ...why] = words.map((w) => String(w).trim())
    const key = leaseKey(thing)
    if (!key) throw new Error('usage: clique lease <thing> ["what for"], e.g. clique lease simulator "QA pass for #12"')
    if (from !== 'you' && !this.agents.has(from)) throw new Error(`no agent named "${from}"`)
    const held = this.held.get(key)
    const there = held && (held.name === 'you' ? this : this.hubOf(held.ws ?? this.ws))
    if (!held || this.mine(held, from) || !there?.stillHolds(held)) return this.grant(key, from, thing, why.join(' '))
    if (there === this && this.waitPath(held.name, from)) return `@${held.name} has ${held.thing}, but it's waiting on you: use it for what @${held.name} asked you.\n`
    if (!this.turnedAway.has(`${from}:lease:${key}`)) {
      this.turnedAway.add(`${from}:lease:${key}`)
      this.ruling('lease', from, held.name, { thing: held.thing, ...(there !== this && { in: there.space.name }) })
    }
    return new Promise((resolve) => {
      const w = { key, from, ws: this.ws, thing, why: why.join(' ') }
      const timer = setTimeout(() => w.resolve(this.takenText(this.held.get(key) ?? held)), hold)
      w.resolve = (text) => {
        clearTimeout(timer)
        const at = this.leaseWaits.indexOf(w)
        if (at >= 0) this.leaseWaits.splice(at, 1) // in place: every workspace's hub has this list
        resolve(text)
      }
      closed?.addEventListener('abort', () => w.resolve(''), { once: true })
      this.leaseWaits.push(w)
    })
  }

  grant(key, name, thing, why) {
    const was = this.held.get(key)
    const again = was?.name === name
    if (again) thing = was.thing // as it was first written
    this.held.set(key, { thing, name, ws: this.ws, why: why ? why.slice(0, 200) : (again ? was.why : ''), at: again ? was.at : Date.now() })
    this.changed()
    const until = name === 'you' ? 'until you clique release it' : `until your turn ends with nothing left running, or you clique release ${thing}`
    return `${again ? 'Still yours' : 'Yours now'}: ${thing}, ${until}.\n`
  }

  // Still the holder's? Yours until you let go; an agent's while it's at work, or something it left running is.
  stillHolds({ name }) {
    if (name === 'you') return true
    const a = this.agents.get(name)
    return Boolean(a) && this.runner.running(name) && !['off', 'stopped'].includes(a.status) && (a.status !== 'idle' || a.background > 0)
  }

  takenText(h) {
    const mins = Math.max(1, Math.round((Date.now() - h.at) / 60000))
    const away = h.name !== 'you' && (h.ws ?? this.ws) !== this.ws && (this.hubOf(h.ws)?.space.name ?? h.ws)
    const who = h.name === 'you' ? 'the user' : away ? `${h.name} (in your ${away} workspace)` : `@${h.name}`
    return `${h.thing} is still ${who}'s (${mins} min${h.why ? `: ${h.why}` : ''}). Don't use it meanwhile: carry on with other work and try again later${h.name === 'you' || away ? '' : `, or clique ask ${h.name}`}.\n`
  }

  // `clique release [thing]`: one thing, or everything it holds.
  give({ from = 'you', words = [] }) {
    const thing = words.join(' ').trim()
    const keys = (thing ? [leaseKey(thing)] : [...this.held.keys()]).filter((k) => this.held.get(k) && this.mine(this.held.get(k), from))
    if (!keys.length) return thing ? `${thing} isn't yours\n` : 'You hold nothing\n'
    const things = keys.map((k) => this.held.get(k).thing)
    for (const k of keys) this.free(k)
    return `released ${things.join(', ')}\n`
  }

  // Everything `name` holds goes back: its turn is over, or its CLI stopped.
  letGo(name) {
    for (const [k, h] of [...this.held]) if (this.mine(h, name)) this.free(k)
  }

  // Free again: the first one waiting for it gets it, in whichever workspace it waits.
  free(key) {
    this.held.delete(key)
    const next = this.leaseWaits.find((w) => w.key === key && (w.from === 'you' || this.hubOf(w.ws ?? this.ws)?.runner.running(w.from)))
    const there = next && (this.hubOf(next.ws ?? this.ws) ?? this) // yours, from a workspace since removed: here
    if (next) next.resolve(there.grant(key, next.from, next.thing, next.why))
    this.changed()
  }

  holdsOf(name) {
    return [...this.held.values()].filter((h) => this.mine(h, name) && this.stillHolds(h)).map((h) => h.thing)
  }

  // `clique leases`: who has what, in every workspace.
  leasesText() {
    const now = [...this.held.values()].filter((h) => (h.name === 'you' ? this : this.hubOf(h.ws ?? this.ws))?.stillHolds(h))
    if (!now.length) return 'Nothing is leased right now.\n'
    const who = (h) => (h.name === 'you' ? 'the user' : (h.ws ?? this.ws) === this.ws ? `@${h.name}` : `${h.name} (${this.hubOf(h.ws)?.space.name ?? h.ws})`)
    return now.map((h) => `${h.thing.padEnd(22)} ${who(h).padEnd(16)} ${Math.max(1, Math.round((Date.now() - h.at) / 60000))} min${h.why ? `  ${h.why}` : ''}`).join('\n') + '\n'
  }

  // Best agent for an un-addressed task: area match first, then whoever is free, then the shortest queue.
  // An area matches on shared words and on shared intents (see INTENTS), so "keep the clique in working order"
  // finds the organiser even though none of its words are in "admin work, assistant, organiser".
  route(text, from, channel) {
    const members = this.channel(channel)?.members
    const ready = [...this.agents.values()].filter((a) => !a.cloneOf && !a.system && a.name !== this.baseOf(from) && (this.runner.running(a.name) || a.status === 'resting') && this.workable(a) && (!members || members.includes(a.name)))
    const best = this.pick(text, ready.map((a) => ({ ...this.lineup(a), ...this.warmth(a) })))
    // (nobody else here: Q, unless it's Q asking)
    return best ? this.agents.get(best.name) : !this.systemAgent() || this.baseOf(from) === this.systemAgent().name || !this.systemAgentReady() ? undefined : this.systemAgent()
  }

  // Deliver the next queued message once the agent is idle and nothing asked to hold off (e.g. you typing in its terminal).
  // A resting agent starts for it, and takes it once it's up.
  pump(a) {
    clearTimeout(a.timer)
    const resting = a.status === 'resting'
    if (a.resumeAsk || a.stopping || (resting ? a.moving || this.agents.get(a.name) !== a : a.status !== 'idle' || !this.runner.running(a.name))) return
    if (a.carry) return this.continueTurn(a) // a turn a model's limit cut short goes on before anything else
    // a clone with nothing of its own takes what waits for its original (not one you just stopped: Stop isn't "next, please")
    if (a.cloneOf && !a.inbox.length && !a.halted) this.takeOver(a)
    if (!a.inbox.length) return a.cloneOf && this.linger(a)
    // past its context limit, and free while it waited on what it left running: its next task is the moment for
    // the new conversation, once it has said where things stand
    if (a.freshPending && a.freshLimit && !a.wrapUp) return this.askWrapUp(a)
    const wait = a.holdUntil - Date.now()
    if (wait > 0) {
      a.timer = setTimeout(() => this.pump(a), wait)
      return
    }
    // A task meant for a fresh conversation: start one, and deliver once it's up.
    if (a.inbox[0].fresh && a.freshFor !== a.inbox[0].id) {
      a.freshFor = a.inbox[0].id
      return this.startFresh(a, a.inbox[0].ticket !== undefined ? ` for #${a.inbox[0].ticket}` : ' for its next task')
    }
    // A conversation whose cache has gone cold, and a message that doesn't follow on from it (coldStart)
    const cold = this.coldFor(a, this.peek(a))
    if (cold && this.savers.coldStart) return this.coldStart(a, cold)
    if (cold && a.coldSeen !== a.inbox[0].id) (a.coldSeen = a.inbox[0].id), this.ledger.add('coldStart', false, { n: 1, tokens: cold.recache })
    if (resting) return this.launch(a)
    // Still drawing: starting up, or finishing a turn under a hook's spinner. Text typed now can be dropped, or read
    // together with its Enter, which the CLI then takes as part of the text.
    if (a.settleFor !== a.inbox[0].id) Object.assign(a, { settleFor: a.inbox[0].id, settleFrom: Date.now() })
    const drawing = SETTLE_QUIET - (this.runner.quietFor?.(a.name) ?? Infinity)
    if (drawing > 0 && Date.now() - a.settleFrom < SETTLE_MAX) {
      a.timer = setTimeout(() => this.pump(a), drawing)
      return
    }
    const msgs = this.nextUp(a)
    const [msg] = msgs
    for (const m of msgs) m.queued = false
    if (msg.ticket !== undefined && !msg.triage) (this.convoOf(a).ticket = msg.ticket), this.saveConvos() // this conversation is about that bug now
    // A line CLIque owes the agent (it moved to this computer while free) goes on top of the next message it gets.
    const note = this.convos[a.name]?.note
    if (note) delete this.convos[a.name].note, this.saveConvos()
    const head = msgs.length < 2 ? '' : msg.answers ? `[${msgs.length} answers to your questions came in]` : `[${msgs.length} hand-offs came in while you were busy, oldest first. Take them together, in this one turn.]`
    // ...and what changed in the workspace's memory since this conversation last heard (told once it takes this: see
    // memoryNews)
    const kept = this.memoryNews(a)
    // (as the terminal gets it, without control characters: the prompt the CLI reports back is matched against this)
    const text = pasteable([vibeReminder(this.config, a), note, kept.text, head, ...msgs.map((m) => this.framed(a, m))].filter(Boolean).join('\n\n'))
    a.halted = null // asked again: what starts now is wanted
    a.turnBegan = Date.now() // (what it hands on from here is this turn's: see withdraw)
    this.runner.submit(a.name, withImages(text, msgs.flatMap((m) => m.images ?? [])))
    a.promptAt ||= Date.now()
    // Matched against the prompt the agent reports, even if it shows up late. Only the words count:
    // Claude Code turns attached image paths into "[Image #1]" and moves them around.
    a.expect = { id: msg.id, text, msgs, ...(kept.heard && { memory: kept.heard }) }
    // (CLIque's own prompts, like "you were moved here", aren't messages anyone sent it)
    for (const m of msgs) if (!m.clique) this.record(a.name, { [m.from === 'you' ? 'fromYou' : 'fromTeam']: 1, delivered: 1, queuedMs: Date.now() - m.ts })
    this.awaitPickup(a)
    this.setStatus(a, 'working')
  }

  // What goes in next: the head of the queue, with every other answer when it's an answer, and every other teammate
  // hand-off when it's one of those. They're read together, in one turn: a pile of hand-offs costs one turn instead
  // of one each, and two that crossed are read side by side. A question, a message from you and a task each get a
  // turn of their own.
  nextUp(a) {
    const msgs = this.peek(a)
    for (const m of msgs) a.inbox.splice(a.inbox.indexOf(m), 1)
    return msgs
  }

  // What nextUp would take, left in the queue.
  peek(a) {
    const kind = (m) => (m.answers ? 'answer' : !m.ask && !m.fresh && m.ticket === undefined && m.from !== 'you' && !m.clique ? 'handoff' : null)
    const k = kind(a.inbox[0])
    // ...and only from one channel at a time: what comes of them goes back to the channel each was said in
    const where = a.inbox[0].channel
    // ...and never from two threads: its reply goes in the thread of what it answers
    const thread = a.inbox[0].thread
    return k ? a.inbox.filter((m) => kind(m) === k && (k === 'answer' || (m.channel === where && (!thread || !m.thread || m.thread === thread)))) : [a.inbox[0]]
  }

  // A message as the agent reads it: in brackets, what it is and who it's from, so it knows what's expected of it.
  // Several agents sent the same message: the first named leads and owns the result, the rest each take their part.
  // busy: typed into the turn it's in (steer), so it answers right away and carries on.
  // What anyone but you wrote goes in a fence (core/framing.js): CLIque's bracket says what it is and who it's from, and
  // the fence says where their words begin and end, so nothing in them reads as yours or as CLIque's.
  framed(a, m, { busy = false } = {}) {
    // (unanswered: CLIque's own line about why there's no answer, in nobody's fence)
    if (m.answers) return `[answer from @${m.from} to your question${m.question ? ` "${inBracket(m.question)}"` : ''}]${m.unanswered || m.from === 'you' ? ` ${m.text}` : `\n${relayed(m.from, m.text)}`}`
    const where = this.briefed(a, m)
    return where ? `${where} ${this.tagged(a, m, busy)}` : this.tagged(a, m, busy)
  }

  // The channel a message is in, as the agent reads it: the channel's brief the first time this conversation gets a
  // message from there (and again once it's changed), after that just its name. #general without a brief: nothing, as
  // before there were channels. Called as the message goes in, so the conversation counts the brief as given.
  briefed(a, m) {
    // one said on another computer comes with its name and brief (Clique.send); one of this workspace's, as it is now
    const given = (m.channelName && { id: m.channel, name: m.channelName, brief: m.brief ?? '' }) || (this.channel(m.channel) ?? this.channel(GENERAL))
    // (a name and a brief can come from a linked computer, or from an agent's `clique app`: neither can close the bracket)
    const c = { ...given, name: inBracket(given.name), brief: given.brief ? inBracket(given.brief) : given.brief }
    const convo = this.convoOf(a)
    const had = convo.briefs?.[c.id]
    const now = given.brief ? briefHash(given.brief) : undefined
    if (had === now) return c.id === GENERAL && !c.brief ? '' : `[in #${c.name}]`
    convo.briefs = { ...convo.briefs }
    if (now) convo.briefs[c.id] = now
    else delete convo.briefs[c.id]
    BRIEFED.set(m, { id: c.id, had }) // taken back if the message doesn't go in after all (unsteer)
    this.saveConvos()
    if (!now) return `[in #${c.name}. #${c.name} has no brief any more: what it said before doesn't apply]`
    return had
      ? `[in #${c.name}. #${c.name}'s brief changed, for every message in #${c.name} from now on: ${c.brief}]`
      : `[in #${c.name}. Channel brief, for every message in #${c.name}: ${c.brief}]`
  }

  // ---- channels: #general and the ones you made (core/workspaces.js) ----

  channel(id) {
    return id ? this.space.channels.find((c) => c.id === id) : undefined
  }

  // The channel a message from `from` goes in: the one it was given (#general is no channel at all, as before), else
  // the one the agent is working in right now.
  channelFor(from, given) {
    if (given !== undefined) return given !== GENERAL && this.channel(given) ? given : undefined
    const current = this.agents.get(from)?.current
    const channel = current && this.feed.findLast((e) => e.id === current)?.channel
    return channel && this.channel(channel) ? channel : undefined
  }

  // A channel by its name (with or without the #), or else its id: a renamed one keeps its id, which a newer channel's
  // name can be.
  channelNamed(raw) {
    const want = channelName(raw)
    const list = this.space.channels
    return list.find((c) => c.name === want) ?? list.find((c) => c.id === want)
  }

  // Has this agent's conversation had the channel's brief? It's given once (see briefed), and again once it's changed.
  hasBrief(a, c) {
    return this.convoOf(a).briefs?.[c.id] === briefHash(c.brief)
  }

  giveBrief(a, c) {
    const convo = this.convoOf(a)
    convo.briefs = { ...convo.briefs, [c.id]: briefHash(c.brief) }
    this.saveConvos()
  }

  // `clique channels`: the channels, who's in each and its brief, which goes for every message there. An agent (`from`)
  // has read those briefs now, and sees the channels it can't post in.
  channelsText(from) {
    const a = this.agents.get(from)
    return `${this.space.channels.map((c) => {
      if (a && c.brief) this.giveBrief(a, c)
      const out = a && !a.system && c.members?.length && !c.members.includes(this.baseOf(from)) ? " (you're not in it)" : ''
      return `#${c.name.padEnd(20)} ${(c.members?.map((n) => `@${n}`).join(' ') || 'everyone').padEnd(24)} ${c.brief ? c.brief.replace(/\s+/g, ' ') : '(no brief)'}${out}`
    }).join('\n')}\n`
  }

  // `clique post <channel> "…"`: an agent says something in the channel it picks, whichever one it's working in. It reads
  // as anything else that agent says there, unread in that channel until you've seen it, and takes up nobody's turn. An
  // @name hands it to that teammate there, by the rules of any hand-off. From your own terminal it goes as what you type
  // in that channel does. Two things only CLIque can see, so they're rules rather than a line in the agent's prompt: what
  // it would say twice, and a brief it hasn't read.
  postIn(from, [channel = '', ...words]) {
    const text = words.join(' ').trim()
    if (!channel.trim() || !text) throw new Error(POST_USAGE)
    const c = this.channelNamed(channel)
    if (!c) throw new Error(`there's no #${channelName(channel)} here: there's ${this.space.channels.map((x) => `#${x.name}`).join(', ')} (clique channels)`)
    const a = this.agents.get(from)
    if (!a) return this.send({ from, text, channel: c.id })
    if (c.members?.length && !c.members.includes(this.baseOf(from)) && !this.agents.get(from)?.system) throw new Error(`you're not in #${c.name}, so nothing was posted: it's for ${c.members.map((n) => `@${n}`).join(', ')}. Hand it to one of them, or ask the user to add you.`)
    const handing = addressees('', text).length > 0
    if (!handing && a.current && (this.channelFor(from) ?? GENERAL) === c.id) throw new Error(`not posted: you're working in #${c.name}, and your final message shows there by itself. Say it there.`)
    if (c.brief && !this.hasBrief(a, c)) {
      this.giveBrief(a, c)
      throw new Error(`not posted yet. #${c.name}'s brief, for every message there: ${c.brief}\nPost it again, by that brief.`)
    }
    if (handing) return this.send({ from, text, channel: c.id })
    this.post({ kind: 'reply', from, text: clip(text, REPLY_MAX), ...(c.id !== GENERAL && { channel: c.id }) })
    return `posted in #${c.name}\n`
  }

  // ---- reactions: one emoji on a message, in place of a written "got it" (core/reactions.js) ----

  // `clique react <emoji>`: an agent's acknowledgement of what it's answering, as an emoji on that message (every
  // hand-off of the turn, when several came in together). Not a message: nothing is posted, nobody is told or woken,
  // nothing turns unread, and it reaches no other agent's terminal. A turn that only reacts ends without a line in the
  // chat (see Stop). One per agent per message, a few per ten minutes, and never in place of an answer somebody waits on.
  // From you (the app, or a phone), with the message's id: on or off, as many different ones as you like.
  react({ from = 'you', emoji: typed, id }) {
    const emoji = emojiOf(typed || '👍')
    if (!emoji) throw new Error(`"${String(typed).slice(0, 40)}" isn't one emoji, so nothing was shown. ${REACT_USAGE}`)
    const a = this.agents.get(from)
    const now = Date.now()
    if (!a) {
      if (from !== 'you' || !id) throw new Error("clique react is an agent's, for the message it's answering. In the app, point at a message and pick one.")
      const e = this.feed.findLast((x) => x.id === id)
      if (!e || !REACTABLE.has(e.kind)) throw new Error("that message isn't in the chat any more")
      const had = (e.reactions ?? []).some((r) => r.by === 'you' && r.emoji === emoji)
      if (!had && (e.reactions?.length ?? 0) >= REACTIONS_MAX) throw new Error('that message has all the reactions it can hold')
      this.amend(e, { reactions: had ? e.reactions.filter((r) => !(r.by === 'you' && r.emoji === emoji)) : [...(e.reactions ?? []), { by: 'you', emoji, at: now }] })
      return had ? 'taken off\n' : 'reacted\n'
    }
    const inTurn = (a.status === 'working' || a.status === 'waiting') && a.current
    const turn = !inTurn ? [] : (a.serving ?? []).some((m) => m.id === a.current) ? a.serving : this.feed.filter((e) => e.id === a.current)
    const waiting = turn.find((m) => m.ask && this.calls.has(m.id))
    if (waiting) throw new Error(`not shown: @${waiting.from} asked you something and is waiting on the answer, and a reaction isn't one. Answer with clique answer "…" (or your final message).`)
    const targets = turn.filter((m) => m.kind === 'msg' && !m.ask && !m.clique && !m.wrapUp && !m.closes && this.feed.includes(m))
    if (!targets.length) throw new Error("not shown: there's no message to react to. A reaction goes on the message you're answering, and that one isn't in the chat (any more).")
    const family = this.baseOf(from)
    const fresh = targets.filter((m) => !(m.reactions ?? []).some((r) => this.baseOf(r.by) === family))
    if (!fresh.length) throw new Error("not shown: you've already reacted to it, and it's one reaction each. Nothing more is needed: end your turn.")
    const room = fresh.filter((m) => (m.reactions?.length ?? 0) < REACTIONS_MAX)
    if (!room.length) throw new Error('not shown: that message has all the reactions it can hold. Nothing more is needed: end your turn.')
    // (an agent and its clones count as one)
    const who = this.agents.get(family) ?? a
    who.reacts = (who.reacts ?? []).filter((t) => now - t < REACT_WINDOW)
    if (who.reacts.length >= REACT_MAX) throw new Error(`not shown: that's ${REACT_MAX} reactions from you in the last ${REACT_WINDOW / 60000} minutes, and the chat doesn't need one on every message. Nothing is expected back here: end your turn without a reply.`)
    who.reacts.push(now)
    for (const m of room) this.amend(m, { reactions: [...(m.reactions ?? []), { by: from, emoji, at: now }] })
    a.reacted = { began: a.turnBegan, tools: a.turnTools ?? 0, emoji, on: room }
    const whose = [...new Set(room.map((m) => (m.from === 'you' ? "the user's message" : `@${m.from}'s message`)))].join(' and ')
    return `${emoji} is on ${whose}. That's your acknowledgement: end your turn now, with a word at most.\n`
  }

  // Your reaction on a message, on or off: what the app, a linked computer and a phone call.
  reactTo(id, emoji) {
    return this.react({ from: 'you', id: String(id ?? ''), emoji: String(emoji ?? '') })
  }

  // `clique canvas <op> …`: a board drawn in the chat (core/canvas.js). A canvas is the message that holds it, known by
  // that message's id, and anyone here can draw on it: a change rewrites the message where it stands, so the board in
  // the chat is always the latest one, and a teammate's change says so on a line of its own. `by` keeps who wrote each
  // line (without it, a block from a final message: all its author's).
  canvas(from, [op = '', ...args]) {
    if (!op || op === 'help') return CANVAS_HELP
    const all = () => this.feed.filter((e) => (e.kind === 'reply' || e.kind === 'msg') && canvasLines(e.text))
    const name = (e) => `canvas ${e.id}${canvasTitle(canvasLines(e.text)) ? ` "${canvasTitle(canvasLines(e.text))}"` : ''}`
    const whose = (e, lines) => (e.canvas?.by?.length === lines.length ? [...e.canvas.by] : lines.map(() => e.from))
    const numbered = (lines) => lines.map((l, i) => `${String(i + 1).padStart(2)}  ${l}`).join('\n')
    const listed = () => {
      const list = all().slice(-12)
      if (!list.length) return '(no canvases in the chat yet: clique canvas help)\n'
      return `${list.map((e) => {
        const lines = canvasLines(e.text)
        return `${e.id}  #${(this.channel(e.channel ?? GENERAL)?.name ?? GENERAL).padEnd(16)} ${[...new Set(whose(e, lines))].map((n) => (n === 'you' ? 'you' : `@${n}`)).join(' ').padEnd(20)} ${canvasTitle(lines) || lines[0]} (${lines.length} lines)`
      }).join('\n')}\n`
    }
    if (op === 'show' && !args[0]) return listed()
    if (op === 'new') {
      const lines = typedLines(args)
      if (!lines.length) throw new Error('usage: clique canvas new "<line>" "<line>" ... (clique canvas help for the lines)')
      if (lines.length > CANVAS_LINES) throw new Error(`a canvas holds ${CANVAS_LINES} lines at most, and that's ${lines.length}: say less on it`)
      if (!this.agents.get(from)) throw new Error('clique canvas new is an agent\'s: in the chat, type a ```canvas block in your message instead')
      const channel = this.channelFor(from)
      const e = this.post({ kind: 'reply', from, text: asCanvas(lines), canvas: { by: lines.map(() => from) }, ...(channel && { channel }) })
      return `drawn in #${this.channel(channel ?? GENERAL)?.name ?? GENERAL}: canvas ${e.id}. It's in the chat already, so don't repeat it in your final message. A teammate adds to it with: clique canvas add ${e.id} "<line>"\n`
    }
    if (!['show', 'add', 'set', 'cut'].includes(op)) throw new Error(`there's no clique canvas ${op}: it's new, show, add, set or cut (clique canvas help)`)
    const found = all().filter((x) => x.id === args[0] || (args[0].length >= 4 && x.id.startsWith(args[0])))
    const e = found.find((x) => x.id === args[0]) ?? (found.length === 1 ? found[0] : null)
    if (!e) throw new Error(`there's no canvas ${args[0]} in the chat. The ones there are:\n${listed()}`)
    const lines = canvasLines(e.text)
    if (op === 'show') return `${name(e)}, drawn by ${[...new Set(whose(e, lines))].map((n) => (n === 'you' ? 'you' : `@${n}`)).join(', ')}:\n${numbered(lines)}\n`
    const c = this.channel(e.channel ?? GENERAL)
    if (c?.members?.length && this.agents.get(from) && !c.members.includes(this.baseOf(from)) && !this.agents.get(from).system) throw new Error(`that canvas is in #${c.name} and you're not, so it stays as it is: it's for ${c.members.map((n) => `@${n}`).join(', ')}`)
    const by = whose(e, lines)
    let did
    if (op === 'add') {
      const more = typedLines(args.slice(1))
      if (!more.length) throw new Error('usage: clique canvas add <id> "<line>" ...')
      if (lines.length + more.length > CANVAS_LINES) throw new Error(`a canvas holds ${CANVAS_LINES} lines at most and this one has ${lines.length}: cut some, or draw a new one`)
      lines.push(...more)
      by.push(...more.map(() => from))
      did = 'added to'
    } else {
      const n = Number(args[1])
      if (!Number.isInteger(n) || n < 1 || n > lines.length) throw new Error(`${name(e)} has lines 1 to ${lines.length}:\n${numbered(lines)}`)
      if (op === 'set') {
        const [line] = typedLines(args.slice(2))
        if (!line) throw new Error('usage: clique canvas set <id> <n> "<line>"')
        lines[n - 1] = line
        by[n - 1] = from
      } else {
        if (lines.length === 1) throw new Error("that's its only line, and a canvas with nothing on it can't stay in the chat")
        lines.splice(n - 1, 1)
        by.splice(n - 1, 1)
      }
      did = 'changed'
    }
    this.amend(e, { text: withCanvas(e.text, lines), canvas: { by, rev: (e.canvas?.rev ?? 0) + 1 } })
    // somebody else's canvas: the chat says who drew on it (once, however many changes follow one another)
    const last = this.feed.at(-1)
    if (from !== e.from && !(last?.kind === 'event' && last.canvasOf === e.id && last.from === from)) {
      const title = canvasTitle(lines)
      this.post({ kind: 'event', from, text: `${did} ${e.from === 'you' ? 'your' : `@${e.from}'s`} canvas${title ? ` "${title}"` : ''}`, canvasOf: e.id, ...(e.channel && { channel: e.channel }) })
    }
    return `${name(e)} now reads:\n${numbered(lines)}\n`
  }

  // `clique attach <file> … [--caption "…"]`: an agent shows files in the chat, where it's working (core/attachments.js):
  // a line of its own from that agent, like a canvas, that takes up nobody's turn. The files are copied into CLIque's
  // attachments right now, all of them or none. `cwd` is the folder the agent ran the command in: a file's name alone
  // is looked for there.
  async attach(from, [cwd = '', ...args]) {
    const names = []
    let caption = ''
    for (let i = 0; i < args.length; i++) {
      const w = args[i]
      if (w === '--caption' || w === '-m') caption = args[++i] ?? ''
      else if (w.startsWith('--caption=')) caption = w.slice(10)
      else if (w) names.push(w)
    }
    if (!names.length || names[0] === 'help') return `${ATTACH_USAGE}\n`
    if (!this.agents.get(from)) throw new Error("clique attach is an agent's: in the chat, drop or paste the file into the message box instead")
    const files = await storeFiles(checkFiles(names, cwd), ATTACHMENTS)
    const channel = this.channelFor(from)
    const on = this.agents.get(from).taskNow
    this.post({ kind: 'reply', from, text: clip(pasteable(caption).trim(), CAPTION_MAX), files, ...(channel && { channel }), ...(on?.kind === 'work' && { forTask: on.id }) }) // (the task it's on shows them on its review: shownFor)
    makeRoom(ATTACHMENTS, { keep: files.map((f) => f.path) })
    const what = (f) => [f.kind === 'html' ? 'a page' : f.kind === 'file' ? 'a file' : f.kind, f.w && `${f.w}×${f.h}`, f.dur && timeWords(f.dur), sizeWords(f.size)].filter(Boolean).join(', ')
    const pages = files.some((f) => f.kind === 'html') ? '\nA page runs in a sandbox: no network, no other files. If it needs any, inline them and attach it again.' : ''
    return `attached in #${this.channel(channel ?? GENERAL)?.name ?? GENERAL}:\n${files.map((f) => `  ${f.name} (${what(f)})`).join('\n')}${pages}\nIt's in the chat already: say what it shows in your final message, without pasting the path again.\n`
  }

  // A message's own bracket: what it is and who it's from.
  tagged(a, m, busy) {
    // yours go in as you typed them; anyone else's, fenced (CLIque's own prompts are from 'you' too: see cliquePrompt)
    const said = m.from === 'you' ? ` ${m.text}` : `\n${relayed(m.from, m.text)}`
    if (m.ask && busy) return `[question from @${m.from}, who is waiting on your answer. Answer it now with clique answer "…", then carry on with what you were doing]${said}`
    if (m.ask) return `[question from @${m.from}, who is waiting on your answer: your final message is the answer, and goes back to @${m.from} by itself]${said}`
    const others = (m.cc ?? []).filter((n) => this.baseOf(n) !== this.baseOf(a.name))
    const leads = others.length && this.baseOf(m.cc[0]) === this.baseOf(a.name)
    const split = !others.length ? '' : leads
      ? `also sent to ${others.map((n) => `@${n}`).join(' ')}: you lead this and own the result, and they each take the part in their own area`
      : `also sent to ${others.map((n) => `@${n}`).join(' ')}, and @${m.cc[0]} leads it: take only the part in your own area`
    const tag = [m.from !== 'you' && `from @${m.from}: it's yours now, no need to report back`, m.replying, split].filter(Boolean).join(', ')
    return tag ? `[${tag}]${said}` : m.text
  }

  // UserPromptSubmit cancels this. Until then, press Enter again in case the first one was swallowed: a loaded Mac
  // can stall the CLI long enough that the next Enter is lost too, so keep at it for minutes, not seconds.
  awaitPickup(a, waits = PICKUP_WAITS) {
    clearTimeout(a.ack)
    const [ms, ...rest] = waits
    a.ack = setTimeout(() => {
      if (a.status !== 'working') return
      if (a.holdUntil > Date.now()) return this.awaitPickup(a, waits) // you're typing in its terminal: don't send your line
      if (!rest.length) return this.screenAsk(a, { force: true, why: "didn't pick up the last message. Its terminal shows this" })
      this.runner.write(a.name, '\r')
      this.awaitPickup(a, rest)
    }, ms)
  }

  // ---- tasks ------------------------------------------------------------------------------------

  // Only the local dashboard can initiate repository operations. Bind every action to its original
  // workspace and serialize refreshes with writes so a slow list can't resurrect a merged PR.
  repository(ws, op, arg) {
    if (ws !== this.ws) throw new Error('The workspace changed. Open Tasks again.')
    this.pulls ??= new Pulls(this)
    if (['comments', 'changes', 'image', 'undo', 'resolution', 'method', 'later'].includes(op) ||
        op === 'merge' && (!this.pullsPending || this.pullsRefreshing)) return this.pulls.action(op, arg)
    if (this.pullsPending) {
      if (op === 'refresh' && this.pullsRefreshing) return this.pullsPending
      throw new Error('A repository action is in progress. Try again in a moment.')
    }
    this.pullsRefreshing = op === 'refresh'
    const task = this.pullsRefreshing
      ? this.pulls.refresh(this.space.folder && expand(this.space.folder), this.space.agents.filter((a) => !a.system && a.cwd).map((a) => expand(a.cwd)))
      : this.pulls.action(op, arg)
    this.pullsPending = task.finally(() => { this.pullsPending = null })
    return this.pullsPending
  }

  // Pin a message to a ticket without starting another agent on work already in flight. The ticket owns
  // the link, so removing it or trimming the history never leaves a dead shortcut on a message.
  // Keep the small, shared request identity even after the original chat is archived.
  taskOrigin(id) {
    const seen = new Set()
    let origin
    while (id && !seen.has(id)) {
      seen.add(id)
      const m = this.feed.findLast((x) => x.id === id)
      if (!m) break
      const parent = m.ticket && this.tickets.all.find((t) => t.id === m.ticket)
      if (parent) return parent.origin || { id: 'task:' + parent.id, title: parent.title, mine: parent.by === 'you' }
      origin = { id: m.sendId || m.id, title: String(m.text || '').trim().split('\n')[0].slice(0, 140), mine: m.from === 'you' }
      if (origin.mine) break
      id = m.re
    }
    return origin
  }

  trackMessage(ws, id, key) {
    if (ws !== this.ws) throw new Error('The workspace changed. Open the message again.')
    const e = this.feed.find((m) => m.id === id)
    if (!e || !['msg', 'reply', 'note'].includes(e.kind) || !e.text || e.ticket !== undefined) throw new Error('This message is unavailable.')
    const known = this.tickets.all.find((t) => t.messages?.includes(id))
    if (known) return known.id
    const source = e.from === 'you' ? e.to : e.from
    const a = this.agents.get(source)
    const owner = a && !a.system ? this.baseOf(source) : null
    const images = [...(e.images ?? []), ...(e.files ?? []).map((f) => f.path)].filter((p) => typeof p === 'string' && p.startsWith(ATTACHMENTS + path.sep))
    const t = key ? this.tickets.get(key) : this.tickets.add({ text: e.text, images, by: e.from, owner })
    if (t.status === 'done') throw new Error('Choose an open task.')
    // One bubble addressed to several teammates has a separate delivery id for each.
    const ids = new Set(e.sendId && e.from === 'you'
      ? this.feed.filter((m) => m.from === 'you' && m.sendId === e.sendId).map((m) => m.id)
      : [id])
    t.origin ??= this.taskOrigin(id)
    t.messages = [...new Set([...(t.messages ?? []), ...ids])]
    t.triaged = true
    if (key) {
      t.images = [...new Set([...t.images, ...images])]
      this.tickets.note(t.id, e.from, e.text)
    }
    const active = [...this.agents.values()].filter((x) => !x.system && !x.taskNow && ['working', 'waiting'].includes(x.status)
      && (ids.has(x.current) || x.serving?.some((m) => ids.has(m.id))))
    t.contributors = [...new Set([...(t.contributors ?? []), owner, ...active.map((x) => this.baseOf(x.name))].filter(Boolean))]
    for (const x of active) {
      x.taskNow = { kind: 'work', id: t.id }
      this.convoOf(x).ticket = t.id
    }
    if (active.length) this.saveConvos()
    if (active.length && t.status === 'new') {
      t.fixer = this.baseOf(active[0].name)
      this.tickets.move(t.id, 'fixing', 'you', 'tracking work already in progress')
    } else this.tickets.save()
    this.postTask(t, 'you', key ? 'note' : 'filed', key ? 'Linked a chat message' : undefined)
    return t.id
  }

  // Resume only a live, warm conversation that demonstrably belongs to this work. A PR link in an
  // agent's reply in its current conversation is evidence, a matching GitHub username alone isn't.
  warmWorker(t, owner) {
    const a = this.agents.get(owner)
    if (!a) return null
    return [a, ...this.clonesOf(a)].find((x) => {
      const c = this.convos[x.name]
      if (!c || x.freshPending || x.inbox.length || x.moving || x.off) return false
      const same = c.ticket === t.id || (c.ticket == null && t.messages?.some((id) =>
        this.feed.some((e) => e.id === id && e.ts >= c.since && (e.from === x.name || e.from === 'you' && e.to === x.name))))
      return same && this.warmth(x).warm
    })
  }

  async reviewWork(t, to, note, brief, fresh, helper = false) {
    if (t.status === 'done') throw new Error('This task is closed.')
    const available = this.teammates().filter((a) => !a.name.includes('@'))
    const original = [t.fixer, t.owner, ...(t.contributors ?? [])].find((n) => available.some((a) => a.name === n && !this.agents.get(n)?.moving))
    const owner = this.taskOwner(to || original || bestFor(t.title, available)?.name, 'you')
    const a = this.agents.get(owner)
    if (!a || a.off || a.moving) throw new Error('Choose an available agent in this workspace.')
    if (helper && (t.fixer ?? t.owner) === owner) throw new Error('Choose another agent to help.')
    if (!note?.trim()) throw new Error('Describe what you need from the agent.')
    if ([a, ...this.clonesOf(a)].some((x) => x.inbox.some((m) => m.ticket === t.id && !m.triage))) throw new Error(`Already queued for @${owner}.`)
    const same = !fresh && this.warmWorker(t, owner)
    const team = [...new Set([t.fixer, t.owner, ...(t.contributors ?? []), owner].filter(Boolean))]
    const text = [
      `[task #${t.id}] ${helper ? 'Help with this task.' : 'Review feedback.'}`,
      brief, `The user asks: ${note.trim()}`,
      team.length > 1 && `Working together: ${team.map((n) => '@' + n).join(', ')}. Coordinate before editing shared files.`,
      helper ? `Keep to your part. Report back with clique task note ${t.id} "findings". Leave completion to the lead.`
        : `When verified, run ${doneLine(t.id, t.kind === 'bug')}. If blocked, run clique task note ${t.id} "what you need".`,
    ].filter(Boolean).join('\n\n')
    await this.send({ from: 'you', to: same?.name ?? owner, text, ticket: t.id, title: t.title, type: t.kind,
      fresh: !same, pin: Boolean(same), mentions: false, images: t.images })
    t.contributors = team
    if (!helper) {
      t.owner = t.fixer = owner
      t.sentBack = note.trim()
    }
    this.tickets.note(t.id, 'you', `@${owner} · ${note.trim()}`)
    if (!helper) this.tickets.move(t.id, 'fixing', 'you', `sent it to @${owner}${same ? '' : ' in a new conversation'}`)
    this.postTask(t, 'you', helper ? 'note' : 'fixing', helper ? `@${owner} is helping` : owner)
    return { owner, resumed: Boolean(same) }
  }

  // You add a task (a bug, a feature, a chore) in the chat or on the Tasks board. The triage agent, if you
  // picked one, makes it clear and assigns it; otherwise it goes to whoever's area it matches. With Auto-start
  // on, the owner gets it right away, in a fresh conversation. `owner` (an @name you typed) skips all that.
  fileTask({ text, short, summary, images = [], by = 'you', kind = 'task', owner, policy }) {
    const preferences = taskPolicy(policy)
    images = [].concat(images).map((p) => movedPath(p)).filter((p) => typeof p === 'string' && p.startsWith(ATTACHMENTS + path.sep))
    if (!String(text ?? '').trim() && images.length) text = attachedAs(images) === 'image' ? 'See the screenshot' : `See the attached file${images.length > 1 ? 's' : ''}`
    owner = owner ? this.taskOwner(owner, by) : null
    const t = this.tickets.add({ text, short, summary, images, by, kind: KINDS.includes(kind) ? kind : 'task', owner })
    if (preferences) {
      t.policy = preferences
      this.tickets.note(t.id, by, 'Task preferences · ' + policyText(preferences))
    }
    if (owner) {
      t.triaged = true // you said who: nothing to triage
      this.postTask(t, by, 'filed')
      if (this.space.autofix) this.autoDispatch(t)
      return `added #${t.id} for @${owner}\n`
    }
    const triage = this.triager()
    if (!triage) {
      const owner = this.routeTask(t)
      if (owner) this.tickets.edit(t.id, { owner: owner.name }, 'clique')
    }
    this.postTask(t, by, 'filed')
    if (triage && this.savers.quickTriage && !t.images.length) this.quickTriage(t, triage)
    else if (triage && this.savers.quickTriage) {
      // quick triage reads text only: a screenshot needs the triage agent's eyes
      this.ledger.add('quickTriage', true, { n: 1, images: 1 })
      this.triageByAgent(t, true)
    } else if (triage) {
      this.ledger.add('quickTriage', false, { n: 1 })
      this.send({ from: 'you', to: triage, text: triagePrompt(t, t.id), images: t.images, mentions: false, ticket: t.id, title: t.title, type: t.kind, triage: true })
    } else if (this.space.autofix && t.owner) this.autoDispatch(t)
    return `added #${t.id}${triage ? `, @${triage} is triaging it` : t.owner ? ` for @${t.owner}` : ''}\n`
  }

  // The triage agent you picked, if it's around to do it.
  triager() {
    const a = this.agents.get(this.space.triage)
    return a && !a.off ? a.name : null
  }

  // Everyone who can own a task: agents here that are on, and the ones on linked computers.
  teammates() {
    const here = [...this.agents.values()].filter((a) => !a.off && !a.cloneOf && !a.system).map((a) => this.lineup(a))
    return [...here, ...(this.directory?.() ?? []).filter((a) => a.on && !a.cloneOf && !a.system).map((a) => ({ name: a.name, area: a.area, status: a.status, queue: a.queue ?? 0, nearLimit: Boolean(a.nearLimit) }))]
  }

  routeTask(t) {
    const candidates = this.teammates().filter((a) => !t.declined?.includes(this.baseOf(a.name)))
    const route = t.policy?.route
    const score = (a) => effortRank(this.agents.get(a.name) ?? a)
    return ownerFor(`${t.title} ${t.body}`, candidates, { preference: (x,y) =>
      route === 'economy' ? score(x)-score(y) : route === 'quality' ? score(y)-score(x) : 0 })
  }

  checkTaskBudget(t) {
    if (!t.policy || t.budgetHold || t.status === 'done') return
    const reason = budgetReason(t)
    if (!reason) return
    t.budgetHold = reason
    this.tickets.note(t.id, 'clique', `Reached ${reason}. Further task assignments are paused.`)
    for (const a of this.agents.values()) {
      for (const m of [...a.inbox]) {
        if (m.answers || (m.ticket ?? m.forTask) !== t.id) continue
        a.inbox.splice(a.inbox.indexOf(m),1)
        this.amend(m,{ queued:false, budgetPause:t.id })
      }
    }
    const text = `Task #${t.id} reached ${reason}. Open task details to extend its budget.`
    this.post({kind:'event', from:'clique', text})
    this.emit('notice', {title:'Task budget reached', body:text, focus:'task:'+t.id})
  }

  allowTask(t, names) {
    if (!t?.policy) return
    if (t.budgetHold) throw new Error(`Task #${t.id} reached ${t.budgetHold}. Extend its budget in task details.`)
    if (!t.policy.agents) return
    const members = new Set([...(t.participants ?? []), t.fixer ?? t.owner, ...(t.contributors ?? []), ...names].filter(Boolean).map((n) => this.baseOf(n)))
    if (members.size > t.policy.agents) throw new Error(`Task #${t.id} is limited to ${t.policy.agents} teammates. Change its budget in task details.`)
    t.participants = [...members]
    this.saveTicketsSoon()
  }

  // A task goes to its owner in a fresh conversation with just this task in it. If the owner is still in the
  // conversation where it worked on this task, "send back" goes there, with everything it already tried.
  // quiet: no line in the chat for it (a bulk Start posts one for all of them).
  async dispatch(id, opts) {
    const { to, note, quiet } = opts ?? {} // over CLIque Link a missing argument arrives as null
    const t = this.tickets.get(id)
    const owner = this.agentName(to || t.owner || this.routeTask(t)?.name)
    if (!owner) throw new Error(`who should fix #${t.id}? Pick an owner first`)
    if (!this.isOn(owner)) throw new Error(`@${owner} is turned off: turn it on to start #${t.id}, or give it to someone else`)
    const here = this.agents.get(owner)
    // a double click, or Auto-fix and you at once: it's already on its way
    if (!note && here && [here, ...this.clonesOf(here)].some((x) => x.inbox.some((m) => m.ticket === t.id && !m.triage))) return `#${t.id} is already queued for @${owner}\n`
    // the owner, or the clone of it, still in the conversation where it worked on this task
    const on = t.fixer === owner ? this.stillOn(owner, t.id) : null
    const again = Boolean(on)
    const ref = owner.includes('@') ? `${t.id}@${this.self}` : String(t.id)
    const out = await this.send({ from: 'you', to: on ?? owner, text: fixPrompt(t, ref, note, again) + (t.policy ? '\nTask preferences · ' + policyText(t.policy) : ''), images: again ? [] : t.images, mentions: false, fresh: !again, ticket: t.id, title: t.title, type: t.kind })
    if (owner !== t.owner) this.tickets.edit(t.id, { owner }, 'you')
    t.fixer = owner
    this.tickets.move(t.id, 'fixing', 'you', again ? `sent it back to @${owner}` : `sent it to @${owner}, in a new conversation`)
    if (!quiet) this.postTask(t, 'you', 'fixing', owner)
    return out
  }

  // Which of `name` and its clones is still in the conversation about task `id`, with nothing else lined up to start
  // fresh first? Its name, or null.
  stillOn(name, id) {
    const a = this.agents.get(name)
    if (a) return [a, ...this.clonesOf(a)].find((x) => this.convos[x.name]?.ticket === id && !x.freshPending && !x.inbox.some((m) => m.fresh))?.name ?? null
    const there = (this.directory?.() ?? []).filter((x) => x.name === name || x.cloneOf === name) // an agent on a linked computer
    return there.find((x) => String(x.ticket) === String(id) && !x.freshPending && !x.queue)?.name ?? null
  }

  autoDispatch(t) {
    // An owner that's off: the task waits for it, and starts once it's back on (startWaiting).
    if (t.owner && !this.isOn(t.owner)) return void this.post({ kind: 'event', from: 'clique', text: `#${t.id} waits for @${t.owner}, who is turned off: it starts once @${t.owner} is back on` })
    this.dispatch(t.id).catch((e) => this.post({ kind: 'event', from: 'clique', text: `couldn't send #${t.id} on: ${e.message}` }))
  }

  // An agent just came back on: with Auto-start, the tasks that waited for it start now, each in a new conversation.
  startWaiting(a) {
    if (!this.space.autofix) return
    for (const t of this.tickets.open()) if (t.status === 'new' && !t.messages?.length && t.owner === a.name) this.autoDispatch(t)
  }

  // An owner for a task. An agent giving a task away (triage, `clique task add --owner`) can only give it to a teammate
  // who's on: one that's off never picks it up, and the task just sits there. You can, and the task waits for it.
  taskOwner(name, by, t) {
    const owner = this.agentName(name)
    this.notSystemAgent(owner)
    if (by === 'you' || this.isOn(owner)) return owner
    throw new Error(`@${owner} is turned off, so it can't take ${t ? `#${t.id}` : 'this task'}. Give it to a teammate who's on (clique who), or leave out --owner for the user to decide`)
  }

  // Is this agent switched on? One here, or name@computer as its computer reports it.
  isOn(name) {
    const a = this.agents.get(name)
    if (a) return !a.off
    return Boolean((this.directory?.() ?? []).find((x) => x.name === name)?.on)
  }

  // ---- what a task took: who was on it and when (core/tasktime.js) ---------------------------------------

  // The task an agent's turn is for (one that lives on this computer), as { id, kind }: the task a message it answers
  // was sent for (its own task, or a teammate's who is on one and asked it for something or handed it a part), else
  // the task its conversation is about while that one is under way. kind: 'triage' for the triage agent sorting it
  // out, else 'work'. null: the turn is for no task.
  taskFor(a, msgs = []) {
    const m = msgs.find((x) => x.ticket !== undefined) ?? msgs.find((x) => x.forTask !== undefined)
    const id = m ? (m.ticket ?? m.forTask) : this.convos[a.name]?.ticket
    const t = typeof id === 'number' ? this.tickets.all.find((x) => x.id === id) : null
    if (!t || t.status === 'done' || (!m && !['new', 'fixing'].includes(t.status))) return null
    return { id: t.id, kind: m?.triage ? 'triage' : 'work' }
  }

  startTaskTurn(a, msgs) {
    a.taskNow = this.taskFor(a, msgs)
    if (a.system || a.taskNow?.kind !== 'work') return
    const t = this.tickets.get(a.taskNow.id)
    if (t.status !== 'new') return
    t.fixer = this.baseOf(a.name)
    this.tickets.move(t.id, 'fixing', t.fixer, 'started on it')
  }

  // An agent was working (or waiting on you) from `from` to `to`: if its turn is for a task, that's the task's time.
  clockTask(a, status, from, to) {
    if (status !== 'working' && status !== 'waiting') return
    const on = a.taskNow === undefined ? this.taskFor(a) : a.taskNow // (unset: a turn from before a restart)
    const t = on && this.tickets.all.find((x) => x.id === on.id)
    if (!t || !addSpan(t, a.name, status === 'waiting' ? 'you' : on.kind, from, to)) return
    this.checkTaskBudget(t)
    if (a.cloneOf) (t.time.of ??= {})[a.name] = a.cloneOf // a clone's row goes by its original's name
    this.saveTicketsSoon()
  }

  // One step of a turn that's for a task (a tool call, with the thinking that led to it): how long it took, the files
  // it changed, and whether it was a check (a test run, a build).
  clockStep(a, e) {
    const now = Date.now()
    // (a step that ends a wait on you: the wait was the time, and that's counted as waiting on you)
    const ms = a.status === 'waiting' ? 0 : now - (a.stepAt ?? a.turnBegan ?? now)
    a.stepAt = now
    const t = a.taskNow?.kind === 'work' && this.tickets.all.find((x) => x.id === a.taskNow.id)
    if (!t || SUB_TOOLS.has(e.tool_name)) return // (a helper is a step of its own, when it stops: see subStop)
    const text = describe(e)
    addStep(t, a.name, text, ms)
    const cwd = expand(a.cwd)
    for (const file of editedFiles(e, cwd).values()) addFile(t, inFolder(file, cwd))
    if (isCheck(e)) {
      const command = e.tool_input.command ?? e.tool_input.cmd
      addCheck(t, a.name, `${e.tool_name} · ${Array.isArray(command) ? command.join(' ') : command}`, ms, e)
    }
    // where the step ran: a worktree it moved into is the task's too, and the commit a shell command left it on is
    // written down in case the worktree is gone by the end of the turn (core/changes.js)
    this.watchTree(a, e.cwd)
    if (SHELL_TOOLS.test(String(e.tool_name ?? '')) && typeof e.cwd === 'string' && path.isAbsolute(e.cwd)) this.changes.tip(t.id, e.cwd).catch(() => {})
    this.saveTicketsSoon()
  }

  // Quitting, or this workspace going away: the turns still going are written down as far as they got, and the board
  // is saved if anything waits to be.
  saveTaskTime() {
    for (const a of this.agents.values()) this.clockTask(a, a.status, a.since, Date.now())
    if (!this.ticketsTimer) return
    clearTimeout(this.ticketsTimer)
    this.ticketsTimer = null
    this.tickets.save()
  }

  // The board is written a moment later: these come many a second while an agent works.
  saveTicketsSoon() {
    clearTimeout(this.ticketsTimer)
    this.ticketsTimer = setTimeout(() => {
      this.ticketsTimer = null
      this.tickets.save()
    }, 5000)
    this.ticketsTimer.unref?.()
  }

  // ---- stalled tasks: in progress, and nobody on them --------------------------------------------------
  // A task can sit In progress while its agent does nothing: its turn ended on "I'll take the screenshots once it
  // settles", or the conversation moved on, and nothing calls it back. Once the agent on it has been idle a while with
  // nothing lined up, nothing it's waiting on and no word on the task, CLIque reminds it once: carry on, or say what's in
  // the way. If it stops again without finishing, its last reply asked you something, or no conversation is on the task
  // any more, it's yours to look at: one line in the chat and a notification.

  checkStalls(now = Date.now()) {
    const sys = this.systemAgent()
    if (sys?.inbox.length && (sys.resumeAsk || (sys.status === 'starting' && now - sys.since > SYSTEM_AGENT_START_MAX))) this.systemAgentHandOver(sys)
    const after = Number(this.config.stallMinutes ?? STALL_MINUTES) * 60000
    if (!(after > 0)) return
    for (const t of this.tickets.open()) {
      if (t.status !== 'fixing' || !t.fixer || t.fixer.includes('@')) continue // a task an agent elsewhere works on: its computer can't tell this one
      const base = this.agents.get(t.fixer)
      if (!base || base.off || base.moving) continue
      const family = [base, ...this.clonesOf(base)]
      if (family.some((x) => x.inbox.some((m) => m.ticket === t.id))) continue // lined up, not started yet
      const word = lastWord(t)
      let s = this.stalls.get(t.id) ?? (t.stalled ? { at: t.stalled, told: true } : null) // you were told before a restart
      if (s && word >= s.at) {
        // a note, a status change: someone's on it again, so the next stall starts from scratch
        this.stalls.delete(t.id)
        delete t.stalled
        s = null
      }
      if (s?.told) continue
      const w = family.find((x) => this.convos[x.name]?.ticket === t.id)
      if (!w) {
        if (family.some((x) => x.status !== 'idle' && x.status !== 'resting') || now - Math.max(word, base.since) < after) continue
        this.tellStalled(t, base, `isn't on #${t.id} any more, but it's still in progress. Start it again or move it`)
        continue
      }
      if ((w.status === 'idle' ? !this.runner.running(w.name) : w.status !== 'resting') || w.retrying || w.freshPending || w.relaunch || this.owed(w)) continue
      if (w.halted) continue // you stopped it: it isn't reminded to carry on
      const idle = now - Math.max(w.since, word)
      if (idle < after * (w.background ? 3 : 1)) continue
      const mins = Math.round(idle / 60000)
      const last = this.feed.findLast((e) => e.kind === 'reply' && e.from === w.name)
      if (s) {
        if (w.since >= s.at) this.tellStalled(t, w, `stopped on #${t.id} again without finishing it. Have a look`)
      } else if (last && last.ts >= word && /\?\s*$/.test(last.text)) this.tellStalled(t, w, `asked you something about #${t.id} ${mins} min ago and is waiting for your answer`)
      else this.remind(t, w, mins)
    }
  }

  remind(t, w, mins) {
    this.stalls.set(t.id, { at: Date.now() })
    this.post({ kind: 'event', from: w.name, text: `stopped on #${t.id} ${mins} min ago without finishing it, so CLIque reminded it` })
    const handed = this.feed.findLast((e) => e.kind === 'msg' && e.ticket === t.id) // its reply threads to the task
    const text = `[clique] Task #${t.id} "${defused(t.title)}" is still in progress, and your turn ended ${mins} min ago without finishing it. If it's done, run: ${doneLine(t.id, t.kind === 'bug')}. If something is in the way (an answer, a decision, access), say what with clique task note ${t.id} "…" and stop. Otherwise carry on with it now.`
    this.queue(w, cliquePrompt(w, text, handed?.id))
    this.pump(w)
  }

  tellStalled(t, a, text) {
    this.stalls.set(t.id, { at: Date.now(), told: true })
    t.stalled = Date.now()
    this.tickets.save()
    this.post({ kind: 'event', from: a.name, text, alert: true })
    this.emit('notice', { title: `#${t.id} has stalled`, body: `@${a.name} ${text}`, focus: `task:${t.id}` })
  }

  // A name for an owner: an agent here, or (bare or name@computer) one on a linked computer.
  agentName(name) {
    if (!name) return null
    name = this.baseOf(String(name).trim().replace(/^@/, '').toLowerCase()) // a task belongs to the agent, not one of its clones
    if (this.agents.has(name)) return name
    const there = (this.directory?.() ?? []).map((a) => a.name)
    if (there.includes(name)) return name
    const found = this.elsewhere?.(name)
    if (found) return found
    throw new Error(`no agent named "${name}" (try: clique who)`)
  }

  // One line in the feed for what happened to a task (`type` is its kind: bug, feature, task). A task filed for
  // someone says who, so it shows in your conversation with them too.
  postTask(t, from, act, text) {
    this.post({ kind: 'task', type: t.kind, from, ticket: t.id, title: t.title, act, ...(text && { text }), ...(act === 'filed' && t.owner && { owner: t.owner }) })
  }

  // `clique task ...` (or `clique bug ...`) from an agent or your terminal. args are the words after it.
  taskCommand(from, args) {
    let [op = 'help', ...rest] = args
    op = { fixed: 'done', report: 'add' }[op] ?? op // the names from when it was the Bugs board
    const flags = {}
    const words = []
    for (let i = 0; i < rest.length; i++) {
      const m = rest[i].match(/^--(owner|severity|priority|kind|title|short|summary|details|checked|unchecked|not-checked)(?:=(.*))?$/)
      if (m) flags[{ severity: 'priority', 'not-checked': 'unchecked' }[m[1]] ?? m[1]] = m[2] ?? rest[++i]
      else words.push(rest[i])
    }
    if (flags.priority !== undefined && !priorityOf(flags.priority)) throw new Error('--priority is one of: urgent, high, medium, low')
    if (flags.kind !== undefined && !KINDS.includes(flags.kind)) throw new Error(`--kind is one of: ${KINDS.join(', ')}`)
    // 12 is a task here; 12@laptop one that lives on another computer (12@<this computer> is here too)
    const split = (r) => {
      const [id, host] = String(r ?? '').replace(/^#/, '').split('@')
      return { id, host: host && host !== this.self ? host : null }
    }
    const withId = ['show', 'done', 'note', 'triage', 'dup', 'decline'].includes(op)
    const { id: ref, host } = withId ? split(words[0]) : { id: '', host: null }
    const original = op === 'dup' ? split(words[1]) : null
    if (original && !original.id) throw new Error('usage: clique task dup <n> <original>')
    if (original && original.host !== host) throw new Error('both tasks must be on the same computer')
    if (host) {
      // the same command on the computer the task lives on, with the numbers as it knows them
      if (!this.relayTask) throw new Error(`#${words[0]} is on another computer, and CLIque Link isn't on`)
      const there = rest.map((w) => (w === words[0] ? ref : original && w === words[1] ? original.id : w))
      return this.relayTask(host, from, [op, ...there])
    }
    if (original) words[1] = original.id
    const by = this.baseOf(from) // the board remembers the agent; the feed shows which clone of it did it
    const t = withId ? this.tickets.get(ref) : null
    const text = words.slice(1).join(' ')
    switch (op) {
      case 'list': {
        const open = this.tickets.open()
        return open.length ? open.map(ticketLine).join('\n') + '\n' : '(no open tasks)\n'
      }
      case 'show':
        return ticketText(t)
      case 'add': {
        const owner = flags.owner ? this.taskOwner(flags.owner, by) : null
        const n = this.tickets.add({ title: words[0], short: flags.short, summary: flags.summary, body: flags.details ?? words.slice(1).join(' '), by, owner, severity: priorityOf(flags.priority), kind: flags.kind ?? 'task' })
        const origin = this.taskOrigin(this.agents.get(from)?.current)
        if (origin) {
          n.origin = origin
          this.tickets.save()
        }
        if (this.inScheduledRun(from)) (n.scheduled = true), this.tickets.save() // (see inScheduledRun)
        this.postTask(n, from, 'filed')
        return `added #${n.id}\n`
      }
      case 'triage': {
        const owner = flags.owner ? this.taskOwner(flags.owner, by, t) : undefined
        this.tickets.edit(t.id, { owner, severity: flags.priority, kind: flags.kind, title: flags.title, short: flags.short, summary: flags.summary, body: flags.details, triaged: true }, by)
        this.postTask(t, from, 'triaged', t.owner)
        if (this.space.autofix && t.status === 'new' && t.owner) this.autoDispatch(t)
        return `#${t.id}: ${t.kind}, ${t.owner ? `for @${t.owner}` : 'unassigned'}${this.space.autofix && t.owner ? ', sent to them' : ''}\n`
      }
      case 'done': {
        if (!text) throw new Error(`usage: ${doneLine(ref, t?.kind === 'bug')}`)
        if (t.status === 'done') throw new Error(`#${t.id} is already closed${t.dupOf ? ` (same as #${t.dupOf})` : ''}`)
        const bug = t.kind === 'bug'
        const checked = String(flags.checked ?? '').trim()
        const unchecked = String(flags.unchecked ?? '').trim()
        // the user reads it on the review: plain words, a few sentences (an agent's own terminal is no reader of it)
        if (this.agents.has(from)) this.plainWords(t.id, { text, checked, unchecked })
        Object.assign(t, { fix: text, fixer: by })
        // how it was checked, and what wasn't, in its own words (the review shows them beside the checks CLIque saw run)
        if (checked) t.checked = checked.slice(0, 2000)
        else delete t.checked
        if (unchecked) t.unchecked = unchecked.slice(0, 2000)
        else delete t.unchecked
        // what it showed (pictures, recordings, pages), from the task, its messages and the agent's replies
        const shown = this.shownFor(t)
        if (shown.length) t.shown = shown
        else delete t.shown
        this.tickets.move(t.id, 'check', by, `${bug ? 'fixed' : 'did'} it: ${text}`)
        this.foundByGit(t, from).catch(() => {})
        this.postTask(t, from, 'fixed', text)
        this.emit('notice', { title: `@${by} ${bug ? 'fixed' : 'finished'} #${t.id}`, body: `${t.title}. Review it`, focus: `task:${t.id}` })
        return `#${t.id} is waiting for the user to review it\n`
      }
      case 'note':
        this.tickets.note(t.id, by, text)
        this.postTask(t, from, 'note', text)
        this.claimTask(from, t)
        return `noted on #${t.id}\n`
      case 'decline':
        if (!text) throw new Error(`usage: clique task decline ${ref} "why it isn't yours"`)
        return this.decline(t, by, text)
      case 'dup': {
        const original = this.tickets.dup(t.id, words[1], by)
        this.postTask(t, from, 'dup', `#${original.id}`)
        return `#${t.id} is #${original.id} (seen ${original.seen}x now)\n`
      }
      default:
        return TASK_HELP
    }
  }

  // A done report is for the user: what's different for them, how it was tried, what wasn't, in a few plain sentences.
  // One full of paths, function names or command lines (the review lists the files and the checks CLIque saw run) is
  // turned away with what to take out, so the agent writes it again.
  plainWords(id, parts) {
    // The checks may name the command or file that was tried.
    const what = jargonIn(parts.text)
    const long = Object.values(parts).some((p) => p.length > REPORT_MAX)
    if (!what && !long) return
    throw new Error(`not saved: the user reads this on #${id}'s review, so write it for them in plain words${what ? `, without ${what}` : ''}${long ? `, a few sentences each (under ${REPORT_MAX} characters)` : ''}. Say what's different for them now, what you tried and saw (--checked), and what you didn't check (--unchecked). The review already lists the files you changed and the checks CLIque saw run.`)
  }

  // An owner or fixer handed a task in an ordinary message can link their turn by noting it. Other
  // teammates can leave notes without assigning their conversation, time and changes to someone else's task.
  claimTask(from, t) {
    const a = this.agents.get(from)
    if (!a || a.system || t.status === 'done' || t.status === 'check' || a.taskNow?.kind === 'work') return
    const by = this.baseOf(from)
    const unassigned = t.status === 'new' && !t.owner && !t.fixer
    if (!unassigned && by !== t.owner && by !== t.fixer) return
    a.taskNow = { kind: 'work', id: t.id }
    this.convoOf(a).ticket = t.id
    this.saveConvos()
    if (t.status === 'new') {
      t.fixer = by
      this.tickets.move(t.id, 'fixing', by, 'started on it')
    }
    this.watchTree(a)
  }

  // What a task showed, for its review: the files attached to it, to the messages linked to it and to the replies to
  // those, and what its agent attached while it was on it (Hub.attach). Kept on CLIque's side
  // (attachments only), newest last, a dozen at most. -> [{ path, kind, name, w?, h?, size?, dur? }]
  shownFor(t) {
    const linked = new Set(t.messages ?? [])
    const out = new Map()
    const add = (f) => {
      if (typeof f?.path === 'string' && f.path.startsWith(ATTACHMENTS + path.sep) && !out.has(f.path)) out.set(f.path, f)
    }
    const own = (p) => ({ path: p, kind: kindOf(p), name: shownName(path.basename(p)) })
    for (const p of t.images ?? []) add(own(p))
    for (const e of this.feed) {
      if (!e.images?.length && !e.files?.length) continue
      const theirs = e.ticket === t.id || e.forTask === t.id || linked.has(e.id) || (e.re && linked.has(e.re))
      if (!theirs) continue
      for (const p of e.images ?? []) add(own(p))
      for (const f of e.files ?? []) add({ ...f })
    }
    return [...out.values()].slice(-12)
  }

  // When no changes were recorded, use recent edits in the trees the task worked in. A real edit or
  // a send-back while git is running takes precedence over this estimate.
  async foundByGit(t, from) {
    const a = this.agents.get(from)
    const moves = t.moves
    const recorded = () => Object.keys(t.time?.files ?? {}).length || Object.keys(t.time?.lines ?? {}).length || Object.keys(this.changes.index(t.id).files).length
    if (!a?.cwd || recorded()) return
    const cwd = expand(a.cwd)
    const trees = await this.changes.reviewTrees(t.id, cwd)
    const results = await Promise.all(trees.map((dir) => this.changes.changed(dir, t.created)))
    const files = results.flatMap((got) => got?.files ?? [])
    if (!files.length || t.moves !== moves || recorded()) return
    let real = cwd // git uses the real path, e.g. /private/var for /var on a Mac
    try {
      real = fs.realpathSync(cwd)
    } catch {}
    for (const file of files) addFile(t, inFolder(file, real))
    t.time.fromGit = true
    this.tickets.save()
    this.changed()
  }

  // `clique task decline <n> "why"`: its owner can't or shouldn't do it. A task never sits with an owner that said no: it
  // goes straight to the next agent whose area it matches (never back to one that declined it), and on to it in a new
  // conversation if it was under way or Auto-start is on. With no one left, it goes back to To do, unassigned, and
  // you hear about it.
  decline(t, by, why) {
    if (t.status === 'done' || t.status === 'check') throw new Error(`#${t.id} is ${t.status === 'done' ? 'closed' : 'waiting for review'} already`)
    if (by !== t.owner && by !== t.fixer) throw new Error(`#${t.id} is ${t.owner ? `@${t.owner}'s` : 'nobody\'s yet'}: only its owner can decline it`)
    t.declined = [...new Set([...(t.declined ?? []), by])]
    this.tickets.note(t.id, by, `declined: ${why}`)
    const next = ownerFor(`${t.title} ${t.body}`, this.teammates().filter((a) => !t.declined.includes(this.baseOf(a.name))))
    const started = t.status === 'fixing'
    if (started) this.tickets.move(t.id, 'new', 'clique', `back to To do: @${by} declined it`)
    this.tickets.edit(t.id, { owner: next?.name ?? '' }, 'clique')
    this.ruling('decline', by, next?.name ?? null, { ticket: t.id, title: t.title, text: why })
    if (!next) {
      this.emit('notice', { title: `#${t.id} needs an owner`, body: `@${by} declined it: ${why}`, focus: `task:${t.id}` })
      return `#${t.id} is back on To do, for the user to give to someone\n`
    }
    if (started || this.space.autofix) this.autoDispatch(t)
    return `#${t.id} went to @${next.name}${started || this.space.autofix ? ', who starts on it now' : ''}\n`
  }

  // What the Tasks board can do. op: file, edit, note, dispatch, accept, sendBack, move, dup, remove, changes.
  // (works / broken are the names from when it was the Bugs board.)
  async ticket(op, id, arg) {
    op = { works: 'accept', broken: 'sendBack' }[op] ?? op
    if (op === 'file') return this.fileTask(arg)
    const t = this.tickets.get(id)
    if (t.repoRef?.number && !t.repoRef.closed && (['accept', 'sendBack', 'reviewFeedback', 'dispatch', 'dup'].includes(op) || op === 'move' && arg !== 'check')) {
      throw new Error('Open the pull request to send feedback or merge. Its status follows the repository.')
    }
    switch (op) {
      case 'extendBudget': {
        if (!t.policy) throw new Error('This task has no budget.')
        const p = t.policy
        if (arg === 'remove') {
          delete p.tokens
          delete p.minutes
          delete p.agents
        } else {
          if (p.tokens) p.tokens += Math.max(p.tokens, t.spent?.tokens ?? 0)
          if (p.minutes) p.minutes += Math.max(p.minutes, Math.ceil((t.time?.spans ?? []).reduce((n,x) => x.k === 'work' ? n+x.ms : n,0)/60000))
        }
        delete t.budgetHold
        if (!Object.keys(p).length) delete t.policy
        this.tickets.note(t.id,'you',arg === 'remove' ? 'Removed task limits' : 'Extended the task budget · ' + policyText(p))
        for (const m of this.feed.filter((m) => m.budgetPause === t.id)) {
          const a = this.agents.get(m.to)
          if (!a || a.off || t.status === 'done') continue
          this.amend(m, {budgetPause:null, queued:true})
          this.enqueue(a,m)
        }
        return
      }
      case 'reviewPull': {
        this.pulls ??= new Pulls(this)
        const { picture, ...result } = await readReviewPull(this.pulls, t, arg.url, this.space.folder && expand(this.space.folder), this.space.agents.filter((a) => !a.system && a.cwd).map((a) => expand(a.cwd)))
        this.reviewPictures ??= new Map()
        this.reviewPictures.set(t.id + ':' + result.url, picture)
        if (this.reviewPictures.size > 40) this.reviewPictures.delete(this.reviewPictures.keys().next().value)
        return result
      }
      case 'reviewPicture':
        return this.reviewPictures?.get(t.id + ':' + arg.url)?.(Number(arg.index), arg.thumbnail, arg.id)
      case 'edit':
        if (arg.owner) arg = { ...arg, owner: this.agentName(arg.owner) }
        if (arg.images) arg = { ...arg, images: arg.images.map((p) => movedPath(p)).filter((p) => typeof p === 'string' && p.startsWith(ATTACHMENTS + path.sep)) }
        return void this.tickets.edit(t.id, arg, 'you')
      case 'note':
        this.tickets.note(t.id, 'you', arg)
        return void this.postTask(t, 'you', 'note', arg)
      case 'assist':
        return this.reviewWork(t, arg.to, arg.note, relayed('task', ticketText(t)), false, true)
      case 'dispatch':
        return this.dispatch(t.id, arg)
      case 'accept':
        this.tickets.move(t.id, 'done', 'you', t.kind === 'bug' ? 'checked it: works' : 'accepted it')
        return void this.postTask(t, 'you', 'done')
      case 'reviewFeedback':
        if (t.status !== 'check') throw new Error('This task is no longer in review.')
        return this.reviewWork(t, t.fixer || t.owner, arg, relayed('task', ticketText(t)), false)
      case 'sendBack':
        if (arg?.trim()) this.tickets.note(t.id, 'you', `${t.kind === 'bug' ? 'still broken' : 'sent back'}: ${arg.trim()}`)
        if (t.fixer) return this.dispatch(t.id, { to: t.fixer, note: arg?.trim() })
        this.tickets.move(t.id, 'new', 'you', 'reopened it')
        return void this.postTask(t, 'you', 'reopened')
      case 'move':
        if (arg === t.status) return
        if (arg === 'fixing') return this.dispatch(t.id)
        if (arg === 'done') return this.ticket('accept', id)
        this.tickets.move(t.id, arg, 'you', arg === 'check' ? 'marked it done' : 'moved it back to To do')
        return void this.postTask(t, 'you', arg === 'check' ? 'fixed' : 'reopened')
      case 'dup':
        return void this.postTask(t, 'you', 'dup', `#${this.tickets.dup(t.id, arg, 'you').id}`)
      case 'remove':
        this.changes.drop(t.id)
        return void this.tickets.remove(t.id)
      case 'changes': // what it changed, line by line, for its review (core/changes.js)
        await this.keeping // (a turn that just ended is still being written down)
        if (t.status === 'fixing') await this.findChanges(t) // still under way: as far as it is right now
        return { files: this.changes.diff(t.id), more: this.changes.more(t.id) }
    }
    throw new Error(`unknown task action "${op}"`)
  }

  // A bulk action from the board, on many tasks at once (`ids` as this computer numbers them): one write to the board
  // and one line in the chat for all of them ("closed 23 tasks"), not one each. A task it doesn't apply to (closing one
  // that's closed already) is left as it is. op: start, close, move (arg: new, check or done), owner (arg: a name, ''
  // for nobody), priority (arg: urgent, high, medium, low), remove, and clear: every task in Done goes, picked or not.
  async bulk(op, ids, arg) {
    if (op === 'move' && arg === 'done') op = 'close'
    if (op === 'move' && arg === 'fixing') op = 'start'
    if (op === 'move' && arg !== 'new' && arg !== 'check') throw new Error('move them to new, check or done')
    const picked = [].concat(ids ?? []).map((id) => this.tickets.all.find((t) => t.id === Number(String(id).replace(/^#/, '')))).filter(Boolean)
      .filter((t) => !['start', 'close', 'move'].includes(op) || !t.repoRef?.number || t.repoRef.closed)
    const open = picked.filter((t) => t.status !== 'done')
    const plural = (n, what = 'task') => `${n} ${what}${n === 1 ? '' : 's'}`
    const changed = []
    let said = ''
    let out = ''
    await this.tickets.batch(async () => {
      switch (op) {
        case 'start':
          // each in a new conversation of its own, as Start does it: only the line in the chat is shared
          for (const t of picked.filter((x) => x.status === 'new' && x.owner)) {
            try {
              await this.dispatch(t.id, { quiet: true })
              changed.push(t)
            } catch (e) {
              out += `#${t.id}: ${e.message}\n`
            }
          }
          said = `started ${plural(changed.length)}, each in a new conversation`
          break
        case 'close':
          changed.push(...open)
          for (const t of open) this.tickets.move(t.id, 'done', 'you', t.status !== 'check' ? 'closed it' : t.kind === 'bug' ? 'checked it: works' : 'accepted it')
          said = `closed ${plural(changed.length)}`
          break
        case 'move':
          changed.push(...(arg === 'new' ? picked.filter((t) => t.status !== 'new') : open.filter((t) => t.status !== 'check')))
          for (const t of changed) this.tickets.move(t.id, arg, 'you', arg === 'check' ? 'marked it done' : 'moved it back to To do')
          said = `moved ${plural(changed.length)} to ${arg === 'check' ? 'Review' : 'To do'}`
          break
        case 'owner': {
          const owner = arg ? this.agentName(arg) : ''
          changed.push(...open.filter((t) => (t.owner ?? '') !== owner))
          for (const t of changed) this.tickets.edit(t.id, { owner }, 'you')
          said = owner ? `gave ${plural(changed.length)} to @${owner}` : `unassigned ${plural(changed.length)}`
          break
        }
        case 'priority': {
          const severity = priorityOf(arg)
          if (!severity) throw new Error('priority is one of: urgent, high, medium, low')
          changed.push(...open.filter((t) => t.severity !== severity))
          for (const t of changed) this.tickets.edit(t.id, { severity }, 'you')
          said = `made ${plural(changed.length)} ${PRIORITY_NAME[severity]} priority`
          break
        }
        case 'remove':
          changed.push(...picked)
          for (const t of picked) (this.changes.drop(t.id), this.tickets.remove(t.id))
          said = `deleted ${plural(changed.length)}`
          break
        case 'clear':
          changed.push(...this.tickets.all.filter((t) => t.status === 'done'))
          for (const t of changed) (this.changes.drop(t.id), this.tickets.remove(t.id))
          said = `cleared ${plural(changed.length, 'done task')}`
          break
        default:
          throw new Error(`unknown bulk action "${op}"`)
      }
    })
    if (!changed.length) return out || 'nothing to change\n'
    this.post({ kind: 'task', type: 'task', act: 'bulk', from: 'you', text: said, count: changed.length })
    return `${said}\n${out}`
  }

  // Q hands work on, so a task can't be his.
  notSystemAgent(name) {
    const who = this.agents.get(name) ?? (this.directory?.() ?? []).find((a) => a.name === name)
    if (who?.system) throw new Error(`${name} hands work on rather than doing it, so it can't take a task. Give it to a teammate`)
  }

  setTaskSettings({ triage, autofix }) {
    if (triage) this.notSystemAgent(triage)
    if (triage !== undefined) this.space.triage = triage || undefined
    if (autofix !== undefined) this.space.autofix = Boolean(autofix) || undefined
    this.saveConfig()
  }

  note(from, text) {
    text = String(text ?? '').trim()
    if (!text) throw new Error('nothing to note')
    // every agent reads every note once per conversation (boardNew): one decision, interface or gotcha each
    if (this.savers.boardNew && this.agents.has(from) && text.length > NOTE_MAX) throw new Error(`not shared: a note is one decision, interface or gotcha, and this one is ${text.length.toLocaleString('en-US')} characters (keep it under ${NOTE_MAX}). Put the details in a file in the repo, and note where it is.`)
    const when = new Date().toISOString().slice(0, 16).replace('T', ' ')
    const file = this.at('board.md')
    fs.appendFileSync(file, `- **${from}** (${when}): ${text.replace(/\s*\n\s*/g, ' ')}\n`)
    // the last BOARD_KEEP notes are what `clique board` shows: past BOARD_MAX, only they're kept (core/keep.js)
    try {
      if (fs.statSync(file).size > BOARD_MAX) replaceFile(file, keepLines(fs.readFileSync(file, 'utf8')))
    } catch {} // the note is in: it's kept whole next time
    const channel = this.channelFor(from)
    this.post({ kind: 'note', from, text, ...(channel && { channel }) })
    return 'shared with the clique\n'
  }

  // `clique board`: the shared notes. Words search them, --all shows every one. Otherwise, with boardNew on, an agent sees
  // only the notes added since its conversation last looked (its first look: the last BOARD_FIRST), and how many older
  // ones there are; off, the last BOARD_KEEP as before. You, in a terminal, always see them all. Where each conversation
  // has read up to is kept either way, so the ledger can say what showing only the new ones leaves out.
  board(from = 'you', words = []) {
    let text = ''
    try {
      text = fs.readFileSync(this.at('board.md'), 'utf8')
    } catch {}
    const notes = text.split('\n').filter(Boolean).slice(-BOARD_KEEP)
    if (!notes.length) return '(no shared notes yet)\n'
    const full = `${notes.join('\n')}\n`
    words = words.map((w) => String(w).trim()).filter(Boolean)
    const a = this.agents.get(from)
    if (!a || words.includes('--all')) return full
    if (words.length) {
      const want = words.map((w) => w.toLowerCase())
      const hits = notes.filter((n) => want.every((w) => n.toLowerCase().includes(w)))
      if (!hits.length) return `(no note mentions ${words.map((w) => `"${w}"`).join(' and ')})\n`
      const shown = hits.slice(-BOARD_FIRST)
      return `${shown.join('\n')}\n(${shown.length < hits.length ? `the last ${shown.length} of ${hits.length} notes` : hits.length === 1 ? '1 note' : `${hits.length} notes`} mentioning ${words.join(' ')})\n`
    }
    const c = this.convoOf(a)
    const at = c.boardSeen ? notes.findLastIndex((n) => briefHash(n) === c.boardSeen) : -1
    const fresh = at >= 0 ? notes.slice(at + 1) : notes.slice(-BOARD_FIRST)
    const older = notes.length - fresh.length
    const more = older ? `${older} older: clique board --all, or clique board <words> to search` : ''
    const short = at < 0 ? `${fresh.join('\n')}\n${more ? `(the last ${fresh.length} notes; ${more})\n` : ''}`
      : fresh.length ? `${fresh.join('\n')}\n(${fresh.length} new since you last looked${more ? `; ${more}` : ''})\n`
      : `(nothing new on the board since you last looked${more ? `; ${more}` : ''})\n`
    c.boardSeen = briefHash(notes.at(-1))
    this.saveConvos()
    const on = this.savers.boardNew
    this.ledger.add('boardNew', on, { n: 1, tokens: Math.max(0, Math.ceil(full.length / 4) - Math.ceil(short.length / 4)) })
    return on ? short : full
  }

  // `clique busy`: what each teammate is on right now, one line each, so an agent can tell whether someone is already
  // building what it's about to build: its message or task, the files it's editing, what it has leased.
  busy(from = 'you') {
    this.ledger.add('busyCheck', this.savers.busyCheck, { n: 1 })
    const editing = new Map()
    for (const [file, l] of this.leases) if (l.ws === this.ws) editing.set(l.name, [...(editing.get(l.name) ?? []), path.basename(file)])
    const rows = this.ordered().filter((a) => a.name !== from && !a.off).map((a) => {
      const files = editing.get(a.name) ?? []
      const holds = this.holdsOf(a.name)
      const extra = [files.length && `editing ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`, holds.length && `has ${holds.join(', ')}`, a.cloneOf && `a clone of ${a.cloneOf}`].filter(Boolean)
      return `${a.name.padEnd(16)} ${this.onNow(a)}${extra.length ? ` · ${extra.join(' · ')}` : ''}`
    })
    for (const a of this.directory?.() ?? []) if (a.on) rows.push(`${a.name.padEnd(16)} ${a.status === 'idle' || a.status === 'resting' ? 'free' : a.status}${a.ticket ? ` · on #${a.ticket}` : ''}`)
    return rows.length ? `${rows.join('\n')}\n` : '(nobody else in the clique right now)\n'
  }

  // What an agent is on, in a few words: its task, or the message it's answering.
  onNow(a) {
    if (a.status === 'starting') return 'starting up'
    if (a.status !== 'working' && a.status !== 'waiting') return a.inbox.length ? `free, ${a.inbox.length} queued` : 'free'
    const t = this.convos[a.name]?.ticket
    const task = typeof t === 'number' && this.tickets.all.find((x) => x.id === t)
    const msg = !task && a.current && this.feed.findLast((e) => e.id === a.current)
    const what = task ? `#${task.id} "${gist(task.title, 70)}"` : msg ? `"${gist(msg.text, 70)}"` : 'something you typed in its terminal'
    return `${a.status === 'waiting' ? 'waiting for the user, on' : 'working on'} ${what}`
  }

  // Who `clique ask` of `a`'s is holding on for right now. [{ name, since, id, text }]
  waitingOn(a) {
    return [...this.calls.values()].filter((c) => c.from === a.name && c.hold).map((c) => ({ name: this.ownerOf(c), since: c.at, id: c.msg?.id ?? null, text: gist(c.text) }))
  }

  // Who's owed an answer by `a`, and whether they're waiting on it right now. [{ name, since, id, waiting }]
  owes(a) {
    return [...this.calls.values()].filter((c) => this.ownerOf(c) === a.name).map((c) => ({ name: c.from, since: c.at, id: c.msg?.id ?? null, waiting: Boolean(c.hold) }))
  }

  who() {
    if (!this.agents.size) return '(no agents)\n'
    const rows = this.ordered().map((a) => {
      const queue = a.inbox.length ? `, ${a.inbox.length} queued` : ''
      const waits = this.blockedOn(a.name)
      const holds = this.holdsOf(a.name)
      const status = (waits.length ? `waiting on ${waits.map((n) => `@${n}`).join(' ')}` : a.status === 'resting' ? 'idle' : a.status) + queue + (holds.length ? `, has ${holds.join(', ')}` : '')
      if (a.off) return `${a.name.padEnd(16)} off`
      if (a.cloneOf) return `${a.name.padEnd(16)} ${status.padEnd(20)} ${''.padEnd(22)} a clone of ${a.cloneOf}, on a task of its own`
      const brain = [this.providerOf(a)?.label, a.model, a.effort].filter(Boolean).join(' ')
      const clones = this.maxClones(a) ? ` (clones itself when busy, up to ${this.maxClones(a)})` : ''
      return `${a.name.padEnd(16)} ${status.padEnd(20)} ${brain.padEnd(22)} ${a.area ?? ''}${clones}`
    })
    // teammates on your other computers (CLIque Link), addressed as name@computer
    for (const a of this.directory?.() ?? []) rows.push(`${a.name.padEnd(16)} ${(a.on ? a.status : 'off').padEnd(20)} ${''.padEnd(22)} ${a.area ?? ''}`)
    return rows.join('\n') + '\n'
  }

  // ---- feed + snapshots --------------------------------------------------

  post(entry) {
    const parent = entry.re ? this.feed.findLast((x) => x.id === entry.re) : undefined
    // What follows from a message is in its channel: an agent's reply to it, its question about it, a hand-off it led to.
    if (!('channel' in entry) && parent?.channel) entry = { ...entry, channel: parent.channel }
    // A note, or CLIque stepping in, in the middle of a turn on something threaded: that thread's too.
    if ((entry.kind === 'note' || entry.kind === 'rule') && !entry.thread && !entry.re) {
      const a = this.agents.get(entry.from)
      const on = a?.status === 'working' && a.current ? this.feed.findLast((x) => x.id === a.current) : null
      if (on) entry = { ...entry, thread: on.thread ?? on.id, ...(!('channel' in entry) && on.channel && { channel: on.channel }) }
    }
    const e = { id: randomUUID().slice(0, 8), ts: Date.now(), ...entry, ...threadFields(entry, parent) }
    // what an agent sends on is part of the round it's working in: the request of yours that led to it (see checkIn)
    if (e.kind === 'msg' && e.round === undefined && this.agents.get(e.from)?.round) e.round = this.agents.get(e.from).round
    // ...and of the task it's working on: a teammate it asks or hands a part to is on that task too, for as long as
    // it answers (see taskFor), so the task's review shows everyone who was on it and how long
    // (an answer is for the task of the one who asked, whatever its answerer is on: respond says which)
    // A direct hand-off can name the task without the sender ever having been dispatched on it.
    // Do not infer a local task from a PR number, an answer, or a message from another computer.
    if (e.kind === 'msg' && e.ticket === undefined && e.forTask === undefined && !e.answers && this.agents.has(e.from) && this.agents.has(e.to)) {
      const ref = /^\s*(?:please\s+)?(?:(?:take|build|fix|review|work on|pick up)\s+)?task\s+#(\d+)\b(?!@|\s+(?:can wait|is on hold|is blocked)\b)/i.exec(e.text)
      const named = ref && this.tickets.all.find((t) => t.id === Number(ref[1]) && ['new', 'fixing'].includes(t.status))
      if (named) e.forTask = named.id
    }
    if (e.kind === 'msg' && e.ticket === undefined && e.forTask === undefined && !e.answers && this.agents.get(e.from)?.taskNow?.kind === 'work') e.forTask = this.agents.get(e.from).taskNow.id
    if (e.thread) {
      if (e.text) e.gist = gistOf(e.text, e.from)
      // when the turn it ends began: what it says can't take in anything said after that
      if (e.kind === 'reply' && this.agents.get(e.from)?.turnBegan) e.began = this.agents.get(e.from).turnBegan
      // (a hand-off of this turn: one from an earlier turn on the same message isn't what this reply is about)
      const began = this.agents.get(e.from)?.turnBegan ?? 0
      const echo = echoOf(e, parent, e.kind === 'reply' ? this.feed.findLast((x) => x.kind === 'msg' && x.from === e.from && x.re === e.re && !x.answers && x.ts >= began) : null)
      if (echo) e.echo = echo
      this.openThreads.set(e.thread, e.ts)
    }
    this.feed.push(e)
    this.trimFeed()
    this.save(e)
    this.changed()
    return e
  }

  // The chat's history down to what's kept of it (core/keep.js): the newest lines, and every older one still in use
  // (neededLines), plus `keep` (ids). Lines that go stay in feed.jsonl until it's next written anew.
  trimFeed(keep) {
    let needed
    const kept = keepFeed(this.feed, { size: (e) => this.sizeOf(e), needed: (e) => (needed ??= this.neededLines(keep))(e) })
    if (kept.length < this.feed.length) this.feed = kept
  }

  sizeOf(e) {
    let n = this.sizes.get(e)
    if (n === undefined) this.sizes.set(e, (n = lineSize(e)))
    return n
  }

  // The lines the chat can't let go of yet, however old: a question waiting for your answer, a message still queued
  // or held for its agent, one an agent is answering, what a teammate's `clique ask` is about, and an agent's lines on
  // their way to another computer (core/move.js). -> (entry) => whether it's needed
  neededLines(keep = []) {
    const ids = new Set(keep)
    for (const a of this.agents.values()) {
      if (a.current) ids.add(a.current)
      for (const m of [...(a.inbox ?? []), ...(a.serving ?? []), ...(a.expect?.msgs ?? []), ...(a.steering?.msgs ?? [])]) if (m?.id) ids.add(m.id)
    }
    for (const c of this.calls.values()) if (c.msg?.id) ids.add(c.msg.id)
    for (const id of this.asks.keys()) ids.add(id)
    for (const m of this.moves?.values() ?? []) for (const id of m.ids) ids.add(id)
    return (e) => ids.has(e.id) || (e.kind === 'ask' && !e.answer) || Boolean(e.queued || e.held || e.paused)
  }

  // ---- threads (core/threads.js) -------------------------------------------------------------------------------

  // The thread a line is in, or the one hanging off it.
  threadOf(id) {
    const e = this.feed.findLast((x) => x.id === id)
    return e ? (e.thread ?? e.id) : undefined
  }

  // After a restart: a thread that was still going picks up where it was. One long over just shows its last report, since
  // whoever it asks has moved on. (A thread with a closing line already asked for after its last line is settled.)
  resumeThreads(now = Date.now()) {
    const lastOf = new Map()
    for (const e of this.feed) if (e.thread && !e.answers && e.kind !== 'rule') lastOf.set(e.thread, e)
    for (const [id, last] of lastOf) {
      if (last.out || last.from === 'you') continue
      const root = this.feed.find((e) => e.id === id)
      if ((root?.closed ?? 0) >= last.ts) continue
      if (now - last.ts < THREAD_RESUME) this.openThreads.set(id, last.ts)
      else this.bringOut(id, null, { quietly: true })
    }
  }

  // Every few seconds, for the threads something was said in since they last went quiet: a question nobody took up comes
  // out to you, and a thread that's over gets its last word in the channel.
  threadTick(now = Date.now()) {
    for (const [id, at] of this.openThreads) {
      const rows = this.feed.filter((e) => e.thread === id && !e.answers)
      if (!rows.length) {
        this.openThreads.delete(id)
        continue
      }
      this.liftQuestions(rows, now)
      if (now - at < THREAD_QUIET || this.threadBusy(id, rows)) continue
      this.openThreads.delete(id)
      this.closeThread(id, rows, now)
    }
  }

  // Anyone still on it: someone working on one of its messages or with one queued, a question between agents waiting for
  // its answer, or something only you can settle (a hand-off waiting for your OK, a question card).
  threadBusy(id, rows) {
    const ids = new Set([id, ...rows.map((e) => e.id)])
    const inIt = (m) => m && (ids.has(m.id) || m.closes === id)
    for (const a of this.agents.values()) {
      if ([...(a.inbox ?? []), ...(a.expect?.msgs ?? []), ...(a.steering?.msgs ?? [])].some(inIt)) return true
      const on = (a.current && ids.has(a.current)) || (a.serving ?? []).some(inIt)
      if (on && (a.status === 'working' || a.status === 'waiting' || a.status === 'starting' || a.background > 0)) return true
    }
    for (const c of this.calls.values()) if (c.msg?.id && ids.has(c.msg.id)) return true
    return rows.some((e) => (e.held && !e.dropped) || (e.kind === 'ask' && !e.answer))
  }

  // An agent's reply that ends by asking something, with nobody taking it up for a while. The team usually sorts these
  // out by itself; when it doesn't, you need to see it. Not one answering a teammate's question (it went back to them), nor
  // while whoever it answers is still at work: they may be about to take it up.
  liftQuestions(rows, now) {
    const lastBy = new Map()
    for (const e of rows) if (e.kind === 'reply') lastBy.set(familyName(e.from), e)
    for (const [who, e] of lastBy) {
      if (e.out || !asksSomething(e.text) || now - e.ts < THREAD_QUIET) continue
      if (rows.slice(rows.indexOf(e) + 1).some((x) => familyName(x.from) === who || familyName(x.to) === who)) continue
      const a = this.agents.get(e.from)
      if (a?.status === 'working' || a?.inbox?.length) continue
      const asked = this.feed.findLast((x) => x.id === e.re)
      const by = asked && this.agents.get(asked.from)
      if (asked?.ask || by?.status === 'working' || by?.status === 'waiting') continue
      this.surface(e, { out: true, asks: true }, now)
      this.emit('alert', a ?? { name: e.from }, 'is asking you something in a thread')
    }
  }

  // A line of a thread coming out to the channel: it arrives now, at the end of the chat, as anything said now would, so
  // you see it and it counts as new.
  surface(e, patch, now = Date.now()) {
    const i = this.feed.indexOf(e)
    if (i >= 0 && i < this.feed.length - 1) this.feed.push(...this.feed.splice(i, 1))
    this.amend(e, { ...patch, ts: Math.max(now, e.ts) })
  }

  // A thread that went quiet. If the agent you asked had the last word, that comes out to the channel. If teammates said
  // more after it, it's told what they said and asked for one closing line (a reply to your message, which the channel
  // shows by itself). You talking in the thread, or a question waiting for you, means you've got it already. Nobody to ask
  // (it's off, stopped or moving, or was asked a moment ago): the thread's last report comes out instead.
  closeThread(id, rows, now = Date.now()) {
    const root = this.feed.findLast((e) => e.id === id)
    const said = rows.filter((e) => e.kind !== 'rule' && !e.echo)
    const you = rows.findLast((e) => e.from === 'you') ?? (root?.from === 'you' ? root : null)
    if (!you || (you !== root && inThread(you))) return
    if (!said.length || said.at(-1).from === 'you') return
    if (rows.some((e, i) => e.asks && !rows.slice(i + 1).some((x) => familyName(x.to) === familyName(e.from)))) return
    const family = familyName(you.to)
    const mine = said.findLast((e) => e.kind === 'reply' && familyName(e.from) === family)
    // What teammates said that its last word can't have taken in: since that turn began, however soon after it landed. A
    // quick teammate's report can land before "June has it", and that line knows nothing of it.
    const since = mine?.began ?? mine?.ts ?? 0
    const unseen = said.filter((e) => inThread(e) && familyName(e.from) !== family && e.ts >= since)
    if (!unseen.length) return mine && this.bringOut(id, mine.from)
    const owner = this.agents.get(you.to) ?? this.agents.get(this.baseOf(you.to))
    const asked = root?.closed ?? 0
    // (one you stopped isn't asked for a closing line either: that would be its work going on)
    const up = owner && !owner.off && !this.parked && !owner.moving && !owner.halted && owner.status !== 'stopped' && owner.status !== 'away' && this.workable(owner)
    if (!up || now - asked < THREAD_ASK_AGAIN) return this.bringOut(id)
    if (root) this.amend(root, { closed: now })
    this.queue(owner, { ...cliquePrompt(owner, CLOSE_THREAD(threadDigest(unseen))), closes: id, closeRe: you.id, ...(you.channel && { channel: you.channel }) })
    this.pump(owner)
  }

  // What a thread comes to, into the channel: what `name` last said in it, or else the last report anyone gave.
  bringOut(id, name, { quietly = false } = {}) {
    const said = (x) => x.thread === id && x.kind === 'reply' && !x.empty
    // (nobody named: the last report not in the channel yet)
    const e = name ? this.feed.findLast((x) => said(x) && familyName(x.from) === familyName(name)) : this.feed.findLast((x) => said(x) && !x.out)
    if (!e || e.out) return
    if (quietly) this.amend(e, { out: true })
    else this.surface(e, { out: true })
  }

  // A later change to a feed entry (a question's answer), saved after it so it survives a restart.
  amend(e, patch) {
    Object.assign(e, patch)
    this.sizes.delete(e)
    this.save({ amend: e.id, ...patch })
    this.changed()
  }

  // A line that leaves the chat (another says it again, better). feed.jsonl drops it when it's next read or written.
  unsay(e) {
    const i = this.feed.indexOf(e)
    if (i < 0) return
    this.feed.splice(i, 1)
    this.sizes.delete(e)
    this.save({ amend: e.id, gone: true })
    this.changed()
  }

  // Appended, one line after another, until feed.jsonl holds about twice what's kept (rewriteAt): then it's written
  // anew with what's kept (the line included), so it never grows past about that.
  save(line) {
    const text = JSON.stringify(line) + '\n'
    this.feedFile.lines++
    this.feedFile.bytes += Buffer.byteLength(text)
    if (this.feedFile.lines > this.feedFile.at.lines || this.feedFile.bytes > this.feedFile.at.bytes) return this.rewriteFeed()
    this.saving = this.saving.then(() => fs.promises.appendFile(this.at('feed.jsonl'), text)).catch(() => {})
  }

  // ---- an agent moving between computers (core/move.js) ---------------------------------------------

  // feed.jsonl, written anew with what's kept of the chat: when it holds twice that (save), and when lines leave with an
  // agent that moves away or arrive (older than what's here) with one that moves in. The lines are taken now, so one
  // posted meanwhile lands after them. `keep`: ids to keep however old (see trimFeed).
  rewriteFeed(keep) {
    this.trimFeed(keep)
    const text = this.feed.map((e) => JSON.stringify(e) + '\n').join('')
    const bytes = Buffer.byteLength(text)
    this.feedFile = { lines: this.feed.length, bytes, at: rewriteAt(this.feed.length, bytes) }
    this.saving = this.saving.then(() => replaceFileAsync(this.at('feed.jsonl'), text)).catch(() => {})
  }

  // Lines from another computer, for an agent that moved here: merged in by time. `keep`: the ids of the ones it still
  // needs (what it was answering), kept however old they are.
  adoptFeed(entries, keep = []) {
    const have = new Set(this.feed.map((e) => e.id))
    this.feed.push(...entries.filter((e) => !have.has(e.id)))
    this.feed.sort((x, y) => x.ts - y.ts)
    this.rewriteFeed(keep)
    this.changed()
  }

  // An agent goes by another name now (it moved to another computer, or here): `from` and `to` as this computer
  // writes them (iris, iris@laptop). Lines in the chat, the Tasks board and what you've read follow it.
  // Returns whether the feed changed (the caller rewrites it).
  renameRefs(from, to) {
    if (!from || !to || from === to) return false
    let feed = false
    let board = false
    for (const e of this.feed) {
      for (const k of ['from', 'to']) if (e[k] === from) (e[k] = to), (feed = true)
      if (e.cc?.includes(from)) (e.cc = e.cc.map((n) => (n === from ? to : n))), (feed = true)
      if (e.reactions?.some((r) => r.by === from)) (e.reactions = e.reactions.map((r) => (r.by === from ? { ...r, by: to } : r))), (feed = true)
      if ((e.act === 'fixing' || e.act === 'triaged') && e.text === from) (e.text = to), (feed = true)
    }
    for (const t of this.tickets.all) {
      if (t.contributors?.includes(from)) (t.contributors = t.contributors.map((n) => n === from ? to : n)), (board = true)
      for (const k of ['owner', 'fixer', 'by']) if (t[k] === from) (t[k] = to), (board = true)
      for (const l of t.log ?? []) if (l.by === from) (l.by = to), (board = true)
    }
    if (board) this.tickets.save()
    for (const book of [this.reads.agents, ...Object.values(this.reads.channels ?? {})]) {
      if (book[from] === undefined) continue
      book[to] = Math.max(book[to] ?? 0, book[from])
      delete book[from]
      this.saveReads()
    }
    this.changed()
    return feed
  }

  changed() {
    this.emit('change')
    if (this.keepRuntime) this.saveRuntime()
  }

  // ---- outliving CLIque: picking agents up again after a restart ----------------------------------------------
  // With the terminal host, quitting CLIque leaves the agents' CLIs running. What CLIque knew about them (what each is
  // answering, its queue, its clones, questions between them, who holds which file) is saved as it changes, and read
  // back when CLIque starts again and finds their terminals still there. Hook events they sent meanwhile were spooled
  // (adapters.js) and replay in order, so a reply finished while CLIque was closed still lands in the chat, threaded.

  saveRuntime(now = false) {
    clearTimeout(this.runtimeTimer)
    const write = () => {
      const agents = {}
      for (const a of this.agents.values()) {
        if ((a.status === 'off' || a.status === 'resting') && !a.inbox.length) continue
        const s = {}
        for (const k of KEEP) if (a[k] !== undefined) s[k] = a[k]
        agents[a.name] = { ...s, inbox: a.inbox, serving: a.serving ?? [], expect: a.expect ?? null, steering: a.steering ? { text: a.steering.text, msgs: a.steering.msgs, at: a.steering.at } : null }
      }
      const calls = [...this.calls.values()].map((c) => ({ ...c, msg: c.msg?.id, to: this.ownerOf(c), hold: null }))
      try {
        fs.writeFileSync(this.at(RUNTIME), JSON.stringify({ at: Date.now(), agents, calls, leases: [...this.leases].filter(([, l]) => this.mine(l, l.name)), held: [...this.held].filter(([, h]) => (h.name === 'you' ? (h.ws ?? this.ws) === this.ws : this.mine(h, h.name))) }))
      } catch {}
    }
    if (now) return write()
    this.runtimeTimer = setTimeout(write, 300)
    this.runtimeTimer.unref?.()
  }

  // The terminals that survived, matched with what was saved about them. Returns the names picked up. Any other terminal
  // (its agent was removed or turned off meanwhile, or nothing is known about it) is stopped. Queues of agents whose CLI
  // ended while CLIque was closed still go to them once they start again.
  adopt(survivors) {
    const saved = readJSON(this.at(RUNTIME)) ?? {}
    // kept up to date only with the terminal host; otherwise it was written on quit, and read once is enough (a crash
    // later mustn't queue the same messages again)
    if (!this.keepRuntime) fs.rmSync(this.at(RUNTIME), { force: true })
    const states = saved.agents ?? {}
    const live = (m) => (m ? (this.feed.find((e) => e.id === m.id) ?? m) : m) // the same message as the one in the chat
    const alive = new Map(survivors.map((p) => [p.name, p]))
    // clones still at work come back, wearing their original's settings
    for (const [name, s] of Object.entries(states)) {
      const base = s.cloneOf && alive.has(name) && this.agents.get(s.cloneOf)
      if (!base || base.off || this.agents.has(name)) continue
      const c = { name, cloneOf: s.cloneOf, clone: s.clone, status: 'off', since: Date.now(), activity: '', inbox: [], holdUntil: 0, hookAt: 0 }
      this.dress(c, base)
      this.agents.set(name, c)
    }
    const adopted = new Set()
    for (const [name, p] of alive) {
      const a = this.agents.get(name)
      const s = states[name]
      if (!a || a.off || !s || s.run !== p.tag) {
        this.runner.stop(name)
        continue
      }
      for (const k of KEEP) if (s[k] !== undefined) a[k] = s[k]
      // (a note of the app's own, queued before its rename, and images written down before its folder moved)
      const mine = (m) => live(movedImages(m.crew && !m.clique ? { ...m, clique: m.crew } : m))
      a.inbox = (s.inbox ?? []).map(mine)
      a.serving = (s.serving ?? []).map(mine)
      a.expect = s.expect ? { ...s.expect, msgs: s.expect.msgs.map(mine) } : null
      a.steering = s.steering ? { ...s.steering, msgs: s.steering.msgs.map(mine) } : null
      if (a.carry) a.carry = { ...a.carry, msgs: (a.carry.msgs ?? []).map(mine) } // (a turn its model's limit cut short)
      Object.assign(a, { subs: new Map(), subPending: [] })
      this.runs.set(p.tag, { name, file: this.at(GROUPS, `${name}.${p.tag}`), pid: p.pid, at: 0 })
      adopted.add(name)
      // its trust question, up or still to come: watched for again, and its card back up (the last one closed with the
      // chat when CLIque quit) with the screen as it last was
      if (a.status === 'starting' || a.trustAsk) Object.assign(a, { trust: TRUST[this.providerOf(a)?.cli] ?? null, boot: '' })
      if (a.trustAsk && a.trust) {
        a.boot = String(this.runner.buffer?.(name)?.data ?? '').slice(-6000)
        this.trustCard(a)
      } else a.trustAsk = false
      if (a.status === 'starting') this.readyIn(a)
      if (a.status === 'working' && a.expect) this.awaitPickup(a)
      if (a.retrying) a.retryTimer = setTimeout(() => this.resumeTurn(a), API_RETRY[0])
    }
    for (const [name, s] of Object.entries(states)) {
      if (adopted.has(name) || !s.inbox?.length) continue
      const a = this.agents.get(name) ?? this.agents.get(s.cloneOf)
      if (!a || a.off) continue
      for (const m of s.inbox.map(live)) {
        if (m.to !== a.name && !m.clique) this.amend(m, { to: a.name }) // a clone's, gone: its original takes it
        this.queue(a, m)
      }
    }
    for (const c of saved.calls ?? []) this.calls.set(c.id, { ...c, msg: c.msg ? this.feed.find((e) => e.id === c.msg) : undefined, hold: null })
    for (const [file, l] of saved.leases ?? []) if (adopted.has(l.name)) this.leases.set(file, { ...l, ws: this.ws })
    for (const [k, h] of saved.held ?? []) if (h.name === 'you' || adopted.has(h.name)) this.held.set(k, { ...h, ws: this.ws })
    if (adopted.size) this.post({ kind: 'event', from: 'clique', text: `picked up ${atNames([...adopted])} where ${adopted.size === 1 ? 'it was' : 'they were'}: ${adopted.size === 1 ? 'it' : 'they'} kept working while CLIque was closed` })
    return adopted
  }

  // What agents' hooks couldn't tell CLIque while it was closed, in the order it happened: an agent's <name>.jsonl.1
  // (what came before its spool filled up: SPOOL_MAX, core/keep.js), then one a hook was moving there when it was cut
  // short (<name>.jsonl.<its pid>), then its <name>.jsonl.
  replaySpool() {
    let files = []
    try {
      files = fs.readdirSync(this.at(SPOOL))
    } catch {}
    const nameOf = (f) => f.replace(/\.jsonl(\.\d+)?$/, '')
    const order = (f) => `${nameOf(f)}\0${f.endsWith('.jsonl.1') ? 0 : f.endsWith('.jsonl') ? 2 : 1}`
    files.sort((x, y) => (order(x) < order(y) ? -1 : 1))
    for (const f of files) {
      const file = this.at(SPOOL, f)
      let text = ''
      try {
        text = fs.readFileSync(file, 'utf8')
        fs.rmSync(file)
      } catch {
        continue
      }
      const name = nameOf(f)
      if (!this.agents.has(name)) continue
      for (const line of text.split('\n')) {
        let e
        try {
          e = JSON.parse(line)
        } catch {
          continue
        }
        try {
          this.onHook(name, e)
        } catch {}
      }
    }
  }

  // For the app: the model an agent runs on in place of its own ({ standIn: { model, for, until } }).
  standInShown(a) {
    const s = this.standInOf(a)
    return s ? { standIn: { model: s.model, for: s.name, until: s.until } } : {}
  }

  // Each provider's usage limits that haven't reset yet (your accounts', the same from any workspace's hub).
  usageNow() {
    return Object.fromEntries(Object.keys(this.usage).map((id) => [id, { label: this.usageLabel(id), at: this.usage[id].at, windows: this.liveUsage(id).map((w) => ({ ...w, pace: this.pace(id, w) ?? undefined })), ...(this.usage[id].credits && { credits: this.usage[id].credits }) }]).filter(([, u]) => u.windows.length))
  }

  snapshot() {
    return {
      parked: this.parked,
      autopilot: this.space.autopilot,
      theme: this.config.theme,
      providers: Object.fromEntries(
        // (cli: which CLI runs it, which decides what skills its agents have by themselves: ui/collection.js)
        Object.values(this.providers).map((p) => [p.id, { label: p.label, cli: p.cli ?? 'claude', models: p.models, efforts: p.efforts, modelEfforts: p.modelEfforts, missing: p.missing, fastByDefault: p.fastByDefault, ...(p.meter && { meter: p.meter }) }]),
      ),
      agents: this.ordered().map((a) => ({
        name: a.name, ...(a.system && { system: true }), area: a.area, prompt: a.prompt, images: a.images, skills: a.skills, ...(a.mention && { mention: a.mention }), ...(a.memory === 'ignore' && { memory: 'ignore' }), provider: this.providerOf(a)?.id ?? a.provider, model: a.model, effort: a.effort, cwd: a.cwd,
        tier: a.tier, fast: this.providerOf(a)?.fastByDefault === undefined ? undefined : a.tier ? a.tier === 'fast' : this.providerOf(a).fastByDefault,
        args: (a.args ?? []).join(' '), avatar: a.avatar, status: this.parked && !a.off && a.status === 'off' ? 'parked' : a.status, since: a.since, activity: a.activity,
        queue: a.inbox.length, yolo: Boolean(a.yolo), pending: Boolean(a.relaunch), on: !a.off, ...this.standInShown(a), stats: this.statsOf(a), nearLimit: this.nearLimit(this.usageKey(a)),
        // the account it runs on (none: its provider's own sign-in), and whose limits it counts against (state.usage's key)
        ...(this.accountOf(a) && { account: this.accountOf(a).id }), usage: this.usageKey(a),
        // how full, measured against its own context limit when it has one
        // (not what it was told of the memory: that's for the agent, and every memory's words would go with every push)
        convo: this.convos[a.name] ? { ...this.convos[a.name], memory: undefined, context: againstLimit(this.convos[a.name].context, a.contextLimit) } : null,
        contextLimit: Number(a.contextLimit) > 0 ? Number(a.contextLimit) : null, onContextLimit: a.onContextLimit === 'notify' ? 'notify' : 'fresh',
        freshPending: Boolean(a.freshPending), ticket: this.convos[a.name]?.ticket ?? null,
        // the task its turn is for right now, when that isn't its own conversation's (it's helping a teammate with one)
        ...(a.taskNow && (a.status === 'working' || a.status === 'waiting') && { onTask: a.taskNow.id }),
        // in a turn you can stop (Stop shows only then)
        ...(this.stoppable(a) && { canStop: true }),
        // one of your shared agents (in other workspaces too), or only this one's
        ...(!a.cloneOf && { shared: Boolean(a.shared) }),
        // a clone: whose, and its number (iris.2 is clone 2); it looks like its original
        clones: this.maxClones(a), ...(a.cloneOf && { cloneOf: a.cloneOf, clone: a.clone, avatar: { seed: a.avatar?.seed ?? a.cloneOf, ...a.avatar } }),
        // its sub-agents: the running ones, and ones that just finished
        subs: [...(a.subs?.values() ?? [])].filter((x) => !x.ended || Date.now() - x.ended < SUB_LINGER).map(({ id, type, description, started, ended, tools, activity }) => ({ id, type, description, started, ended, tools, activity })),
        // right of way: the teammates its `clique ask` is waiting on right now, and who's owed an answer by it
        waitingOn: this.waitingOn(a), owes: this.owes(a),
        // what it has leased (clique lease): the simulator, a port
        holds: this.holdsOf(a.name),
        // the channel of what it's working on (none: #general's), so a channel shows who's at work there
        channel: (a.status === 'working' || a.status === 'waiting') ? this.channelFor(a.name) : undefined,
        // the thread of what it's working on, if that has one, so the line saying who's at work can open it
        thread: (a.status === 'working' || a.status === 'waiting') && a.current ? this.threadOf(a.current) : undefined,
      })),
      feed: withOpenAsks(forClients(this.feed), this.asks),
      channels: this.space.channels,
      // messages to send later or on a repeat; repo: the workspace's folder is in a git repo ("only when it changed")
      schedules: { list: this.schedules.view(), repo: inRepo(this.space.folder) },
      reads: this.reads,
      spend: this.spendNow(),
      checkIn: checkInOf(this.config), // { at: { provider: value }, then }: the spend check-in, per provider (none: off)
      modelOut: onModelOutOf(this.config), // what an agent does when its model runs out (core/standin.js)
      // { claude: { label, at, windows: [{ id, pct, resetsAt, label? }], credits? } }
      // each window with where it's heading at this pace: { projected (percent at its reset), runsOut (ms) }
      usage: this.usageNow(),
      // the workspace's memory as the sidebar and the Memory place need it: the list itself is asked for there (memoryState)
      memory: { mode: this.space.memory, cli: this.space.cliMemory, count: this.memory.items.length, rev: this.memory.rev, hosted: this.space.hosted },
      tasks: {
        tickets: [...this.tickets.open(), ...this.tickets.all.filter((t) => t.status === 'done').sort((x, y) => x.updated - y.updated).slice(-60)].map((t) => reviewTicket(t, ATTACHMENTS)),
        triage: this.space.triage ?? null,
        autofix: Boolean(this.space.autofix),
      },
    }
  }
}

// Form values -> config values: trim, split flags, and drop empties (so `false`/"" delete the key).
function clean(patch) {
  const out = {}
  for (let [k, v] of Object.entries(patch)) {
    if (typeof v === 'string') v = v.trim()
    if (k === 'args' && typeof v === 'string') v = v ? v.split(/\s+/) : undefined
    if (k === 'mention' && v && !['always', 'cue', 'at'].includes(v)) throw new Error('Unknown mention setting')
    if (k === 'skills') v = Array.isArray(v) ? [...new Set(v.map(String).filter((n) => SKILL_NAME.test(n)))] : undefined // (names, each once)
    out[k] = v === '' || v === false || v === null || (Array.isArray(v) && !v.length) ? undefined : v
  }
  return out
}

// Does the prompt an agent reports match what we typed into it? (Whitespace can differ.)
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
// Which channel's brief a message carried in (see Hub.briefed), so it can be taken back if it never went in.
const BRIEFED = new WeakMap()
// Which version of a channel's brief an agent was given (FNV-1a): a changed brief is given again.
const briefHash = (text) => {
  let h = 0x811c9dc5
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0
  return h.toString(36)
}
// Its start and its end: a channel's brief, or a teammate's hand-off tag, starts many messages the same way.
const samePrompt = (reported, sent) => {
  if (reported === undefined) return true
  const [r, s] = [squash(reported), squash(sent)]
  return r.includes(s.slice(0, 60)) && r.includes(s.slice(-60))
}
// What Claude Code submits by itself when a command or sub-agent the agent ran in the background finishes.
const isNotice = (prompt) => /^\s*<task-notification>/.test(String(prompt ?? ''))

// Agents get what you attached as file paths (Claude Code and Codex can both open local images, and read a document).
const withImages = (text, all) => {
  const images = (all ?? []).filter((p) => !/[\x00-\x1f\x7f]/.test(p)) // a path is one line: nothing rides in after it
  if (!images.length) return text
  const what = attachedAs(images)
  return `${text}\n\nAttached ${what}${images.length > 1 ? 's' : ''} (open to ${what === 'image' ? 'view' : 'read'}):\n${images.join('\n')}`
}

// A terminal's text without its escape sequences and spaces: what's on screen, however it was drawn.
const flat = (s) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -\/]*[@-~]/g, '').replace(/\x1b./g, '').replace(/\s+/g, '')

// Which answer to its trust question is selected on screen: the one right after the last pointer it drew (past a "1."
// in front of it). -> 'yes', 'no', or '' when the screen doesn't say.
function trustSelected(screen, t) {
  const i = screen.lastIndexOf(t.pointer)
  if (i < 0) return ''
  const next = screen.slice(i + t.pointer.length).replace(/^\d+\./, '')
  return next.startsWith(t.yes) ? 'yes' : next.startsWith(t.no) ? 'no' : ''
}
// The arrow key that moves its selection toward the answer wanted: down if that answer was last drawn after the
// pointer, up if before. '' when the screen shows no pointer, or not that answer.
function trustKey(screen, t, want) {
  const at = screen.lastIndexOf(t.pointer)
  const label = screen.lastIndexOf(want === 'yes' ? t.yes : t.no)
  return at < 0 || label < 0 ? '' : label > at ? '\x1b[B' : '\x1b[A'
}
// The folder an agent works in, however it's written (~, a trailing slash).
const folderOf = (a) => (a ? path.resolve(expand(a.cwd)) : null)

const hold = (a, ms) => {
  a.holdUntil = Math.max(a.holdUntil, Date.now() + ms)
}

// A prompt from CLIque itself, queued like a message (it isn't one: it's not in the chat). See move.js.
// A thread counts as over this long after its last line, with nobody still on it. A question at the end of an agent's reply
// waits as long for a teammate to take it up, before it's brought out to you. Short, because you're waiting: whoever is
// still at work or has a message queued keeps the thread going however long that takes (threadBusy).
const THREAD_QUIET = 20000
const THREAD_LOOK = 10000
// How soon a thread's addressee may be asked for a closing line again, however much more gets said.
const THREAD_ASK_AGAIN = 10 * 60000
// A thread that was going when CLIque closed, back open within this long, carries on where it was.
const THREAD_RESUME = 60 * 60000
const CLOSE_THREAD = (said) => `[clique] The thread your request led to has gone quiet.${said ? ` What was said since your last message:\n\n${relayed('thread', said)}\n\n` : ' '}Tell the user where it ended, in one or two sentences: what's done, what isn't, and anything they have to do. If something failed or wasn't checked, say that first. Don't start anything new or message anyone. If your last message to them already says all that, reply with just: nothing new`
// How long Q may take starting up before what you send stops waiting for him.
const SYSTEM_AGENT_START_MAX = 90000
const cliquePrompt = (a, text, id) => ({ id: id ?? randomUUID().slice(0, 8), ts: Date.now(), kind: 'msg', from: 'you', to: a.name, text, clique: true, queued: true })

// The last time anyone but CLIque did something with a task: added it, started it, wrote a note, moved it.
const lastWord = (t) => t.log.findLast((l) => l.by !== 'clique')?.ts ?? t.created

// What `clique lease` calls a thing, however it's written: "iOS  Simulator" and "ios simulator" are one.
const leaseKey = (thing) => String(thing ?? '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60)

// Claude Code runs every command through bin/clique-sh, which writes down its process group (see Hub.sweep). Your own
// prefix, if you have one, still runs after it (unless it's clique-sh itself: CLIque started from an agent's terminal).
// Claude Code (2.1.316) shell-quotes the prefix, spaces and all, but takes whatever follows its last " -" as options for
// it, so in a folder with " -" in its name there's none, and the agent's process tree alone says what it leaves running.
// Its docs promise only "<prefix> '<command>'" (env-vars: CLAUDE_CODE_SHELL_PREFIX), so on Windows, where CLIque's
// folder is under C:\Users\<you> and often has spaces, the prefix is the bare name clique-sh: Git Bash finds it on the
// agent's PATH, in bin\win32-<arch> (core/launch.js withTools), where copies of clique-sh and clique-sh.cmd sit, and an
// MCP server's start finds clique-sh.cmd there. CLIQUE_BASH is the Git Bash Claude Code runs commands with, for
// clique-sh.cmd. There clique-sh is tried once first (prefixWorks), with the agent's PATH: if Git Bash won't find it or run
// it right, commands run without it instead of failing.
export const shellPrefix = (bin, env = process.env, platform = process.platform, works = prefixWorks) => {
  const win = platform === 'win32'
  const sh = win ? 'clique-sh' : path.posix.join(bin, 'clique-sh')
  if (sh.includes(' -')) return {}
  const bash = win ? gitBash(env) : null
  if (win && !works(sh, bash, withTools(env, bin, { platform }))) return {}
  const yours = env.CLAUDE_CODE_SHELL_PREFIX
  const again = yours && /^clique-sh(\.cmd)?$/i.test(path.posix.basename(yours.replaceAll('\\', '/')))
  return { CLAUDE_CODE_SHELL_PREFIX: sh, ...(yours && !again && { CLIQUE_SHELL_PREFIX: yours }), ...(win && { CLIQUE_BASH: bash }) }
}

// Where a message goes in an agent's queue: answers to its questions, then questions for it, then the rest.
// (now: one of yours you said not to hold back, Hub.sendNow: ahead of them all)
const rank = (m) => (m.now ? -1 : m.answers ? 0 : m.ask ? 1 : 2)

// How long a window is (Codex names its own by length: window_120 is two hours); null when unknown, as a spend limit's is.
// Two lines about the same usage window: one account's, one window of it, the same reset (give or take a minute).
const sameWindow = (a, b) => Boolean(a && b && a.account === b.account && a.window === b.window && Math.abs(a.resetsAt - b.resetsAt) <= 60000)
const windowMs = (w) => ({ five_hour: 5 * 3600000, seven_day: 7 * 864e5 })[w.id] ?? (Number(String(w.id).match(/^window_(\d+)$/)?.[1]) * 60000 || null)

// Where a window is heading, as Side A forecasts it without a weekly rhythm: the share used so far at the pace it has
// gone since the window began, carried on to its reset. The 5-hour window, with readings at least five minutes apart in
// the last RECENT minutes, goes at the pace of those instead: what it's burning right now. -> { projected (percent at the
// reset), runsOut (ms, when it reaches 100% before the reset, else null) }, or null when it's too early to say.
export function paceOf(w, samples = [], now = Date.now()) {
  const length = windowMs(w)
  if (!length || !(w.resetsAt > now) || !(w.pct > 0)) return null
  const recent = w.id === 'five_hour' ? samples.filter(([t]) => now - t <= RECENT) : []
  const span = recent.length >= 2 ? recent.at(-1)[0] - recent[0][0] : 0
  const elapsed = now - (w.resetsAt - length)
  if (span < 5 * 60000 && elapsed < length * 0.05) return null
  const rate = span >= 5 * 60000 ? (recent.at(-1)[1] - recent[0][1]) / span : w.pct / elapsed // percent a millisecond
  if (!(rate > 0)) return { projected: w.pct, runsOut: null }
  const runsOut = now + Math.max(0, (100 - w.pct) / rate)
  return { projected: Math.round(w.pct + rate * (w.resetsAt - now)), runsOut: runsOut < w.resetsAt ? Math.round(runsOut) : null }
}

// A model as the chat names it: opus → Opus (one with a version, gpt-6-luna, as written).
const upFirst = (m) => (/^[a-z]+$/.test(m) ? m[0].toUpperCase() + m.slice(1) : m)
const sentence = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1)
// When a usage window resets, as the chat says it: "at 15:00" today, "Thu at 09:00" later in the week.
const resetsWhen = (ms) => {
  const d = new Date(ms)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return d.toDateString() === new Date().toDateString() ? `at ${time}` : `${d.toLocaleDateString('en-US', { weekday: 'short' })} at ${time}`
}

// Agents named in a line of the chat: "@ada", "@ada and @june", "@ada, @june and @milo".
// A message's round: the request of yours it follows from (stamped on what agents send on, see Hub.post), or itself.
const roundId = (m) => m.round ?? m.sendId ?? m.id
// What a meter reads, in its unit: $5.40 (to the cent: a check-in is about small sums), 5.2M tokens
const meterText = (unit, v) => (unit === 'usd' ? `$${v.toFixed(2)}` : `${tokenCount(Math.round(v))} tokens`)
const atNames = (names) => (names.length > 1 ? `${names.slice(0, -1).map((n) => `@${n}`).join(', ')} and @${names.at(-1)}` : names.map((n) => `@${n}`).join(''))

// A message in one line, for quoting it back: code blocks folded, cut at `max`.
const gist = (text, max = 100) => {
  const line = String(text ?? '').replace(/```[\s\S]*?```/g, '[code]').replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

// The end of a file (an agent's transcript), or '' when it can't be read.
function tailOf(file, bytes = 64 * 1024) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    const buf = Buffer.alloc(Math.min(bytes, size))
    fs.readSync(fd, buf, 0, buf.length, size - buf.length)
    return buf.toString('utf8')
  } catch {
    return ''
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}
// When a file last changed (an agent's transcript: its last request), or 0.
const mtimeOf = (file) => {
  try {
    return file ? fs.statSync(file).mtimeMs : 0
  } catch {
    return 0
  }
}
// "26 days", "15 hours", "2 hours", "50 minutes"
const spanOf = (ms) => {
  const [n, unit] = ms >= 2 * 864e5 ? [Math.round(ms / 864e5), 'day'] : ms >= 2 * 36e5 ? [Math.round(ms / 36e5), 'hour'] : ms >= 36e5 ? [1, 'hour'] : [Math.max(1, Math.round(ms / 60000)), 'minute']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

// The files a tool call is about to write: Claude Code's file tools name one, and Codex's apply_patch lists them in the
// patch (in whichever field its input carries it). -> Map of lease key (see fileKey) -> the file's absolute path
function editedFiles({ tool_name: tool = '', tool_input: input } = {}, cwd) {
  if (!input || typeof input !== 'object') return new Map()
  const named = input.file_path ?? input.notebook_path
  const strings = Object.values(input).flatMap((v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []))
  // a patch counts when it's apply_patch's own input, or a shell command that runs apply_patch (not a `clique ask` that
  // quotes one, say)
  const patch = tool === 'apply_patch' || strings.some((x) => /(^|[\s;&|(])apply_patch\b/.test(x) && !/^\s*clique\s/.test(x))
  const patched = (x) => [...x.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) => m[1].trim())
  const paths = typeof named === 'string' ? [named] : patch ? strings.flatMap(patched) : []
  return new Map(paths.filter(Boolean).map((p) => filePath(p, cwd)).map((file) => [fileKey(file), file]))
}

// A file an agent names, as an absolute path, however it wrote it. On Windows that can be C:\Users\me\app\x.js,
// C:/Users/me/app/x.js, or Git Bash's /c/Users/me/app/x.js (Claude Code runs its commands in Git Bash there), relative to
// a folder written any of those ways.
export function filePath(file, cwd, platform = process.platform) {
  if (platform !== 'win32') return path.posix.resolve(cwd, file)
  const drive = (p) => String(p).replace(/^\\\\[?.]\\(?=[a-zA-Z]:)/, '').replace(/^\/(?:cygdrive\/)?([a-zA-Z])(?=\/|$)/, '$1:\\')
  return path.win32.resolve(drive(cwd), drive(file)).replace(/^[a-z](?=:)/, (d) => d.toUpperCase())
}

// What a file's lease is held under: its path, and on Windows, where README.md and readme.md are one file, in lower
// case. macOS keeps the case: a case-sensitive volume can have both.
export const fileKey = (file, platform = process.platform) => (platform === 'win32' ? file.toLowerCase() : file)

function readJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

// The chat as feed.jsonl has it, down to what's kept of it (core/keep.js): `keep` holds the ids of lines the agents at
// work still point at (runtimeIds). A file that holds more than twice that is written anew. -> { feed, lines, bytes }:
// the lines, and how much the file holds now.
function loadFeed(file, keep = new Set()) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return { feed: [], lines: 0, bytes: 0 }
  }
  const lines = text.split('\n').filter((l) => l.trim())
  const all = []
  const byId = new Map()
  for (const line of lines) {
    let e
    try {
      e = JSON.parse(line)
    } catch {
      continue
    }
    if (e.amend) {
      const { amend, ...patch } = e
      Object.assign(byId.get(amend) ?? {}, patch)
      continue
    }
    // (what the app said in the chat before its rename, it said as "crew")
    if (e.from === 'crew') e.from = 'clique'
    if (e.cli === 'crew') e.cli = 'clique'
    const entry = { ...movedImages(e), queued: false, held: false }
    all.push(entry)
    byId.set(entry.id, entry)
  }
  // An unanswered question's hook ended with the last run: the agent isn't waiting on it any more. (An agent tool's
  // agent was told to wait for a message: lost says to tell it, see toolsLost.)
  // A spend check-in waits on no hook: it's still yours to answer (Hub.resumeCheckIns).
  for (const e of all) if (e.kind === 'ask' && !e.answer && !e.ask?.spend) e.answer = { stale: true, ...(e.ask?.app && { lost: true, at: Date.now() }) }
  stampAll(all)
  // (a spend check-in still up, and the hand-offs it holds, however far back)
  const feed = keepFeed(all.filter((e) => !e.gone), { needed: (e) => keep.has(e.id) || Boolean(e.paused) || (e.kind === 'ask' && !e.answer) })
  const bytes = Buffer.byteLength(text)
  const at = rewriteAt(feed.length, feed.reduce((n, e) => n + lineSize(e), 0))
  if (lines.length <= at.lines && bytes <= at.bytes) return { feed, lines: lines.length, bytes }
  const kept = feed.map((e) => JSON.stringify(e) + '\n').join('')
  try {
    replaceFile(file, kept)
  } catch {
    return { feed, lines: lines.length, bytes }
  }
  return { feed, lines: feed.length, bytes: Buffer.byteLength(kept) }
}

// The ids of the feed lines that what CLIque saved about its agents at work (runtime.json, see saveRuntime) points at:
// what each is answering, its queue, what a teammate's question is about.
function runtimeIds(saved) {
  const ids = new Set()
  for (const s of Object.values(saved?.agents ?? {})) {
    if (s?.current) ids.add(s.current)
    for (const m of [...(s?.inbox ?? []), ...(s?.serving ?? []), ...(s?.expect?.msgs ?? []), ...(s?.steering?.msgs ?? [])]) if (m?.id) ids.add(m.id)
  }
  for (const c of saved?.calls ?? []) if (c?.msg) ids.add(c.msg)
  return ids
}

// ---- questions: what the agent wants, as a card; your answer, as its hook's decision ----------------

// What a terminal sends without anyone typing: focus in/out, cursor position and device replies, mouse reports,
// OSC replies. Anything else is a key.
const typed = (data) => !/^(?:\x1b\[(?:I|O|\d+;\d+R|[?>][\d;]*c|<[\d;]+[Mm])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))+$/.test(String(data))

// A question that's still open stays on screen however long it waits, even past the last 200 entries.
const withOpenAsks = (recent, asks) => {
  const older = [...asks.values()].map((q) => q.entry).filter((e) => !recent.includes(e))
  return older.length ? [...older, ...recent] : recent
}

// A reply is kept whole up to here: a plan or a review runs past 4000 characters, and the chat (on the computer and the
// phone) is where you read it. Past it, the cut shows as "…" instead of stopping mid-word.
const REPLY_MAX = 16000
const clip = (text, max = 4000) => (String(text ?? '').length > max ? `${String(text).slice(0, max)}\n…` : String(text ?? ''))
const firstLines = (text, n) => clip(String(text ?? '').split('\n').slice(0, n).join('\n'))

// The card for a PermissionRequest hook payload (Claude or Codex), plus the line for the notification.
function askOf({ tool_name: tool = '', tool_input: input = {}, permission_suggestions: suggestions = [] } = {}, cli) {
  if (tool === 'AskUserQuestion') {
    const questions = (input.questions ?? []).slice(0, 4).map((q) => ({
      question: String(q.question ?? ''),
      header: q.header ? String(q.header) : '',
      multiSelect: Boolean(q.multiSelect),
      options: (q.options ?? []).map((o) => ({ label: String(o.label ?? ''), ...(o.description && { description: String(o.description) }) })),
    }))
    return { type: 'question', questions, alert: `asks: ${questions[0]?.question ?? 'a question'}` }
  }
  if (tool === 'ExitPlanMode') return { type: 'plan', plan: clip(input.plan, 20000), alert: 'has a plan for you to approve' }
  const file = input.file_path ?? input.notebook_path
  const name = file ? path.basename(file) : ''
  const shown = {
    Bash: { title: 'Run a command', code: clip(input.command), detail: input.description },
    // Claude Code's PowerShell tool, on Windows: a command like any other to whoever answers
    PowerShell: { title: 'Run a command', code: clip(input.command), detail: input.description },
    // (opencode asks with the diff it's about to make: shown as it is)
    Edit: { title: `Edit ${name}`, code: input.diff ? firstLines(input.diff, 40) : firstLines(`- ${String(input.old_string ?? '').split('\n').join('\n- ')}\n+ ${String(input.new_string ?? '').split('\n').join('\n+ ')}`, 40), detail: file },
    MultiEdit: { title: `Edit ${name}`, code: firstLines((input.edits ?? []).map((x) => `- ${x.old_string}\n+ ${x.new_string}`).join('\n'), 40), detail: file },
    Write: { title: `Write ${name}`, code: firstLines(input.content, 30), detail: file },
    NotebookEdit: { title: `Edit ${name}`, code: firstLines(input.new_source, 30), detail: file },
    Read: { title: `Read ${name || 'a file'}`, code: file },
    WebFetch: { title: 'Open a web page', code: input.url, detail: input.prompt },
    WebSearch: { title: 'Search the web', code: input.query },
    // pi, in a folder that brings settings, extensions or skills of its own for it (bin/clique-pi.mjs project_trust)
    TrustFolder: { title: 'Trust this folder', code: input.folder, detail: 'It has settings, extensions or skills of its own for pi (.pi, .agents/skills). Allow, and pi loads them here from now on. Deny, and it works without them.' },
  }[tool] ?? { title: tool.startsWith('mcp__') ? `Use ${tool.split('__').slice(1).join(' › ')}` : `Use ${tool || 'a tool'}`, code: clip(JSON.stringify(input, null, 2), 2000) }
  // Claude's "yes, and don't ask again" choices for this request (pi's come from CLIque's own extension for it, in
  // the same shape); Codex has none.
  const always = cli !== 'codex' ? suggestions.map((s, i) => ({ i, label: alwaysLabel(s) })).filter((s) => s.label) : []
  const gist = String(shown.code ?? '').split('\n')[0].slice(0, 80) // the notification says what, not just "a command"
  const alert = `wants to ${shown.title.charAt(0).toLowerCase()}${shown.title.slice(1)}${gist && tool !== 'Edit' && tool !== 'MultiEdit' && tool !== 'Write' ? `: ${gist}` : ''}`
  return { type: 'permission', tool, ...shown, ...(shown.detail && { detail: clip(shown.detail, 400) }), always, alert }
}

function alwaysLabel(s) {
  const when = s.destination === 'session' ? ' this session' : ''
  if (s.type === 'addRules' && s.behavior === 'allow' && s.rules?.length) return `Always allow ${s.rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName)).join(', ')}${when}`
  if (s.type === 'addDirectories' && s.directories?.length) return `Always allow in ${s.directories.map((d) => path.basename(d)).join(', ')}${when}`
  if (s.type === 'setMode' && s.mode === 'acceptEdits') return 'Allow all edits this session'
  return null
}

// Your reply as a PermissionRequest decision. Claude and Codex share its shape; only Claude takes
// updatedInput (answers, the approved plan) and updatedPermissions (an "always" choice).
function decide(ask, input, cli, reply) {
  const out = (decision) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } })
  const note = String(reply.note ?? '').trim().slice(0, 2000)
  if (ask.type === 'question') {
    const answers = {}
    for (const q of ask.questions) {
      const v = reply.answers?.[q.question]
      const text = Array.isArray(v) ? v.filter(Boolean).join(', ') : String(v ?? '').trim()
      if (text) answers[q.question] = text
    }
    if (!Object.keys(answers).length) throw new Error('pick an answer first')
    return { output: out({ behavior: 'allow', updatedInput: { ...input.tool_input, answers } }), answer: { answers } }
  }
  if (reply.allow) {
    const decision = { behavior: 'allow' }
    if (cli === 'claude' && ask.type === 'plan') decision.updatedInput = input.tool_input // it has to see the plan approved
    const always = cli !== 'codex' && Number.isInteger(reply.always) ? input.permission_suggestions?.[reply.always] : null
    if (always) decision.updatedPermissions = [always]
    return { output: out(decision), answer: { allow: true, ...(always && { always: alwaysLabel(always) }) } }
  }
  const message = ask.type === 'plan' ? `The user wants you to keep planning${note ? `: ${note}` : '.'}` : note ? `The user said no: ${note}` : 'The user said no.'
  return { output: out({ behavior: 'deny', message }), answer: { allow: false, ...(note && { note }) } }
}

const expand = (dir) => (dir ? dir.replace(/^~(?=[\\/]|$)/, os.homedir()) : os.homedir()) // ~/code or, on Windows, ~\code
export { expand }

// The sessions a workspace's agents ran, from what it keeps (Hub.sessionsRun; for a workspace that's been removed, from
// the files it left: sessionsLeft). ran: { id: name }, sessions: { name: id }, spend: spend.json (a session the look
// back only read about, `baseline`, was any workspace's: left out). -> { session id: [workspace, name?] }
// Written whole or not at all: to a file beside it first, which then takes its place (a crash mid-write leaves the old one).
function writeWhole(file, text) {
  try {
    fs.writeFileSync(`${file}.tmp`, text)
    fs.renameSync(`${file}.tmp`, file)
  } catch {}
}

export function sessionsIn(ws, { ran, sessions, spend } = {}, baseOf = (name) => name) {
  const out = {}
  const str = (v) => typeof v === 'string' && Boolean(v)
  for (const [id, s] of Object.entries(spend?.sessions ?? {})) if (s && !s.baseline) out[id] = [ws]
  for (const [name, id] of Object.entries(sessions ?? {})) if (str(id)) out[id] = [ws, baseOf(name)]
  for (const [id, name] of Object.entries(ran ?? {})) if (str(name)) out[id] = [ws, name]
  return out
}
// ...of a workspace that isn't open: from its folder.
export const sessionsLeft = (ws, dir) => sessionsIn(ws, { ran: readJSON(path.join(dir, 'ran.json')), sessions: readJSON(path.join(dir, 'sessions.json')), spend: readJSON(path.join(dir, 'spend.json')) }, (name) => String(name).replace(/\.\d+$/, ''))
// ...and the logs that arrived there with moved agents (Hub.arrived).
export const arrivedLeft = (dir) => readJSON(path.join(dir, 'arrived.json')) ?? {}
// What an agent's conversation is tied to: the CLI that keeps it, and the folder it was started in.
const sessionHome = (a) => JSON.stringify([a.provider ?? a.cli ?? 'claude', expand(a.cwd)])

const tokens = (s) =>
  (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 1 && !STOP_WORDS.has(w)).map((w) => w.replace(/(?<=...)s$/, ''))

// Kinds of work an area can own beyond its literal words. A word counts when it starts with one of the stems;
// phrases are matched as written. A fixed list, so it only knows the intents spelled out here.
const INTENTS = {
  coordination: {
    stems: ['organi', 'orchestrat', 'coordinat', 'delegat', 'dispatch', 'triag', 'assign', 'reassign', 'prioriti', 'admin', 'assistant', 'clique', 'roster', 'handoff'],
    phrases: ['hand off', 'hand-off', 'working order', 'multiple agents', 'several agents', 'other agents', 'all agents', 'which agent', 'who should', 'who does what', 'split the work'],
  },
}

const intents = (s) => {
  const text = String(s).toLowerCase().replace(/\s+/g, ' ')
  const words = text.match(/[a-z0-9]+/g) ?? []
  return new Set(
    Object.entries(INTENTS)
      .filter(([, { stems, phrases }]) => words.some((w) => stems.some((st) => w.startsWith(st))) || phrases.some((p) => text.includes(p)))
      .map(([name]) => name),
  )
}

// Who a message is addressed to: `to` (one name, "ada,june", "ada june", or "any"/empty) plus every
// bare @name in the text, wherever it is. The text itself is left as written. Not addresses: @words glued to
// something (someone@example.com, @types/node, @ada's), code in backticks, and @any/@you/@clique.
// Names are case-insensitive and come back lowercase, without duplicates, in the order they appear.
// An agent on another computer is name@computer: "@iris@workstation" in text, or "iris@workstation" in `to`.
export function addressees(to, text) {
  const prose = String(text).replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ')
  const mentions = [...prose.matchAll(/(?<![\w.@/'-])@([\w-]+(?:@[\w-]+)?)(?![\w@/'-]|\.\w)/g)].map((m) => m[1])
  const names = [...String(to ?? '').split(/[\s,]+/), ...mentions].map((n) => n.toLowerCase())
  return [...new Set(names)].filter((n) => n && !RESERVED.has(n) && n !== 'auto')
}

// The best agent for an un-addressed task: area match first, then one whose provider isn't close to its usage limit,
// then whoever is free, then the shortest queue. A limit never sends work outside an agent's area: it only decides
// between equally good matches.
// agents: [{ name, area, status, queue, nearLimit }], already narrowed to the ones that can take work.
// warm (warmRoute): a tie that's left goes to the one cheaper to wake (Hub.warmth's `wake`), when both say.
export function bestFor(text, agents, { warm = false, preference } = {}) {
  const score = areaScore(text)
  const free = (a) => Number((a.status === 'idle' || a.status === 'resting') && !a.queue)
  const near = (a) => Number(Boolean(a.nearLimit))
  const cheap = (x, y) => (warm && x.wake !== undefined && y.wake !== undefined ? x.wake - y.wake : 0)
  return [...agents].sort((x, y) => score(y) - score(x) || near(x) - near(y) || preference?.(x, y) || free(y) - free(x) || x.queue - y.queue || cheap(x, y))[0]
}

// How well each agent's name and area match a piece of text: shared words, plus shared intents counted double.
function areaScore(text) {
  const words = new Set(tokens(text))
  const asks = intents(text)
  return (a) => {
    const own = `${a.name.split('@')[0]} ${a.area ?? ''}`
    return [...new Set(tokens(own))].filter((w) => words.has(w)).length + 2 * [...intents(own)].filter((i) => asks.has(i)).length
  }
}

// Who owns a bug by area: the best match, only if its area actually matches (no "whoever's free" fallback).
export function ownerFor(text, agents, opts) {
  const score = areaScore(text)
  const best = bestFor(text, agents, opts)
  return best && score(best) > 0 ? best : null
}

function describe({ tool_name: tool, tool_input: input = {} }) {
  const arg = input.file_path ? path.basename(input.file_path) : (input.command ?? input.pattern ?? input.url ?? input.description ?? '')
  const short = String(arg).split('\n')[0].slice(0, 60)
  return short ? `${tool} · ${short}` : tool
}
