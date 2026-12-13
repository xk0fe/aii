// Desktop-only projection. Never add a second workspace's data to a hub snapshot
// (those snapshots are also sent to phones and linked computers).
import { BROKEN } from './config.js'
import { splitReport } from './tickets.js'

export function vibeSettings(data) {
  const enabled = data?.vibe?.enabled === true
  return { enabled, mode: enabled && data.vibe.mode === 'vibe' ? 'vibe' : 'ide' }
}
export const inVibe = (data) => vibeSettings(data).mode === 'vibe'

export function setVibe(clique, patch) {
  if (clique.config.broken) throw new Error(BROKEN)
  const { data } = clique.config
  const next = vibeSettings({ vibe: { ...vibeSettings(data), ...patch } })
  data.vibe = next
  clique.config.save()
  clique.changed()
  return next
}

export const VIBE_PROMPT =
  "The user sees only their chat with you. Plan work and hand it out yourself. Never ask the user which agent or channel to use. Offer a workspace when a request names a folder that isn't one. Say in one short line what you started; results and questions reach the user by themselves. Write plain sentences, no file paths or commands unless asked."

// Use a turn reminder so switching doesn't restart Q, even in a resumed session.
export function vibeReminder(config, agent) {
  if (!agent.system || !inVibe(config)) return ''
  return `[clique] Vibe mode for this turn. ${VIBE_PROMPT}
Use clique app workspaces to find projects. Offer a new project with clique app workspace add. If the user chooses Just this once, do the work here. For another project, use clique app workspace use <name> to pass the request to its Q. Tell the user in one line after delivery. Never switch projects for them. Track work as tasks, name the task in each hand-off, and leave acceptance to the user.`
}

