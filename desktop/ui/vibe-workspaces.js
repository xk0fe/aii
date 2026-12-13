// Jump numbers follow workspace order, even when a question moves a row to the top.
function vibeWorkspaceRows(projects, current, spaces) {
  const looks = new Map(spaces.map((w) => [w.id, w]))
  const order = new Map(spaces.map((w, i) => [w.id, i]))
  const ranked = (p) => order.get(p.id) ?? spaces.length
  return [...projects].sort((a, b) => ranked(a) - ranked(b)).map((p, index) => {
    const needs = needsYou(p)
    for (const e of p.feed) if (e.held && !e.answer && !needs.some((n) => n.agent.name === e.from))
      needs.push({ agent: { name: e.from }, ask: e, since: e.ts })
    const reviews = p.tickets.filter((t) => t.status === 'check').length
    const workers = p.agents.filter((a) => a.on && a.status === 'working')
    let status = 'Quiet'
    if (needs.length) {
      const { agent, ask, since } = needs[0]
      const what = !ask ? 'needs you' : ask.ask?.type === 'question' ? 'has a question' : 'needs permission'
      const min = Math.max(0, Math.floor((Date.now() - since) / 60000))
      status = vibeName(agent.name) + ' ' + what + (since ? ' · ' + (min ? min + ' min' : 'just now') : '')
    } else if (workers.length) status = (workers.length === 1 ? vibeName(workers[0].name) : workers.length) + ' at work'
    else if (reviews) status = 'Ready to review · ' + plural(reviews, 'result')
    else {
      const last = p.tickets.reduce((at, t) => Math.max(at, t.updated || 0), p.feed.at(-1)?.ts || 0)
      if (last) status += ' since ' + new Date(last).toLocaleDateString([], { month: 'short', day: 'numeric' })
    }
    return { space: looks.get(p.id) ?? p, number: index + 1, here: current?.id === p.id, needs: needs.length, reviews, status, busy: workers.length > 0 }
  })
}

