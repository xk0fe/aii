// Read only the working trees this workspace knows. All provider traffic goes through the user's signed-in
// CLI. Never run a shell, change a checkout, or let a remote pick a host to send credentials to.
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

function run(bin, args, { cwd, body, token, localAuth } = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, GH_PROMPT_DISABLED: '1', GIT_OPTIONAL_LOCKS: '0' }
    if (localAuth || token) {
      delete env.GITHUB_TOKEN
      delete env.GH_TOKEN
      delete env.GH_DEBUG
      env.GH_HOST = 'github.com'
      if (token) env.GH_TOKEN = token
    }
    const child = execFile(bin, args, {
      cwd, timeout: 45000, maxBuffer: 32 * 1024 ** 2, windowsHide: true,
      encoding: 'buffer', env,
    }, (err, out, stderr) => {
      if (!err) return resolve(out.toString('utf8').trim())
      if (err.code === 'ENOENT') return reject(new Error(`Install ${bin} and run ${bin} auth login.`))
      reject(new Error(err.killed ? `${bin} timed out. Try refreshing.` : stderr.toString().trim().slice(0, 350) || `${bin} failed.`))
    })
    child.stdin.on('error', () => {}) // the command may exit before reading a request
    child.stdin.end(body && JSON.stringify(body))
  })
}

export function remoteOf(url) {
  const m = /^(?:https?:\/\/(?:[^/]*@)?|ssh:\/\/(?:git@)?|git@)(github\.com|gitlab\.com)[:/]([\w./-]+)$/i.exec(url)
  if (!m) return null
  const host = m[1].toLowerCase()
  const name = m[2].replace(/\/$/, '').replace(/\.git$/, '')
  const parts = name.split('/')
  if (parts.length < 2 || (host === 'github.com' && parts.length !== 2) || parts.some((x) => !x || /^\.+$/.test(x))) return null
  return { host, name, id: `${host}/${name.toLowerCase()}` }
}

const git = (cwd, ...args) => run('git', args, { cwd }).catch(() => '')
const topOf = (dir) => git(dir, 'rev-parse', '--show-toplevel')

async function roots(dir, children) {
  const top = await topOf(dir)
  if (top) return [top]
  if (!children || dir === os.homedir() || dir === path.parse(dir).root) return []
  // A workspace may be a folder of projects. Look one level down, never recurse through dependencies.
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const found = []
  for (const d of entries) {
    if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'node_modules') continue
    const child = path.join(dir, d.name)
    if (await fs.stat(path.join(child, '.git')).catch(() => null)) found.push(child)
  }
  return found
}

