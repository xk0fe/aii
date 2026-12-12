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
  const [info, diff, comments] = await Promise.all([
    forge.reviewInfo(ref.number), forge.readFiles(ref.number), forge.comments(ref.number).catch(() => []),
  ])
  const images = new Map()
  const base = `https://${repo.host}/${repo.name}/blob/${info.headRefOid}/`
  const limit = 64
  for (const text of [info.body, ...comments.map((c) => c.text)]) {
    if (images.size >= limit) break
    for (const image of evidence(text ?? '', limit).images) {
      if (images.size >= limit) break
      try {
        const url = new URL(image.src, base)
        if (url.protocol !== 'https:' || url.username || url.password) continue
        url.hash = ''
        // A raw link and the equivalent blob link are the same file.
        const id = url.href.replace('https://raw.githubusercontent.com/' + repo.name + '/', 'https://github.com/' + repo.name + '/blob/')
          .replace('https://github.com/' + repo.name + '/raw/', 'https://github.com/' + repo.name + '/blob/').replace(/\?raw=(?:true|1)$/, '')
        if (!images.has(id)) images.set(id, { id, alt: image.alt || 'PR screenshot', src: url.href })
      } catch {} // ignore a malformed link without losing the patch
    }
  }
  const pictures = [...images.values()]
  const checks = (info.statusCheckRollup ?? []).map((row) => {
    const result = row.conclusion || row.state
    const ms = Date.parse(row.completedAt) - Date.parse(row.startedAt)
    const status = result === 'SUCCESS' ? 'passed' : ['SKIPPED', 'NEUTRAL', 'CANCELLED'].includes(result) ? 'skipped'
      : !result || ['PENDING', 'EXPECTED'].includes(result) ? 'running' : 'failed'
    return { name: row.name || row.context || 'CI', status, ms: ms > 0 ? ms : null }
  })
  return { ...ref, ...diff, state: info.state, additions: info.additions, deletions: info.deletions, checks,
    pictures,
    picture: (i, thumbnail, id) => {
      const image = id ? images.get(id) : pictures[i]
      return image && preview(forge, { sha: info.headRefOid }, image.src, thumbnail)
    } }
}
