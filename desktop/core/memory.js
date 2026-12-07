// Workspace memory: what a workspace keeps for every conversation its agents have there. A decision ("deploys go through
// staging first"), a preference of yours, a gotcha a teammate starting next week would need. Not news: what's only for
// now is a note (clique note, the board), which rolls off; a memory stays until you take it out.
//
// A workspace keeps its own, in memory.json beside its chat: { next, items: [{ id, text, by, at, from? }] } (by: 'you',
// or the agent that kept it; from: the message it was kept from; next: the id the next one gets, so no id is ever given
// twice and a line in the chat that says one was kept never points at another). How it's used is the workspace's, in config.json:
//   "memory": "off"     its agents start without it. What's kept stays, and comes back when it's on again.
//             "use"     its agents get it, and only you add to it (the default)
//             "learn"   its agents get it and add to it too (clique remember), each one said in the chat
//   "cliMemory": true   each CLI keeps its own memory as well: Claude Code's auto memory (per folder), Codex's memories
//                       (for all your projects). Without it they're off for the workspace's agents: there's one memory,
//                       the workspace's, and what your own sessions remember stays out of theirs.
// An agent can go without it whatever its workspace says ("memory": "ignore" in its definition): a reviewer who should
// look with fresh eyes. Its CLI's own memory is off for it then too.
//
// How it reaches an agent (Hub.memoryFor, Hub.memoryNews): a new conversation has it in its instructions, as it is then.
// A conversation already going keeps its instructions as they were (its cache stays good, and Codex reads them only at
// the start anyway), and what changed since comes with the next message it gets, once. No Electron in here.
import fs from 'node:fs'
import { defused } from './framing.js'

export const MODES = ['off', 'use', 'learn']
export const memoryMode = (value) => (MODES.includes(value) ? value : 'use')
export const ITEM_MAX = 300 // characters in one memory: one fact
export const MAX = 40 // memories in one workspace: every agent carries them all, every turn

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const same = (a, b) => squash(a).toLowerCase() === squash(b).toLowerCase()

// One memory as an agent reads it: on one line, who kept it, and nothing in it that passes for one of CLIque's lines.
const line = (m) => `- ${defused(squash(m.text))} (${m.by === 'you' ? 'the user' : `@${m.by}`})`

// Who said what, as a conversation was given it: id -> text.
export const textsOf = (items) => Object.fromEntries((items ?? []).map((m) => [m.id, m.text]))

const ADD = `Add to it with clique remember "<fact>": a decision, a preference of the user's, or a gotcha a teammate starting next week would need, that the repo doesn't already say. One fact each, under ${ITEM_MAX} characters. What's only for now goes in clique note.`
const USER_ONLY = 'Only the user adds to it: when something should be kept, suggest it to them.'

// The part of an agent's instructions that is the workspace's memory. Nothing when there's nothing to say: no memory
// kept, and nothing for the agent to add.
export function memoryPrompt(items = [], { learn = false } = {}) {
  if (!items.length && !learn) return ''
  return [
    "This workspace's memory: facts the user and your teammates kept for every conversation here, oldest first. Go by them unless the user, your instructions or a channel's brief say otherwise, and tell the user when one turns out to be wrong.",
    items.length ? items.map(line).join('\n') : '(nothing kept yet)',
    learn ? ADD : USER_ONLY,
  ].join('\n')
}

// What changed between what a conversation was given and what it should have now, as one of CLIque's lines.
// had: { has: { id: text }, learn } (nothing given: an empty one). now: { items, learn }, or null when the memory is off
// for this agent. -> the line, or '' when there's nothing new.
export function memoryNews(had, now) {
  const has = had?.has ?? {}
  const knew = Object.keys(has).length > 0 || Boolean(had?.learn)
  if (!now) return knew ? "[clique] This workspace's memory is off for you now: don't go by what it said, and don't add to it." : ''
  const items = now.items ?? []
  // given nothing before: the whole of it, as a new conversation's instructions would have it
  if (!knew) return memoryPrompt(items, now) && `[clique] ${memoryPrompt(items, now)}`
  const added = items.filter((m) => !Object.hasOwn(has, m.id))
  const changed = items.filter((m) => Object.hasOwn(has, m.id) && has[m.id] !== m.text)
  const gone = Object.entries(has).filter(([id]) => !items.some((m) => m.id === id))
  const learn = Boolean(now.learn) !== Boolean(had.learn)
  if (!added.length && !changed.length && !gone.length && !learn) return ''
  return [
    "[clique] This workspace's memory changed since you last heard.",
    ...(added.length ? [`Kept now:\n${added.map(line).join('\n')}`] : []),
    ...(changed.length ? [`Changed, and says now:\n${changed.map(line).join('\n')}`] : []),
    ...(gone.length ? [`No longer kept, so don't go by it:\n${gone.map(([, text]) => `- ${defused(squash(text))}`).join('\n')}`] : []),
    ...(learn ? [now.learn ? ADD : USER_ONLY] : []),
  ].join('\n')
}

