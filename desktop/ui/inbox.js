// Both tabs, their counters and keyboard traversal use the same partition. Never
// infer a shared request from similar titles or from the agent doing the work.
const inboxOwner = (t) => t.fixer || t.owner || t.contributors?.[0]
const inboxName = (t) => inboxOwner(t) || t.repoRef?.author || 'Unassigned'
const inboxExternal = (t) => t.mirrored && !t.origin && !inboxOwner(t)
const inboxPublic = (t) => !!t.repoRef?.number && !inboxOwner(t) && !t.home
const inboxActive = (t, a) => String(a?.onTask ?? a?.ticket) === t.key && a?.status === 'working'
const inboxStamp = (t) => JSON.stringify([t.key, t.repoRef?.url, t.repoRef?.sha, t.repoRef?.base, inboxOwner(t),
  inboxPublic(t) && t.repoRef.account, t.moves?.findLast((m) => m.to === 'check')?.at])
const inboxMine = (t) => {
  if (t.merge || t.sentBack || t.by === 'you' || t.origin?.mine) return true
  const r = t.repoRef
  return !!r && !r.authored && (r.requested || r.assigned)
}
function inboxModel(tickets, mine, drafts, question) {
  const work = [], history = [], merging = [], later = [], pending = [], groups = new Map()
  const since = (t) => t.moves?.findLast((m) => m.to === 'check')?.at ?? t.updated
  for (const t of tickets) {
    if (mine && !inboxMine(t)) continue
    if (t.status === 'done') {
      if (!t.dupOf) history.push(t)
    } else if (mergePending(t)) merging.push(t)
    else if (t.status !== 'check') work.push(t)
    else if (t.merge?.state === 'later') later.push(t)
    else if (drafts.has(inboxStamp(t))) pending.push(t)
    else {
      const id = t.origin?.id ? JSON.stringify([t.home, t.origin.id]) : 'single:' + t.key
      if (!groups.has(id)) groups.set(id, { id, name: t.origin?.title, since: Infinity, items: [] })
      const g = groups.get(id)
      g.items.push(t)
      g.since = Math.min(g.since, since(t))
    }
  }
  const ordered = [...groups.values()].sort((a, b) => a.since - b.since)
  const batches = ordered.filter((g) => g.items.length > 1)
  for (const g of batches) g.items.sort((a, b) => a.created - b.created || a.id - b.id)
  const singles = ordered.filter((g) => g.items.length === 1).map((g) => g.items[0])
  const ready = [...batches.flatMap((g) => g.items), ...singles]
  const asking = work.filter(question)
  const running = work.filter((t) => t.status === 'fixing' && !question(t))
  const todo = work.filter((t) => t.status === 'new')
  return { ready, batches, singles, merging, later, pending, history: history.sort((a, b) => b.updated - a.updated),
    work: [...asking, ...running, ...todo], asking, running, todo }
}

