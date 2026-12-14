// The receipt is a decision first, with evidence and the original request below it.
// tasks.js owns the selection and disclosures. No network requests during HTML generation.
const RV_LANDED = 12
const rvClock = (ts, far) => new Date(ts).toLocaleString([], { ...(far && { month: 'short', day: 'numeric' }), hour: '2-digit', minute: '2-digit' })
const rvPlural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const rvKey = (k) => `<kbd class="rv-kbd">${k}</kbd>`
const rvLink = (e) => openLink(e)
const rvTitle = (t) => t.short || t.title.replace(/^(?:systematic|verify the claim|bug|feature|task)\s*:\s*(?=\S+\s+\S+\s+\S+)/i, '')
const rvToggle = (id, open, title, close = 'Show less') =>
  `<button class="link rv-toggle" data-rv-toggle="${id}" aria-controls="rv-${id}" aria-expanded="${Boolean(open)}">${open ? close : title} ${ICONS.chevron}</button>`

function rvStatus(t, x, long = false) {
  if (t.status === 'check') return `ready ${tookText(Date.now() - (x?.reportedAt ?? t.updated))} ago`
  if (t.status === 'done') {
    const ts = t.moves?.findLast((m) => m.to === 'done')?.at ?? t.updated
    const today = new Date(ts).toDateString() === new Date().toDateString()
    return 'landed ' + (long || today ? rvClock(ts, long) : new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' }))
  }
  if (x?.question) return 'has a question'
  if (x?.agents.some((r) => r.spans.some((s) => s.live))) return 'working'
  return x?.rounds ? 'sent back' : 'queued'
}

function rvWhoHTML(t, x, agentOf) {
  const name = x?.question?.name ?? t.fixer ?? t.owner
  const a = name && agentOf({ name, base: name, known: true }, t)
  const did = ['check', 'done'].includes(t.status) ? (t.kind === 'bug' ? ' fixed it' : ' did it') : ''
  return `<div class="rv-who">${a ? avatarHTML(a, { size: 24, mood: 'still' }) : ''}<span>${[
    a && `<b>${nameHTML(a)}</b>${did}`, x?.worked && `worked ${tookText(x.worked)}`, rvStatus(t, x, true),
  ].filter(Boolean).join(' · ')}</span></div>`
}

function rvListHTML({ review, underway, merging = [], landed, current, agentOf, clearedFor }) {
  const row = ({ t, x }) => {
    const who = x?.question?.name ?? t.fixer ?? t.owner
    const a = who && agentOf({ name: who, base: who, known: true }, t)
    return `<button class="rv-row st-${t.status}${t.key === current ? ' on' : ''}" data-rv-open="${esc(t.key)}"${t.key === current ? ' aria-current="true"' : ''}>
      ${a ? avatarHTML(a, { size: 24, mood: 'still' }) : '<i class="tk-nobody">?</i>'}
      <span class="rv-row-t"><span class="rv-row-name" title="${esc(t.title)}">${esc(rvTitle(t))}</span>
      <small>${t.merge?.state === 'landed' ? mergeReceipt(t) : t.merge?.state === 'needs' ? `Couldn't merge #${t.repoRef.number}` : (a ? nameHTML(a) + ' · ' : '') + rvStatus(t, x)}</small></span>
      <span class="rv-row-n" title="Time an agent spent working on it">${x?.worked ? tookText(x.worked) : ''}</span></button>`
  }
  const work = landed.map(({ x }) => x?.worked).filter(Boolean).sort((a, b) => a - b)
  const median = (work[Math.floor(work.length / 2)] + work[Math.floor((work.length - 1) / 2)]) / 2
  const group = (name, list) => list.length ? `<div class="rv-group"><h5 class="section-label">${name}</h5>${list.map(row).join('')}</div>` : ''
  return `<div class="rv-groups">${clearedFor ? `<p class="rv-none" role="status">Filters cleared to show #${esc(clearedFor)}</p>` : ''}<div class="rv-group rv-needs"><h5 class="section-label">Needs you${review.length ? `<span class="count-badge needs">${review.length}</span>` : ''}</h5>
    ${review.map(row).join('') || '<p class="rv-none">Nothing needs you.</p>'}</div>
    ${group('Under way', underway)}${merging.length ? mergeRows(merging) : ''}${group('Landed', landed)}
    ${work.length >= 3 ? `<p class="rv-none">Typical task: ${tookText(median)} of work</p>` : ''}</div>
    <div class="rv-keys"><span>${rvKey('J')}${rvKey('K')} next</span><span>${rvKey('D')} changes</span>
    <span>${rvKey('A')} accept</span><span>${rvKey('S')} send back</span><span>${rvKey('Esc')} board</span></div>`
}

function rvTimeHTML(t, x, agentOf, open) {
  const { worked = 0, queued = 0, waited = 0, away = 0 } = x ?? {}
  const kinds = [['Worked', worked, 'work'], ['Queued', queued, 'queue'], ['Waited for you', waited, 'you']]
  const missed = "Working time wasn't recorded for this task."
  const detail = kinds.filter(([, ms]) => ms >= 60000).map(([name, ms]) => `${name} ${tookText(ms)}`).join(' · ')
  const absent = away >= 60000 ? `away ${tookText(away)}, not counted` : ''
  const capped = waited > (worked + queued) / 3
  const estimate = x?.estimated ? "Estimated: CLIque wasn't recording when you were here" : ''
  const segments = kinds.filter(([, ms]) => ms).map(([name, ms, k]) => {
    const width = k === 'you' && capped ? (worked + queued) / 3 : ms
    return `<i class="ph-${k}" style="flex-grow:${width}" title="${name} ${tookText(ms)}"></i>`
  }).join('')
  const marker = away || capped ? `<i class="rv-break" title="${away ? `You were away ${tookText(away)}` : 'Waiting time shortened to fit'}">⋯</i>` : ''
  const label = [!worked && missed, detail, absent].filter(Boolean).join(' · ')
  const extra = [
    t.spent?.tokens && `${tokenCount(t.spent.tokens)} tokens`, t.spent?.cost > 0 && `$${t.spent.cost.toFixed(2)}`,
    x?.asks && `asked you ${rvPlural(x.asks, 'question')}`, x?.rounds && `sent back ${x.rounds === 1 ? 'once' : x.rounds + ' times'}`,
  ].filter(Boolean)
  const details = x?.agents.length || x?.steps?.length || extra.length
  const strip = `<span class="rv-strip" role="img" aria-label="${esc(label)}">${segments}${marker}</span>`
  return `<section class="rv-sec rv-time"><h5 class="section-label">Time</h5>
    ${!worked ? `<p class="rv-none">${missed}</p>` : ''}
    ${segments || marker ? details ? `<button class="rv-chart" data-rv-toggle="time" aria-controls="rv-time" aria-expanded="${Boolean(open)}">${strip}</button>` : strip : ''}
    <div class="rv-legend" title="${esc(estimate)}">${detail}${absent ? `<span>${detail ? ' · ' : ''}${absent}</span>` : ''}</div>
    ${details ? `${rvToggle('time', open, 'Show time details')}<div id="rv-time" ${open ? '' : 'hidden'}>
    ${x?.agents.length ? rvLanes(t, x, agentOf) : ''}
    <div class="rv-took">${extra.map((s) => `<span>${s}</span>`).join('')}</div></div>` : ''}</section>`
}

function rvLanes(t, x, agentOf) {
  const role = { did: t.kind === 'bug' ? 'fixed it' : 'did it', helped: 'helped', triaged: 'triaged it' }
  const lanes = x.agents.map((row) => {
    const a = agentOf(row, t)
    const spans = row.spans.filter((s) => s.k !== 'you').map((s) => `<i class="ph-${s.k}" style="left:${100 * (s.at - x.start) / (x.end - x.start)}%;width:${100 * s.ms / (x.end - x.start)}%" title="${tookText(s.ms)}"></i>`)
    return `<div class="rv-lane"><span class="rv-lane-who">${avatarHTML(a, { size: 22, mood: 'still' })}<span class="rv-lane-name">${nameHTML(a)}</span><small>${row.clone ? 'a clone' : role[row.role]}</small></span>
      <span class="rv-track">${spans.join('')}</span><span class="rv-lane-n">${tookText(row.work + row.triage)}${row.tokens ? ` · ${tokenCount(row.tokens)} tokens` : ''}</span></div>`
  }).join('')
  const steps = x.steps.slice(0, 5).map((s) => `<li><span class="rv-step-t" title="${esc(s.text)}">${esc(activityWords(s.text))}</span><span class="rv-step-w">${esc(s.w)}</span><b>${tookText(s.ms)}</b></li>`)
  return `<div class="rv-lanes">${lanes}<div class="rv-axis"><span>${rvClock(x.start)}</span><span>${rvClock(x.end)}</span></div></div>
    ${steps.length ? `<h6 class="rv-sub">Longest steps</h6><ol class="rv-steps">${steps.join('')}</ol>` : ''}`
}
// "+12 −3": what came and went in a file (a side with nothing in it isn't said: "+9").
const rvLines = ([added, removed]) => [added > 0 && `+${added}`, removed > 0 && `−${removed}`].filter(Boolean).join(' ') || '±0'

// A task's two views, under its title: its receipt, and what it changed (D switches). Only a task that changed files
// has the second one.
function rvTabsHTML(x, view) {
  const n = x?.files?.length ?? 0
  if (!n) return ''
  const on = view === 'diff' ? 1 : 0
  return `<div class="seg ready rv-tabs" role="tablist" style="--n:2;--i:${on}">
      <button role="tab" data-rv="receipt" class="${on ? '' : 'on'}" aria-selected="${!on}">Receipt</button>
      <button role="tab" data-rv="diff" class="${on ? 'on' : ''}" aria-selected="${Boolean(on)}" title="${esc(keys('What it changed, line by line (D)'))}">What changed<i class="n">${n}</i></button>
    </div>`
}

// The top of both views: what kind of task, where it stands, its title, who was on it, and the switch between the two.
function rvHeadHTML(t, x, { agentOf, at = null, view = 'receipt' } = {}) {
  const state = x?.question ? 'Has a question' : t.status === 'check' ? `To review${at && at.count ? ` · ${at.index + 1} of ${at.count}` : ''}` : t.status === 'done' ? 'Landed' : 'Under way'
  return `<header class="rv-head">
      <div class="rv-crumb">${KIND_ICON[t.kind]}<span>${KIND_LABEL[t.kind]} · #${t.id}${t.home ? ` · on ${esc(t.homeName)}` : ''}</span><span class="rv-state st-${t.status}">${state}</span><span class="grow"></span><button class="btn sm" data-rv="details" title="Its description, notes and history">Details</button></div>
      <h2 class="rv-title">${mentionText(t.short || t.title)}</h2>
      ${rvWhoHTML(t, x, agentOf)}
      ${rvTabsHTML(x, view)}
    </header>`
}

// One line of a diff: where it is in the file as it was and as it is, whether it went or came, and the line.
const RV_SIGN = { '-': '−', '+': '+', ' ': '' }
const rvLineHTML = ([sign, text], a, b) =>
  `<div class="df-line${sign === '-' ? ' cut' : sign === '+' ? ' add' : ''}"><i>${sign === '+' ? '' : a}</i><i>${sign === '-' ? '' : b}</i><b>${RV_SIGN[sign]}</b><span>${esc(text) || ' '}</span></div>`

// A file's changed lines, hunk by hunk, each hunk's lines numbered from where it starts.
function rvHunksHTML(f) {
  return f.hunks.map((h, i) => {
    let a = h.a
    let b = h.b
    const rows = h.lines.map((line) => rvLineHTML(line, line[0] === '+' ? a : a++, line[0] === '-' ? b : b++))
    return `${i ? '<div class="df-gap" aria-hidden="true">⋯</div>' : ''}${rows.join('')}`
  }).join('')
}

const RV_SIZE = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
// What a file's block says in place of lines, when it has none to show.
const RV_NOTHING = {
  unavailable: 'No patch available here. Open the request to inspect this file.',
  same: 'It ended up as it was.',
  binary: 'Not text, so there are no lines to show.',
  big: (f) => `Too big to show here (${RV_SIZE(f.size ?? 0)}).`,
  full: 'This task changed more than is kept, so this one isn’t shown.',
}

// One file of what a task changed: its name, what came and went, and its lines when it's open.
function rvFileHTML(f, i, open, viewed = null) {
  const tag = { new: 'New file', gone: 'Deleted' }[f.state] ?? ''
  const why = f.state === 'hidden' ? RV_NOTHING[f.why] : f.state === 'same' ? RV_NOTHING.same : null
  const nothing = typeof why === 'function' ? why(f) : why
  const count = f.added || f.removed ? `<span class="df-n">${f.added ? `<b class="add">+${f.added}</b>` : ''}${f.removed ? `<b class="cut">−${f.removed}</b>` : ''}</span>` : ''
  return `<details class="df-file" data-rv-df="${i}"${open ? ' open' : ''}>
      <summary><span class="df-chev">${ICONS.chevron}</span><span class="df-name" title="${esc(f.file)}">${esc(f.file)}</span>${tag ? `<small class="df-tag">${tag}</small>` : ''}<span class="grow"></span>${count}${viewed === null ? '' : `<button type="button" class="btn sm" data-round="${i}" aria-pressed="${viewed}">${viewed ? '✓ Viewed' : 'Mark viewed'}</button>`}</summary>
      ${open ? (nothing ? `<p class="rv-none df-none">${esc(nothing)}</p>` : `${f.hunks.length ? `<div class="df-body">${rvHunksHTML(f)}</div>` : ''}${f.cut ? `<p class="rv-none df-none">${f.hunks.length ? 'The rest of this file isn’t shown: it’s a long one.' : 'Not shown: this task changed more lines than fit here.'}</p>` : ''}`) : ''}
    </details>`
}

// What a task changed, line by line: each file it wrote, as it was before the task touched it against how the task
// left it. got: null while it's being read, { error }, or { files } (core/changes.js diff); shut: the files folded away.
function rvDiffHTML(t, x, got, { agentOf, round, at = null, shut = new Set() } = {}) {
  const head = rvHeadHTML(t, x, { agentOf, at, view: 'diff' })
  if (!got) return `${head}<p class="rv-none df-wait">Reading what changed…</p>`
  if (got.error) return `${head}<p class="rv-none">What it changed can’t be shown: ${esc(got.error)}</p>`
  const files = got.files ?? []
  if (!files.length) {
    return `${head}<section class="rv-sec"><p class="rv-none">${t.home ? `Its changes are on ${esc(t.homeName)}, which kept none for it.` : `Nothing was kept of what this one changed: it was worked on before ${esc(PRODUCT_NAME)} kept that.`}</p></section>`
  }
  const added = files.reduce((n, f) => n + f.added, 0)
  const removed = files.reduce((n, f) => n + f.removed, 0)
  const live = t.status === 'fixing' ? ' · still under way, so as the files stand now' : ''
  return `${head}<section class="rv-sec rv-diff">
      <h5 class="section-label">${rvPlural(files.length, 'file')} <small>${rvLines([added, removed])} lines${live}</small></h5>
      ${round?.controls ?? ''}
      ${files.map((f, i) => round && !round.show(i) ? '' : rvFileHTML(f, i, !shut.has(f.file), round?.seen(i))).join('')}
      ${got.more ? `<p class="rv-none">And ${rvPlural(got.more, 'more file')} changed: a task keeps ${files.length}.</p>` : ''}
    </section>`
}

function rvGallery(t, files, request = false) {
  if (!files.length) return ''
  const id = `rv-${t.key}`
  return `<div class="rv-gallery">${filesHTML({ id, files, gallery: t.gallery, offset: request ? t.gallery.length - files.length : 0, tiles: request ? 96 : 140 })}</div>`
}

function rvReport(text, capitalize = false) {
  const clean = (text || '').replace(/(?:\[[^\]\n]*\]\()?https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\)?(?: is open for review\.?)?/gi, '').trim()
  const first = clean.match(/^[\s\S]*?(?:[.!?](?=\s|$)|\n|$)/)?.[0] ?? ''
  const line = first.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`#]/g, '').replace(/^[-\s]+|^Done(?: again)?:\s*/i, '').trim()
  const lead = first.replace(/^[-\s]+|^Done(?: again)?:\s*/i, '')
  return { line: mentionSummary(lead, capitalize ? line : line.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())), rest: clean.slice(first.length).trim() }
}

function rvChangesCount(a, d) {
  return `<span class="rv-count">${[a && `<b class="add">+${a}</b>`, d && `<b class="cut">−${d}</b>`].filter(Boolean).join(' ')}</span>`
}

function rvChip(p) {
  const state = { MERGED: 'Merged', OPEN: 'Open', CLOSED: 'Closed' }[p.state]
  const n = (p.files?.length ?? 0) + (p.more || 0)
  const details = p.loading ? '<i class="rv-chip-placeholder shimmer" aria-hidden="true"></i>' : state ? ` · ${state} · ${rvPlural(n, 'file')} ${rvChangesCount(p.additions, p.deletions)}` : ''
  return `<a class="rv-pr ${state || ''}" href="${esc(p.url)}">PR #${p.number}${details} ↗</a>`
}

function rvResult(t, x, open, files) {
  const busy = !['check', 'done'].includes(t.status)
  const { line, rest } = rvReport(x.question ? x.question.text : busy ? t.log?.findLast((l) => l.kind === 'note' || l.note)?.text : t.fix)
  const lead = x.question ? 'Has a question' : busy ? 'Working on it' : x?.rounds ? 'Done again' : 'Done'
  const details = line && (rest || (!busy && t.unchecked))
  return `<section class="rv-sec rv-result"><h5 class="section-label">Result</h5>
    <p class="rv-lead${!line && !busy ? ' muted' : ''}">${line ? `<strong>${lead}:</strong> ${line}` : busy ? 'Working on it.' : 'No report was written.'}</p>
    ${x.pulls.length ? `<div class="rv-chips">${x.pulls.map(rvChip).join('')}</div>` : ''}
    ${rvGallery(t, files)}
    ${details ? `${rvToggle('report', open, 'Show details', 'Hide details')}
      <div id="rv-report" class="rv-say bubble rv-md" ${open ? '' : 'hidden'}>${md(rest)}${t.unchecked && !busy ? md('Not checked: ' + t.unchecked) : ''}</div>` : ''}</section>`
}

function rvRequest(t, files, open) {
  let text = (t.by?.split('@')[0] === 'you' && t.report || t.body || '').trim()
  const untitled = (s) => t.title && s.startsWith(t.title) && /^(?:$|[\s:–—-])/.test(s.slice(t.title.length))
    ? s.slice(t.title.length).replace(/^\s*[:–—-]?\s*/, '') : s
  text = untitled(text)
  text = text.replace(/^User(?: said)?:\s*/i, '').replace(/^['"“‘]([\s\S]*?)['"”’](?=\.?(?:\s+(?:Problems seen|Fix):|$))/, '$1')
    .replace(/\s*\((\d+)\)\s+/g, '\n$1. ').trim()
  text = untitled(text)
  const summary = t.summary || text
  if (!text && !summary && !files.length) return ''
  return `<section class="rv-sec rv-request"><h5 class="section-label">You asked</h5>
    <div class="bubble rv-md${open ? '' : ' rv-clamp'}" id="rv-request">${md(open ? text || summary : summary)}</div>
    ${rvGallery(t, files, true)}
    ${text && (summary !== text || text.length > 100 || text.includes('\n')) ? rvToggle('request', open, 'Show full request') : ''}</section>`
}

function rvCheck(c, index, expanded) {
  const { status, name, text = '', ms } = c
  const icon = { passed: '✓', failed: '✗', skipped: '–', running: '◌', unknown: '?' }[status]
  const counts = [c.failed && `${c.failed} failed`, c.passed && `${c.passed} passed`].filter(Boolean)
  const result = status === 'skipped' ? 'not checked' : status === 'unknown' ? 'outcome unknown'
    : status === 'failed' && !c.failed ? 'failed' : counts.join(' · ') || status
  const title = `<span class="rv-mark ${status}">${icon}</span><span class="rv-check-name">${esc(name)}</span>
    <span>${esc(result)}</span><span>${ms > 0 ? ms < 1000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 100) / 10} s` : ''}</span>`
  if (!text && !c.tests?.length) return `<div class="rv-check"><div class="rv-check-row">${title}</div></div>`
  return `<details class="rv-check" data-check="${index}" ${expanded.has(index) ? 'open' : ''}>
    <summary class="rv-check-row" title="${esc(text)}">${title}<i>${ICONS.chevron}</i></summary>
    ${text ? `<code>${esc(text)}</code>` : ''}
    ${(c.tests ?? []).map((test) => `<div class="rv-test"><span class="rv-mark ${test.ok ? 'passed' : 'failed'}">${test.ok ? '✓' : '✗'}</span>
      <span>${esc(test.name)}</span><span>${test.ms != null ? `${Math.round(test.ms)} ms` : ''}</span></div>
      ${test.output?.length ? `<pre>${esc(test.output.slice(0, 6).join('\n'))}</pre>` : ''}`).join('')}
    ${c.more ? `<p class="rv-none">and ${c.more} more</p>` : ''}</details>`
}

function rvChecks(t, x, open, expanded) {
  const checks = [...x.pulls.flatMap((p) => p.checks ?? []), ...x.checks.filter((c) => c.status && c.name)]
  const plain = !checks.some((c) => c.status !== 'unknown') && t.checked
  for (const item of (t.unchecked || '').split(/(?<=[.!?])\s+|\n/).filter(Boolean)) checks.push({ name: item, status: 'skipped' })
  const totals = ['passed', 'failed', 'skipped', 'running', 'unknown'].map((status) => {
    const n = checks.filter((c) => c.status === status).length
    return n && `${n} ${status === 'skipped' ? 'not run' : status}`
  }).filter(Boolean).join(' · ')
  return `<section class="rv-sec rv-checks"><h5 class="section-label">Checks <small>${totals}</small></h5>
    ${plain ? `<div id="rv-checked" class="bubble rv-md${open ? '' : ' rv-clamp'}">${md(plain)}</div>${plain.length > 80 || plain.includes('\n') ? rvToggle('checked', open, 'Show more') : ''}` : ''}
    ${checks.map((c, i) => rvCheck(c, i, expanded)).join('')}
    ${!checks.length && !plain ? '<p class="rv-none">Nothing says how it was checked.</p>' : ''}</section>`
}

function rvChanges(t, x, open) {
  const { files, pulls } = x
  const linked = pulls.filter((p) => p.files?.length)
  const more = linked.reduce((n, p) => n + (p.more ?? 0), 0)
  const sum = (key, i) => linked.length ? linked.reduce((n, p) => n + (p[key] ?? 0), 0) : files.reduce((n, f) => n + (f.lines?.[i] ?? 0), 0)
  const who = t.fixer || t.owner
  const from = linked.length ? 'from ' + linked.map((p) => `PR #${p.number}`).join(', ') : t.time?.fromGit ? 'estimated from git' : who ? `seen in ${who}’s folder` : 'recorded by CLIque'
  const row = (f) => {
    const last = Math.max(f.file.lastIndexOf('/'), f.file.lastIndexOf('\\')) + 1
    return `<button class="rv-file" data-rv-file="${esc(f.file)}" title="${esc(f.file)}"><span><bdi><i>${esc(f.file.slice(0, last))}</i>${esc(f.file.slice(last))}</bdi></span>${f.lines ? rvChangesCount(...f.lines) : ''}</button>`
  }
  const loading = pulls.filter((p) => p.loading)
  return `<section class="rv-sec"><h5 class="section-label">Changes${files.length ? ` <small>${rvPlural(files.length + more, 'file')} ${rvChangesCount(sum('additions', 0), sum('deletions', 1))}</small><small class="rv-source">${esc(from)}</small>` : ''}</h5>
    ${pulls.filter((p) => p.error).map((p) => `<p class="rv-none">Couldn't read PR #${p.number}: ${esc(p.error)}</p>`).join('')}
    ${loading.length ? `<div class="rv-loading" role="status">Reading PR #${loading[0].number}…<i class="shimmer"></i><i class="shimmer"></i><i class="shimmer"></i></div>` : ''}
    <div class="rv-files" id="rv-files">${files.slice(0, open ? files.length : 5).map(row).join('')}</div>
    ${files.length > 5 ? rvToggle('files', open, `Show ${files.length - 5} more`) : ''}
    ${more ? `<p class="rv-none">${more} more in the pull request.</p>` : ''}
    ${!files.length && !loading.length ? '<p class="rv-none">No file changes were recorded.</p>' : ''}</section>`
}

function rvFullReport(t) {
  return t.fix ? `<div class="bubble rv-md">${md(t.fix)}</div>` : ''
}

function rvAttachments(t, x) {
  const clean = { ...t, ...t.reviewText }
  const paths = new Set()
  const unique = (files) => files.filter((f) => !f.path || (!paths.has(f.path) && paths.add(f.path)))
  const request = unique([...(t.images || []).map((path) => ({ path, kind: /\.(mov|mp4)$/i.test(path) ? 'video' : isPicture(path) ? 'image' : 'file', name: attachedName(path) })),
    ...(t.reviewFiles ?? []).filter((f) => f.request)])
  const result = unique([...(t.shown ?? []), ...(t.reviewFiles ?? []).filter((f) => !f.request), ...x.pulls.flatMap((p) => p.images ?? [])])
  clean.gallery = [...result, ...request]
  return { clean, result, request }
}

function rvReceiptHTML(t, x, { agentOf, at, open, expanded, skills = '' }) {
  const { clean, result, request } = rvAttachments(t, x)
  return rvHeadHTML(t, x, { agentOf, at }) + rvResult(clean, x, open.report, result) + rvChecks(clean, x, open.checked, expanded)
    + rvChanges(t, x, open.files) + skills + rvRequest(clean, request, open.request) + rvTimeHTML(t, x, agentOf, open.time)
}
// Under the receipt: what's missing goes back with Send back; Accept lands it. A landed one can be reopened.
function rvBarHTML(t, x, tracked) {
  if (tracked && t.status === 'check') return `<button class="link" data-rv="pull">Review request</button>
    <textarea class="field rv-note" rows="1" data-rv-note aria-label="Feedback" placeholder="Feedback to post on the PR and send to the agent…"></textarea>
    <button class="btn" data-mg="back" data-rv="send-back" title="Post to this request and send to the agent (S)">Send back</button>
    ${t.merge?.state === 'needs' ? '' : mergeButton(t.repoRef)}`
  if (t.merge?.state === 'landed') return `<span class="rv-landed">${ICONS.check}${mergeReceipt(t)}</span>`
  if (x.question) return `<span class="grow"></span><button class="btn brand-btn lg" data-rv="answer">Answer ${esc(x.question.name)}</button>`
  if (t.status === 'check') {
    return `<textarea class="field rv-note" rows="1" data-rv-note placeholder="What's ${t.kind === 'bug' ? 'still broken' : 'missing'}? It goes back to ${t.fixer ? `@${esc(t.fixer)}, in the same conversation` : 'To do'}."></textarea>
      <button class="btn lg" data-rv="send-back" title="Send it back with what you wrote (S)">Send back${rvKey('S')}</button>
      <button class="btn brand-btn lg" data-rv="accept" title="It's done (A)">${ICONS.check}Accept${rvKey('A')}</button>`
  }
  if (t.status === 'done') return `<span class="rv-landed">${ICONS.check}Landed ${esc(new Date(t.updated).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span><span class="grow"></span><button class="btn lg" data-rv="reopen">Reopen</button>`
  return '<span class="grow"></span>'
}

// Local review progress. Fingerprint the displayed patch, never keep source
// text or comments here. Partial and unavailable patches always stay visible.
const reviewPrints = new WeakMap()
function reviewPrint(f) {
  if (f.cut || f.state === 'hidden' || !f.hunks?.length) return null
  if (!reviewPrints.has(f)) {
    const s = JSON.stringify([f.file, f.state, f.hunks])
    let x = 2166136261, y = 5381
    for (let i=0; i<s.length; i++) {
      x = Math.imul(x ^ s.charCodeAt(i),16777619)
      y = Math.imul(y,33) ^ s.charCodeAt(i)
    }
    reviewPrints.set(f, [s.length,x,y].join('/'))
  }
  return reviewPrints.get(f)
}
function reviewKeyFor(ws, t) {
  const ref = t.repoRef ?? t
  return 'clique.review.' + JSON.stringify([ws,ref.number ? ref.repo ? ref.repo+'#'+ref.number : ref.key : [t.key,t.created]])
}
function reviewRound(key, files) {
  let prefs
  try { prefs = JSON.parse(store.get(key)) } catch {}
  const seen = new Set(Array.isArray(prefs?.seen) ? prefs.seen : [])
  const before = new Set(Array.isArray(prefs?.before) ? prefs.before : [])
  const current = files.map(reviewPrint)
  const changed = current.filter((id) => !before.has(id)).length
  const only = before.size > 0 && !!prefs.only
  function save(only, base = [...before]) {
    store.set(key, JSON.stringify({ seen:[...seen].slice(-400), before:base, only }))
  }
  return {
    sent: () => save(true,current.filter(Boolean)),
    show: (i) => !only || !before.has(current[i]),
    seen: (i) => current[i] ? seen.has(current[i]) : null,
    click(button) {
      if (button.dataset.round === 'all') return save(false)
      if (button.dataset.round === 'since') return save(true)
      const id = current[Number(button.dataset.round)]
      if (!id) return
      if (seen.has(id)) seen.delete(id)
      else seen.add(id)
      save(only)
    },
    controls: `<div class="round-controls">${before.size ? `<button class="btn sm" data-round="since" aria-pressed="${only}">Since feedback · ${changed}</button><button class="btn sm" data-round="all" aria-pressed="${!only}">All files · ${files.length}</button>` : ''}
      <span>${current.filter((id) => seen.has(id)).length} of ${files.length} viewed</span>
      ${only && !changed ? '<span>No new or changed patches in this list.</span>' : ''}
      ${only && current.includes(null) ? '<span>Includes files without a complete diff.</span>' : ''}</div>`,
  }
}