// A workspace's memories, in memory.json. A file that can't be read is left as it is, and nothing is kept until it can
// be (saving over it would lose what it held).
export class Memory {
  constructor(file) {
    this.file = file
    this.all = []
    this.next = 1
    this.broken = false
    let text = null
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {}
    if (text === null) return
    try {
      const data = JSON.parse(text)
      // (one that isn't a memory, in a file edited by hand, is left out)
      this.all = (Array.isArray(data?.items) ? data.items : [])
        .filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string' && squash(m.text))
        .map((m) => ({ ...m, text: squash(m.text), by: typeof m.by === 'string' && m.by ? m.by : 'you' }))
      this.next = Math.max(1, Math.floor(Number(data?.next)) || 1)
    } catch {
      this.broken = true
    }
  }

  get items() {
    return this.all
  }

  save() {
    if (this.broken) throw new Error("memory.json can't be read, so nothing is kept until it's fixed or removed")
    const tmp = `${this.file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(tmp, JSON.stringify({ next: this.next, items: this.all }, null, 2) + '\n')
      fs.renameSync(tmp, this.file)
    } catch (e) {
      fs.rmSync(tmp, { force: true })
      throw e
    }
  }

  // One memory's words, checked: one fact, short. -> the words as they're kept
  static check(text) {
    text = squash(text)
    if (!text) throw new Error('nothing to remember')
    if (text.length > ITEM_MAX) throw new Error(`not kept: a memory is one fact, and this one is ${text.length.toLocaleString('en-US')} characters (keep it under ${ITEM_MAX}). Put the details in a file in the repo, and remember where it is.`)
    return text
  }

  // The list as it is now, written. One that can't be written leaves it as it was (next: the id counter before this).
  commit(list, next = this.next) {
    const was = this.all
    this.all = list
    try {
      this.save()
    } catch (e) {
      ;[this.all, this.next] = [was, next]
      throw e
    }
  }

  // -> a new id, never given before
  takeId() {
    const id = Math.max(this.next, this.all.reduce((n, m) => Math.max(n, Number(m.id) || 0), 0) + 1)
    this.next = id + 1
    return String(id)
  }

  // A new memory. -> it
  add({ text, by = 'you', from } = {}) {
    if (this.broken) this.save() // (says why)
    text = Memory.check(text)
    const had = this.all.find((m) => same(m.text, text))
    if (had) throw new Error(`already kept (#${had.id})`)
    if (this.all.length >= MAX) throw new Error(`not kept: this workspace's memory is full (${MAX}). Take out what's no longer true in its settings first.`)
    const next = this.next
    const m = { id: this.takeId(), text, by, at: Date.now(), ...(from && { from: String(from) }) }
    this.commit([...this.all, m], next)
    return m
  }

  // A memory goes. -> it, or null when there's none by that id
  remove(id) {
    const m = this.all.find((x) => x.id === String(id))
    if (!m) return null
    this.commit(this.all.filter((x) => x !== m))
    return m
  }

  // The list as the settings sheet has it: [{ id?, text }] in order. One with an id it had keeps who kept it and when
  // (its words may be new); one without is yours. All of it is checked before anything changes.
  // -> { removed: the ids that went }
  replace(list = []) {
    if (this.broken) this.save()
    const byId = new Map(this.all.map((m) => [m.id, m]))
    const out = []
    for (const x of list) {
      const text = Memory.check(x?.text)
      if (out.some((m) => same(m.text, text))) continue // (the same thing twice: once)
      const was = x?.id !== undefined && byId.get(String(x.id))
      out.push(was ? { ...was, text } : { id: '', text, by: 'you', at: Date.now() })
    }
    if (out.length > MAX) throw new Error(`a workspace keeps up to ${MAX} memories: take out ${out.length - MAX}`)
    const next = this.next
    for (const m of out) if (!m.id) m.id = this.takeId()
    const kept = new Set(out.map((m) => m.id))
    const removed = this.all.filter((m) => !kept.has(m.id)).map((m) => m.id)
    this.commit(out, next)
    return { removed }
  }
}
