import { conflictFiles, resolution } from './resolution.js'

const transient = /time[ d]?out|timed out|network|resolve host|connect|ECONN|ENOTFOUND|socket|EOF|HTTP (?:429|5\d\d)/i
const approval = /review required|approv|protected branch|repository rule|changes requested/i
const reasons = {
  network: "GitHub didn't answer. Tried 3 times.",
  review: 'The repository needs an approving review from someone else.',
  changed: 'The request changed. Review the new version before merging.',
  interrupted: 'The app closed before it could confirm the merge. Check the request and try again.',
  rejected: 'The repository didn’t allow this merge. Check its rules and try again.',
}
export const merging = (t) => t?.merge?.state === 'merging'
export const methodsOf = (p) => p.methods ?? ['squash']

// Only progress and the receipt live on tickets. Never serialize a credential, pending write,
// authorization or a diff. After a restart an unfinished job needs another explicit press.
export function recoverMerges(book) {
  for (const t of book.open()) {
    if (t.merge?.state === 'later') {
      t.merge.state = 'needs'
      book.save()
      continue
    }
    if (!merging(t) && t.merge?.reason !== 'resolution') continue
    // Starting the first access check replaces the Undo deadline before any network call.
    const reason = !merging(t) ? 'changed' : t.merge.until ? 'undoInterrupted' : 'interrupted'
    const message = reason === 'undoInterrupted'
      ? `Nothing was sent to ${t.repoRef.repo.startsWith('gitlab.com/') ? 'GitLab' : 'GitHub'}. PR #${t.repoRef.number} is still open.`
      : reasons[reason]
    t.merge = { state: 'needs', reason, message }
    book.move(t.id, 'check', 'clique', t.merge.message)
  }
}

export class MergeQueue {
  constructor(pulls) {
    this.pulls = pulls
    this.hub = pulls.hub
    this.jobs = new Map()
    this.diffs = new Map()
    this.resolution = resolution
  }

  remember(p, prefs) {
    const repos = this.hub.config.repos ??= {}
    const entry = repos[p.repo.id] ??= {}
    if (Object.entries(prefs).every(([key, value]) => entry[key] === value)) return
    Object.assign(entry, prefs)
    if (prefs.method) for (const t of this.hub.tickets.open()) {
      if (t.repoRef?.repo === p.repo.id) t.repoRef.method = prefs.method
    }
    this.hub.saveConfig()
  }

  publish(t, merge) {
    t.merge = merge
    this.hub.tickets.save()
    this.hub.changed()
    return merge
  }

  start(t, p, arg) {
    if (this.jobs.has(t.id) || !p.sha || t.status !== 'check') throw new Error('Review the current request first.')
    const method = arg.method ?? t.repoRef.method ?? 'squash'
    if (!methodsOf(p).includes(method)) throw new Error('Choose an available merge method.')
    if (p.draft && !arg.ready || (p.checks === 'failed' || p.failed?.length) && !arg.anyway ||
        (p.checks === 'pending' || p.running?.length) && !arg.auto) {
      throw new Error('Review the checks or draft before merging.')
    }
    const job = { t, p: { ...p }, method, ready: arg.ready, anyway: arg.anyway, auto: arg.auto,
      comment: arg.post && String(arg.note || '').trim(), previous: t.merge }
    this.jobs.set(t.id, job)
    this.schedule(job, 5000)
    return this.publish(t, { state: 'merging', until: Date.now() + 5000, method, progress: `Merging #${p.number}…` })
  }

  undo(t) {
    const job = this.jobs.get(t.id)
    if (!job || !(t.merge?.until > Date.now())) return
    this.finish(job)
    this.publish(t, job.previous)
    return true
  }

  finish(job) {
    clearTimeout(job.timer)
    job.detach?.()
    this.jobs.delete(job.t.id)
  }

  dispose() {
    for (const job of this.jobs.values()) this.finish(job)
  }

  progress(job, progress) {
    const { t, method, account } = job
    if (t.merge?.progress !== progress) this.publish(t, { state: 'merging', method, account, progress })
  }

  schedule(job, delay, retry = false) {
    // Reset only after a successful poll or transition. A status read during
    // a retry doesn't establish that the failed operation itself recovered.
    if (!retry) job.retries = 0
    job.timer = setTimeout(() => this.run(job), delay)
    job.timer.unref()
  }

  fail(job, reason, message = reasons[reason], details) {
    const { t, account, method } = job
    this.finish(job)
    t.merge = { state: 'needs', reason, message, account, method, details: details?.slice(0, 400),
      ...(reason === 'conflict' && job.conflicts?.length && { files: job.conflicts }) }
    this.hub.tickets.move(t.id, 'check', 'clique', message)
    this.hub.changed()
  }

