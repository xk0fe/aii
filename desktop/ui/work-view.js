/* global workIndex, pageHead, ICONS, esc, store, morph, displayName, faceStack, needText, clique, oops */
function mountWork({ side, view, heads, show, openTask, chat, jump, terminal, create, commands, refresh }) {
  const groups = { attention: 'Needs you', working: 'In progress', queued: 'Up next', reviewed: 'Reviewed by you', closed: 'Closed' }
  const strip = side.querySelector('.work-switch')
  const list = side.querySelector('.work-list')
  const tabs = [...strip.querySelectorAll('[data-side]')]
  const folded = new Set(['queued', 'closed'])
  let state, index, workspace, choice, selected, visible = false, expanded = false
  let reviewed = new Map()
  const pref = (name) => 'clique.workView.' + workspace + '.' + name
  heads.insertAdjacentHTML('beforeend', pageHead({ id: 'work', title: 'Work', glyph: ICONS.task }))
  const head = heads.querySelector('[data-for=work]')
  const age = (ts) => {
    const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60000))
    return minutes < 1 ? 'now' : minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.floor(minutes / 60) + 'h' : Math.floor(minutes / 1440) + 'd'
  }
  const agent = (name) => state.agents.find((a) => a.name === name)
  const who = (name) => name === 'you' ? 'You' : agent(name) ? displayName(agent(name)) : name
  const names = (item) => item.people.map(who).join(', ')
  const text = (e) => e.ask && e.kind === 'ask' ? needText({ agent: agent(e.from), ask: e }) :
    e.ticket != null && e.from === 'you' ? e.title || 'Assigned the task' : e.text || e.gist || 'Attachment'
  const badge = (item) => `<span class="work-status" data-group="${item.group}">${esc(item.label)}</span>`
  const row = (item) => {
    const t = item.task
    const since = item.group === 'working' && item.active.length ? Math.min(...item.active.map((a) => a.since || item.updated)) : item.updated
    const info = [t && '#' + t.key, item.people.length ? who(item.people[0]) + (item.people.length > 1 ? ' +' + (item.people.length - 1) : '') : t?.repoRef?.author, t?.repoRef?.number && 'PR ' + t.repoRef.number].filter(Boolean)
    return `<button class="work-row" data-work="${esc(item.key)}" aria-current="${visible && selected === item.key}" title="${esc(item.title)}">
      <span>${badge(item)}<time>${since ? age(since) : ''}</time></span>
      <strong>${esc(item.title)}</strong><small>${esc(info.join(' · '))}</small>
    </button>`
  }
  function drawList() {
    if (!workspace) {
      side.classList.remove('work-on')
      return
    }
    const sets = Object.fromEntries(Object.keys(groups).map((k) => [k, []]))
    for (const item of index.items.values()) sets[item.group].push(item)
    const count = sets.attention.length
    const work = choice === 'work' || (!choice && index.items.size > 0)
    side.classList.toggle('work-on', work)
    tabs[0].setAttribute('aria-pressed', String(work))
    tabs[1].setAttribute('aria-pressed', String(!work))
    morph(tabs[0], 'Work' + (count ? `<i class="need-badge">${count}</i>` : ''))
    if (!work) return
    const sections = Object.entries(sets).map(([key, items]) => {
      if (!items.length) return ''
      const open = !folded.has(key)
      items.sort((a, b) => b.updated - a.updated)
      return `<section><button data-fold-work="${key}" aria-expanded="${open}">${groups[key]} <span>${items.length}</span>${ICONS.chevron}</button>
        ${open ? items.map(row).join('') : ''}</section>`
    })
    morph(list, sections.join('') || '<p>Tasks and team requests will appear here.</p>')
  }
  function switchSide(next, save = true) {
    choice = next
    if (save) store.set(pref('side'), next)
    drawList()
  }
  function open(key) {
    const item = index?.items.get(key)
    if (!item) return
    if (key !== selected) {
      expanded = false
      view.scrollTop = 0
    }
    selected = key
    folded.delete(item.group)
    switchSide('work')
    show()
    list.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }
  const button = (key, label, primary = false) =>
    `<button class="btn${primary ? ' primary' : ''}" data-do="${key}">${label}</button>`
  function detail(item) {
    const t = item.task
    const lines = item.lines
    const ask = item.asks[0] || item.question
    const activity = item.active.map((a) => a.activity && `${who(a.name)} · ${a.activity}`).filter(Boolean)
    const report = t?.reviewText?.fix || t?.fix || (item.result && text(item.result)) || (item.threaded && lines.length && text(lines.at(-1)))
    const prompt = ask ? text(ask) : item.terminal ? 'Answer in ' + who(item.terminal.name) + '’s terminal.' :
      t?.budgetHold ? 'Budget reached · ' + t.budgetHold : t?.stalled ? 'Work has stopped. Check the task before restarting.' :
      t?.merge?.message || (item.group === 'working' && activity.join('\n')) || report
    const request = item.root && item.root.ticket == null ? text(item.root) : t?.reviewText?.body || t?.body || t?.summary
    const actions = []
    if (ask) actions.push(button('jump', ask.held ? 'Review handoff' : 'Answer in chat', true))
    else if (item.terminal) actions.push(button('terminal', 'Open terminal', true))
    if (t) actions.push(button('task', t.status === 'check' ? 'Review task' : 'Open task', !actions.length && !item.canMark && item.group !== 'reviewed'))
    if (item.canMark) actions.push(button('mark', item.group === 'reviewed' ? 'Mark unreviewed' : 'Mark reviewed', item.group !== 'reviewed'))
    if (!t && item.root?.text && !item.root.id.includes('@')) actions.push(button('track', 'Track as task'))
    if (item.root && !ask) actions.push(button('chat', 'Open in chat'))
    const people = item.people.map(agent).filter(Boolean)
    const stats = [t && '#' + t.key, t?.repoRef?.number && 'PR ' + t.repoRef.number, names(item)].filter(Boolean)
    const show = expanded ? lines : lines.slice(-4)
    const timeline = show.map((e) => {
      const by = [who(e.from), e.kind === 'msg' && e.to && e.to !== 'you' && who(e.to)].filter(Boolean).join(' → ')
      const time = new Date(e.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      return `<button class="work-line" data-line="${esc(e.id)}" title="Open original message">
        <span><b>${esc(by)}</b><time>${esc(time)}</time>${ICONS.chevron}</span>
        <span>${esc(text(e))}</span></button>`
    }).join('')
    return `<article>
      <div class="work-meta">${badge(item)}${item.updated ? ' · Updated ' + age(item.updated) + (age(item.updated) === 'now' ? '' : ' ago') : ''}</div>
      <h1>${esc(item.title)}</h1>
      <div class="work-by">${people.length ? faceStack(people, 4) : ''}${esc(stats.join(' · '))}</div>
      ${prompt ? `<section class="work-summary"><h2>${ask || item.terminal ? 'Needs your answer' : item.group === 'working' ? 'Current activity' : 'Latest update'}</h2><p>${esc(prompt)}</p></section>` : ''}
      <div class="work-actions">${actions.join('')}</div>
      ${request && request !== item.title ? `<section><h2>Original request</h2><p>${esc(request)}</p></section>` : ''}
      ${lines.length ? `<section><h2>Conversation <span>${lines.length}</span>
        ${lines.length > 4 ? `<button class="link" data-do="expand">${expanded ? 'Show latest' : 'Show all ' + lines.length}</button>` : ''}</h2>
        ${timeline}</section>` : ''}
    </article>`
  }
  function drawDetail() {
    const item = index?.items.get(selected)
    if (!visible) return
    morph(head.querySelector('.ph-sub'), esc(state.workspace?.name || ''))
    morph(view, item ? detail(item) : '<article><p>This request is no longer in the current workspace.</p>' + button('chat', 'Back to messages') + '</article>')
  }
  strip.querySelector('[data-work-search]').innerHTML = ICONS.search
  strip.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.hasAttribute('data-work-search')) return commands()
    if (!b.dataset.side) return
    switchSide(b.dataset.side)
    if (choice === 'messages' && visible) chat()
  })
  list.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (b?.dataset.work) return open(b.dataset.work)
    const fold = b?.dataset.foldWork
    if (!fold) return
    if (!folded.delete(fold)) folded.add(fold)
    drawList()
  })
  side.querySelector('[data-work-new]').addEventListener('click', create)
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const item = index.items.get(selected)
    if (!item) return chat()
    const line = item.lines.find((x) => x.id === b.dataset.line)
    if (line) return jump(line)
    switch (b.dataset.do) {
      case 'jump': return jump(item.asks[0] || item.question, Boolean(!item.asks.length && item.question))
      case 'chat': return item.root ? jump(item.root) : chat()
      case 'terminal': return terminal(item.terminal.name)
      case 'task': return openTask(item.task)
      case 'expand': expanded = !expanded; return drawDetail()
      case 'mark':
        if (item.group === 'reviewed') reviewed.delete(item.key)
        else reviewed.set(item.key, item.stamp)
        store.set(pref('reviewed'), JSON.stringify([...reviewed].slice(-250)))
        prepare(state)
        refresh()
        folded.delete(index.items.get(item.key).group)
        drawList()
        return drawDetail()
      case 'track': {
        const ws = workspace
        b.disabled = true
        try {
          const id = await clique.call('trackMessage', ws, item.root.id, null)
          if (ws === workspace && item.key === selected && visible) {
            // The IPC response can arrive before the state containing the new task.
            // prepare() follows the original message when that state arrives.
            const next = index.items.get('task/' + id)
            if (next) open(next.key)
          }
        } catch (err) { oops('Couldn’t track this request', err) }
        finally { b.disabled = false }
      }
    }
  })

  function prepare(next) {
    if (workspace !== next.workspace?.id) {
      workspace = next.workspace?.id
      morph(list, '')
      morph(view, '')
      morph(tabs[0], 'Work')
      folded.clear()
      folded.add('queued')
      folded.add('closed')
      selected = null
      expanded = false
      choice = store.get(pref('side'))
      list.scrollTop = 0
      try { reviewed = new Map(JSON.parse(store.get(pref('reviewed')) || '[]')) }
      catch { reviewed = new Map() }
    }
    // Keep a selected request open when the first edit files its task.
    const source = index?.items.get(selected)?.root?.id
    state = next
    index = workIndex(state, reviewed, visible ? selected : null)
    if (source && !index.items.has(selected)) {
      const task = index.byMessage.get(source)
      if (task?.task) {
        selected = task.key
        folded.delete(task.group)
      }
    }
  }
  setInterval(() => { if (workspace && !document.hidden) drawList() }, 30000)
  return {
    open, prepare,
    messages: () => switchSide('messages', false),
    display(on) {
      visible = on
      drawList()
      drawDetail()
    },
    forThread(id) {
      const item = index?.byThread.get(id)
      return item && index.items.has(item.key) ? item : null
    },
  }
}
