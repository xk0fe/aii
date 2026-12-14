/* global pageHead, clique, ICONS, esc, shortPath, tildePath, avatarHTML, shownName, segmented, notify, errorLine, popMenu, store, rvFileHTML, ON_WINDOWS */
function mountSkills(root, { headIn, openTask }) {
  const button = (action, title, style = 'btn', attrs = '') => `<button class="${style}" data-sp="${action}" ${attrs}>${title}</button>`
  const more = (act) => button(act, ICONS.more, 'icon', 'aria-label="More options"')
  const addButton = button('add', ICONS.plus + 'Add skill', 'btn primary')
  headIn.insertAdjacentHTML('beforeend', pageHead({
    id: 'skills', title: 'Skills', glyph: ICONS.skill,
    tools: `<label class="sp-find">${ICONS.search}<input type="search" placeholder="Find a skill" aria-label="Find a skill"></label>
      <div class="seg">${button('list', 'List', '')}${button('grid', 'Who has what', '')}</div>${addButton}${more('menu')}`,
  }))
  const head = headIn.querySelector('[data-for=skills]')
  const search = head.querySelector('input')
  const $ = (selector) => root.querySelector(selector)
  root.innerHTML = '<div class="sp-left"></div><div class="sp-right"></div><div class="sp-bar"></div>'
  const left = $('.sp-left'), right = $('.sp-right'), bar = $('.sp-bar')
  const pending = new Map(), folded = new Set()
  let state, ws, data, selected, files, proposal, usage, requested, timer
  let visible = false, grid = false, tab = 'Overview', filter = 'All', sort = 'Name', counting = false
  let file = 'SKILL.md', draft = new Map(), ask = false, queue = 0, reads = 0
  let prompt = '', editorAgent, adjusting, countRequest = 0
  const api = (op, arg) => clique.call('skillPage', ws, op, arg)
  const active = () => data?.skills.find((s) => s.id === selected)
  const agent = (name) => state.agents.find((a) => a.name === name && !a.home) ?? { name }
  const face = (n, size = 22) => avatarHTML(agent(n), { size, mood: 'still' })
  const who = (n) => esc(shownName(n))
  const people = (names) => esc(new Intl.ListFormat('en', { style: 'long' }).format(names.map((n) => shownName(n))))
  const brain = (cli) => ({ claude: 'Claude', codex: 'Codex', pi: 'pi', opencode: 'opencode' })[cli] ?? esc(cli)
  const stamp = (at) => new Date(at).toLocaleDateString('en', { month: 'short', day: 'numeric' })
  const when = (at) => {
    const m = (Date.now() - at) / 60000
    return m < 1 ? 'just now' : m < 60 ? Math.floor(m) + ' min ago' : m < 1440 ? Math.floor(m / 60) + ' h ago' : stamp(at)
  }
  const num = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
  const key = (s, n) => s.id + '/' + n
  const has = (s, n) => s.auto.includes(n) || (pending.get(key(s, n))?.on ?? s.given.includes(n))
  const holders = (s) => data.agents.map((a) => a.name).filter((n) => has(s, n))
  const stats = (s) => {
    const matches = usage?.skills?.filter((u) => u.name === s.name) ?? []
    const own = matches.find((u) => u.source === s.from || s.also?.includes(u.source))
    if (own || data.skills.some((x) => x !== s && x.name === s.name)) return own
    return matches[0]
  }
  const dirty = () => draft.size > 0 || pending.size > 0
  const fail = (e) => notify(errorLine(e), { warn: true })
  const run = (fn) => Promise.resolve().then(fn).catch(fail)
  const dot = '<i class="sp-dot" aria-label="Unsaved"></i>'
  const tabs = ['Overview', 'Usage', 'Edit']

  function reset() {
    files = proposal = editorAgent = adjusting = null
    draft.clear()
    file = 'SKILL.md'
    prompt = ''
    ask = data?.drafts.includes(selected) ?? false
    clearTimeout(timer)
  }

  async function load({ count = false, target, keep = false } = {}) {
    if (!visible || !ws) return
    const seq = ++queue
    const next = await api('scan')
    if (seq !== queue || !visible) return
    data = next
    const name = requested
    requested = null
    const item = name
      ? data.skills.find((s) => s.name === name.name && s.from === name.source) ?? data.skills.find((s) => s.name === name.name)
      : data.skills.find((s) => s.id === (target ?? selected))
    const id = item?.id ?? data.skills[0]?.id
    if (id !== selected || !keep) {
      selected = id
      reset()
    }
    if (name && !item) notify(`${name.name} is no longer in this workspace.`)
    if (count) {
      counting = true
      run(() => countUses(ws))
    }
    drawList()
    await detail()
  }

  async function countUses(origin) {
    const request = ++countRequest
    const stale = () => origin !== ws || request !== countRequest
    try {
      const cached = await api('usage', { cached: true, detail: active()?.name })
      if (stale()) return
      usage = cached
      updateCounts()
      const next = await api('usage', { detail: active()?.name })
      if (stale()) return
      usage = next
    } catch (e) {
      if (stale()) return
      usage = { ...usage, error: errorLine(e) }
    }
    counting = false
    updateCounts()
    if (tab === 'Usage' && !usage.error) await recent()
  }

  function updateCounts() {
    if (!visible || !data) return
    drawList()
    if (tab === 'Usage') drawDetail()
  }

  async function recent() {
    const s = active()
    if (!s || counting) return
    const result = await api('usage', { detail: s.name, cached: true })
    if (active() !== s || !visible) return
    usage = result
    if (tab === 'Usage') drawDetail()
  }

  async function detail() {
    const s = active()
    const read = ++reads
    if (grid || !s) { right.innerHTML = ''; return }
    if (s.dir && !files) {
      if (tab === 'Overview') drawDetail()
      const next = await api('detail', { id: s.id }).catch((e) => ({ error: errorLine(e, "Couldn't open this file."), files: [] }))
      if (read !== reads || active() !== s) return
      files = next
    }
    drawDetail()
    if (tab === 'Usage') await recent()
    if (tab === 'Edit' && ask && data.drafts.includes(selected)) await checkProposal()
  }

  function groups() {
    const result = new Map()
    const q = search.value.trim().toLowerCase()
    for (const s of data.skills) {
      if (filter !== 'All' && !!holders(s).length !== (filter === 'Given out')) continue
      if (q && ![s.name, s.description, s.label].join(' ').toLowerCase().includes(q)) continue
      if (!result.has(s.from)) result.set(s.from, [])
      result.get(s.from).push(s)
    }
    const score = (s) => sort === 'Most used' ? stats(s)?.count : sort === 'Last used' ? stats(s)?.last?.at : 0
    for (const group of result.values()) group.sort((a, b) => (score(b) || 0) - (score(a) || 0) || a.name.localeCompare(b.name))
    return [...result.values()]
  }

  function summary(s) {
    const u = stats(s)
    if (sort !== 'Name' || tab === 'Usage') return u ? `${num(u.count, 'use')} · ${when(u.last.at)}` : counting ? '…' : 'Never used'
    const names = holders(s).filter((n) => !s.auto.includes(n))
    const clis = new Set(data.agents.filter((a) => s.auto.includes(a.name)).map((a) => a.cli))
    const auto = s.auto.length ? `<small>${names.length ? '+ ' : ''}${clis.size === 1 ? 'Every ' + brain([...clis][0]) + ' agent' : 'Its CLI gives it'}${s.root ? ' here' : ''}</small>` : ''
    return names.map((n, i) => i < 4 ? face(n, 20) : '').join('') + (names.length > 4 ? '+' + (names.length - 4) : '') + auto || 'Nobody'
  }

  function cell(s, a, table = false) {
    const label = esc(s.name + ' for ' + a.name)
    const attrs = `data-id="${s.id}" data-person="${esc(a.name)}" aria-label="${label}"`
    if (s.auto.includes(a.name)) return `<span class="sp-tick" title="Its CLI gives it" ${attrs} ${table ? 'tabindex="0"' : ''}>${ICONS.check}${table ? '' : 'Its CLI gives it'}</span>`
    const on = has(s, a.name)
    return `<input type="checkbox" ${attrs} class="${table ? 'sp-box' : 'switch'} ${pending.has(key(s, a.name)) ? 'sp-changed' : ''}" ${on ? 'checked' : ''} ${!s.dir && !s.given.includes(a.name) ? 'disabled' : ''}>`
  }

  function drawList() {
    if (!data) return
    segmented(head.querySelector('.seg'), (b) => b.dataset.sp === (grid ? 'grid' : 'list'))
    head.querySelector('.ph-sub').textContent = data.skills.length + ' in ' + state.workspace.name
    root.classList.toggle('matrix', grid)
    root.classList.toggle('editing', tab === 'Edit' && !grid)
    const assigned = data.skills.filter((s) => holders(s).length).length
    const filters = ['All', 'Given out', 'Nobody has'].map((f, i) => button('filter', f + ' ' + [data.skills.length, assigned, data.skills.length - assigned][i], f === filter ? 'on' : '', `data-value="${f}"`)).join('')
    const top = `<div class="sp-tools">${filters}<select aria-label="Sort skills">${['Name', 'Most used', 'Last used'].map((n) => `<option ${sort === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`
    const count = counting ? '<div class="sp-count">Counting past uses…</div>' : ''
    const groupsHTML = groups().map((group) => {
      const s = group[0], open = !folded.has(s.from)
      const path = s.dir && !['plugins', 'clique'].includes(s.from) ? shortPath(s.dir.slice(0, -s.name.length - 1)) : s.from === 'clique' ? 'just for you' : ''
      const title = button('fold', `${ICONS.chevron}<b>${esc(s.label)}</b><span>${esc(path)}</span>${group.length}`, 'sp-group', `aria-expanded="${open}" data-value="${s.from}"`)
      const rows = open ? group.map((item) => {
        const marked = item.id === selected && draft.size
        const name = `<b>${esc(item.name)}${marked ? dot : ''}${item.linked ? '<span class="sp-linked">Linked</span>' : ''}</b>`
        const attrs = `data-id="${item.id}" title="${esc(item.dir || item.name)}"`
        if (grid) return `<tr><th scope="row">${button('select', name, 'sp-name', attrs)}</th>${data.agents.map((a) => `<td>${cell(item, a, true)}</td>`).join('')}</tr>`
        return button('select', `<span>${name}<small>${esc(item.description || 'Folder missing')}</small></span><span class="sp-summary">${summary(item)}</span>`, 'sp-row' + (item.id === selected ? ' selected' : ''), attrs)
      }).join('') : ''
      return (grid ? `<tr><th>${title}</th><td colspan="${data.agents.length || 1}"></td></tr>` : title) + rows
    }).join('')
    const table = `<table><thead><tr><th>Skills</th>${data.agents.map((a) => `<th>${face(a.name, 30)}<b>${who(a.name)}</b>${brain(a.cli)}</th>`).join('')}</tr></thead><tbody>${groupsHTML}</tbody></table>`
    const empty = `<div class="empty-state small">${ICONS.skill}<b>No skills yet</b>${addButton}<span>Put a folder with a SKILL.md in ${esc(shortPath(data.projects[0] || '<repo>'))}/.claude/skills to share one with the project.</span></div>`
    root.classList.toggle('blank', !data.skills.length)
    const old = left.querySelector('.sp-scroll')
    left.innerHTML = data.skills.length ? top + count + `<div class="sp-scroll">${groupsHTML ? grid ? table : groupsHTML : '<p>No matching skills</p>'}</div>` : count + empty
    const scroll = left.querySelector('.sp-scroll')
    if (scroll && old) scroll.scrollTo(old.scrollLeft, old.scrollTop)
    const names = [...new Set([...pending.values()].map((c) => c.agent))]
    bar.innerHTML = names.length ? `<span>${num(pending.size, 'change')} · ${people(names)} ${names.length === 1 ? 'picks it up' : 'pick them up'} when they’re next free</span>${button('discard', 'Discard')}${button('save', 'Save', 'btn primary')}` : ''
  }

  const fileError = (message) => `<div class="sp-hint">${esc(message)} ${button('retry', 'Retry', 'link')}</div>`
  function listing(list, readable = false) {
    return list.map((f) => {
      const name = readable && f.text != null ? button('read', esc(f.file), 'link', `data-value="${esc(f.file)}"`) : esc(f.file)
      return `<div class="sp-file">${ICONS.doc}<span>${name}</span>${f.script ? '<small>runs code</small>' : ''}</div>${f.error ? fileError(f.error) : ''}`
    }).join('')
  }
  function preview(list) {
    const text = list.find((f) => f.file === 'SKILL.md')?.text
    if (text == null) return ''
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '')
    return `<div class="sp-card"><small>SKILL.md</small><p>${esc(body.slice(0, 220))}${body.length > 220 ? '…' : ''}</p>${button('read', 'Read it all', 'link')}</div>`
  }
  function overview(s) {
    const agents = data.agents.map((a) => `<label class="sp-person">${face(a.name, 24)}<span><b>${who(a.name)}</b>${agent(a.name).area ? ' · ' + esc(agent(a.name).area) : ''} · ${brain(a.cli)}</span>${cell(s, a)}</label>`).join('')
    const contents = !files ? '' : files.error ? fileError(files.error) : listing(files.files, true) + preview(files.files)
    const count = files && !files.error ? num(files.files.length, 'file') : ''
    return `<p class="sp-desc">${esc(s.description || '')}</p><div class="sp-columns"><div>
      <h4>Who has it <small>${holders(s).length} of ${data.agents.length}</small></h4>${agents}
      <p class="sp-hint">An agent picks up a change when it’s next free, in the same conversation.</p></div>
      <div><h4>What’s in it <small>${count}</small></h4>${contents}</div></div>`
  }
  function usageHTML(s) {
    const u = stats(s) ?? { count: 0, agents: {}, daily: Array(30).fill(0), recent: [], previous: 0, tasks: 0 }
    const others = holders(s).filter((n) => !Object.hasOwn(u.agents, n))
    const bars = u.daily.map((n, i) => `<i title="${stamp(Date.now() - (29 - i) * 86400000)} · ${num(n, 'use')}" style="height:${Math.max(3, 100 * n / Math.max(1, ...u.daily))}%"></i>`).join('')
    const byAgent = Object.entries(u.agents).sort((a, b) => b[1] - a[1]).map(([n, total]) =>
      `<div class="sp-by">${face(n)}<span>${who(n)}</span><i style="width:${total * 45 / Math.max(...Object.values(u.agents))}%"></i>${total}</div>`).join('')
    const recent = u.recent.map(({ task, agent, at }) => {
      const t = state.tasks.tickets.find((t) => !t.home && t.id === task)
      return button('task', `${face(agent)}<span>${task ? '#' + esc(String(task)) + ' ' + esc(t?.title ?? '') : 'In a chat with you, no task'}</span>${when(at)}`, 'sp-recent', t ? `data-value="${t.id}"` : 'disabled')
    }).join('')
    const unsupported = [...new Set(data.agents.map((a) => a.cli).filter((cli) => !['claude', 'codex'].includes(cli)))]
    return `<div class="sp-stats">
      <div class="sp-card">Last used<b>${u.last ? when(u.last.at) : counting ? 'Counting…' : 'Never used'}</b>${u.last ? 'by ' + who(u.last.agent) + (u.last.task ? ', on #' + u.last.task : '') : ''}</div>
      <div class="sp-card">Uses, last 30 days<b>${u.count}</b>in ${num(u.tasks, 'task')}</div>
      <div class="sp-card">Trend, last 30 days · ${u.count === u.previous ? 'unchanged' : (u.count > u.previous ? 'up' : 'down') + ' from ' + u.previous}<div class="sp-bars">${bars}</div></div></div>
      <div class="sp-columns"><div><h4>By agent</h4>${byAgent}<p class="sp-hint">${others.length ? 'Has it but never used it · ' + people(others) : ''}</p></div>
      <div><h4>Recent uses</h4>${recent || 'No uses recorded yet.'}</div></div>
      <p class="sp-hint">Counted afterwards from the agents’ own logs. Nothing is added to what they read or run.
      ${unsupported.map((c) => 'Not counted for ' + brain(c) + ' agents yet.').join(' ')} ${usage?.skipped ? 'Skipped ' + num(usage.skipped, 'unreadable log') + '.' : ''} ${esc(usage?.error ?? '')}</p>`
  }

  const original = (path) => files.files.find((f) => f.file === path)?.text
  const textOf = (path) => draft.has(path) ? draft.get(path) : original(path)
  const differences = (rows) => rows.map((f, i) => rvFileHTML(f, i, true) + (f.extra ? `<p>${esc(f.extra)}</p>` : '')).join('')

  function editor() {
    const entries = new Set([...files.files.map((f) => f.file), ...draft.keys()])
    return `<div class="sp-editor"><aside>${[...entries].map((p) => button('file', esc(p) + (draft.has(p) ? dot : ''), p === file ? 'selected' : '', `data-value="${esc(p)}"`)).join('')}
      ${button('new', '+ New file', '')}</aside>
      ${textOf(file) == null ? '<p>This file was removed or contains binary data.</p>' : `<div class="sp-code"><pre aria-hidden="true"></pre><textarea wrap="off" spellcheck="false" aria-label="${esc(file)}"></textarea></div>`}
      </div><footer class="sp-footer"></footer>`
  }
  function highlight() {
    const box = $('.sp-code textarea')
    if (!box) return
    const pre = box.previousElementSibling
    const lines = box.value.split('\n')
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : 0
    pre.innerHTML = lines.map((line, i) => `<i>${i + 1}</i>` + (i < end ? esc(line).replace(/^([\w-]+:)/, '<b>$1</b>') : esc(line))).join('\n') + '\n'
    pre.scrollTo(box.scrollLeft, box.scrollTop)
  }
  function footer() {
    const foot = $('.sp-footer')
    if (!foot) return
    const names = holders(active())
    const meta = (str) => str?.split(/^---\s*$/m)[1]
    const header = meta(textOf('SKILL.md')) !== meta(original('SKILL.md'))
    const changed = [...draft.keys()][0]
    let count = num(draft.size, 'file') + ' changed'
    if (draft.size === 1) {
      const a = (original(changed) ?? '').split('\n'), b = (textOf(changed) ?? '').split('\n')
      while (a.length && b.length && a.at(-1) === b.at(-1)) { a.pop(); b.pop() }
      let i = 0
      while (i < a.length && a[i] === b[i]) i++
      count = num(Math.max(1, Math.max(a.length, b.length) - i), 'line') + ' changed in ' + esc(changed)
    }
    foot.innerHTML = `<span>${draft.size ? count : 'No changes'}${names.length && draft.size ? ' · ' + people(names) + (names.length === 1 ? ' picks' : ' pick') + ' up the new version ' + (header ? 'when they’re next free' : 'the next time they use it') : ''}</span>
      ${button('revert', 'Revert', 'btn', draft.size ? '' : 'disabled')}${button('save', 'Save', 'btn primary', draft.size ? '' : 'disabled')}`
  }

  function agentEdit(s) {
    const list = data.agents.filter((a) => agent(a.name).on !== false)
    editorAgent = proposal?.agent ?? editorAgent ?? list.find((a) => has(s, a.name) && !['working', 'waiting', 'starting'].includes(agent(a.name).status))?.name ?? list.find((a) => a.system)?.name ?? list[0]?.name
    const name = who(editorAgent ?? 'agent')
    const p = proposal
    if (p?.working) return `<div class="sp-line">${face(p.agent)}${name} is editing a copy… ${button('stop', 'Stop')}</div>`
    const input = `<div class="sp-card sp-request">
      <textarea aria-label="What should change?" placeholder="What should change?">${esc(prompt)}</textarea><div class="sp-line">
      ${p ? '' : `<select aria-label="Ask an agent">${list.map((a) => `<option value="${esc(a.name)}" ${a.name === editorAgent ? 'selected' : ''}>${who(a.name)}</option>`).join('')}</select>`}
      <span>Only the copy changes until you apply it.</span>${button('ask', p?.error ? 'Try again' : 'Ask ' + name, 'btn primary', editorAgent ? '' : 'disabled')}</div></div>`
    if (!p) return input
    if (p.error) return `<p>${esc(p.error)}</p>${input}${button('drop', 'Discard')}`
    const total = (k) => p.diff.reduce((sum, f) => sum + f[k], 0)
    return `<div class="sp-line">${face(p.agent)}<b>${name} suggests ${p.diff.length === 1 ? '1 change to ' + esc(p.diff[0].file) : 'changes to ' + num(p.diff.length, 'file')} · +${total('added')} −${total('removed')}</b></div>
      <div class="sp-diff">${differences(p.diff)}</div><div class="sp-line">${button('drop', 'Discard')}<span></span>
      ${button('adjust', 'Edit before applying')}${button('apply', 'Apply', 'btn primary')}</div>
      <details class="sp-follow"><summary>Ask ${name} for something different</summary>${input}</details>`
  }

  async function checkProposal() {
    const id = selected
    clearTimeout(timer)
    const result = await api('proposal', { id }).catch((e) => ({ error: errorLine(e), agent: editorAgent }))
    if (selected !== id || !visible || !ask || grid || tab !== 'Edit') return
    if (!proposal?.working || !result?.working) {
      proposal = result
      drawDetail()
    }
    if (result?.working) timer = setTimeout(() => run(checkProposal), 1500)
  }

  const finder = ON_WINDOWS ? 'Explorer' : 'Finder'
  function linkedPath(path) {
    const name = tildePath(path)
    const parts = name.split(/[\\/]/)
    const label = name.length > 46 && parts.length > 5
      ? [...parts.slice(0, 3), '…', parts.at(-1)].join(ON_WINDOWS ? '\\' : '/') : name
    return `<div class="sp-origin">Linked from <code title="${esc(path)}">${esc(label)}</code></div>`
  }

  function linkedActions(s, warning) {
    if (!files || files.error) return ''
    const file = files.files.find((f) => f.file === 'SKILL.md')
    const title = 'Opens the original in your editor: ' + tildePath(s.linked) + (ON_WINDOWS ? '\\' : '/') + 'SKILL.md' + (warning ? '\n' + warning : '')
    const open = file && !file.error ? button('open', 'Open SKILL.md', 'btn', `title="${esc(title)}"`) : ''
    return `<div class="sp-origin">${open}${button('original', 'Show in ' + finder, 'link')}</div>`
  }

  function drawDetail() {
    const s = active()
    if (!s || grid) return
    if (!s.dir) {
      right.innerHTML = `<h2>${esc(s.name)}</h2><p>This folder is missing. ${people(s.given)} can start without it.</p>${addButton} ${button('unassign', 'Take off their lists')}`
      return
    }
    const linkedEdit = tab === 'Edit' && s.linked
    const linkedOverview = tab === 'Overview' && s.linked
    const incomplete = files?.error || files?.files.some((f) => f.error)
    const edit = tab === 'Edit' && s.from !== 'plugins' && !linkedEdit && !incomplete
    const warning = s.linked && (s.from === 'plugins' || /[\\/](plugins|packages|node_modules)[\\/]/i.test(s.linked))
      ? 'Its plugin may overwrite changes when it updates.' : ''
    const options = !s.linked || s.from === 'clique' ? more('options') : ''
    const tools = linkedEdit ? `<div class="sp-origin">${ICONS.link} This skill is a link to another folder, so it can't be edited here.</div>`
      : edit ? `<div class="seg">${button('myself', 'Edit myself', '')}${button('agent', 'Ask an agent', '')}</div>`
      : s.linked ? linkedActions(s, warning) + options
      : button('open', 'Open SKILL.md') + button('reveal', 'Show in ' + finder) + options
    const meta = edit ? '' : `<small title="${esc(s.dir)}">${esc(s.label)} · ${esc(shortPath(s.dir))} · changed ${stamp(s.changed)}</small>`
    const title = `<div class="sp-title"><div><h2>${esc(s.name)}</h2>${meta}</div>${tools}</div>
      ${linkedOverview ? linkedPath(s.linked) : ''}
      <div class="sp-tabs">${tabs.map((t) => button('tab', t, tab === t ? 'on' : '', `data-value="${t}"`)).join('')}</div>`
    let body = ''
    if (tab === 'Usage') body = usageHTML(s)
    else if (tab === 'Overview') body = overview(s)
    else if (linkedEdit) {
      body = files?.error ? fileError(files.error) : (warning ? `<p class="sp-hint">${warning}</p>` : '') + linkedActions(s, warning)
    } else if (!files) body = ''
    else if (incomplete) body = fileError(files.error || 'Some files couldn’t be read. Check Overview before editing.')
    else if (!edit) body = `<p>Duplicate to CLIque to change it. A plugin update would overwrite your edits.</p>${button('duplicate', 'Duplicate to CLIque', 'btn primary')}`
    else body = ask ? agentEdit(s) : editor()
    right.innerHTML = title + body
    if (edit) segmented(right.querySelector('.seg'), (b) => b.dataset.sp === (ask ? 'agent' : 'myself'))
    const box = $('.sp-code textarea')
    if (box) {
      box.value = textOf(file)
      box.onscroll = () => box.previousElementSibling.scrollTo(box.scrollLeft, box.scrollTop)
      highlight()
    }
    footer()
  }

  function modal(html, style = '') {
    const el = document.createElement('dialog')
    el.className = 'sp-dialog ' + style
    el.innerHTML = html
    document.body.append(el)
    el.onclose = () => el.remove()
    el.showModal()
    return el
  }
  function question(title, choices, input = false) {
    const el = modal(`<form method="dialog"><h3>${esc(title)}</h3>${input ? '<input required autofocus placeholder="scripts/check.js">' : ''}
      <div class="sp-line"><span></span>${choices.map((c, i) => `<button class="btn ${i === choices.length - 1 ? 'primary' : ''}" value="${c}" ${i ? '' : 'formnovalidate'}>${c}</button>`).join('')}</div></form>`)
    return new Promise((resolve) => el.addEventListener('close', () => resolve(input ? el.returnValue === choices.at(-1) && el.querySelector('input').value : el.returnValue)))
  }
  function read(list, name = 'SKILL.md') {
    const missing = list.filter((f) => f.error).length
    const note = missing ? `<p class="sp-hint">${num(missing, 'file')} couldn't be shown.</p>` : ''
    const el = modal(`<div class="sp-title"><h2>${esc(name)}</h2>${button('close', ICONS.close, 'icon')}</div><pre>${esc(list.find((f) => f.file === name)?.text ?? '')}</pre>${note}`, 'wide')
    el.querySelector('button').onclick = () => el.close()
  }

  async function add(dir, { project = '', move, forAgent } = {}) {
    if (!data || !visible) data = await api('scan')
    dir ||= await api('pick')
    if (!dir) return
    let result, info, serial = 0
    const selectedAgents = new Set(forAgent ? [forAgent] : [])
    const el = modal('', 'wide')
    const eligible = () => data.agents.filter((a) => !(project && ['claude', 'opencode'].includes(a.cli) && (a.cwd === project || a.cwd.startsWith(project + '/') || a.cwd.startsWith(project + '\\'))))
    function draw() {
      const { files: list, name, description, diff } = info
      const n = list.filter((f) => f.script).length
      const options = ['', ...data.projects].map((p, i) => `<label><input type="radio" name="dest" value="${esc(p)}" ${p === project ? 'checked' : ''} ${move && !p ? 'disabled' : ''}><span>
        <b>${i ? 'In the project' : 'Just for you'}</b><small>${i ? 'In ' + esc(shortPath(p)) + '/.claude/skills. Everyone working on the repo gets it once it’s committed.' : 'In ~/.clique/skills. Only the agents you pick get it.'}</small></span></label>`).join('')
      el.innerHTML = `<div class="sp-title"><h2>${move ? 'Move to the project' : 'Add a skill'}</h2>${button('close', ICONS.close, 'icon')}</div>
        <div class="sp-line sp-card">${ICONS.folder}<span><b>${esc(name)}</b><small>${esc(dir)} · ${num(list.length, 'file')}</small></span>${move ? '' : button('pick', 'Pick another folder')}</div>
        <div class="sp-columns"><div><h4>Read it before you add it</h4><p>${esc(description)}</p>${preview(list)}</div><div><h4>Files</h4>${listing(list)}
        <p class="sp-hint">${n ? 'It brings ' + num(n, 'script') + '. Agents with it may run them, so read them first.' : 'No scripts.'}</p></div></div>
        <h4>Where it goes</h4><div class="sp-choices">${options}</div>
        <h4>Give it to</h4><div class="sp-chips">${eligible().map((a) => button('give', face(a.name) + who(a.name), 'sp-chip', `aria-pressed="${selectedAgents.has(a.name)}" data-value="${esc(a.name)}"`)).join('')}</div>
        ${diff ? `<h4>${esc(name)} is already in ${project ? 'this project' : 'CLIque'}. Replace it?</h4><div class="sp-diff">${differences(diff) || 'The files are identical.'}</div>` : ''}
        <p class="sp-error"></p><div class="sp-line"><span>${project ? 'Claude agents here get it automatically.' : ''}</span>${button('close', 'Cancel')}${button('confirm', diff ? 'Replace' : move ? 'Move' : 'Add skill', 'btn primary')}</div>`
    }
    async function inspect() {
      const mine = ++serial
      el.innerHTML = '<p>Reading the folder…</p>'
      try {
        const next = await api('preview', { dir, project, move })
        if (serial !== mine) return
        info = next
        draw()
      } catch (e) { el.innerHTML = `<h3>${esc(errorLine(e))}</h3>${button('close', 'Cancel')} ${button('pick', 'Pick another folder', 'btn primary')}` }
    }
    el.onchange = (e) => { project = e.target.value; inspect() }
    el.onclick = (e) => run(async () => {
      const b = e.target.closest('button')
      if (!b) return
      const { sp, value } = b.dataset
      if (sp === 'close') el.close()
      if (sp === 'read') read(info.files)
      if (sp === 'pick') {
        const next = await api('pick')
        if (next) { dir = next; await inspect() }
      }
      if (sp === 'give') {
        if (selectedAgents.has(value)) selectedAgents.delete(value)
        else selectedAgents.add(value)
        b.setAttribute('aria-pressed', selectedAgents.has(value))
      }
      if (sp === 'confirm') {
        b.disabled = true
        try {
          const agents = eligible().filter((a) => selectedAgents.has(a.name)).map((a) => a.name)
          const giveLater = forAgent && !project && agents.includes(forAgent)
          const target = await api('add', { token: info.token, agents: agents.filter((n) => !giveLater || n !== forAgent) })
          result = giveLater ? info.name : null
          el.close()
          if (visible) { grid = false; tab = 'Overview'; await load({ target }) }
        } catch (e) { el.querySelector('.sp-error').textContent = errorLine(e); b.disabled = false }
      }
    })
    inspect()
    return new Promise((resolve) => el.addEventListener('close', () => resolve(result)))
  }

  async function save() {
    const s = active()
    if (draft.size) {
      await api('save', { id: selected, version: files.version, proposal: adjusting, changes: [...draft].map(([file, text]) => ({ file, text })) })
      draft.clear()
      if (s.from === 'project') notify(`Changed in ${state.workspace.name}, not committed`)
    }
    if (pending.size) {
      await api('assign', { changes: [...pending.values()] })
      pending.clear()
    }
    await load()
  }
  async function leave(next, all = true) {
    if (draft.size || all && pending.size) {
      const choice = await question('Save your changes?', ['Cancel', 'Discard', 'Save'])
      if (choice === 'Save') await save()
      else if (choice === 'Discard') {
        draft.clear()
        if (all) pending.clear()
      } else return
    }
    return next()
  }
  async function choose(id) {
    if (selected === id && !grid) return
    return leave(async () => {
      grid = false
      selected = id
      if (tab === 'Edit' && needsWarning(active())) tab = 'Overview'
      reset()
      drawList()
      right.scrollTop = 0
      await detail()
    }, false)
  }
  const needsWarning = (s) => !s.linked && !['clique', 'project', 'plugins'].includes(s.from) && !store.get('skills.warned.' + s.from)
  async function switchTab(next) {
    const s = active()
    if (!s || tab === next) return
    if (next === 'Edit' && needsWarning(s)) {
      const warning = `This is ${s.label}’s own folder. Every ${s.from === 'claude' ? 'Claude' : s.label} agent on this ${ON_WINDOWS ? 'PC' : 'Mac'} uses it.`
      if (await question(warning, ['Cancel', 'Edit']) !== 'Edit') return
      store.set('skills.warned.' + s.from, '1')
    }
    return leave(() => {
      tab = next
      drawList()
      return detail()
    }, false)
  }

  async function action(act, b) {
    const s = active()
    const value = b?.dataset.value
    const id = selected
    switch (act) {
      case 'list': case 'grid':
        return leave(() => { grid = act === 'grid'; drawList(); return detail() }, false)
      case 'select': return choose(b.dataset.id)
      case 'tab': return switchTab(value)
      case 'fold':
        if (folded.has(value)) folded.delete(value)
        else folded.add(value)
        return drawList()
      case 'filter': filter = value; return drawList()
      case 'save': return save()
      case 'discard': pending.clear(); drawList(); return drawDetail()
      case 'retry': return load()
      case 'open': case 'original':
        try { return await api(act, { id }) }
        catch (e) {
          if (!s.linked || active() !== s) throw e
          files = null
          await detail()
          if (!files?.error) throw e
          return
        }
      case 'reveal': return api(act, { id })
      case 'menu': return popMenu(b, [{ act: 'refresh', label: 'Refresh skills' }, { act: 'add', label: 'Pick a folder…' }], (item) => run(() => action(item)))
      case 'options': return popMenu(b, [
        ...(s.from !== 'clique' ? [{ act: 'duplicate', label: 'Duplicate to CLIque' }] : [
          { act: 'move', label: 'Move to the project', disabled: !!s.linked || !data.projects.length },
          { act: 'remove', label: 'Remove', danger: true },
        ]),
      ], (item) => run(() => action(item)))
      case 'refresh': return leave(() => load({ count: true }))
      case 'add': return leave(() => add())
      case 'move': return leave(() => add(s.dir, { move: id, project: data.projects[0] }))
      case 'duplicate': return leave(() => add(s.dir))
      case 'remove':
        if (await question(`Remove ${s.name} and its files from CLIque?`, ['Cancel', 'Remove']) === 'Remove') {
          await api('remove', { id })
          await load()
        }
        return
      case 'unassign':
        for (const agent of s.given) pending.set(key(s, agent), { id, agent, on: false })
        return drawList()
      case 'read': return read(files.files, value)
      case 'task': return leave(() => openTask(value))
      case 'file': file = value; return drawDetail()
      case 'new': {
        const name = await question('New file', ['Cancel', 'Create'], true)
        if (!name) return
        if (textOf(name) !== undefined || name.split('/').some((v) => !v || v === '.' || v === '..' || /[\\:]/.test(v))) throw new Error('Choose a new file inside this folder.')
        draft.set(name, '')
        file = name
        drawList()
        drawDetail()
        return $('.sp-code textarea')?.focus()
      }
      case 'revert':
        draft.clear()
        file = 'SKILL.md'
        if (adjusting) { ask = true; adjusting = null }
        drawList()
        return drawDetail()
      case 'myself': case 'agent':
        return leave(() => {
          adjusting = null
          ask = act === 'agent'
          if (!ask && data.drafts.includes(id)) {
            ask = true
            notify('Review or discard the waiting suggestion before editing.')
          }
          return detail()
        }, false)
      case 'ask':
        proposal = await api('ask', { id, agent: editorAgent, prompt })
        if (!data.drafts.includes(id)) data.drafts.push(id)
        drawDetail()
        return checkProposal()
      case 'stop': await api('stop', { id }); return checkProposal()
      case 'adjust': {
        adjusting = proposal.version
        for (const f of proposal.files) {
          if (f.text !== null && original(f.file) !== f.text) draft.set(f.file, f.text)
        }
        for (const f of files.files) if (!proposal.files.some((p) => p.file === f.file)) draft.set(f.file, null)
        ask = false
        file = [...draft.keys()].find((p) => draft.get(p) !== null) ?? 'SKILL.md'
        drawList()
        return drawDetail()
      }
      case 'drop': case 'apply':
        await api(act === 'drop' ? 'discard' : 'apply', { id, version: proposal.version })
        if (act === 'apply' && s.from === 'project') notify(`Changed in ${state.workspace.name}, not committed`)
        return load()
    }
  }

  for (const el of [head, root]) el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sp]')
    if (b) run(() => action(b.dataset.sp, b))
  })
  search.oninput = () => drawList()
  root.onchange = (e) => {
    const box = e.target
    if (box.matches('.sp-tools select')) { sort = box.value; drawList(); return }
    if (box.matches('.sp-request select')) { editorAgent = box.value; drawDetail(); return }
    if (!box.matches('input[data-person]')) return
    const { id, person } = box.dataset
    const s = data.skills.find((s) => s.id === id)
    const k = key(s, person)
    if (s.given.includes(person) === box.checked) pending.delete(k)
    else pending.set(k, { id, agent: person, on: box.checked })
    drawList()
    if (grid) [...root.querySelectorAll('[data-person]')].find((b) => b.dataset.id === id && b.dataset.person === person)?.focus({ preventScroll: true })
    else drawDetail()
  }
  root.oninput = (e) => {
    const box = e.target
    if (box.matches('.sp-request textarea')) prompt = box.value
    if (!box.matches('.sp-code textarea')) return
    const had = draft.has(file)
    if (box.value === original(file) && !adjusting) draft.delete(file)
    else draft.set(file, box.value)
    if (had !== draft.has(file)) {
      drawList()
      const entry = $('.sp-editor aside .selected')
      entry.innerHTML = esc(file) + (draft.has(file) ? dot : '')
    }
    highlight()
    footer()
  }
  root.ondragover = (e) => e.preventDefault()
  root.ondrop = (e) => {
    e.preventDefault()
    const dir = e.dataTransfer.files[0] && clique.pathOf(e.dataTransfer.files[0])
    if (dir) run(() => leave(() => add(dir)))
  }

  document.addEventListener('keydown', (e) => {
    if (!visible || !data || document.querySelector('dialog[open]') || e.defaultPrevented) return
    const cmd = e.metaKey || e.ctrlKey
    if (cmd && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty()) run(save); return }
    if (cmd || e.altKey || e.target.matches('input:not([type=checkbox]), textarea, select')) return
    if (e.key === '/') { e.preventDefault(); search.focus(); return }
    if (grid) {
      const shifts = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
      if (!shifts[e.key]) return
      e.preventDefault()
      const [dx, dy] = shifts[e.key]
      const rows = [...left.querySelectorAll('tbody tr')].filter((row) => row.querySelector('[data-person]'))
      const y = rows.indexOf(e.target.closest('tr'))
      const x = data.agents.findIndex((a) => a.name === e.target.dataset.person)
      const row = y < 0 ? rows[0] : rows[y + dy]
      row?.querySelectorAll('[data-person]')[x < 0 ? 0 : x + dx]?.focus()
    } else if (['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key) && !e.target.closest('button:not(.sp-row)')) {
      e.preventDefault()
      const list = [...left.querySelectorAll('.sp-row')]
      const i = list.findIndex((b) => b.dataset.id === selected)
      const item = list[i + (e.key === 'ArrowUp' ? -1 : e.key === 'Enter' ? 0 : 1)] ?? list[0]
      if (item) run(async () => { await choose(item.dataset.id); $('.sp-row.selected')?.scrollIntoView({ block: 'nearest' }) })
    } else if (/^[123]$/.test(e.key)) { e.preventDefault(); run(() => switchTab(tabs[Number(e.key) - 1])) }
  }, true)
  window.addEventListener('focus', () => {
    if (visible && !dirty() && !document.querySelector('dialog[open]')) run(() => load({ keep: tab === 'Edit' }))
  })

  return {
    uses: () => usage?.skills?.reduce((n, s) => n + s.count, 0) ?? 0,
    dirty, leave: (fn) => run(() => leave(fn)), addFor: (forAgent) => add(null, { forAgent }),
    open(name, source) {
      requested = { name, source }
      search.value = ''
      filter = 'All'
      folded.clear()
      grid = false
      tab = 'Overview'
      if (visible && data) run(() => load({ count: true }))
    },
    render(next) {
      state = next
      if (ws === state.workspace?.id) return
      ws = state.workspace?.id
      ++queue
      pending.clear()
      reset()
      data = usage = selected = null
      grid = false
      tab = 'Overview'
      left.innerHTML = right.innerHTML = bar.innerHTML = ''
      if (visible && ws) run(() => load({ count: true }))
    },
    setVisible(on) {
      if (visible === on) return
      visible = on
      if (on && ws) run(() => load({ count: true }))
      if (!on) { ++queue; ++countRequest; clearTimeout(timer) }
    },
  }
}