  later(t) {
    if (t.merge?.reason !== 'review' || this.jobs.has(t.id)) return
    const job = { t }
    this.jobs.set(t.id, job)
    job.timer = setTimeout(() => {
      this.finish(job)
      if (t.status === 'check' && t.merge?.state === 'later') this.publish(t, { ...t.merge, state: 'needs' })
    }, 3600000)
    job.timer.unref()
    this.publish(t, { ...t.merge, state: 'later' })
  }

  landed(job, commit) {
    const { t, p, account, method } = job
    this.finish(job)
    this.diffs.delete(t.id)
    t.repoRef.closed = true
    t.merge = { state: 'landed', account, method, commit, at: Date.now() }
    this.hub.tickets.move(t.id, 'done', 'you', `Merged by you as ${account} · ${method}${commit ? ' · ' + commit.slice(0, 7) : ''}`)
    this.pulls.items.delete(p.key)
    this.hub.postTask(t, 'you', 'done')
    this.hub.changed()
  }

  async run(job) {
    const current = () => this.jobs.get(job.t.id) === job
    if (!current()) return
    const { t, p } = job
    try {
      if (!job.forge) {
        this.progress(job, 'Checking access…')
        const { forge, account, tried, read } = await p.forge.writer(this.hub.config.repos?.[p.repo.id]?.account)
        if (!current()) return
        if (!forge) {
          const names = new Intl.ListFormat('en').format(tried)
          const onlyRead = read.length === tried.length && tried.length === 2
          const suffix = onlyRead ? ': both can only read.' : '.'
          return this.fail(job, 'access', `None of your GitHub accounts can change ${p.repo.name}.${names ? ' Tried ' + names + suffix : ''}`)
        }
        job.account = account
        job.forge = forge
        this.remember(p, { account })
      }
      const { forge } = job
      const info = await forge.status(p)
      if (!current()) return
      if (info.base !== p.base || t.repoRef.url !== p.url || t.repoRef.closed) return this.fail(job, 'changed')
      if (info.state === 'MERGED' && job.attempted && p.sha === info.sha) return this.landed(job, info.commit)
      if (info.state && info.state !== 'OPEN') return this.fail(job, 'changed')
      if (job.updating) {
        if (info.sha === p.sha) return this.wait(job, 'Updating the branch…')
        const commit = await forge.api(`${forge.root}/commits/${info.sha}`)
        if (!current()) return
        if (commit.parents?.length !== 2 || commit.parents[0].sha !== p.sha || commit.parents[1].sha !== job.updating) return this.fail(job, 'changed')
        delete job.updating
        this.adopt(job, info)
        return this.wait(job, 'Waiting for checks…')
      }
      if (job.resolving) {
        if (info.conflict || info.sha === p.sha) return this.unresolved(job)
        const diff = await this.resolution(p.repo.cwd, p.sha, info.baseSha, info.sha)
        if (!current()) return
        this.adopt(job, info)
        delete job.resolving
        if (!diff) return this.fail(job, 'changed')
        if (diff.length) {
          this.diffs.set(t.id, { sha: p.sha, files: diff })
          const what = diff.length === 1 ? `a conflict in ${diff[0].file}` : `conflicts in ${diff.length} files`
          return this.fail(job, 'resolution', `${t.fixer || t.owner} resolved ${what}. Check the fix before it merges.`)
        }
      }
      if (info.sha !== p.sha || t.repoRef.sha !== p.sha || t.repoRef.base !== p.base) return this.fail(job, 'changed')
      if (info.draft && (!job.ready || forge.lab)) return this.fail(job, 'changed')
      if (job.comment) {
        const comment = job.comment
        // A lost response is ambiguous. Never replay a public comment.
        job.comment = null
        try {
          await forge.comment(p, comment)
        } catch (err) {
          if (current()) this.fail(job, 'changed', 'Couldn’t confirm your comment. Check the discussion before merging.', err.message)
          return
        }
        if (!current()) return
        this.hub.tickets.note(t.id, 'you', `Commented on #${p.number} · ${comment}`)
      }
      if (info.draft) {
        if (job.markedReady) return this.fail(job, 'changed')
        await forge.ready(p)
        job.markedReady = true
        if (current()) this.schedule(job, 3000)
        return
      }
      if (info.conflict) {
        job.conflicts = await conflictFiles(p.repo.cwd, p.sha, info.baseSha)
        if (current()) return await this.conflict(job)
        return
      }
      if (info.behind && !forge.lab) {
        if (job.updated || !info.baseSha) return this.fail(job, 'changed')
        this.progress(job, 'Updating the branch…')
        await forge.update(p)
        job.updating = info.baseSha
        if (current()) this.schedule(job, 5000)
        return
      }
      if (info.checks === 'failed' && !job.anyway) {
        this.adopt(job, info, false)
        const why = job.updated ? `Checks failed after updating to ${p.base}` : 'Checks failed'
        const names = info.failed?.join(', ')
        return this.fail(job, 'checks', why + (names ? ': ' + names : '') + '.')
      }
      // Local auto-merge binds the user's permission to this head even across future pushes.
      if (info.checks === 'pending' || info.running?.length) {
        if (!job.auto && !job.updated && !job.ready) return this.fail(job, 'changed', 'Checks started running. Review them before merging.')
        return this.wait(job, 'Waiting for checks…')
      }
      if (['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(info.review)) return this.fail(job, 'review')
      this.progress(job, 'Merging…')
      job.attempted = true
      const commit = await forge.merge(p, job.method)
      if (current()) this.landed(job, commit)
    } catch (err) {
      if (!current()) return
      if (transient.test(err.message)) {
        job.retries = (job.retries ?? 0) + 1
        if (job.retries >= 3) return this.fail(job, 'network', undefined, err.message)
        this.progress(job, 'Trying again…')
        return this.schedule(job, job.retries * 40000, true)
      }
      if (job.resolving) return this.unresolved(job)
      const reason = approval.test(err.message) ? 'review' : /changed|HTTP 409/.test(err.message) ? 'changed' : 'rejected'
      this.fail(job, reason, undefined, err.message)
    }
  }

  wait(job, progress) {
    if ((job.deadline ??= Date.now() + 3600000) <= Date.now()) return this.fail(job, 'timeout', 'The branch or checks are still pending. Try again later.')
    this.progress(job, progress)
    this.schedule(job, 15000)
  }

  adopt(job, info, updated = true) {
    if (updated) job.updated = true
    job.anyway = false
    const { t, p } = job
    const { sha, checks, failed, running, draft, conflict } = info
    const fields = { sha, checks, failed, running, draft, conflict }
    Object.assign(p, fields)
    Object.assign(t.repoRef, fields)
    const item = this.pulls.items.get(p.key)
    if (item) Object.assign(item, fields)
  }

  unresolved(job) {
    const who = job.t.fixer || job.t.owner || 'the agent'
    const n = job.conflicts?.length
    const where = n ? ` in ${n} file${n === 1 ? '' : 's'}` : ''
    this.fail(job, 'conflict', `It conflicts with ${job.p.base}${where}, and ${who} couldn’t resolve it.`)
  }

  async conflict(job) {
    const { t, p } = job
    const owner = t.fixer || t.owner
    if (!owner || job.updated) return this.unresolved(job)
    job.resolving = true
    this.progress(job, `Waiting for ${owner} to resolve conflicts…`)
    const note = `#${p.number} conflicts with ${p.base}. Rebase it, resolve, push, and say what you changed.`
    await this.pulls.feedback(t, p, { to: owner }, note)
    if (this.jobs.get(t.id) !== job) return
    // Stay attached through queueing, pickup, and any permission prompts, including on a clone.
    // waitForReset settles the messages but preserves the turn id through "continue".
    // A batched turn's id can differ from the conflict message's own id.
    const turns = new Set()
    const pending = (msgs, turn) => {
      const msg = msgs?.find((m) => m.ticket === t.id)
      if (!msg) return false
      turns.add(turn ?? msg.id)
      return true
    }
    const done = () => {
      for (const a of this.hub.agents.values()) {
        if (pending(a.serving, a.current) || pending(a.expect?.msgs, a.expect?.id) ||
            pending(a.carry?.msgs, a.carry?.id) || pending(a.inbox) || pending(a.steering?.msgs)) return
        if (turns.has(a.carry?.id) || turns.has(a.expect?.id)) return
        if (!a.expect && (a.status === 'working' || a.status === 'waiting') && turns.has(a.current)) return
      }
      job.detach()
      clearTimeout(job.timer)
      this.schedule(job, 1000)
    }
    job.detach = () => this.hub.off('change', done)
    this.hub.on('change', done)
    job.timer = setTimeout(() => this.fail(job, 'timeout', 'Still waiting for conflict resolution after an hour. Check the request before trying again.'), 3600000)
    job.timer.unref()
    done()
  }
}