const inboxSteps = ['Reading the request', 'Making changes', 'Running checks', 'Capturing evidence']
function inboxProgress(t, a) {
  const text = a?.activity || ''
  if (/\bscreenshot|captur|attach|recording|screencap/i.test(text) || t.shown?.length) return 3
  if (/\b(tests?|lint|checks?|pytest|jest|vitest)\b/i.test(text) || t.time?.checks?.length) return 2
  if (/edit|writ|patch|updat|modif|creat/i.test(text) || Object.keys(t.time?.files || {}).length) return 1
  return 0
}
function inboxList(m, { work, agent, worker, key, folded, history, sync }) {
  const group = (label, rows, cls = '') => rows.length ? `<h5 class="${cls}">${label} <small>${rows.length}</small></h5>` + rows.map(row).join('') : ''
  const row = (t) => {
    const a = work && worker(t) || agent(inboxOwner(t))
    const ask = m.asking.includes(t)
    const r = t.repoRef
    const tags = work ? [] : [!r?.number && 'Report', inboxExternal(t) && 'Not from a task',
      r?.requested && 'Review requested', (r?.checks === 'failed' || t.time?.checks?.some((c) => c.status === 'failed')) && 'Checks failed',
      t.merge?.state === 'needs' && 'Needs you']
    const age = ago(t.moves?.findLast((v) => v.to === 'check')?.at ?? t.updated)
    const status = !work ? age + (age === 'just now' ? '' : ' ago')
      : ask ? 'Needs your answer' : t.sentBack ? 'Sent back · ' + t.sentBack : t.status === 'new' ? 'To do'
      : !a ? 'Waiting for an update' : !inboxActive(t, a) ? 'Queued' : inboxSteps[inboxProgress(t, a)]
    return `<button class="ib-row ${ask ? 'ib-pink' : ''}" data-rv-open="${esc(t.key)}" aria-current="${key === t.key}">
      ${a ? avatarHTML(a, { size: 34 }) : PULL_ICON}<span><strong>${esc(rvTitle(t))}</strong>
      <span>${esc(inboxName(t))} · ${esc(status)}</span>${tags.filter(Boolean).map((tag) => `<small>${tag}</small>`).join('')}</span>
      ${work && inboxActive(t, a) ? '<i aria-label="Working"></i>' : '›'}</button>`
  }
  const cross = work ? m.ready.length && `<button class="ib-cross ib-pink" data-ib="reviews">${m.ready.length} ready to review →</button>`
    : m.work.length && `<button class="ib-cross" data-ib="tasks">${rvPlural(m.work.length, 'task')} in progress →</button>`
  let body = ''
  if (work) body = (cross || '') + group('Needs your answer', m.asking, 'ib-pink') + group('In progress', m.running) + group('To do', m.todo)
  else {
    if (sync.failed) body += `<button class="ib-cross" data-ib="retry">Couldn’t reach GitHub · Retry${sync.at ? ' · as of ' + rvClock(sync.at) : ''}</button>`
    if (m.pending.length) body += `<button class="ib-cross ib-pink" data-ib="batch">${rvPlural(m.pending.length, 'comment')} to send →</button>`
    if (sync.loading && !m.ready.length) body += '<div class="ib-ghost shimmer"></div>'.repeat(3)
    if (m.ready.length) body += `<h5 class="ib-pink">Ready for review <small>${m.ready.length}</small></h5>`
    for (const g of m.batches) {
      const id = esc(g.id)
      body += `<div class="ib-group"><button data-group="${id}" aria-expanded="${!folded.has(g.id)}">${folded.has(g.id) ? '›' : '⌄'} ${esc(g.name || 'Request')} <small>${g.items.length}</small></button>
        <button data-start="${id}">Review ${g.items.length} →</button></div>`
      if (!folded.has(g.id)) body += g.items.map(row).join('')
    }
    body += group('Single requests', m.singles)
    if (m.merging.length) body += '<h5>Merging</h5>' + m.merging.map((t) => `<div class="ib-merged">${esc(rvTitle(t))}<br>${esc(inboxName(t))} · Merging ${mergeUndo(t)}</div>`).join('')
    if (m.later.length) body += '<h5>Remind me later</h5>' + m.later.map((t) => `<div class="ib-merged">${esc(rvTitle(t))}</div>`).join('')
    body += cross || ''
    if (m.history.length) body += `<button class="ib-cross" data-ib="history" aria-expanded="${history}">Merged · ${m.history.length} ${history ? '⌄' : '›'}</button>`
    if (history) body += m.history.map((t) => `<div class="ib-merged"><button data-archive="${esc(t.key)}">${esc(rvTitle(t))}</button>
      <div>${new Date(t.updated).toLocaleDateString()} · ${t.merge?.state === 'landed' ? mergeReceipt(t) : esc(t.moves?.at(-1)?.by || inboxName(t))}
      ${t.repoRef?.url ? `<a href="${esc(t.repoRef.url)}">PR #${t.repoRef.number} ↗</a>` : ''}</div></div>`).join('')
  }
  return `<h2>${work ? 'Tasks' : 'Review inbox'}</h2><div class="rv-groups">${body}</div>`
}

function inboxTop(t, a, index, total) {
  const r = t.repoRef
  return `<div class="ib-top"><div class="ib-crumb">${a ? avatarHTML(a, { size: 32 }) : PULL_ICON}<b>${esc(inboxName(t))}</b>
    · ${r?.url ? `<a href="${esc(r.url)}">PR #${r.number}</a>` : 'Task #' + t.id}
    ${t.origin?.title ? `<span>· ${esc(t.origin.title)}</span>` : ''}<i></i>
    <button data-ib="prev" aria-label="Previous (K)" ${!index ? 'disabled' : ''}>‹</button>${index + 1} of ${total}
    <button data-ib="next" aria-label="Next (J)" ${index + 1 === total ? 'disabled' : ''}>›</button></div>
    <h1>${esc(rvTitle(t))}</h1></div>`
}

function inboxWork(t, x, a) {
  const active = inboxActive(t, a)
  const stage = inboxProgress(t, active ? a : null)
  const live = t.status === 'fixing'
  const steps = inboxSteps.map((label, i) => {
    const status = !live || i > stage || (!active && i === stage) ? 'Upcoming' : i === stage ? 'Current' : 'Completed'
    return `<li class="${status}"><i aria-label="${status}">${status === 'Completed' ? '✓' : ''}</i>${label}</li>`
  }).join('')
  return `${t.sentBack ? `<p class="ib-summary">Sent back · ${esc(t.sentBack)}</p>` : ''}
    ${x.question ? `<button class="ib-cross ib-pink" data-rv="answer">${esc(x.question.text)} · Answer →</button>` : ''}
    ${live && a ? `<ol class="ib-steps">${steps}</ol>` : ''}
    <div class="ib-live">${esc(live ? active ? a.activity || inboxSteps[stage] : a ? x.question ? 'Needs your answer' : 'Queued' : 'Waiting for an update' : t.summary || t.body || 'To do')}
      ${x.worked ? `<p>Worked ${tookText(x.worked)} so far</p>` : ''}</div>
    <div class="ib-actions"><button class="btn" data-rv="details">Task details</button>
    ${!live ? '<button class="btn primary" data-ib="start">Start task</button>' : ''}
    ${a ? `<button class="btn" data-ib="message">Message agent</button><button class="btn" data-ib="terminal">Terminal</button>
    ${live && active ? '<button class="btn" data-ib="stop">Stop</button>' : ''}` : ''}</div>`
}

function inboxFacts(t, x, skills) {
  const checks = [...x.pulls.flatMap((p) => p.checks || []), ...x.checks.filter((c) => c.status && c.name)]
  const counts = ['failed', 'passed', 'running', 'skipped'].map((s) => {
    const n = checks.filter((c) => c.status === s).length
    return n && n + ' ' + s
  }).filter(Boolean)
  const ms = checks.reduce((sum, c) => sum + (c.ms || 0), 0)
  if (counts.length && ms >= 100) counts.push((ms / 1000).toFixed(1) + ' s')
  const fact = (label, value, action) => value ? `<button ${action}><small>${label}</small>${value}</button>` : ''
  const changes = x.files.length ? rvPlural(x.files.length + (x.patch?.more || 0), 'file') + ' ' +
    rvChangesCount(...[0, 1].map((i) => x.files.reduce((n, f) => n + (f.lines?.[i] || 0), 0))) : ''
  const spent = t.spent
  const cost = [spent?.tokens && tokenCount(spent.tokens) + ' tokens', spent?.cost >= .005 && money(spent.cost)].filter(Boolean).join(' · ')
  const facts = fact('Checks', counts.join(' · ') || (t.checked ? 'View checks' : ''), 'data-rv-toggle="checks"')
    + fact('Changes', changes, 'data-rv="diff"') + fact('Worked', x.worked ? tookText(x.worked) : '', 'data-rv-toggle="worked"')
    + skills + fact('Cost', cost, 'data-rv="details"')
  return facts ? `<div class="ib-facts">${facts}</div>` : ''
}

function inboxReceipt(t, x, { agentOf, open, expanded, skills, composer }) {
  const { clean, result, request } = rvAttachments(t, x)
  const { line } = rvReport(clean.fix, true)
  const r = t.repoRef
  const pending = x.pulls.some((p) => p.loading)
  const checks = rvChecks(clean, x, open.checked, expanded)
  const time = rvTimeHTML(t, x, agentOf, open.time || open.worked)
  const pictures = result.filter((f) => ['image','video'].includes(f.kind))
  const pair = pictures.length === 2 && /before/i.test(pictures[0].name) && /after/i.test(pictures[1].name)
  return `${line ? `<div class="ib-summary">${line}</div>` : ''}
    ${result.length ? `<section class="ib-proof"><div>Evidence ${pictures.length ? '<button data-ib="enlarge">⛶  Enlarge</button>' : ''}</div>
      ${rvGallery(clean, result)}${pair ? '<div class="ib-labels"><span>Before</span><span>After</span></div>' : ''}</section>` : ''}
    ${pending ? '<div class="ib-ghost shimmer"></div>' : ''}
    ${x.pulls.filter((p) => p.error).map((p) => `<p>Couldn’t read PR #${p.number} · ${esc(p.error)} <button data-ib="retry">Retry</button></p>`).join('')}
    ${inboxFacts(clean, x, skills)}
    ${open.checks ? checks : ''}${open.worked ? time : ''}${composer}
    ${r?.number && !t.home ? `<div class="ib-branch"><button data-rv="pull">${PULL_ICON} ${esc(r.branch)} → ${esc(r.base)} ↗</button>${esc(r.method || '')}</div>` : ''}
    <div>${rvToggle('more', open.more, 'Show details', 'Hide details')}</div>
    ${open.more ? `<div id="rv-more" class="ib-detail">
      ${rvFullReport(clean)}
      ${open.checks ? '' : checks}${rvChanges(t, x, open.files)}
      ${rvRequest(clean, request, open.request)}${open.worked ? '' : time}
      <button class="btn" data-rv="details">Task details</button></div>` : ''}`
}

function inboxComposer(t, picking, agents, error, sending) {
  const pub = inboxPublic(t)
  const r = t.repoRef
  const target = pub ? `Posts publicly on PR #${r.number} as ${esc(r.account || '…')}`
    : r?.number ? `Posts on PR #${r.number} and sends to ${esc(inboxName(t))}` : `Private feedback to ${esc(inboxName(t))}`
  return `<div class="ib-editor">
    <label for="ib-note">${picking ? 'Send privately to an agent' : target}</label>
    <textarea data-rv-note id="ib-note" rows="3" placeholder="What should change?"></textarea>
    ${error ? `<p role="alert">${esc(error)}</p>` : ''}
    <div class="ib-actions"><button class="btn" data-ib="cancel">Cancel</button>
    ${picking ? `<select aria-label="Choose agent">${agents.filter((a) => a.on && !a.cloneOf && !a.system && !a.home).map((a) => `<option>${esc(a.name)}</option>`).join('')}</select>`
      : `${pub ? '<button class="btn" data-ib="picker">Ask an agent to handle it</button>' : ''}<button class="btn" data-ib="save">Add to batch</button>`}
    <button class="btn brand-btn" data-ib="send" ${sending || (pub && !picking && !r.account) ? 'disabled' : ''}>${picking ? 'Send to agent' : pub ? 'Comment on GitHub' : 'Send now'}</button></div></div>`
}

function inboxSheet(list, drafts) {
  const pub = list.filter(inboxPublic).length
  return `<h2 id="ib-sheet-title">Feedback to send</h2><div>${list.map((t, i) => `<section>
    <b>${esc(inboxName(t))} · #${t.repoRef?.number || t.id} · ${esc(rvTitle(t))}</b>
    <p>${inboxPublic(t) ? 'Public comment on GitHub · as ' + esc(t.repoRef.account) : t.repoRef?.number ? 'PR comment and agent message' : 'Private agent message'}</p>
    <textarea aria-label="Feedback for ${esc(rvTitle(t))}" data-edit="${i}">${esc(drafts.get(inboxStamp(t)))}</textarea>
    <button data-return="${i}">Return to review →</button></section>`).join('')}</div>
    <p role="alert"></p><footer><button class="btn" data-later>Later</button>
      <button class="btn brand-btn" data-send>Send ${rvPlural(list.length, 'comment')}${pub ? ` (${pub} public)` : ''}</button></footer>`
}