function mountVibeWorkspaces(root, { floating, choose, create, focus }) {
  const shortcut = keysIn('⌘E')
  const title = root.querySelector('.vb-project')
  const coachKey = 'clique.vibe.edge.seen'
  root.insertAdjacentHTML('beforeend', `
    ${floating ? '' : `<button type="button" class="vb-edge" aria-controls="vb-workspaces" aria-expanded="false"><i></i><span hidden></span></button>
    <aside class="vb-coach" hidden><b>Your workspaces are here</b><p>Move the pointer to the left edge, or press <kbd>${shortcut}</kbd>.<span></span></p><button type="button">Got it</button></aside>`}
    <div class="vb-shade" hidden></div>
    <nav id="vb-workspaces" aria-label="Workspaces" hidden>
      <header><b>Workspaces</b><kbd>${shortcut}</kbd></header>
      <section class="vb-urgent"></section><section class="vb-all"></section>
      <footer><button type="button" data-v-create><i>+</i>New workspace</button>
        <small>↑ ↓ to move, Enter to open, 1–9 to jump.<br>Each workspace keeps its own chat.</small></footer>
    </nav>`)
  const panel = root.querySelector('#vb-workspaces')
  const shade = root.querySelector('.vb-shade')
  const edge = root.querySelector('.vb-edge')
  const coach = root.querySelector('.vb-coach')
  const urgent = panel.querySelector('.vb-urgent')
  const all = panel.querySelector('.vb-all')
  let rows = [], mode, previous, dwell, leaving, active = false
  const usable = () => active && !root.inert && !document.querySelector('dialog[open]') && title.getClientRects().length
  const buttons = () => [...panel.querySelectorAll('button')]
  const cancelLeave = () => { clearTimeout(leaving); leaving = null }
  const dismiss = () => {
    if (!coach || coach.hidden) return
    coach.hidden = true
    store.set(coachKey, '1')
  }
  coach?.querySelector('button').addEventListener('click', () => { dismiss(); focus() })

  function draw() {
    const pinned = (r) => r.needs && !r.here
    const selected = document.activeElement?.dataset?.vWorkspace
    function group(el, label, list) {
      el.hidden = !list.length
      morph(el, !list.length ? '' : `<h3>${label}</h3><ul>${list.map(({ space, number, here, needs, busy, status }) =>
        `<li><button type="button" data-v-workspace="${esc(space.id)}" ${here ? 'aria-current="true"' : ''}>
          ${wsTile(space, { size: 32 })}<span><b>${esc(space.name)}</b><small class="${needs ? 'waiting' : busy ? 'working' : ''}">${esc(status)}</small></span>
          ${number < 10 ? `<kbd>${number}</kbd>` : ''}</button></li>`).join('')}</ul>`)
    }
    group(urgent, 'Needs you', rows.filter(pinned))
    group(all, 'All', rows.filter((r) => !pinned(r)))
    if (selected && document.activeElement?.dataset?.vWorkspace !== selected)
      (buttons().find((b) => b.dataset.vWorkspace === selected) ?? panel.querySelector('[aria-current]') ?? buttons()[0]).focus()
  }
  function close(restore = false) {
    clearTimeout(dwell)
    cancelLeave()
    dwell = null
    if (!mode) return
    mode = null
    panel.hidden = shade.hidden = true
    title.setAttribute('aria-expanded', 'false')
    edge?.setAttribute('aria-expanded', 'false')
    if (restore) previous?.focus({ preventScroll: true })
  }
  function open(how) {
    if (!usable()) return
    cancelLeave()
    if (mode) return
    clearTimeout(dwell)
    dwell = null
    dismiss()
    previous = document.activeElement
    mode = how
    draw()
    panel.hidden = shade.hidden = false
    title.setAttribute('aria-expanded', 'true')
    edge?.setAttribute('aria-expanded', 'true')
    panel.classList.toggle('keyboard', how === 'keyboard')
    if (how === 'keyboard') (panel.querySelector('[aria-current]') ?? buttons()[0]).focus()
  }
  function jump(id) {
    close()
    choose(id).catch(vibeFail)
  }
  panel.addEventListener('click', (ev) => {
    const b = ev.target.closest('button')
    if (!b) return
    if (b.hasAttribute('data-v-create')) { close(); create() }
    else jump(b.dataset.vWorkspace)
  })
  for (const b of [title, edge].filter(Boolean)) b.addEventListener('click', (ev) => {
    if (mode === 'pointer') mode = 'click'
    else if (mode) close(true)
    else open(ev.detail ? 'click' : 'keyboard')
  })
  shade.addEventListener('click', () => close(true))
  // Capture ahead of the main and floating composers, including when the
  // panel was opened while the caret was in the middle of a draft.
  window.addEventListener('keydown', (ev) => {
    if (!active || ev.isComposing) return
    const toggle = commandKey(ev) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === 'e'
    if (!mode && (!toggle || !usable())) return
    if (toggle || ev.key === 'Escape') {
      if (mode) close(true)
      else open('keyboard')
    } else if (ev.key === 'Enter' && panel.contains(ev.target)) {
      if (!ev.repeat) ev.target.closest('button')?.click()
    } else if (ev.key === 'Tab' || ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key)) {
      mode = 'keyboard'
      panel.classList.add('keyboard')
      const options = buttons()
      const index = options.indexOf(document.activeElement)
      const step = ev.key === 'ArrowUp' || (ev.key === 'Tab' && ev.shiftKey) ? -1 : 1
      const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? options.length - 1 : (index + step + options.length) % options.length
      options[next].focus()
    } else if (!ev.metaKey && !ev.ctrlKey && !ev.altKey && /^[1-9]$/.test(ev.key) && rows[Number(ev.key) - 1]) {
      jump(rows[Number(ev.key) - 1].space.id)
    } else return
    ev.preventDefault()
    ev.stopImmediatePropagation()
  }, true)

  if (edge) {
    function leave() {
      if (mode === 'pointer') {
        clearTimeout(leaving)
        leaving = setTimeout(() => close(), 300)
      }
    }
    panel.addEventListener('pointerenter', cancelLeave)
    panel.addEventListener('pointerleave', leave)
    edge.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !e.buttons && e.clientX > 6) open('pointer') })
    shade.addEventListener('pointermove', (e) => {
      if (e.clientX <= 8) cancelLeave()
      else if (!leaving) leave()
    })
    root.addEventListener('pointermove', (e) => {
      if (mode || e.pointerType !== 'mouse' || e.buttons || e.clientX > 6) {
        clearTimeout(dwell)
        dwell = null
      } else dwell ??= setTimeout(() => open('pointer'), 150)
    })
    root.addEventListener('pointerleave', () => { clearTimeout(dwell); dwell = null; leave() })
    // A two-finger horizontal scroll on trackpads reaches Chromium as a wheel event.
    root.addEventListener('wheel', (e) => {
      if (!mode && e.clientX <= 14 && e.deltaX < 0 && -e.deltaX > Math.abs(e.deltaY)) open('click')
    }, { passive: true })
  }
  return {
    close,
    render(on, projects, current, spaces = []) {
      active = on
      if (!on) return close()
      rows = vibeWorkspaceRows(projects, current, spaces)
      if (mode) draw()
      if (!edge) return
      const others = rows.filter((r) => !r.here)
      const waiting = others.filter((r) => r.needs)
      const count = waiting.reduce((n, r) => n + r.needs, 0)
      const badge = edge.querySelector('span')
      badge.hidden = !count
      badge.textContent = count || ''
      edge.classList.toggle('attention', !!count || others.some((r) => r.reviews))
      const names = waiting.map((r) => r.space.name).join(', ')
      const label = names ? `Workspaces: ${names} ${waiting.length === 1 ? 'needs' : 'need'} you` : `Workspaces (${shortcut})`
      edge.setAttribute('aria-label', label)
      edge.title = label
      coach.hidden = !!mode || rows.length < 2 || !!store.get(coachKey)
      if (!coach.hidden) coach.querySelector('p span').textContent = count ? ` ${waiting[0].space.name} ${waiting[0].status.includes('question') ? 'has a question for you.' : 'needs you.'}` : ''
    },
  }
}
