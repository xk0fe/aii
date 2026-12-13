// Dashboard and floating chat each keep a position per workspace.
const vibeOn = (s) => s?.vibe?.enabled && s.vibe.mode === 'vibe'
const vibePlaces = [
  ['clique', 'Team', 'user'],
  ['workspaces', 'Workspaces', 'folder'],
  ['memory', 'Memory', 'brain'],
  ['usage', 'Usage', 'chart'],
  ['computers', 'Computers', 'computers'],
]
function vibeSwitch(mode) {
  return `<div class="mode-seg" role="radiogroup" aria-label="Mode">${['vibe', 'ide']
    .map((m) => {
      const on = m === mode
      const tip = m === 'ide' ? 'Full control: channels, terminals, the task board' : 'A chat with Q in each workspace'
      return `<button type="button" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-vmode="${m}" title="${on ? '' : esc(keysIn(tip + ' (⌘\\)'))}">${m === 'ide' ? 'IDE' : 'Vibe'}</button>`
    })
    .join('')}</div>`
}
const vibeFace = (a, size = 26) => avatarHTML(a, { size })
const vibeAgent = (p, name) => p.agents.find((a) => a.name === name) ?? { name: name || 'Q', seed: name || 'q' }
const vibeName = (name) => shownName(String(name || 'Q').split('@')[0]).replace(/^./, (x) => x.toUpperCase())
const vibeFaces = (agents) =>
  `<span class="vb-faces">${agents
    .slice(0, 3)
    .map((a) => vibeFace(a, 22))
    .join('')}</span>`
const vibeAction = (ws, op, id, arg) => clique.call('vibe', ws, op, id, arg)
const vibeFail = (err) => oops('Couldn’t do that', err)

function vibeTimeline(p) {
  if (!p) return []
  const rows = []
  const seen = new Set()
  for (const e of p.feed) {
    const key = `${p.id}:e:${e.id}`
    const ask = e.kind === 'ask' || e.held
    if (ask && !e.answer) seen.add(e.from)
    rows.push({ key, p, e, ts: e.ts, needs: ask && !e.answer, type: ask ? 'ask' : e.kind })
  }
  for (const a of p.agents) {
    if (a.status !== 'waiting' || !a.on || seen.has(a.name)) continue
    rows.push({ key: `${p.id}:terminal:${a.name}`, p, ts: a.since, type: 'terminal', needs: true, e: { from: a.name } })
  }
  // Only group in-progress plans. Each result keeps its own review actions.
  const plans = new Map()
  for (const t of p.tickets) {
    const plan = t.status === 'fixing'
    const key = plan ? `${p.id}:plan:${t.planKey ?? t.key}` : `${p.id}:t:${t.key}`
    const ts = t.moves?.findLast((m) => m.to === (plan ? 'fixing' : 'check'))?.at ?? (plan ? t.created : t.updated)
    const existing = plans.get(key)
    if (existing) {
      existing.parts.push(t)
      existing.started = Math.min(existing.started, ts)
      existing.ts = Math.max(existing.ts, ts)
      if (t.planKey) existing.title = t.planTitle
      continue
    }
    const row = { key, p, t, ts, type: plan ? 'plan' : 'result', pending: t.status === 'check' }
    if (plan) {
      row.parts = [t]
      row.started = ts
      row.title = t.planTitle || rvTitle(t)
      plans.set(key, row)
    }
    rows.push(row)
  }
  return rows.sort((x, y) => x.ts - y.ts)
}

function vibeWorkers({ p, t, parts }) {
  if (parts) return parts.flatMap((part) => vibeWorkers({ p, t: part }))
  const team = new Map()
  for (const step of t.steps ?? []) team.set(step.name, step)
  for (const name of [t.fixer || t.owner, ...(t.contributors ?? [])]) if (name && !team.has(name)) team.set(name, { name })
  for (const a of p.agents) if (String(a.onTask ?? a.ticket) === t.key && !team.has(a.name)) team.set(a.name, { name: a.name })
  return [...team.values()].map((step) => {
    const agent = vibeAgent(p, step.name)
    return { ...step, agent, task: t, current: String(agent.onTask ?? agent.ticket) === t.key }
  })
}

