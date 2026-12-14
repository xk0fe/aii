// One entry per task. A user request that has its own thread but no ticket
// also gets an entry. This projection never files, dispatches or closes work.
function workIndex(state, reviewed = new Map(), selected = null) {
  const tickets = state.tasks?.tickets ?? []
  const feed = state.feed ?? []
  const byID = new Map(feed.map((e) => [e.id, e]))
  const items = new Map(), byMessage = new Map(), byThread = new Map()
  const pinned = new Map(), requests = new Map()
  const make = (key, task) => {
    if (!items.has(key)) items.set(key, { key, task, lines: [], people: new Set(), active: [], asks: [], updated: task?.updated || 0 })
    return items.get(key)
  }
  const ticket = (key) => key == null ? null : items.get('task/' + key)
  // sendId is shared by the deliveries of a multi-recipient message. As with
  // message IDs, keep identical IDs on different linked computers separate.
  const home = (id) => String(id).split('@')[1] || ''
  const request = (id, computer) => computer + '/' + id
  for (const t of tickets) {
    if (t.dupOf) continue
    const item = make('task/' + t.key, t)
    for (const id of t.messages ?? []) pinned.set(id, item)
    if (t.origin?.id) associate(request(t.origin.id, t.home || ''), item)
  }
  // Two tasks can share an origin. Only an unambiguous link can attach
  // otherwise unlabelled messages. Explicit task references take precedence.
  function associate(id, item) {
    if (!requests.has(id)) requests.set(id, item)
    else if (requests.get(id) !== item) requests.set(id, null)
  }
  const roots = new Map()
  function rootOf(e) {
    const path = []
    let row = e
    while (!roots.has(row.id)) {
      path.push(row)
      roots.set(row.id, row) // stop even if an imported reply chain has a cycle
      const parent = byID.get(row.thread) || byID.get(row.re)
      if (!parent) break
      row = parent
    }
    const root = roots.get(row.id)
    for (const child of path) roots.set(child.id, root)
    return root
  }
  const requestID = (root) => request(root.sendId || root.thread || root.id, home(root.id))
  for (const e of feed) {
    const item = ticket(e.ticket ?? e.forTask) || pinned.get(e.id)
    if (!item) continue
    byMessage.set(e.id, item)
    associate(requestID(rootOf(e)), item)
  }
  const waitingFor = new Map(state.agents.filter((a) => a.status === 'waiting' && a.onTask != null)
    .map((a) => [a.name, ticket(a.onTask)]))
  const sends = new Set()
  for (const e of feed) {
    if (e.answers || e.echo || e.empty || e.dropped || !['msg', 'reply', 'ask', 'note'].includes(e.kind)) continue
    const root = rootOf(e)
    const id = requestID(root)
    let item = byMessage.get(e.id) || byMessage.get(e.re) || requests.get(id)
    const asks = (e.kind === 'ask' && !e.answer) || e.held
    // Terminal and permission cards sometimes arrive without a reply ID.
    if (!item && asks && !e.thread && !e.re) item = waitingFor.get(e.from)
    if (!item) {
      if (requests.has(id) && !asks) continue
      if (!asks && (root.from !== 'you' || root.ticket != null || root.forTask != null)) continue
      item = make('request/' + id)
    }
    byMessage.set(e.id, item)
    if (e.thread) {
      if (!byThread.has(e.thread)) byThread.set(e.thread, item)
      else if (byThread.get(e.thread) !== item) byThread.set(e.thread, null)
    }
    if (e.from === 'you' && !item.root) item.root = e
    for (const name of [e.from, e.to]) if (name && name !== 'you' && name !== 'clique') item.people.add(name)
    if (asks) item.asks.push(e)
    if (e.thread && !e.out) item.threaded = true
    if (e.queued) item.queued = true
    if (e.from === 'you' && e.sendId) {
      const copy = request(e.sendId, home(e.id)) + '/' + item.key
      if (sends.has(copy)) continue
      sends.add(copy)
    }
    item.lines.push(e)
    item.updated = Math.max(item.updated, e.ts || 0)
  }

  const asking = new Set(feed.filter((e) => e.kind === 'ask' && !e.answer).map((e) => e.from))
  for (const a of state.agents) {
    if (!['working', 'waiting'].includes(a.status)) continue
    const waiting = a.status === 'waiting' && !asking.has(a.name)
    let item = ticket(a.onTask) || byMessage.get(a.thread) || byThread.get(a.thread) || ticket(a.ticket)
    if (item?.task?.status === 'done' && !a.onTask) item = null
    if (!item && waiting) item = make('terminal/' + a.name)
    if (!item) continue
    if (waiting) item.terminal ??= a
    item.active.push(a)
    item.people.add(a.name)
    item.updated = Math.max(item.updated, a.since || 0)
  }
  for (const item of items.values()) {
    const t = item.task
    const last = item.lines.at(-1)
    const question = item.lines.findLast((e) => e.asks)
    if (question && t?.status !== 'done' && !item.lines.some((e) => e.ts > question.ts &&
      (e.from === 'you' || e.from === question.from || e.to === question.from))) item.question = question
    // Keep simple exchanges, agent-only chatter and empty historical threads in Messages.
    const thread = item.root && (item.threaded || item.active.length || item.queued ||
      (last?.kind === 'reply' && (selected === item.key || reviewed.has(item.key))))
    if (!t && !item.asks.length && !item.terminal && !item.question && !thread) {
      items.delete(item.key)
      continue
    }
    const owner = t?.fixer || t?.owner
    for (const name of t?.contributors || []) item.people.add(name)
    const lead = owner || item.root?.to || item.active[0]?.name || last?.from
    item.people = [...new Set([lead, ...item.people].filter(Boolean))]
    item.title = t?.short || t?.title || item.root?.text?.trim().split('\n')[0] ||
      last?.ask?.title || last?.text || item.terminal?.activity || 'Waiting for your answer'
    const moves = t?.moves || []
    const done = t?.status === 'done'
    const accepted = done && (t.merge?.state === 'landed' ||
      (moves.at(-1)?.to === 'done' && moves.at(-1).by === 'you' && moves.at(-2)?.to === 'check'))
    item.result = item.lines.findLast((e) => e.kind === 'reply' && (e.out || !e.thread))
    item.stamp = JSON.stringify([t?.created, t?.updated, t?.repoRef?.sha, last?.id, last?.ts])
    const marked = reviewed.get(item.key) === item.stamp
    const status = (group, label) => { item.group = group; item.label = label }
    if (item.asks.length) status('attention', item.asks[0].held ? 'Approve' : 'Answer')
    else if (item.terminal) status('attention', 'Terminal')
    else if (item.question && !done) status('attention', 'Reply')
    else if (t?.budgetHold && !done) status('attention', 'Budget')
    else if (t?.stalled && !done) status('attention', 'Stalled')
    else if (t?.merge?.state === 'needs') status('attention', 'Merge issue')
    else if (t?.merge?.state === 'merging') status('working', 'Merging')
    else if (t?.merge?.state === 'later') status('queued', 'Later')
    else if (t?.status === 'check') status('attention', 'Review')
    else if (accepted) status('reviewed', t.merge?.state === 'landed' ? 'Merged' : 'Accepted')
    else if (!done && item.active.length) status('working', t?.sentBack ? 'Revising' : 'Working')
    else if (!done && (t || item.queued)) status('queued', t?.status === 'new' ? 'To do' : t?.sentBack ? 'Sent back' : 'Queued')
    else {
      item.canMark = true
      if (marked) status('reviewed', 'Reviewed')
      else if (done) status('closed', 'Closed')
      else status('attention', 'Read result')
    }
  }
  return { items, byMessage, byThread }
}