// A hand-off can open its own ticket even when it's a step of an existing
// task. Only use an explicit task reference or a matching name and number.
// A bare #N (often a PR) must not combine two unrelated plans.
function handoffParent(t, text, tickets) {
  const first = text.split('\n')[0]
  const refs = [...first.matchAll(/#(\d+)\b(?!@)/g)]
  if (refs.length !== 1) return
  const [ref] = refs
  const key = ref[1] + (t.home ? '@' + t.home : '')
  const parent = tickets.get(key)
  if (!parent?.title || parent === t || /\b(?:pr|pull request)\s*$/i.test(first.slice(0, ref.index))) return
  const topic = parent.title.split(/:\s+/)[0]
  const title = parent.short || topic
  const before = first.slice(0, ref.index).trimEnd().toLowerCase()
  const after = first.slice(ref.index + ref[0].length).trimStart().toLowerCase()
  const named = [title, topic].some((name) =>
    before.endsWith(name.toLowerCase() + ' (') || after.startsWith('(' + name.toLowerCase() + ')'),
  )
  if (named || /^(?:please\s+)?task$/.test(before)) return { planKey: key, planTitle: '#' + ref[1] + ' ' + title }
}

function handoffLabel(text) {
  const request = text
    .replace(/^task\s+(?=#\d+\s+and\s+#\d+)/i, 'Tasks ')
    .replace(/^(?:heads[- ]up (?:for|on) |task\s+|(?=#))#?\d+\s*(?:\([^)]*\)|is yours)?\s*[:.,–-]?\s*/i, '')
    .replace(/^(?:the )?user (?:likes|approved|loves) [^.!?]+[.!?]\s+/i, '')
    .replace(/^(?:the )?user (?:requires|wants|asks for)\s+/i, '')
    .replace(/^(?:please\s+)?(?:clique\s+(?:send|ask)\s+\S+\s+)?["“]?/i, '')
    .split(/\n|[.!?]\s|`|https?:\/\/|\bclique\s+|\s--/i)[0]
    .replace(/^[^:]+:\s*\(1\)\s*/, '')
    .trim()
  if (/^(?:(?:automatic task|npm|pnpm|npx|git|node|bash)\b|\/|\$)/i.test(request)) return ''
  // Prefer a complete clause to a word limit in the middle of a thought.
  const clause = request.split(/[:;,]\s|\s\(/)[0]
  const words = (clause.split(/\s+/).length >= 3 ? clause : request).split(/\s+/)
  let label = words.slice(0, 8).join(' ').replace(/[:.,;"”]+$/, '')
  if (words.length > 8) label = label.replace(/\s+(?:and|the|a|an|to|for|of|with|on|in|not)$/i, '') + '…'
  return label.replace(/^./, (c) => c.toUpperCase())
}

export function projectForVibe({ workspace, agents, feed, tasks }) {
  const byId = new Map(feed.map((e) => [e.id, e]))
  const system = new Set(agents.filter((a) => a.system).map((a) => a.name))
  const replies = new Map(feed.filter((e) => e.kind === 'reply').map((e) => [e.re, e]))
  const seen = new Set()
  const visible = feed.filter((e) => {
    if (e.kind === 'ask') return !e.answer || !e.ask?.offer || !e.answer.allow || e.answer.failed
    if (e.kind === 'event') return Boolean(e.memory || e.limit || e.spend || e.vibe)
    if (e.kind === 'msg') {
      if (e.held) return true
      if (e.from !== 'you' || e.clique || e.ticket != null || e.scheduled) return false
      if (e.sendId && seen.has(e.sendId)) return false
      if (e.sendId) seen.add(e.sendId)
      return true
    }
    if (e.kind !== 'reply' || e.empty) return false
    const origin = byId.get(e.re)
    return (
      e.to === 'you' || (origin?.from === 'you' && !origin.clique && (origin.vibe || (!origin.channel && !origin.scheduled && origin.ticket == null)))
    )
  })
  const byKey = new Map(tasks.tickets.map((t) => [t.key ?? String(t.id), t]))
  const tickets = tasks.tickets.filter((t) => ['fixing', 'check'].includes(t.status) || (t.status === 'done' && t.fix && !t.dupOf))
  const plans = tickets.map((t) => {
    const key = t.key ?? String(t.id)
    const messages = feed.filter((e) => e.kind === 'msg' && !e.held && !e.dropped && !e.answers && String(e.ticket ?? e.forTask) === key && e.to && !system.has(e.to))
    // A generated title can outlive the original message in the feed.
    const handoff = messages.find((e) => e.newTask || (system.has(e.from) && e.text && e.text === t.report))
    const source = handoff?.text || (system.has(t.by) && t.report)
    const label = source && (handoffLabel(t.summary || source) || t.short || 'Work in progress')
    const steps = messages.map((e) => ({
      name: e.to,
      text: e === handoff ? label : e.text?.split('\n')[0].slice(0, 120),
      at: e.ts,
      done: Boolean(e.answered || replies.has(e.id)),
      queued: e.queued,
    }))
    if (!source || (t.report && splitReport(t.report).title !== t.title)) return { ...t, key, steps }
    const parent = handoffParent(t, source, byKey)
    return { ...t, key, steps, planTitle: t.short || label, stepTitle: label, ...parent }
  })
  return {
    id: workspace.id,
    name: workspace.name,
    feed: visible.map((e) => {
      if (!e.sentTo) return e
      const request = byId.get(e.requestId)
      const reply = replies.get(e.requestId)
      // Keep the card immediately after Q's confirmation once the reply arrives.
      return { ...e, quote: request?.text, ts: reply ? Math.max(e.ts, reply.ts + 1) : e.ts }
    }),
    tickets: plans,
    agents: agents.map(({ name, avatar, system, status, on, since, activity, onTask, ticket, cloneOf, home }) => ({
      name,
      avatar,
      system,
      status,
      on,
      since,
      activity,
      onTask,
      ticket,
      cloneOf,
      home,
    })),
  }
}

const cached = new WeakMap()
// The hub emits changes for local activity. A linked computer replaces the
// snapshot for just the affected workspace, independently of the hub.
function backgroundProject(clique, hub) {
  const inputs = [clique.settings.hidden, clique.me.slug]
  for (const link of clique.links.values()) {
    const remote = clique.linkedState(link, hub.ws)
    if (remote) inputs.push(link.slug, link.name, Boolean(link.peer), remote)
  }
  const last = cached.get(hub)
  if (last && last.inputs.length === inputs.length && inputs.every((value, i) => last.inputs[i] === value)) return last.project
  const project = projectForVibe(clique.snapshot(hub))
  if (!last) hub.once('change', () => cached.delete(hub))
  cached.set(hub, { inputs, project })
  return project
}

export function vibeState(clique, snapshot) {
  const settings = vibeSettings(clique.config.data)
  if (settings.mode !== 'vibe') return settings
  const projects = Array.from(clique.hubs.values(), (hub) =>
    hub === clique.screen ? projectForVibe(snapshot) : backgroundProject(clique, hub),
  )
  return { ...settings, projects }
}

export async function sendVibe(clique, hub, text, images, { forwarded = false, fresh = false } = {}) {
  const direct = !forwarded && /^@([\w-]+(?:@[\w-]+)?)(?=[\s,:]|$)/.exec(text.trimStart())
  // A workspace hosted on a linked computer has only its remote Q. Never
  // forward a request across computers on behalf of another agent.
  const local = hub.systemAgent()
  const remote = !direct && !local && !forwarded && clique.snapshot(hub).agents.find((a) => a.system && a.on && a.home)
  const to = direct ? direct[1].toLowerCase() : local?.name || remote?.name
  if (!to || (!direct && local?.off)) throw new Error('Turn on Q in this workspace to send a message, or start with @name.')
  return clique.send(to, text, images, { vibe: true, forwarded, fresh }, hub)
}

// Never infer the destination from the project currently on screen. IDs such as
// task 1 and approval IDs are local to the workspace that issued the card.
export async function vibeAction(clique, ws, op, id, arg) {
  if (!inVibe(clique.config.data)) throw new Error('Vibe mode is off.')
  if (!ws && !clique.screen && op === 'send') ws = clique.workspaceAction('create', null, { name: 'Default' }).id
  const hub = clique.hubs.get(ws)
  if (!hub) throw new Error('This workspace is no longer available.')
  switch (op) {
    case 'send':
      if (hub !== clique.screen) throw new Error('The project changed. Check the project and send again.')
      return sendVibe(clique, hub, id, arg.images, { fresh: arg.fresh })
    case 'answer':
      return clique.feedAction(id, 'answer', [arg], hub)
    case 'approve':
    case 'drop':
      return clique.feedAction(id, op, [], hub)
    case 'stop':
      return clique.stopTurns(id, {}, hub)
    case 'forget':
      return hub.forget(id)
    case 'accept':
    case 'sendBack':
    case 'reviewPull':
    case 'reviewPicture':
      return clique.ticket(op, id, arg, hub)
    default:
      throw new Error('Unknown Vibe action.')
  }
}