function vibePlan(row, collapsed) {
  const team = vibeWorkers(row)
  const active = team.filter((s) => s.current && s.agent.status === 'working')
  const needs = team.filter((s) => s.current && s.agent.status === 'waiting')
  const elapsed = spanWords(Math.max(0, Date.now() - row.started))
  const title = esc(row.title)
  if (collapsed) {
    const agents = [...new Set(team.map((s) => s.agent))]
    const count = row.parts.length > 1 ? `${team.length} steps` : ''
    const compact = needs.length ? 'Waiting' : active.length ? 'Working' : team.length && team.every((s) => s.done) ? 'Done' : 'Queued'
    const working = active.map((s) => vibeName(s.name)).join(', ')
    const waiting = needs.map((s) => vibeName(s.name)).join(', ')
    const full = [working && working + ' working', waiting && waiting + ' waiting on you'].filter(Boolean).join(' · ') || compact
    const status = active.length + needs.length > 1 || full.length > 24
      ? [working && active.length + ' working', waiting && needs.length + ' waiting'].filter(Boolean).join(' · ')
      : full
    const description = esc([row.title, count, full, elapsed].filter(Boolean).join(' · '))
    return `<button class="vb-card vb-summary" data-v="expand" aria-expanded="false" title="${description}" aria-label="${description}">
      ${vibeFaces(agents)}<strong>${title}</strong>${count ? `<small class="vb-count">${count}</small>` : ''}
      <span class="vb-status">${esc(status)}</span><span class="vb-compact">${compact}</span><small class="vb-elapsed">${elapsed}</small>${ICONS.chevron}</button>`
  }
  const steps = team
    .map((step, i) => {
      const a = step.agent
      const working = active.includes(step)
      const waiting = needs.includes(step)
      const done = step.done || (a.status === 'idle' && step.at && !step.queued && a.since >= step.at)
      const what = working
        ? 'Working'
        : waiting
          ? 'Needs you'
          : done
            ? 'Done ✓'
            : i && step.task === team[i - 1].task && !team[i - 1].done
              ? `After ${vibeName(team[i - 1].name)}`
              : 'Queued'
      const label = (step.text || '').replace(/^task #\d+\s*[:.,-]?\s*/i, '') || step.task.stepTitle || step.task.summary || step.task.title
      return `<li>${vibeFace(a)}<span>${mentionText(label)}<small>${esc(vibeName(a.name))}${working && a.activity ? ' · ' + esc(activityWords(a.activity)) : ''}</small></span><small class="${working ? 'vb-working' : ''}">${esc(what)}</small></li>`
    })
    .join('')
  return `<section class="vb-card vb-plan" aria-label="${title}"><button data-v="collapse" aria-expanded="true"><b>${title}</b><small>${elapsed}</small></button><ul>${steps}</ul>
    <footer><button data-v="watch">${ICONS.terminal} Watch the work</button>${active.length || needs.length ? '<button data-v="stop">Stop</button>' : ''}</footer></section>`
}

function vibeQuestion(row, draft) {
  const { p, e, key } = row
  const a = vibeAgent(p, e.from)
  const name = esc(vibeName(e.from))
  const q = e.ask ?? {}
  const offer = q.offer
  if (offer && !e.answer) {
    const detail = [offer.folder, offer.stack, offer.branch && 'on branch ' + offer.branch].filter(Boolean).join(' · ')
    return `<section class="vb-card vb-offer" aria-label="Workspace offer"><i>${ICONS.folder}</i><div><b>${esc(offer.name)}</b><small>${esc(detail)}</small><small>${esc(q.detail ?? '')}</small></div><button class="btn" data-v="once">Just this once</button><button class="btn primary" data-v="make">Make the workspace</button></section>`
  }
  const title = q.type === 'question' ? 'has a question' : 'needs your OK'
  const head = `<div class="vb-by">${vibeFace(a)} <b>${name} ${title}</b> · ${spanWords(Date.now() - row.ts)}</div>`
  if (row.type === 'terminal') return `<section class="vb-card">${head}<button class="btn" data-v="watch">Watch the work</button></section>`
  if (e.held)
    return `<section class="vb-card">${head}<p>Send to ${esc(vibeName(e.to))}?</p>${md(e.text, e.id)}<footer><button class="btn" data-v="drop">Deny</button><button class="btn primary" data-v="approve">Allow</button></footer></section>`
  if (e.answer && offer) return `<div class="vb-line">${esc(e.answer.failed || (e.answer.allow ? 'Workspace approved' : 'Just this once'))}</div>`
  return `<section class="vb-card vb-question" tabindex="0" aria-label="${name} ${title}">${e.answer ? '' : head}
    ${!e.answer && q.type === 'permission' && q.say ? `<strong>${mentionText(q.say)}</strong>` : ''}
    ${askCard({ ...e, id: esc(key) }, draft, { queue: true })}</section>`
}

// Match the Tasks board's livePull rule in both windows. A linked computer
// owns its repository inbox, so a local Review request can't open that PR.
const vibeLivePull = (t) => !t.home && t.repoRef?.number && !t.repoRef.closed

function vibeResult(row, presence, pulls, editing) {
  const { t, key, p } = row
  const tracked = vibeLivePull(t)
  const team = vibeWorkers(row).map((x) => x.agent)
  const x = taskTiming(t, { agents: p.agents, presence }) ?? { checks: t.time?.checks ?? [] }
  const line = rvReport(t.reviewText?.fix || t.fix).line
  const checks = [...x.checks, ...pulls.flatMap((r) => r.checks ?? [])]
  const failed = checks.filter((c) => c.status === 'failed' || c.ok === false).length
  const passed = checks.filter((c) => c.status === 'passed' || c.ok === true).reduce((n, c) => n + (c.passed || 1), 0)
  const summary = failed ? `${failed} failed` : passed ? `✓ ${passed} passed` : ''
  const seen = new Set(t.images ?? [])
  const files = [...(t.shown ?? []), ...(t.reviewFiles ?? []).filter((f) => !f.request), ...pulls.flatMap((r) => r.images ?? [])].filter(
    (f) => f.path && !seen.has(f.path) && seen.add(f.path),
  )
  const decision = tracked
    ? '<button class="btn primary" data-v="pull">Review request</button>'
    : '<button class="btn primary" data-v="accept">Accept</button><button class="btn" data-v="back">Send back</button>'
  return `<section class="vb-card vb-result rv-result" aria-label="${esc(rvTitle(t))}" tabindex="0">
    <div class="vb-result-head">${vibeFaces(team)}<b>${mentionText(rvTitle(t))}</b><small>${row.pending ? 'Ready to review' : 'Landed'}</small></div>
    ${line ? `<p><b>Done:</b> ${line}</p>` : ''}
    ${files.length ? filesHTML({ id: key, files, tiles: 138 }) : ''}
    <div class="vb-facts">${pulls.map(rvChip).join('')}${summary ? `<span>${summary}</span>` : t.checked ? `<span>${esc(t.reviewText?.checked || t.checked)}</span>` : ''}${x.worked ? `<span>Worked ${tookText(x.worked)}</span>` : ''}</div>
    ${t.unchecked ? `<small>Not checked: ${esc(t.reviewText?.unchecked || t.unchecked)}</small>` : ''}
    <footer>${row.pending ? decision : ''}<button data-v="full">Full review</button></footer>
    ${editing ? '<form><input class="field" aria-label="What needs changing?" placeholder="What needs changing?" required><button class="btn primary">Send back</button></form>' : ''}</section>`
}

function mountVibe(root, host) {
  const floating = host.floating
  root.innerHTML = `<div class="vb-bar">
    <button data-v="projects" class="vb-project" aria-controls="vb-workspaces" aria-expanded="false"></button>
    <button data-v="people" class="vb-people" aria-haspopup="menu"></button>
    ${floating ? `<button data-v="dashboard" class="icon" aria-label="Open dashboard">${ICONS.expand}</button><button data-v="close" class="icon" aria-label="Close">${ICONS.close}</button>` : vibeSwitch('vibe') + `<button data-v="more" class="icon" aria-label="More" aria-haspopup="menu">${ICONS.more}</button>`}
  </div>
  <div class="vb-search" hidden><input class="field" type="search" aria-label="Search this workspace" placeholder="Search messages"><button data-v="endSearch" class="icon" aria-label="Close search">${ICONS.close}</button></div>
  <div class="vb-scroll"><div class="vb-items"></div></div>
  <div class="vb-intro"></div><div class="vb-pins"></div><div class="vb-box compose"></div><div class="vb-recent"></div>`
  const find = (s) => root.querySelector(s)
  const list = find('.vb-items'),
    scroll = find('.vb-scroll'),
    search = find('.vb-search input')
  const drafts = new Map(),
    sending = new Set(),
    expanded = new Map(),
    receipts = new Map()
  let state,
    projects = [],
    rows = [],
    current,
    editing,
    active = false,
    atEnd = true,
    fresh = false
  const positions = new Map()
  const sinceKey = () => 'clique.vibe.since.' + (current?.id ?? '')
  let since = 0
  const picker = mountVibeWorkspaces(root, { floating, choose, create: () => host.open('create'), focus: () => composer.focus() })
  const rowFor = (key) => rows.find((r) => r.key === key)
  const actions = bindAnswers(
    list,
    (key) => rowFor(key)?.entry,
    drafts,
    sending,
    (key, reply) => {
      const r = rowFor(key)
      return vibeAction(r.p.id, 'answer', r.e.id, reply)
    },
  )
  const composer = mountComposer(find('.vb-box'), {
    dropZone: root,
    stops: () => false,
    onDictate: host.dictate,
    vibe: {
      placeholder(text) {
        const to = /^@([\w-]+(?:@[\w-]+)?)/.exec(text.trimStart())
        if (to) return 'Message ' + vibeName(to[1])
        if (root.classList.contains('start') && !root.classList.contains('returning')) return 'Describe it, paste a link, or drop a file'
        const question = rows.find((r) => r.needs && r.e.ask?.type === 'question')
        return question ? `Answer ${vibeName(question.e.from)}, or tell Q something else` : `Tell Q what you want next${current ? ' in ' + current.name : ''}`
      },
      async send(text, images) {
        atEnd = true
        const ws = current?.id
        await vibeAction(ws, 'send', text, { images, fresh })
        if (ws === current?.id) fresh = false
        else if (positions.has(ws)) positions.get(ws).fresh = false
        host.sent?.()
      },
    },
  })
  function item(row, last) {
    const { type, key, p, e } = row
    if (type === 'ask' || type === 'terminal') {
      row.entry = { ...e, id: key }
      return vibeQuestion(row, drafts.get(key))
    }
    if (type === 'plan') return vibePlan(row, !(expanded.get(key) ?? last))
    if (type === 'result') return vibeResult(row, state.tasks?.presence, receipts.get(key)?.pulls ?? row.t.reviewPulls ?? [], editing === key)
    if (type === 'event') {
      if (e.sentTo) {
        const destination = projects.find((other) => other.id === e.sentTo.id)
        const tile = state.workspaces?.find((w) => w.id === e.sentTo.id) ?? e.sentTo
        const quote = e.quote ? `“${esc(e.quote)}” ` : ''
        const go = destination ? `<button class="btn" data-project="${esc(destination.id)}">Go to ${esc(destination.name)}</button>` : ''
        return `<section class="vb-card vb-sent">${wsTile(tile, { size: 32 })}
          <div><b>${esc(e.text)}</b><small>${quote}${destination ? 'Q picks it up there.' : 'Workspace unavailable.'}</small></div>${go}</section>`
      }
      const text = e.memory ? `Remembered for ${p.name}: ${e.text.replace(/^kept “|” in memory$/g, '')}` : e.text
      const undo = e.madeWorkspace === p.id ? 'undoWorkspace' : e.memory && !e.forgot && !e.id.includes('@') ? 'forget' : ''
      return `<div class="vb-line">${e.memory ? ICONS.brain : ICONS.check} ${esc(text)}${undo ? `<button data-v="${undo}">Undo</button>` : ''}</div>`
    }
    const files = filesHTML({ id: key, files: [...fxOwn(e.images ?? []), ...(e.files ?? [])] })
    if (type === 'msg') return `<div class="vb-user"><div>${mentionText(e.text)}</div>${typeof e.forwarded === 'string' ? `<small class="vb-from">From ${esc(e.forwarded)}</small>` : ''}${files}</div>`
    const a = vibeAgent(p, e.from)
    return `<div class="vb-reply">${vibeFace(a, 30)}<div>${a.system ? '' : `<b>${esc(vibeName(a.name))}</b>`}<div class="vb-text">${md(e.text, e.id)}</div>${files}</div></div>`
  }
  const visible = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const row = rowFor(target.dataset.row)
        if (isIntersecting && row?.type === 'result') readResult(row)
      }
    },
    { root: scroll },
  )
  // Read only visible results, and never mutate the repository inbox from this view.
  function readResult(row) {
    const { key, t, p } = row
    if (!t.reviewPulls?.length || receipts.get(key)?.updated === t.updated) return
    const record = { updated: t.updated, pulls: t.reviewPulls.map((r) => ({ ...r, loading: true })) }
    receipts.set(key, record)
    for (const pull of record.pulls) {
      const url = pull.url
      vibeAction(p.id, 'reviewPull', t.key, { url })
        .then(async (data) => {
          if (receipts.get(key) !== record) return
          // The lazy gallery supplies a separate reader for a thumbnail and for
          // the full image. Older review readers return a single raster preview.
          if (typeof fxEvidence === 'function') {
            const images = (data.pictures ?? []).map((image, index) => {
              const read = (thumbnail) => vibeAction(p.id, 'reviewPicture', t.key, { url, index, id: image.id, thumbnail })
              return { ...fxEvidence(image, pull, read), cacheKey: JSON.stringify([key, t.updated, url, image.id, index]) }
            })
            Object.assign(pull, data, { images, loading: false })
            return draw()
          }
          Object.assign(pull, data, { images: [], loading: false })
          draw()
          for (const [index, image] of (data.pictures ?? []).slice(0, 4).entries()) {
            if (receipts.get(key) !== record) return
            const src = await vibeAction(p.id, 'reviewPicture', t.key, { url, index }).catch(() => null)
            if (!/^data:image\/(?:jpeg|png|gif|webp);base64,[a-z0-9+/=]+$/i.test(src)) continue
            pull.images.push({ path: `${url}#picture-${index}`, kind: 'image', name: image.alt || image, preview: src })
            draw()
          }
        })
        .catch(() => {
          pull.loading = false
          draw()
        })
    }
  }
  const node = (key) => find(`[data-row="${CSS.escape(key)}"]`)
  function pins() {
    if (!active) return
    const bounds = scroll.getBoundingClientRect()
    const waiting = rows.filter((r) => {
      if (!r.needs) return false
      const box = node(r.key)?.getBoundingClientRect()
      return box && (box.bottom <= bounds.top || box.top >= bounds.bottom)
    })
    morph(
      find('.vb-pins'),
      waiting.length
        ? 'Waiting above' +
            waiting
              .map(({ p, e, key }) => {
                const q = e.ask
                const short = (q?.questions?.[0]?.question || q?.say || q?.title || 'Open terminal').split(/\s+/).slice(0, 4).join(' ')
                return `<button data-pin="${esc(key)}">${vibeFace(vibeAgent(p, e.from), 20)}${esc(vibeName(e.from))}: ${esc(short)}</button>`
              })
              .join('')
        : '',
    )
  }
  function scrollToEnd() {
    atEnd = true
    scroll.scrollTop = scroll.scrollHeight
    pins()
    // A newly pinned row takes height out of the scroller.
    scroll.scrollTop = scroll.scrollHeight
  }
  scroll.addEventListener('scroll', () => {
    atEnd = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 8
    pins()
  })
  new ResizeObserver(() => {
    if (active) atEnd ? scrollToEnd() : pins()
  }).observe(list)
  function draw() {
    if (!active) return
    const query = search.value.toLowerCase().trim()
    const stream = rows.filter((r) =>
      query
        ? JSON.stringify([r.e?.text, r.e?.ask, r.title, r.parts?.map((t) => t.title), r.t?.title, r.t?.fix, r.p.name]).toLowerCase().includes(query)
        : r.needs || r.pending || r.ts >= since,
    )
    const start = !stream.length && find('.vb-search').hidden
    root.classList.toggle('start', start)
    root.classList.toggle('returning', !!current && !newWorkspace && !since)
    const people = atWork()
    const count = rows.filter((r) => r.needs).length
    morph(find('.vb-project'), `<span>${esc(current?.name || 'Workspaces')}</span>`)
    const work = find('.vb-people')
    work.hidden = !(people.length || count)
    work.classList.toggle('waiting', !!count)
    morph(
      work,
      `${vibeFaces(people.map((v) => v.a))}<i></i><span>${count ? count + (count === 1 ? ' needs you' : ' need you') : people.length + ' at work'}</span>`,
    )
    const recent = projects.filter((p) => p !== current).slice(0, 3)
    const q = current?.agents.find((a) => a.system) ?? {
      name: 'q',
      system: true,
      avatar: { body: 'bean', color: 'pink', eyes: 'sparkle', mouth: 'smile', hat: 'none', cheeks: true },
    }
    morph(
      find('.vb-intro'),
      root.classList.contains('returning') ? `${vibeFace(q, 54)}<h1>What’s next for ${esc(current.name)}?</h1>` :
      `${vibeFace(q, 88)}<h1>What are we making?</h1><p>Tell Q. It sets up the project and the team, and comes back when there’s something to see.</p>`,
    )
    morph(
      find('.vb-recent'),
      (recent.length ? '<span>Or carry on</span>' : '') +
        recent.map((p) => `<button data-project="${esc(p.id)}">${esc(p.name)} <small>${esc(lastActivity(p))}</small></button>`).join(''),
    )
    const html = since && !query ? ['<button data-v="earlier">Earlier messages</button>'] : []
    for (const row of stream) {
      html.push(`<div data-row="${esc(row.key)}" class="vb-row vb-${row.type}-row">${item(row, row === stream.at(-1))}</div>`)
    }
    if (query && !stream.length) html.push('<p class="vb-line">No messages found</p>')
    morph(list, html)
    if (typeof fxLoadTiles === 'function') fxLoadTiles(list)
    visible.disconnect()
    for (const el of list.querySelectorAll('.vb-result-row')) visible.observe(el)
    composer.render(state)
    if (atEnd && !query) scrollToEnd()
    else pins()
  }
  function lastActivity(p) {
    const last = p.feed.at(-1)?.ts
    const busy = p.agents.filter((a) => a.status === 'working').length
    return busy ? `● ${busy} at work` : last ? ago(last) : ''
  }
  function earlier() {
    since = 0
    store.set(sinceKey(), '0')
    draw()
  }
  async function choose(id) {
    if (id !== current?.id) await clique.call('workspace', 'switch', id)
    composer.focus()
  }
  function atWork() {
    const p = current
    return p ? p.agents.filter((a) => a.on && ['working', 'waiting', 'starting'].includes(a.status)).map((a) => ({ p, a })) : []
  }
  function peopleMenu(at) {
    const people = atWork()
    popMenu(
      at,
      people.map(({ p, a }, i) => ({
        act: String(i),
        icon: vibeFace(a, 22),
        label: vibeName(a.name),
        hint: `${p.name} · ${a.status === 'waiting' ? 'Needs you' : a.activity ? activityWords(a.activity) : a.status}`,
      })),
      (key) => {
        const { p, a } = people[Number(key)]
        host.open('watch', p.id, [a.name])
      },
    )
  }
  function findMessages() {
    find('.vb-search').hidden = false
    draw()
    search.focus()
    search.select()
  }
  function endSearch() {
    search.value = ''
    find('.vb-search').hidden = true
    atEnd = true
    draw()
    composer.focus()
  }
  function more(at) {
    const places = [...vibePlaces, ['tasks', 'Tasks board', 'task']]
    popMenu(
      at,
      [
        { act: 'new', label: 'New chat', icon: ICONS.plus },
        { act: 'search', label: 'Search', hint: keysIn('⌘F'), icon: ICONS.search },
        { act: 'settings', label: 'Settings', icon: ICONS.gear },
        '-',
        ...places.map(([act, label, icon]) => ({ act, label, icon: ICONS[icon] })),
      ],
      (act) => {
        if (act === 'search') return findMessages()
        if (act === 'new') {
          fresh = true
          since = Date.now()
          store.set(sinceKey(), String(since))
          return endSearch()
        }
        host.open(act)
      },
    )
  }
  search.addEventListener('input', draw)
  const busy = new Set()
  async function run(row, op, arg) {
    const { key, p, e, t } = row
    if (busy.has(key)) return
    busy.add(key)
    try {
      const id = t?.key ?? e?.id
      if (op === 'expand' || op === 'collapse') {
        expanded.set(key, op === 'expand')
        return draw()
      }
      if (op === 'watch') return host.open('watch', p.id, t ? [...new Set(vibeWorkers(row).map((s) => s.name))] : [e.from])
      if (op === 'stop') {
        const names = p.agents.filter((a) => ['waiting', 'working'].includes(a.status) && row.parts.some((part) => String(a.onTask ?? a.ticket) === part.key)).map((a) => a.name)
        if (names.length) await vibeAction(p.id, op, names)
        return
      }
      if (op === 'once' || op === 'make')
        return await vibeAction(
          p.id,
          'answer',
          id,
          op === 'make' ? { allow: true } : { allow: false, note: 'Just this once. Do the work here without making a workspace.' },
        )
      if (op === 'forget') return await vibeAction(p.id, op, e.memory)
      if (op === 'full' || op === 'pull' || op === 'undoWorkspace') return host.open(op, p.id, id)
      if (op === 'back') {
        editing = key
        draw()
        return node(key)?.querySelector('form input')?.focus()
      }
      await vibeAction(p.id, op, id, arg)
      editing = null
    } catch (err) {
      vibeFail(err)
    } finally {
      busy.delete(key)
    }
  }
  function reveal(key) {
    const card = node(key)
    card?.scrollIntoView({ block: 'center' })
    card?.querySelector('button:not(:disabled), input')?.focus({ preventScroll: true })
  }
  function focusDecision(name) {
    if (!find('.vb-search').hidden) endSearch()
    const target = name ? rows.find(r => r.needs && r.p === current && r.e.from === name)
      : rows.find(r => r.needs) || rows.find(r => r.pending)
    if (target) reveal(target.key)
    else composer.focus()
  }
  root.addEventListener('click', (ev) => {
    if (openLink(ev)) return
    const b = ev.target.closest('button')
    if (!b) return
    const { v, project, pin } = b.dataset
    if (v === 'people') return peopleMenu(b)
    if (v === 'more') return more(b)
    if (v === 'endSearch') return endSearch()
    if (v === 'earlier') return earlier()
    if (v === 'dashboard' || v === 'close') return host.open(v)
    if (project) return choose(project).catch(vibeFail)
    if (pin) return reveal(pin)
    const row = rowFor(b.closest('[data-row]')?.dataset.row)
    if (!row) return
    if (v) return run(row, v)
    if (b.hasAttribute('data-pick')) return actions.choose(b)
    const card = b.closest('[data-ask]')
    if (b.dataset.answer) return actions.answerFrom(card, b.dataset.answer, b.dataset.i)
    if (b.dataset.always)
      return popMenu(
        b,
        row.e.ask.always.map((s) => ({ label: s.label, act: String(s.i) })),
        (i) => actions.answerFrom(card, 'always', i),
      )
  })
  root.addEventListener('submit', (ev) => {
    ev.preventDefault()
    const r = rowFor(ev.target.closest('[data-row]').dataset.row)
    const note = ev.target.querySelector('input').value.trim()
    if (note) run(r, 'sendBack', note)
  })
  root.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && editing) {
      ev.preventDefault()
      const key = editing
      editing = null
      draw()
      node(key)?.querySelector('[data-v=back]')?.focus()
      return
    }
    if (ev.key === 'Escape' && !find('.vb-search').hidden) {
      ev.preventDefault()
      return endSearch()
    }
    if (ev.target.matches('textarea,input') || ev.metaKey || ev.ctrlKey || ev.altKey) return
    const r = rowFor(ev.target.closest('[data-row]')?.dataset.row)
    if (!r?.pending || !['a', 's'].includes(ev.key.toLowerCase())) return
    ev.preventDefault()
    run(r, vibeLivePull(r.t) ? 'pull' : ev.key.toLowerCase() === 'a' ? 'accept' : 'back')
  })
  addEventListener('storage', (e) => {
    if (e.key === sinceKey()) {
      since = Number(e.newValue) || 0
      draw()
    }
  })
  let newWorkspace = false
  // A short overlap keeps both views anchored at their own scroll positions.
  function fadeOut() {
    if (reduceMotion() || !scroll.clientHeight) return
    const old = scroll.cloneNode(true)
    old.inert = true
    old.setAttribute('aria-hidden', 'true')
    old.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
    Object.assign(old.style, { position: 'absolute', top: scroll.offsetTop + 'px', left: 0, width: '100%', height: scroll.clientHeight + 'px', pointerEvents: 'none' })
    root.append(old)
    old.scrollTop = scroll.scrollTop
    old.animate([{ opacity: 1 }, { opacity: 0 }], 120).finished.finally(() => old.remove())
    scroll.animate([{ opacity: 0 }, { opacity: 1 }], 120)
  }
  return {
    render(next) {
      state = next
      const wasActive = active
      active = vibeOn(next)
      if (!active) {
        picker.render(false)
        composer.stopVoice()
        visible.disconnect()
        receipts.clear()
        return
      }
      const nextProjects = next.vibe.projects ?? []
      const project = nextProjects.find((p) => p.id === next.workspace?.id)
      const changed = current?.id !== project?.id
      if (changed) {
        if (wasActive) fadeOut()
        picker.close()
        if (current) positions.set(current.id, { top: scroll.scrollTop, atEnd, fresh })
        newWorkspace = !project || !projects.some((p) => p.id === project.id) && (wasActive || project.id === 'default')
        current = project
        const saved = positions.get(project?.id)
        atEnd = saved?.atEnd ?? true
        fresh = saved?.fresh ?? false
        since = Number(store.get(sinceKey())) || 0
        editing = null
        search.value = ''
        find('.vb-search').hidden = true
        composer.setChannel({ ws: current?.id ?? '', id: 'vibe' })
      }
      projects = nextProjects
      current = project
      picker.render(true, projects, current, next.workspaces)
      rows = vibeTimeline(current)
      for (const key of receipts.keys()) if (!rowFor(key)) receipts.delete(key)
      draw()
      if (changed && !atEnd) {
        scroll.scrollTop = positions.get(current.id).top
        pins()
      }
    },
    closePicker: picker.close,
    focus: composer.focus,
    focusDecision,
    stopVoice: composer.stopVoice,
    findMessages,
    scrollToEnd,
  }
}
