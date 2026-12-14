// Repository review inside Tasks. The board owns the tickets, this view owns selection and unsent feedback.
// Fetch comments, images and patches only for the visible request. Nothing remotely supplied becomes HTML.
/* global store, segmented, clique, esc, md, openLink, morph, notify, errorLine, ICONS, rvFileHTML, ago, keys */
const PULL_ICON = '<svg class="ti" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="3.5" cy="3.5" r="1.8"/><circle cx="3.5" cy="12.5" r="1.8"/><circle cx="12.5" cy="12.5" r="1.8"/><path d="M3.5 5.5v5M12.5 10.5V6a2.5 2.5 0 0 0-2.5-2.5H8M9.8 1.7 8 3.5l1.8 1.8"/></svg>'

function mountPulls(root, { state, active, onSync, details, refresh, more, review }) {
  const refreshIcon = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6"><path d="M13.5 7A5.6 5.6 0 1 0 12 12M13.5 3v4h-4"/></svg>'
  root.innerHTML = `
    <div class="pr-tools">
      <div class="seg pr-tabs"><button data-kind="pull">Requests <i></i></button><button data-kind="branch">Branches <i></i></button></div>
      <select data-project aria-label="Repository"></select>
      <select data-status aria-label="Request status">
        <option value="">All open</option><option value="review">To review</option><option value="conflict">Conflicts</option>
        <option value="failed">Checks failed</option><option value="working">With agents</option><option value="draft">Drafts</option>
      </select>
      <button type="button" class="btn pr-mine" data-pr="mine" aria-pressed="false" disabled>Mine <b>–</b><span></span></button>
      <label class="field pr-query">${ICONS.search}<input type="search" aria-label="Search requests and branches" placeholder="Search title, branch, #…"></label>
    </div>
    <div class="pr-issues" role="status"></div>
    <div class="pr-split">
      <nav class="pr-queue" aria-label="Review queue"></nav>
      <div class="rv-main">
        <div class="pr-nav"></div>
        <div class="rv-scroll"><header class="pr-head"></header><div class="pr-content"></div></div>
        <footer class="pr-bar"></footer>
      </div>
    </div>`
  const $ = (s) => root.querySelector(s)
  const input = $('.pr-query input')
  const project = $('[data-project]')
  const status = $('[data-status]')
  const mineButton = $('[data-pr=mine]')
  refresh.innerHTML = refreshIcon
  refresh.addEventListener('click', sync)
  const content = $('.pr-content')
  const bar = $('.pr-bar')
  const scroll = $('.rv-scroll')
  let ws, data, selection, loaded, pending, busy, lastSync, signature
  let wanted = null // when opening from a task, never substitute a different request
  let mineOnly, linkedOutside, mineActive
  let kind = 'pull'
  let tab = 'overview'
  const drafts = new Map()
  const tickets = new Map()
  const call = (op, p, extra) => clique.call('repository', ws, op, p && { key: p.key, sha: p.sha, base: p.base, ...extra })
  const agentNames = () => state().agents.filter((a) => a.on && !a.cloneOf && !a.system && !a.home).map((a) => a.name)
  const draft = (p) => {
    if (!drafts.has(p.key)) drafts.set(p.key, { note: '', to: '', fresh: false })
    return drafts.get(p.key)
  }

  // A tracked task is only one way a request enters the queue. Keep the last
  // complete, unfiltered count per workspace while the next refresh is pending.
  const countKey = () => `clique.pulls.count.${ws}`
  const mineKey = () => `clique.pulls.mine.${ws}`
  const authoredByMe = (p) => Boolean(p.number && p.author && data.viewers?.[p.host]?.toLowerCase() === p.author.toLowerCase())
  const openCount = () => data?.items.filter((p) => p.number).length ?? 0
  let cached
  let failed = false
  function showCount(error = false) {
    failed = error
  }
  function saveCount() {
    if (data.incomplete) return showCount(true)
    cached = { count: openCount(), at: Date.now() }
    store.set(countKey(), JSON.stringify(cached))
    showCount()
  }

  function update(tasksVisible) {
    const id = state().workspace?.id
    if (id !== ws) {
      ws = id
      const saved = store.get(mineKey())
      mineOnly = saved === null ? null : saved === 'true'
      linkedOutside = false
      try { cached = JSON.parse(store.get(countKey())) } catch { cached = null }
      if (!ws || !Number.isInteger(cached?.count) || !Number.isFinite(cached.at)) cached = null
      showCount()
      wanted = pending = selection = loaded = busy = data = signature = lastSync = null
      drafts.clear()
      input.value = status.value = project.value = ''
      kind = 'pull'
      refresh.disabled = false
      tab = 'overview'
      content.replaceChildren()
      bar.replaceChildren()
    }
    tickets.clear()
    for (const t of state().tasks?.tickets ?? []) if (!t.home) tickets.set(t.id, t)
    if (data?.items.some((p) => p.number && tickets.get(p.ticket)?.repoRef?.closed)) {
      data.items = data.items.filter((p) => !p.number || !tickets.get(p.ticket)?.repoRef?.closed)
      saveCount()
    }
    // Both tabs need the queue count. Only the details depend on active().
    if (tasksVisible && ws && (!lastSync || Date.now() - lastSync >= 90000)) sync()
  }

  async function sync() {
    if (pending || busy || !ws) return
    const mine = pending = {}
    refresh.disabled = true
    refresh.title = 'Refreshing…'
    draw()
    try {
      const result = await call('refresh')
      if (mine !== pending) return
      data = result ?? { items: [], repos: [], issues: [] }
      // Default to the user's work when there is some. An explicit choice
      // sticks even when the last matching request is merged.
      if (mineOnly === null && !data.incomplete && Object.values(data.viewers ?? {}).some(Boolean)) mineOnly = data.items.some(authoredByMe)
      saveCount()
      if (!data.repos.some((r) => r.id === project.value)) project.value = ''
      const previous = project.value
      morph(project, '<option value="">All repositories</option>' + data.repos.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join(''))
      project.value = previous
      project.hidden = data.repos.length < 2
    } catch (err) {
      if (mine === pending) {
        data = { items: [], repos: [], ...data, incomplete: true, issues: [errorLine(err)] }
        showCount(true)
      }
    } finally {
      if (mine === pending) {
        lastSync = Date.now()
        pending = null
        signature = null
        refresh.disabled = false
        refresh.title = 'Refresh'
        draw()
        onSync?.()
      }
    }
  }

  const merging = () => [...tickets.values()].filter(mergePending)
  const current = () => {
    const p = selected()
    const t = tickets.get(p?.ticket)
    return p?.number && t && { ...t, repoRef: { ...p, ...t.repoRef } }
  }
  const merges = mountMerge(root, {
    current, review, workspace: () => ws, note: () => $('[data-feedback]'), refresh: sync,
    redraw: () => { signature = null; draw() },
    advance(t) {
      drafts.delete(selection)
      const next = queue().find((p) => p.ticket !== t.id && !working(p))
      go(next?.key)
    },
  })
  const working = (p) => tickets.get(p.ticket)?.status === 'fixing'
  const needs = (p) => p.conflict || p.checks === 'failed' || p.blocked || p.review === 'CHANGES_REQUESTED'
  const match = (p) => {
    const q = input.value.trim().toLowerCase()
    if (Boolean(p.number) !== (kind === 'pull') || project.value && p.repo !== project.value) return false
    if (mineActive && !authoredByMe(p)) return false
    const t = tickets.get(p.ticket)
    if (mergeHidden(t) && p.number) return false
    if (q && ![`#${p.number}`, p.title, p.project, p.branch, p.author, t?.owner, ...(t?.contributors ?? [])].join(' ').toLowerCase().includes(q)) return false
    return !p.number || !status.value || {
      review: !working(p) && !p.draft, conflict: p.conflict, working: working(p), failed: p.checks === 'failed', draft: p.draft,
    }[status.value]
  }
  const queue = () => data?.items.filter(match) ?? []
  const selected = () => data?.items.find((p) => p.key === selection)
  const badge = (p) => {
    if (!p.number) return p.ticket ? 'Tracked' : p.active ? 'Checked out' : 'Local'
    if (tickets.get(p.ticket)?.merge?.state === 'needs') return 'Needs you'
    if (working(p)) return 'With agent'
    if (p.conflict) return 'Conflicts'
    if (p.draft) return 'Draft'
    if (p.checks === 'failed') return 'Checks failed'
    if (p.review === 'CHANGES_REQUESTED') return 'Changes requested'
    if (p.blocked) return 'Blocked'
    return p.checks === 'pending' ? 'Checks running' : 'To review'
  }
  const row = (p) => {
    const cls = working(p) ? 'working' : needs(p) ? 'attention' : p.draft ? 'draft' : ''
    return `<button class="pr-row ${cls}" data-item="${esc(p.key)}" aria-current="${selection === p.key}">
      <span><small>${esc(p.project)}${p.number ? ` #${p.number}` : ''}</small><i>${badge(p)}</i></span>
      <b>${esc(p.number ? p.title : p.branch)}</b>
      <small>${esc(p.number ? p.branch : p.title)}</small>
    </button>`
  }
  const go = (key) => {
    wanted = null
    selection = key
    tab = 'overview'
    signature = null
    draw()
    $('.pr-row[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }
  function step(by) {
    const rows = queue()
    const next = rows[rows.findIndex((p) => p.key === selection) + by]
    if (next) go(next.key)
  }

  function drawAuthors(hosts, known) {
    mineButton.disabled = !known.length
    mineButton.hidden = kind === 'branch'
    mineButton.setAttribute('aria-pressed', String(mineActive))
    const accounts = known.map((h) => `${h === 'github.com' ? 'GitHub (gh)' : 'GitLab (glab)'} @${data.viewers[h]}`)
    const mineCount = data?.items.filter((p) => (!project.value || p.repo === project.value) && authoredByMe(p)).length
    mineButton.querySelector('b').textContent = known.length ? mineCount : '–'
    mineButton.querySelector('span').textContent = known.map((h) => '@' + data.viewers[h]).join(' · ')
    const switchHint = !mineCount && known.includes('github.com') ? 'For another GitHub account, run gh auth switch and refresh.' : ''
    mineButton.title = known.length ? ['Requests authored by ' + accounts.join(' or '), switchHint].filter(Boolean).join('. ') : 'Mine needs a signed-in account'
    mineButton.setAttribute('aria-label', known.length ? `Mine (${mineCount}). ${mineButton.title}` : mineButton.title)
    const issues = [...(data?.issues ?? [])]
    for (const host of hosts) {
      if (kind === 'branch' || pending || known.includes(host)) continue
      issues.push(`Mine is unavailable for ${host}. Check ${host === 'github.com' ? 'gh' : 'glab'} auth status, then refresh.`)
    }
    morph($('.pr-issues'), issues.map((x) => `<div>${esc(x)}</div>`).join(''))
    return { mineCount, switchHint }
  }

  function draw() {
    if (!active()) return
    const hosts = [...new Set((data?.repos ?? []).filter((r) => !project.value || r.id === project.value).map((r) => r.host).filter(Boolean))]
    const known = hosts.filter((h) => data.viewers?.[h])
    // Opening a linked task bypasses Mine only for this visit. Don't overwrite
    // the workspace preference or silently open a different request.
    if (wanted && selected()) linkedOutside = !authoredByMe(selected())
    mineActive = Boolean(kind === 'pull' && mineOnly && !linkedOutside && known.length)
    const rows = queue()
    const p = rows.find((x) => x.key === selection) ?? (wanted ? null : rows[0])
    if (p) wanted = null
    if (p && selection !== p.key) {
      selection = p.key
      tab = 'overview'
    }
    const t = tickets.get(p?.ticket)
    // Most state pushes just tick an agent's clock. Keep the review, scroll position and caret intact.
    const sig = JSON.stringify([kind, selection, input.value, project.value, status.value, mineActive, tab, !!busy, !!pending,
      agentNames(), [...tickets.values()].map((x) => [x.id, x.status, x.updated, x.owner, x.merge, x.repoRef?.method, x.repoRef?.sha])])
    if (signature === sig) return
    signature = sig
    const total = openCount()
    $('[data-kind=pull] i').textContent = total
    $('[data-kind=branch] i').textContent = (data?.items.length ?? 0) - total
    segmented($('.pr-tabs'), (el) => el.dataset.kind === kind)
    status.hidden = kind === 'branch'
    const { mineCount, switchHint } = drawAuthors(hosts, known)
    const pendingMerges = kind === 'pull' ? merging() : []
    morph($('.pr-queue'), rows.map(row).join('') + mergeRows(pendingMerges))
    root.classList.toggle('has-merges', !!pendingMerges.length)
    root.classList.toggle('empty', !p)
    more.classList.toggle('no-request-actions', !p?.url && !p?.ticket)
    if (!p) {
      const empty = pendingMerges.length ? `All reviewed. ${pendingMerges.length} merging in the background.` : pending ? 'Reading repositories…' : wanted ? 'This item is outside the current queue' : !data?.repos.length ? 'No repositories to show'
        : mineActive && !mineCount ? 'No open requests by ' + known.map((h) => '@' + esc(data.viewers[h])).join(' or ')
        : input.value || status.value && kind === 'pull' || project.value ? 'Nothing matches' : kind === 'pull' ? 'No open requests' : 'No local feature branches'
      const hint = wanted ? 'Refresh the repositories or open the linked task for its history.' : !data?.repos.length ? 'Use a workspace folder or agent folder with a Git repository.'
        : mineActive ? ['Turn off Mine to include other authors.', switchHint].filter(Boolean).join(' ')
        : kind === 'pull' ? 'Review requests from GitHub and GitLab here. You can also track a local branch.' : 'Local branches outside the default branch appear here until they have an open request.'
      loaded = null
      morph($('.pr-head'), `<div class="empty-state small">${PULL_ICON}<b>${empty}</b>${pending || pendingMerges.length ? '' : `<span>${hint}</span>`}${wanted && !pending ? '<button class="btn" data-pr="missing">Open task</button><button class="btn" data-pr="all">Show queue</button>' : ''}</div>`)
      content.replaceChildren()
      bar.replaceChildren()
      return
    }
    const idx = rows.indexOf(p)
    morph($('.pr-nav'), `
      <button class="icon" data-pr="prev" title="Previous (K)" aria-label="Previous" ${idx ? '' : 'disabled'}>${ICONS.up}</button>
      <span>${idx + 1} of ${rows.length}</span>
      <button class="icon" data-pr="next" title="Next (J)" aria-label="Next" ${idx < rows.length - 1 ? '' : 'disabled'}>${ICONS.up}</button>
      <select aria-label="Choose a request or branch" data-jump>${rows.map((x) => `<option value="${esc(x.key)}" ${x === p ? 'selected' : ''}>${esc(x.number ? '#' + x.number + ' ' + x.title : x.branch)}</option>`).join('')}</select>
      <span class="grow"></span>
      ${p.ticket ? `<button class="btn sm" data-pr="details">${ICONS.task}Task #${p.ticket}</button>` : ''}
      ${p.url ? `<a class="link" href="${esc(p.url)}">${p.host === 'gitlab.com' ? 'GitLab' : 'GitHub'} ↗</a>` : ''}`)
    const team = [...new Set([t?.fixer, t?.owner, ...(t?.contributors ?? [])].filter(Boolean))]
    morph($('.pr-head'), `${merges.line(pendingMerges)}${merges.card(t)}
      <div class="rv-crumb">${PULL_ICON}<b>${esc(p.project)}${p.number ? ' #' + p.number : ''}</b>
        ${p.author ? `<span>@${esc(p.author)}</span>` : ''}<span>${esc(ago(p.updated))}</span></div>
      <h2 class="rv-title">${esc(p.number ? p.title : p.branch)}</h2>
      <div class="pr-refs"><code>${esc(p.branch)}</code>${p.base ? ` → <code>${esc(p.base)}</code>` : ''}<span>${esc(p.sha?.slice(0, 8))}</span></div>
      <div class="pr-meta"><b class="${needs(p) ? 'attention' : ''}">${badge(p)}</b>
        ${p.conflict && working(p) ? '<b class="attention">Conflicts</b>' : ''}
        ${p.checks && !badge(p).startsWith('Checks') ? `<span>Checks ${esc(p.checks)}</span>` : ''}
        ${p.review && badge(p) !== 'Changes requested' ? `<span>${esc(p.review.toLowerCase().replaceAll('_', ' '))}</span>` : ''}
        ${p.added != null ? `<span class="df-n"><b class="add">+${p.added}</b> <b class="cut">−${p.removed}</b></span>` : ''}
        ${team.length ? `<span>${team.map((n) => '@' + esc(n)).join(' · ')}</span>` : ''}</div>
      ${p.number ? `<div class="pr-views">${[['overview', 'Overview'], ['changes', 'Files' + (p.files == null ? '' : ' ' + p.files)], ['comments', 'Discussion']].map(([k, label]) =>
        `<button data-tab="${k}" aria-pressed="${tab === k}">${label}</button>`).join('')}</div>` : ''}`)
    content.hidden = t?.merge?.reason === 'resolution'
    if (loaded?.key !== p.key || loaded?.sha !== p.sha || loaded?.updated !== p.updated || loaded?.tab !== tab || loaded?.body !== p.body) {
      loaded = { ...p, tab }
      scroll.scrollTop = 0
      show(loaded)
    }
    footer(p)
  }

  function article(m, item, comment) {
    const id = `pr-${item.key}`
    const images = (m.images ?? []).map((image, index) => {
      const read = (thumbnail) => call('image', item, { index, comment, thumbnail })
      const f = fxEvidence({ ...image, author: comment == null ? null : m.author }, item, read)
      f.cacheKey = JSON.stringify([ws, item.key, item.sha, image.src])
      const i = item.gallery.push(f) - 1
      const at = `data-id="${esc(id)}" data-i="${i}"`
      return `<figure><figcaption>${esc(image.alt || `Evidence ${index + 1}`)}</figcaption>${fxTile(f, at, 140)}</figure>`
    })
    if (images.length) fxRemember(id, item.gallery)
    const body = m.body || m.text
    return (images.length ? `<div class="pr-images">${images.join('')}</div>` : '') +
      (body ? `<div class="bubble pr-md">${md(body)}</div>` : '')
  }

  async function show(item) {
    const p = item
    item.gallery = []
    if (!p.number) {
      content.innerHTML = `<section class="rv-sec"><h5 class="section-label">Latest commit</h5><p>${esc(p.title)}</p>
        <p class="rv-none">Track this branch as a task. When a request opens for it in this repository, the same task moves to review.</p></section>`
      return
    }
    if (item.tab === 'overview') {
      content.innerHTML = article(p, item) || '<p class="rv-none">No description or evidence was attached.</p>'
      return fxLoadTiles(content)
    }
    content.innerHTML = '<p class="rv-none">Loading…</p>'
    try {
      const result = await call(item.tab, p)
      if (loaded !== item) return
      if (item.tab === 'changes') {
        item.files = result.files
        item.more = result.more
        drawFiles(item)
      } else {
        content.innerHTML = result.map((m, i) => `<article><div class="rv-crumb"><b>@${esc(m.author)}</b> ${esc(m.file)} · ${esc(ago(m.at))}</div>${article(m, item, i)}</article>`).join('') || '<p class="rv-none">No comments yet.</p>'
        fxLoadTiles(content)
      }
    } catch (err) {
      if (loaded === item) content.innerHTML = `<p class="rv-none">${esc(errorLine(err))}</p><button class="btn" data-pr="retry">Try again</button>`
    }
  }
  function drawFiles(item, open = null) {
    const round = reviewRound(reviewKeyFor(ws,item),item.files)
    const first = item.files.findIndex((_,i) => round.show(i))
    content.innerHTML = round.controls + (item.files.length ? item.files.map((f,i) => round.show(i)
      ? rvFileHTML(f, i, open ? open.has(String(i)) : i === first, round.seen(i)) : '').join('') : '<p>No file changes available.</p>')
    if (item.more) content.insertAdjacentHTML('beforeend', `<p>Open the request for ${item.more} more files.</p>`)
  }
  content.addEventListener('click', (e) => {
    const b = e.target.closest('[data-round]')
    if (!b || loaded?.tab !== 'changes') return
    e.preventDefault()
    reviewRound(reviewKeyFor(ws,loaded),loaded.files).click(b)
    drawFiles(loaded,new Set([...content.querySelectorAll('details[open]')].map((d) => d.dataset.rvDf)))
  })
  content.addEventListener('toggle', (e) => {
    const el = e.target
    if (!el.open || !el.matches('[data-rv-df]') || el.children.length > 1 || !el.isConnected) return
    const index = Number(el.dataset.rvDf)
    const box = document.createElement('div')
    box.innerHTML = rvFileHTML(loaded.files[index], index, true, reviewRound(reviewKeyFor(ws,loaded),loaded.files).seen(index))
    el.replaceChildren(...box.firstElementChild.childNodes)
  }, true)

  function footer(p) {
    if (!p.number) {
      const options = [...tickets.values()].filter((t) => !t.repoRef && t.status !== 'done')
      morph(bar, p.ticket ? '<button class="btn primary" data-pr="details">Open tracked task</button>' :
        `<div class="pr-actions"><select data-link aria-label="Task to track branch"><option value="">New task</option>${options.map((t) => `<option value="${t.id}">#${t.id} ${esc(t.title)}</option>`).join('')}</select>
        <button class="btn primary" data-pr="track">Track branch</button></div>`)
    } else {
      const d = draft(p)
      const names = agentNames()
      const t = tickets.get(p.ticket)
      const original = [t?.fixer, t?.owner].find((n) => names.includes(n))
      morph(bar, `${merges.strip(current())}<textarea class="rv-note field" data-feedback rows="2" aria-label="Feedback" placeholder="Feedback for an agent or a comment on the request…"></textarea>
        <div class="pr-actions">
          <select data-to aria-label="Send to agent">
            <option value="">${original ? 'Auto · @' + esc(original) : 'Auto assign'}</option>
            ${names.map((n) => `<option value="${esc(n)}">@${esc(n)}</option>`).join('')}
          </select>
          <label title="Always start a new conversation. Auto reuses a warm conversation for this task."><input type="checkbox" data-fresh ${d.fresh ? 'checked' : ''}> Start fresh</label>
          <span class="grow"></span>
          <button class="btn" data-pr="comment" title="Post this comment publicly on the request">Post comment</button>
          <button class="btn ${p.conflict ? 'primary' : ''}" data-pr="send" title="${esc(keys('Send privately to an agent (⌘Enter)'))}" ${names.length ? '' : 'disabled'}>${p.conflict && !d.note.trim() ? 'Resolve conflicts' : 'Send to agent'}</button>
          ${working(p) || t?.merge?.state === 'needs' ? '' : mergeButton(current()?.repoRef ?? p, true)}
        </div>
        ${!names.length ? '<p class="rv-none">Turn on an agent in this workspace to send feedback.</p>' : ''}`)
      $('[data-feedback]').value = d.note
      $('[data-to]').value = names.includes(d.to) ? d.to : ''
      $('[data-to]').disabled = !names.length
      enable(p)
    }
    bar.inert = Boolean(busy)
    bar.setAttribute('aria-busy', String(Boolean(busy)))
  }

  function enable(p) {
    const empty = !draft(p).note.trim()
    $('[data-pr=comment]').disabled = empty
    $('[data-pr=send]').disabled = !agentNames().length || empty && !p.conflict
    $('[data-pr=send]').textContent = p.conflict && empty ? 'Resolve conflicts' : 'Send to agent'
  }

  async function act(op) {
    const p = selected()
    if (!p || busy) return
    if (op === 'details') return details(p.ticket)
    if (op === 'retry') {
      loaded = signature = null
      return draw()
    }
    if (op === 'prev' || op === 'next') return step(op === 'next' ? 1 : -1)
    const d = draft(p)
    const rows = queue()
    const i = rows.indexOf(p)
    const next = (rows[i + 1] ?? rows[i - 1])?.key
    if (op === 'merge') return
    if (op === 'comment' && !confirm(`Post this comment on ${p.project} #${p.number}?\n\n${d.note}`)) return
    if (pending) return notify('Still refreshing. Try again in a moment.')
    const mine = busy = {}
    draw()
    try {
      let round
      if (op === 'send' || op === 'comment') {
        const files = loaded?.key === p.key && loaded.tab === 'changes' && Array.isArray(loaded.files) && loaded.files || (await call('changes',p).catch(() => null))?.files
        if (mine !== busy || selection !== p.key) return
        round = reviewRound(reviewKeyFor(ws,p),files ?? [])
      }
      const result = await call(op, p, { ...d, ticket: $('[data-link]')?.value })
      round?.sent()
      if (mine !== busy) return
      const here = selection === p.key && active()
      if (op === 'track') {
        p.ticket = result
        if (here) details(result)
        return
      }
      if (op === 'comment') {
        d.note = ''
        notify(`Comment posted on #${p.number}`)
        if (here) { tab = 'comments'; loaded = null }
        return
      }
      notify(`Sent #${p.number} to @${result.owner} ${result.resumed ? 'in the same conversation' : 'in a fresh conversation'}`)
      drafts.delete(p.key)
      if (here && next) go(next)
    } catch (err) {
      if (mine === busy) notify(errorLine(err), { warn: true })
    } finally {
      if (mine === busy) {
        busy = signature = null
        draw()
      }
    }
  }

  root.addEventListener('click', (e) => {
    if (openLink(e)) return
    const pick = e.target.closest('button')?.dataset
    if (!pick) return
    if (pick.kind) {
      kind = pick.kind
      linkedOutside = false
      input.value = status.value = ''
      return go(null)
    }
    if (pick.pr === 'mine') {
      mineOnly = !mineActive
      linkedOutside = false
      store.set(mineKey(), String(mineOnly))
      return go(null)
    }
    if (pick.copy !== undefined) return clique.call('copy', e.target.closest('button').nextElementSibling.textContent)
    if (pick.item) return go(pick.item)
    if (pick.tab) { tab = pick.tab; return draw() }
    if (pick.pr === 'all') return go(null)
    if (pick.pr === 'missing') return details(wanted)
    if (pick.pr) act(pick.pr)
  })

  root.addEventListener('input', (e) => {
    if (e.target === input) { wanted = null; return draw() }
    if (e.target.matches('[data-feedback]')) {
      const p = selected()
      draft(p).note = e.target.value
      enable(p)
    }
  })
  root.addEventListener('change', (e) => {
    const el = e.target
    if (el === project || el === status) return go(null)
    if (el.matches('[data-jump]')) return go(el.value)
    if (el.matches('[data-to]')) draft(selected()).to = el.value
    if (el.matches('[data-fresh]')) draft(selected()).fresh = el.checked
  })

  function key(e) {
    if (e.isComposing || e.defaultPrevented) return
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.matches('[data-feedback]')) {
        e.preventDefault()
        $('[data-pr=send]')?.click()
      }
      if (e.key === 'Escape' && (e.target !== input || !input.value)) e.target.blur()
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key.toLowerCase()
    if (k === 'j' || k === 'arrowdown') step(1)
    else if (k === 'k' || k === 'arrowup') step(-1)
    else if (k === 'a' && !e.repeat) $('[data-mg=accept]')?.click()
    else if (k === 's') $('[data-feedback]')?.focus()
    else if (k === 'd') $('[data-tab=' + (tab === 'changes' ? 'overview' : 'changes') + ']')?.click()
    else if (k === '/') input.focus()
    else return
    e.preventDefault()
  }

  return {
    status: () => ({ loading: pending && !data, failed, at: cached?.at }),
    update, draw, key, sync, search: () => input.focus(),
    more(anchor, menu) {
      const p = selected()
      if (!p) return
      const items = []
      if (p.url) items.push({ value: 'link', label: p.host === 'gitlab.com' ? 'Open on GitLab' : 'Open on GitHub', icon: PULL_ICON })
      if (p.ticket) items.push({ value: 'task', label: `Open task #${p.ticket}`, icon: ICONS.task })
      if (items.length) menu(anchor, items, (v) => {
        if (v === 'task') return details(p.ticket)
        clique.call('openUrl', p.url).catch((err) => notify(errorLine(err), { warn: true }))
      })
    },
    select(t) {
      linkedOutside = false
      if (t?.repoRef) {
        const r = t.repoRef
        project.value = status.value = input.value = ''
        kind = r.number ? 'pull' : 'branch'
        wanted = t.id
        selection = r.number ? `${r.repo}#${r.number}` : `${r.repo}:${r.branch}`
        tab = 'overview'
        signature = null
        draw()
        $('.pr-row[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
      }
      // A newly tracked request can arrive before the next scheduled inbox refresh.
      if ((!data || wanted) && !pending) sync()
    },
  }
}
