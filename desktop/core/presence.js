// Only merged intervals are kept. Linked computers exchange a short-lived signal, not an activity history.
import fs from 'node:fs'
import { replaceFile } from './keep.js'

const MINUTE = 60000
const RETAIN = 30 * 86400000

export function recordPresence(history, at, present) {
  const cutoff = at - RETAIN
  history.since = Math.max(cutoff, Math.min(at, history.since ?? at))
  const intervals = history.intervals
  while (intervals.length && intervals[0][1] <= cutoff) intervals.shift()
  if (intervals.length) intervals[0][0] = Math.max(cutoff, intervals[0][0])
  // Never bridge a sleep, crash or a gap between launches.
  if (history.active && history.at < at) {
    const end = Math.min(at, history.at + MINUTE)
    const last = intervals.at(-1)
    if (last?.[1] === history.at) last[1] = end
    else if (end > cutoff) intervals.push([Math.max(history.at, cutoff), end])
  }
  history.at = at
  history.active = present
  return history
}

export function monitorPresence(clique, monitor, file) {
  let history = { intervals: [] }
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (Array.isArray(saved.intervals) && saved.intervals.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
      history = { since: saved.since, intervals: saved.intervals }
    }
  } catch {}
  let locked = false
  let asleep = false
  function sample() {
    const now = Date.now()
    const wasHere = Boolean(clique.presentUntil)
    const wasActive = history.active
    const here = !locked && !asleep && monitor.getSystemIdleTime() < 300
    clique.presentUntil = here ? now + 90000 : 0
    const linked = [...clique.links.values()].some((l) => l.peer && l.state?.presentUntil > now && l.state.presentUntil <= now + 120000)
    // While away there is no interval to extend or heartbeat to renew.
    if (!here && !linked && wasActive === false && history.since >= now - RETAIN) return
    clique.presence = recordPresence(history, now, here || linked)
    try {
      replaceFile(file, JSON.stringify({ since: history.since, intervals: history.intervals }))
    } catch {} // a read-only home still gets the current session
    if (clique.links.size && (here || wasHere)) clique.pushComputer()
    if (history.active || wasActive !== history.active) clique.changed()
  }
  monitor.on('lock-screen', () => { locked = true; sample() })
  monitor.on('unlock-screen', () => { locked = false; sample() })
  monitor.on('suspend', () => { asleep = true; sample() })
  monitor.on('resume', () => { asleep = false; sample() })
  sample()
  return setInterval(sample, MINUTE).unref()
}
