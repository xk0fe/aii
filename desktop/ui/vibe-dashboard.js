// The IDE stays mounted behind the conversation so drafts, selection, terminal
// sessions and review state survive a trip between modes.
function mountVibeDashboard() {
  const main = document.querySelector('main')
  const stream = document.createElement('section')
  stream.className = 'vibe'
  stream.hidden = true
  stream.setAttribute('aria-label', 'Vibe chat')
  const bar = document.createElement('div')
  bar.className = 'vb-ide'
  bar.hidden = true
  const back = document.createElement('div')
  back.className = 'vb-back'
  back.hidden = true
  document.body.append(stream, bar, back)
  let chat,
    before,
    sheet,
    lastFocus,
    enabled = false,
    active = false,
    pending
  function set(patch) {
    clique.call('setVibe', patch).catch((err) => {
      drawSettings()
      vibeFail(err)
    })
  }
  function dismiss() {
    store.set('clique.vibe.intro', 'seen')
    bar.querySelector('.vb-tip')?.remove()
  }
  function switchMode(mode) {
    dismiss()
    if (active !== (mode === 'vibe')) set({ mode })
  }
  function restore() {
    if (!sheet) return
    back.hidden = true
    document.body.classList.remove('vb-sheet', 'vb-watch')
    sheet = null
    main.inert = active
    if (before) {
      layout = before.layout
      selected = before.selected
      showPlace(before.place)
      before = null
    }
    stream.inert = false
    if (active) chat.focus()
  }
  function watch(names) {
    const team = state.agents.filter((a) => names.includes(a.name))
    const current = team.find((a) => terms.has(a.name)) || team[0]
    if (!current) return
    selected = current.name
    layout = 'focus'
    showPlace('terminals')
    const tabs = back.querySelector('.vb-tabs')
    tabs.innerHTML = team
      .map(
        (a) =>
          `<button class="btn sm" data-terminal="${esc(a.name)}" aria-pressed="${a === current}">${vibeFace(a, 20)}${esc(vibeName(a.name))}</button>`,
      )
      .join('')
    const pick = (name) => {
      selected = name
      for (const el of tabs.children) el.setAttribute('aria-pressed', String(el.dataset.terminal === name))
      highlight(name)
      requestAnimationFrame(() => {
        if (terms.has(name)) resize(name)
      })
    }
    tabs.onclick = (ev) => {
      const b = ev.target.closest('[data-terminal]')
      if (b) pick(b.dataset.terminal)
    }
    pick(selected)
  }
  function help() {
    const d = document.createElement('dialog')
    d.className = 'sheet vb-help'
    const rows = [
      ['Tasks', 'In the chat: a plan when work starts, a result when it’s ready'],
      ['Questions', 'In the chat, and pinned above the message box until you answer'],
      ['Terminals', 'Watch the work, on any plan'],
      ['Team', 'Settings › Team. Pick who does what.'],
      ['Channels', 'Q uses them for you. Not shown.'],
      ['Workspaces', 'Each workspace has its own chat. Open the list at the left edge or press ' + keysIn('⌘E') + '.'],
      ['Memory', 'Settings › Memory. New memories appear in the chat.'],
      ['Usage', 'Settings › Usage. Q tells you before a limit is near.'],
    ]
    d.innerHTML = `<form method="dialog"><button class="icon" aria-label="Close">${ICONS.close}</button><h2>Where things are in Vibe mode</h2><table>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table></form>`
    document.body.append(d)
    d.addEventListener('close', () => d.remove(), { once: true })
    d.showModal()
  }
  async function open(action, ws, id) {
    if (action === 'undoWorkspace') {
      const project = state.workspaces.find((w) => w.id === ws)
      if (project) return workspaces.remove(project)
      return
    }
    if (action === 'workspaces') {
      const anchor = stream.querySelector('.vb-project')
      return popMenu(
        anchor.offsetWidth ? anchor : document.querySelector('.vb-bar [data-v=more]'),
        [
          ...state.workspaces.map((w) => ({ act: w.id, label: w.name, on: w.current })),
          '-',
          { act: ':new', label: 'New workspace…', icon: ICONS.plus },
        ],
        (key) => (key === ':new' ? workspaces.create() : workspaces.settings(key)),
      )
    }
    if (ws && ws !== state.workspace?.id) {
      pending = { action, ws, id }
      try {
        await clique.call('workspace', 'switch', ws)
      } catch (e) {
        pending = null
        vibeFail(e)
      }
      return
    }
    if (action === 'settings') return openSettings()
    if (action === 'create') return workspaces.create()
    if (action === 'computers') return openComputers()
    if (action === 'help') return help()
    const target = ['full', 'pull'].includes(action) ? 'tasks' : action
    if (!active) return goPlace(target)
    before ??= { place, layout, selected }
    sheet = action
    main.inert = false
    stream.inert = true
    document.body.classList.add('vb-sheet')
    document.body.classList.toggle('vb-watch', action === 'watch')
    back.hidden = false
    back.innerHTML = `<button class="btn" data-return>‹ Back</button><div class="vb-tabs"></div>${vibeSwitch('vibe')}`
    back.querySelector('[data-return]').onclick = restore
    if (action === 'watch') watch(id)
    else {
      showPlace(target)
      if (action === 'pull') tasks.openRequest(String(id))
      else if (action === 'full') tasks.open(String(id))
    }
    back.querySelector('[data-return]').focus()
  }
  // Each IDE place owns its existing menu. Keep one switch in the active header,
  // outside the chat actions that are replaced when a channel or agent changes.
  function placeSwitch() {
    const tools = enabled && !active && main.querySelector('.heads > .page-head:not(.hidden,.none) .ph-tools')
    const parent = tools || document.body
    if (bar.parentElement !== parent) parent.append(bar)
  }
  function render(next) {
    const on = Boolean(vibeOn(next))
    const changed = active !== on
    enabled = Boolean(next.vibe?.enabled)
    document.body.classList.toggle('vb-enabled', enabled)
    if (enabled && !chat) chat = mountVibe(stream, { open })
    if (changed) {
      if (on) {
        if (!document.activeElement.closest('.vb-ide,dialog')) lastFocus = document.activeElement
        composer.stopVoice()
      } else restore()
      active = on
      main.inert = on
      stream.hidden = !on
      document.body.classList.toggle('vibe-on', on)
      const view = on ? stream : main
      if (!reduceMotion()) view.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 })
    }
    bar.hidden = !enabled || on
    placeSwitch()
    if (enabled && !on) {
      const tip = store.get('clique.vibe.intro')
        ? ''
        : `<div class="vb-tip">Vibe mode is here. Each project gets its own chat with Q.<button class="icon" aria-label="Dismiss">${ICONS.close}</button></div>`
      morph(bar, vibeSwitch('ide') + tip)
    }
    chat?.render(next)
    if (changed && !document.querySelector('dialog[open]')) {
      if (on) chat.focus()
      else if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true })
    }
    if (pending && next.workspace?.id === pending.ws) {
      const { action, ws, id } = pending
      pending = null
      open(action, ws, id)
    }
  }
  main.addEventListener('focusin', (e) => {
    if (!active && !bar.contains(e.target)) lastFocus = e.target
  })
  document.addEventListener('click', (e) => {
    if (!enabled) return
    const b = e.target.closest('[data-vmode]')
    if (b) switchMode(b.dataset.vmode)
    if (e.target.closest('.vb-tip button')) dismiss()
  })
  addEventListener(
    'keydown',
    (e) => {
      if (!enabled || fxViewer || e.isComposing) return
      const mode = e.target.closest?.('[data-vmode]')
      const dialog = document.querySelector('dialog[open]')
      if (mode && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const other = mode.parentNode.querySelector('[aria-checked=false]')
        other?.focus()
        other?.click()
      } else if (commandKey(e) && (e.code === 'Backslash' || e.key === '\\') && !e.repeat && (!dialog || settingsDialog.open)) {
        switchMode(active ? 'ide' : 'vibe')
      } else if (!active || dialog || openMenu) return
      else if (sheet && e.key === 'Escape' && (sheet === 'watch' || !document.querySelector('.tp.open'))) restore()
      else if (!sheet && commandKey(e) && e.key.toLowerCase() === 'f') chat.findMessages()
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    },
    true,
  )
  // Keep IDE keyboard commands from acting on the hidden board or channel.
  stream.addEventListener('keydown', (e) => {
    if (!fxViewer) e.stopPropagation()
  })
  function focusDecision(name) {
    restore()
    chat?.focusDecision(name)
  }
  return { render, set, open, focusDecision, placeSwitch }
}
