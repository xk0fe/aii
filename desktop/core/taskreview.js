// Only the task's own saved links are eligible. File names in prose may refer to a previous
// installation, so resolve the basename in this computer's attachments folder, never the typed path.
import path from 'node:path'
import { evidence, preview } from './evidence.js'

const ATTACHED = /(?:~|(?:[A-Za-z]:)?(?:[\\/][^\s\\/]+)*)[\\/]\.clique[\\/]attachments[\\/]([^\s\\/<>"]+?\.(?:png|jpe?g|gif|webp|mp4|mov))(?=$|[\s,;:.)'"\x60\]])/gi
const PR = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\b/gi

export function pullLinks(t) {
  const links = new Map()
  for (const text of [t.repoRef?.url, t.fix, t.checked, t.unchecked, ...(t.log ?? []).map((l) => l.text)]) {
    for (const [, name, n] of String(text ?? '').matchAll(PR)) {
      const number = Number(n)
      if (!Number.isSafeInteger(number) || !number || name.split('/').some((part) => /^\.+$/.test(part))) continue
      const url = `https://github.com/${name}/pull/${number}`
      links.set(url.toLowerCase(), { name, number, url })
    }
  }
  return [...links.values()]
}

export function reviewTicket(t, dir) {
  const files = new Map()
  const cleaned = {}
  for (const key of ['body', 'report', 'summary', 'fix', 'checked', 'unchecked']) {
    const text = t[key]
    if (!text || !text.includes('attachments')) continue
    cleaned[key] = text.replace(ATTACHED, (_, name) => {
      if (!name.includes(':') && !name.includes('\0')) {
        const file = path.join(dir, name)
        if (!files.has(file)) files.set(file, { path: file, name, kind: /\.(mov|mp4)$/i.test(name) ? 'video' : 'image', request: ['body', 'report', 'summary'].includes(key) })
      }
      return ''
    }).replace(/\b(?:screenshots?|attachments?|images?):\s*(?:\([^)]*\)\s*|and\s*|[,;]\s*)*\./gi, '').replace(/\(\s*\)/g, '').trim()
  }
  const pulls = pullLinks(t)
  return { ...t, ...(pulls.length && { reviewPulls: pulls }), ...(files.size && { reviewFiles: [...files.values()], reviewText: cleaned }) }
}

// Several PRs can be linked from the same report. Share discovery between those reads and
// nearby reviews, but invalidate when the workspace changes or a scan fails.
const scans = new WeakMap()
function reviewRepos(pulls, folder, others) {
  const key = JSON.stringify([folder, others])
  const last = scans.get(pulls)
  if (last?.key === key && last.expires > Date.now()) return last.repos
  const repos = Promise.resolve(pulls.discover(folder, others))
  scans.set(pulls, { key, repos, expires: Date.now() + 30000 })
  repos.catch(() => {
    if (scans.get(pulls)?.repos === repos) scans.delete(pulls)
  })
  return repos
}

// This read path also handles closed or merged requests. It never refreshes the PR inbox,
// updates task status, or relaxes the open-head checks required for comments and merges.
export async function readReviewPull(pulls, t, url, folder, others) {
  const ref = pullLinks(t).find((p) => p.url === url)
  if (!ref) throw new Error('This link changed. Reopen the review.')
  const repo = (await reviewRepos(pulls, folder, others)).find((r) => r.host === 'github.com' && r.name.toLowerCase() === ref.name.toLowerCase())
  if (!repo) throw new Error('This repository is outside the workspace.')
  const forge = pulls.forge(repo)
  const [info, diff] = await Promise.all([forge.reviewInfo(ref.number), forge.readFiles(ref.number)])
  const images = evidence(info.body ?? '').images
  const checks = (info.statusCheckRollup ?? []).map((row) => {
    const result = row.conclusion || row.state
    const ms = Date.parse(row.completedAt) - Date.parse(row.startedAt)
    const status = result === 'SUCCESS' ? 'passed' : ['SKIPPED', 'NEUTRAL', 'CANCELLED'].includes(result) ? 'skipped'
      : !result || ['PENDING', 'EXPECTED'].includes(result) ? 'running' : 'failed'
    return { name: row.name || row.context || 'CI', status, ms: ms > 0 ? ms : null }
  })
  return { ...ref, ...diff, state: info.state, additions: info.additions, deletions: info.deletions, checks,
    pictures: images.map((image) => image.alt || 'PR screenshot'),
    picture: (i) => images[i] && preview(forge, { sha: info.headRefOid }, images[i].src) }
}