export async function repositories(folder, others) {
  const dirs = [...new Set([folder, ...others].filter(Boolean))]
  const tops = new Set((await Promise.all(dirs.map((d) => roots(d, d === folder)))).flat())
  const repos = new Map()
  for (const cwd of tops) {
    const origin = await git(cwd, 'remote', 'get-url', 'origin')
    const remote = remoteOf(origin)
    const id = remote?.id ?? `local:${cwd}`
    if (repos.has(id)) continue
    const [refs, upstream] = await Promise.all([
      git(cwd, 'for-each-ref', '--sort=-committerdate', '--format=%(refname:strip=2)%00%(objectname)%00%(subject)%00%(worktreepath)%00%(committerdate:unix)', 'refs/heads'),
      git(cwd, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'),
    ])
    const branches = refs.split('\n').filter(Boolean).map((line) => {
      const [branch, sha, title, tree, time] = line.split('\0')
      return { branch, sha, title, active: Boolean(tree), updated: Number(time) * 1000 }
    }).filter(({ branch }) => upstream ? `origin/${branch}` !== upstream : !['main', 'master'].includes(branch))
    repos.set(id, { id, name: path.basename(cwd), ...remote, cwd, branches })
  }
  return [...repos.values()]
}

const OPEN = `query($owner:String!, $name:String!, $endCursor:String) {
  viewer { login }
  repository(owner:$owner, name:$name) {
    squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed
    pullRequests(states:[OPEN], first:50, after:$endCursor, orderBy:{field:CREATED_AT,direction:ASC}) {
      nodes { number title body headRefName headRefOid baseRefName isCrossRepository author { login }
        assignees(first:100) { nodes { login } }
        reviewRequests(first:100) { nodes { requestedReviewer { ... on User { login } } } }
        updatedAt additions deletions changedFiles isDraft mergeable mergeStateStatus reviewDecision
        commits(last:1) { nodes { commit { statusCheckRollup { state contexts(first:50) { nodes {
          ... on CheckRun { name status conclusion }
          ... on StatusContext { context state }
        } } } } } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}`

export function checkNames(rows = []) {
  const failed = [], running = []
  for (const r of rows) {
    const result = r.conclusion || r.state
    if (['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(result)) continue
    const pending = !result || ['PENDING', 'EXPECTED'].includes(result)
    ;(pending ? running : failed).push(r.name || r.context || 'CI')
  }
  return { failed, running }
}

export function github(p) {
  const checks = p.commits?.nodes[0]?.commit.statusCheckRollup?.state
  return {
    number: p.number, title: p.title, body: p.body || '', author: p.author?.login, updated: Date.parse(p.updatedAt),
    assignees: p.assignees?.nodes.map((a) => a.login) ?? [],
    reviewers: p.reviewRequests?.nodes.map((r) => r.requestedReviewer?.login).filter(Boolean) ?? [],
    branch: p.headRefName, base: p.baseRefName, sha: p.headRefOid, fork: p.isCrossRepository,
    ...checkNames(p.commits?.nodes[0]?.commit.statusCheckRollup?.contexts?.nodes),
    added: p.additions, removed: p.deletions, files: p.changedFiles,
    draft: p.isDraft, conflict: p.mergeable === 'CONFLICTING' || p.mergeStateStatus === 'DIRTY',
    blocked: ['BLOCKED', 'BEHIND'].includes(p.mergeStateStatus), review: p.reviewDecision,
    checks: ['FAILURE', 'ERROR'].includes(checks) || p.mergeStateStatus === 'UNSTABLE' ? 'failed'
      : checks === 'SUCCESS' ? 'passed' : checks ? 'pending' : '',
  }
}

export function gitlab(p) {
  const s = p.detailed_merge_status
  return {
    number: p.iid, title: p.title, body: p.description || '', author: p.author?.username, updated: Date.parse(p.updated_at),
    branch: p.source_branch, base: p.target_branch, sha: p.sha, fork: p.source_project_id !== p.target_project_id,
    draft: p.draft || p.work_in_progress, conflict: p.has_conflicts || s === 'conflict',
    blocked: ['not_approved', 'discussions_not_resolved', 'need_rebase', 'requested_changes'].includes(s),
    checks: s === 'ci_must_pass' ? 'failed' : s === 'ci_still_running' ? 'pending' : '',
  }
}

// A single adapter for each host. The list is paged to completion before the caller reconciles closed PRs.
// Mutations always address one specific repository and number. Merging also requires the reviewed head SHA.
export class Forge {
  constructor(repo, exec = run) {
    this.repo = repo
    this.exec = exec
    this.lab = repo.host === 'gitlab.com'
    this.root = this.lab ? `projects/${encodeURIComponent(repo.name)}` : `repos/${repo.name}`
    this.pulls = `${this.root}/${this.lab ? 'merge_requests' : 'pulls'}`
  }

  async api(endpoint, method, body) {
    const args = ['api', '--hostname', this.repo.host, endpoint]
    if (method) args.push('--method', method, '--input', '-')
    return JSON.parse(await this.exec(this.lab ? 'glab' : 'gh', args, { body }))
  }

  async pages(endpoint) {
    const all = []
    for (let page = 1; ; page++) {
      const rows = await this.api(`${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=100&page=${page}`)
      if (!Array.isArray(rows)) throw new Error('Could not read this repository.')
      all.push(...rows)
      if (rows.length < 100) return all
    }
  }

  async list() {
    if (this.lab) return (await this.pages(`${this.pulls}?state=opened&scope=all&order_by=created_at&sort=asc`)).map(gitlab)
    const [owner, name] = this.repo.name.split('/')
    const pages = JSON.parse(await this.exec('gh', ['api', '--hostname', 'github.com', 'graphql', '--paginate', '--slurp', '-f', `query=${OPEN}`, '-f', `owner=${owner}`, '-f', `name=${name}`]))
    if (pages.at(-1)?.data?.repository?.pullRequests?.pageInfo?.hasNextPage !== false || pages.some((p) => p.errors)) throw new Error('Could not read all pull requests.')
    // The identity that actually read these pages, including a gh account override.
    this.viewer = pages[0].data.viewer?.login
    return pages.flatMap(({ data: { repository: r } }) => {
      const methods = [r.squashMergeAllowed && 'squash', r.mergeCommitAllowed && 'merge', r.rebaseMergeAllowed && 'rebase'].filter(Boolean)
      return r.pullRequests.nodes.map((p) => ({ ...github(p), methods }))
    })
  }

  async login() {
    return this.lab ? (await this.api('user')).username : this.viewer
  }

  async comments(n) {
    const sources = this.lab ? [`${this.pulls}/${n}/notes`] : [`${this.root}/issues/${n}/comments`, `${this.pulls}/${n}/reviews`, `${this.pulls}/${n}/comments`]
    const rows = (await Promise.all(sources.map((endpoint) => this.pages(endpoint)))).flat()
    return rows.filter((x) => x.body && !x.system).map((x) => ({
      author: x.author?.username ?? x.user?.login, text: x.body, file: x.path ?? x.position?.new_path,
      at: Date.parse(x.created_at ?? x.submitted_at),
    })).sort((a, b) => a.at - b.at)
  }

  async reviewInfo(number) {
    const fields = 'state,headRefOid,body,additions,deletions,statusCheckRollup'
    return JSON.parse(await this.exec('gh', ['pr', 'view', String(number), '--repo', this.repo.name, '--json', fields]))
  }

  async readFiles(number, count = 0) {
    const rows = await this.pages(`${this.pulls}/${number}/${this.lab ? 'diffs' : 'files'}`)
    return { files: rows.slice(0, 200).map(patchFile), more: Math.max(rows.length, count) - Math.min(rows.length, 200) }
  }

  async changes(p) {
    const diff = await this.readFiles(p.number, p.files || 0)
    await this.verify(p)
    return diff
  }

  async verify(p) {
    const got = await this.api(`${this.pulls}/${p.number}`)
    if (this.lab ? got.state !== 'opened' || got.sha !== p.sha || got.target_branch !== p.base
      : got.state !== 'open' || got.head.sha !== p.sha || got.base.ref !== p.base) throw new Error('This request changed. Refresh and review it again.')
    return got
  }

  async comment(p, text) {
    await this.verify(p)
    await this.api(this.lab ? `${this.pulls}/${p.number}/notes` : `${this.root}/issues/${p.number}/comments`, 'POST', { body: text })
  }

  // A scoped adapter keeps credentials out of the inbox, config, command line and error details.
  async accounts() {
    if (this.lab) return [await this.login()]
    const rows = JSON.parse(await this.exec('gh', ['auth', 'status', '--json', 'hosts', '--jq',
      '[.hosts["github.com"][]? | {login,active}]', '--hostname', 'github.com'], { localAuth: true }))
    return rows.sort((a, b) => Number(b.active) - Number(a.active)).map((x) => x.login)
  }

  async as(account) {
    if (!account) return null
    if (this.lab) return await this.login() === account ? this : null
    const token = await this.exec('gh', ['auth', 'token', '--user', account, '--hostname', 'github.com'], { localAuth: true }).catch(() => '')
    if (!token) return null
    return new Forge(this.repo, async (bin, args, opts) => {
      try {
        return await this.exec(bin, args, { ...opts, token })
      } catch (err) {
        throw new Error(err.message.replaceAll(token, '[redacted]'))
      }
    })
  }

  async writer(preferred) {
    if (this.lab) return { forge: this, account: await this.login() }
    const tried = [...new Set([preferred, ...await this.accounts()].filter(Boolean))]
    let network
    const read = []
    for (const account of tried) {
      const forge = await this.as(account)
      if (!forge) continue
      try {
        const repo = await forge.api(forge.root)
        if (repo.permissions?.push) return { forge, account }
        read.push(account)
      } catch (err) {
        if (!/HTTP (401|403|404)\b/.test(err.message)) network = err
      }
    }
    if (network) throw network
    return { tried, read }
  }

  async status(p) {
    if (this.lab) return gitlab(await this.verify(p))
    const fields = 'state,headRefOid,baseRefName,baseRefOid,mergeable,mergeStateStatus,reviewDecision,isDraft,statusCheckRollup,mergeCommit'
    const info = JSON.parse(await this.exec('gh', ['pr', 'view', String(p.number), '--repo', this.repo.name, '--json', fields]))
    const names = checkNames(info.statusCheckRollup)
    return {
      ...names, sha: info.headRefOid, base: info.baseRefName, baseSha: info.baseRefOid,
      draft: info.isDraft, conflict: info.mergeable === 'CONFLICTING' || info.mergeStateStatus === 'DIRTY',
      behind: info.mergeStateStatus === 'BEHIND', review: info.reviewDecision, state: info.state,
      commit: info.mergeCommit?.oid, checks: names.failed.length ? 'failed' : names.running.length ? 'pending' : '',
    }
  }

  async ready(p) {
    await this.verify(p)
    await this.exec('gh', ['pr', 'ready', String(p.number), '--repo', this.repo.name])
  }

  async update(p) {
    // Same operation as pr update-branch, with an explicit precondition on the reviewed revision.
    await this.api(`${this.pulls}/${p.number}/update-branch`, 'PUT', { expected_head_sha: p.sha })
  }

  async merge(p, method = 'squash') {
    const now = await this.verify(p)
    if (now.draft || now.has_conflicts || now.mergeable === false) throw new Error('This request cannot be merged. Refresh to see what changed.')
    const result = await this.api(`${this.pulls}/${p.number}/merge`, 'PUT', this.lab ? { sha: p.sha, squash: true } : { sha: p.sha, merge_method: method })
    if (this.lab ? result.state !== 'merged' : !result.merged) throw new Error(result.message || 'Merge has not been confirmed. Refresh to check its status.')
    // GitHub applies the repository's delete_branch_on_merge policy on the server.
    return result.sha ?? result.merge_commit_sha
  }
}

// The same hunk format as Changes, so PRs use the local review's diff viewer.
export function patchFile(row) {
  const patch = row.patch ?? row.diff
  const file = row.filename ?? row.new_path
  const hunks = []
  const lines = patch?.split('\n') ?? []
  for (const line of lines.slice(0, 2000)) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
    if (h) hunks.push({ a: Number(h[1]), b: Number(h[2]), lines: [] })
    else if (hunks.length && /^[ +\-]/.test(line)) hunks.at(-1).lines.push([line[0], line.slice(1)])
  }
  return {
    file, hunks, cut: lines.length > 2000, added: row.additions, removed: row.deletions,
    state: !hunks.length ? 'hidden' : row.new_file || row.status === 'added' ? 'new' : row.deleted_file || row.status === 'removed' ? 'gone' : 'changed',
    why: 'unavailable',
  }
}
