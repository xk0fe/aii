/* global operations, clique, state, setup, esc, store, morph, oops, errorLine */
;(() => {
  const { start, sheet, rows, readable } = operations
  function palette() {
    const { list } = start('Commands', '<input type="search" class="field" placeholder="Search actions, agents, projects and tasks" aria-label="Search commands">')
    const input = sheet.querySelector('input')
    const choices = []
    const add = (name, run, sub, hint) => { if (run) choices.push({ name, run, sub, hint }) }
    add('Live activity', operations.activity, 'See active agents, waits and leases')
    add('While you were away', operations.recap, 'Catch up across workspaces')
    add('Provider updates', operations.updates, 'Install, update and refresh models')
    add('Quick setup', setup.welcome, 'Import projects and conversations')
    add('Add provider', openAddProvider)
    add('Accounts', () => accounts.open(), 'Sign in and check connections')
    add('Link a computer or phone', openComputers)
    add('New workspace', () => workspaces.create())
    add('Settings', openSettings)
    if (state.workspace) {
      add('New task', () => { goPlace('tasks'); tasks.focus() })
      add('New agent', () => addAgent())
      add('Imported chats', operations.imported)
      for (const [id,name] of Object.entries({chat:'Chat',clique:'Team',tasks:'Tasks and reviews',terminals:'Terminals',memory:'Memory',skills:'Skills'})) add(name, () => goPlace(id))
      if (!usage.switchMode) add('Usage', () => goPlace('usage'))
      else for (const mode of ['Limits','Tokens','Cost','Savings']) add('Usage · ' + mode, () => { usage.switchMode(mode); goPlace('usage') })
      for (const a of state.agents) {
        add('@' + a.name, () => openDM(a.name), [a.area,a.provider,a.model].filter(Boolean).join(' · '), a.status)
        add('Terminal · @' + a.name, () => openDM(a.name, { terminal:true }), a.provider)
      }
      for (const t of state.tasks?.tickets ?? []) add('#' + t.key + ' ' + (t.short || t.title), () => openTask(t.key), 'Task · ' + (t.owner || 'Unassigned'), t.status)
    }
    for (const w of state.workspaces ?? []) add(w.name, () => switchTo(w.id), 'Workspace · ' + (w.folder || ''), w.parked ? 'Asleep' : '')
    const recents = (store.get('clique.commands') ?? '').split('\n').filter(Boolean)
    let selected = 0
    function select(i) {
      const n = list.children.length
      selected = (i+n)%n
      for (const [j,b] of [...list.querySelectorAll('button')].entries()) b.classList.toggle('active', selected === j)
      list.querySelector('.active')?.scrollIntoView({block:'nearest'})
    }
    input.oninput = () => {
      const terms = input.value.toLowerCase().trim().split(/\s+/)
      const weight = (c) => {
        const name = c.name.toLowerCase()
        const recent = recents.indexOf(c.name)
        return (recent < 0 ? 0 : 10-recent) + (terms[0] && name.startsWith(terms[0]) ? 20 : 0)
      }
      const filtered = choices.filter((c) => terms.every((q) => (c.name+' '+(c.sub || '')).toLowerCase().includes(q)))
        .sort((a,b) => weight(b)-weight(a)).slice(0,80)
      rows(list, filtered.map((c) => ({...c, run: () => {
        if (!c.name.startsWith('#')) store.set('clique.commands', [c.name,...recents.filter((n) => n !== c.name)].slice(0,6).join('\n'))
        return c.run()
      }})))
      select(0)
    }
    input.onkeydown = (e) => {
      if (e.isComposing) return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); select(selected + (e.key === 'ArrowDown' ? 1 : -1)) }
      if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button.active')?.click() }
    }
    input.oninput()
    input.focus()
  }

  operations.palette = palette
    document.querySelector('[data-act=find]').title = 'Search and run commands (' + (ON_WINDOWS ? 'Ctrl+' : '⌘') + 'K)'
})()
