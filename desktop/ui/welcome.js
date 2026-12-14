/* global clique, avatarHTML, esc, errorLine, morph, FELT_LOOKS, ICONS, tildePath */
function mountWelcome(view, templates, actions) {
  let state, rows = [], projects = [], scanned = false, limited = false, archive = true
  const canScan = typeof operations !== 'undefined' && operations.imported
  const modelByProvider = new Map()
  let template = templates[0], provider, busy = '', error = '', more = false, review = false, team = false
  const selected = new Set(), removed = new Set(), models = {}
  const abort = new AbortController()
  const listen = (type, handler) => view.addEventListener(type, handler, { signal: abort.signal })
  const pick = (p) => !removed.has(p.name)
  const button = (key, name, type = 'plain') => `<button class="btn ${type}" data-welcome-action="${key}" ${busy ? 'disabled' : ''}>${name}</button>`
  const section = (label, html) => `<section><h3>${label}</h3><div>${html}</div></section>`
  const row = (name, sub, action = '', icon = '') => `<div class="qw-row">${icon}<div><b>${name}</b>${sub ? `<small>${sub}</small>` : ''}</div>${action}</div>`
  const count = () => selected.size + ' project' + (selected.size === 1 ? '' : 's')
  const chosenModel = (provider) => modelByProvider.get(provider) ?? (provider === 'claude' ? 'sonnet' : ['codex','pi','opencode'].includes(provider) ? '' : state.providers?.[provider]?.models?.[0])
  function draw(next = state) {
    state = next
    if (!next || abort.signal.aborted) return
    const base = next.setup?.clis ?? []
    const list = base.map((c) => ({ id: c.id, name: c.name, ok: c.state === 'ready',
      sub: { missing: 'Not installed', signin: 'Sign in needed', broken: 'Check installation', update: 'Update needed' }[c.state],
      plan: next.accounts?.find((a) => a.key === c.id)?.plan }))
    for (const p of rows.filter((r) => ['pi', 'opencode'].includes(r.id))) {
      list.push({ id: p.id, name: p.label, ok: models[p.id] > 0, sub: !p.installed ? 'Not installed' :
        models[p.id] == null ? 'Check available models' : models[p.id] ? `${models[p.id]} models` : p.id === 'pi' ? 'Run /login in Pi' : 'Run /connect in OpenCode' })
    }
    for (const id of ['glm','deepseek','minimax','openrouter','local']) {
      const p = next.providers?.[id]
      if (!p?.added) continue
      const installed = base.find((c) => c.id === (id === 'local' ? 'codex' : 'claude'))
      const ok = !p.missing?.length && ['ready','signin'].includes(installed?.state) && (id !== 'local' || models.local)
      list.push({ id, name: p.label, ok, sub: p.missing?.length ? 'Needs ' + p.missing.join(', ') : id === 'local' ? 'Check Ollama' : 'Check Claude Code' })
    }
    const ready = list.filter((p) => p.ok)
    if (!ready.some((p) => p.id === provider)) provider = ready[0]?.id
    const catalog = next.providers?.[provider]?.models ?? []
    const model = chosenModel(provider)
    const modelPicker = catalog.length ? `<select aria-label="Team model" data-team-model ${busy ? 'disabled' : ''}>
      ${['claude','codex','opencode','pi'].includes(provider) ? '<option value="">CLI default</option>' : ''}
      ${catalog.map((m) => `<option value="${esc(m)}" ${model === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>` : ''
    const providers = list.filter((p) => more || p.ok || ['claude','codex'].includes(p.id)).map((p) => {
      const r = rows.find((r) => r.id === p.id)
      const control = !p.ok && r?.installed === false ? button('install-' + p.id, 'Install', '') :
        !p.ok && ['pi','opencode','local'].includes(p.id) ? button('models-' + p.id, 'Check models', '') :
        p.sub === 'Sign in needed' ? button('accounts', 'Sign in', '') :
        r?.update && r.method ? button('upgrade-' + p.id, 'Update', '') :
        !p.ok && next.providers?.[p.id]?.optional ? button('add','Set up','') : ''
      const details = [p.plan || (p.ok && models[p.id] > 0 && p.id !== 'local' ? p.sub : ''), r?.current].filter(Boolean).join(' · ')
      return row(esc(p.name), p.ok ? `<em>✓ Ready</em> ${esc(details)}` : esc(p.sub || 'Checking…'), control,
        `<span class="qw-logo" data-id="${p.id}">${esc(p.name[0])}</span>`)
    }).join('')
    const disabled = busy ? 'disabled' : ''
    const active = template.clique.filter(pick)
    const teamLabel = [ready.find((p) => p.id === provider)?.name, model].filter(Boolean).join(' · ')
    const faces = active.map((p) => `<span class="qw-fig" data-agent="${p.name.toLowerCase()}">${avatarHTML(p, { size: 32, mood: 'still' })}</span>`).join('')
    const folders = (review ? projects : projects.filter((p) => selected.has(p.folder) && !p.count)).map((p) =>
      `<label class="qw-choice"><input type="checkbox" data-project="${esc(p.folder)}" ${selected.has(p.folder) ? 'checked' : ''} ${disabled}><span>${esc(p.name)} <small>${esc(tildePath(p.folder))}${p.count ? ' · ' + p.count + ' chats' : ''}</small></span></label>`).join('')
    morph(view, `<div class="qw">
      <header>${avatarHTML({ name:'q', avatar:FELT_LOOKS.q }, { size:54, mood:'still' })}<h1>${ready.length ? 'You’re set.' : 'Welcome to CLIque.'} <span>${ready.length ? ready.length + ' provider' + (ready.length > 1 ? 's' : '') + ' ready.' : next.setup?.checked ? 'Choose a provider.' : 'Checking providers…'}</span></h1></header>
      ${section('Providers', providers + `<div class="qw-actions">${button('more', more ? 'Fewer providers ↑' : 'More providers ↓')}${button('check','Check again')}</div>` +
       (more ? `<div class="qw-actions">${button('add','Add a provider…')} ${button('accounts','Manage accounts')}</div><small>Connect a provider or choose a different model in Pi or OpenCode.</small>` : ''))}
      ${section('Projects', (canScan ? row(selected.size ? count() + ' selected' : scanned ? 'Choose projects' : 'Bring in your projects',
        scanned ? (limited ? 'Scan limit reached. Some conversations may be missing.' : projects.length ? 'From your local session history' : 'No new projects found.') : 'Find folders in your Claude Code and Codex history.',
        scanned && projects.length ? button('review', review ? 'Done' : 'Review all ' + projects.length + ' ↓') : button('scan','Find my projects',''), ICONS.folder) : '') +
        (folders ? `<div class="qw-projects">${folders}</div>` : '') +
        (scanned && projects.some((p) => p.count) ? `<label class="qw-choice"><input type="checkbox" data-archive ${archive ? 'checked' : ''} ${disabled}>Keep recent chat excerpts on this computer</label>` : '') +
        button('folder','Choose a folder…') + (selected.size > 1 ? '<small>Only the first workspace starts now.</small>' : ''))}
      ${section('Your team', row(team ? esc(template.label) : `<span class="qw-faces">${faces}</span>`, `Q and ${active.length} teammates${provider ? ' · ' + esc(teamLabel) : ''}`, button('team', team ? 'Done' : 'Customize ↓')) +
        (team ? `<div class="qw-actions"><select aria-label="Team type" data-template ${disabled}>${templates.map((t) => `<option value="${t.id}" ${template === t ? 'selected' : ''}>${t.label}</option>`).join('')}</select>
          <select aria-label="Team provider" data-brain ${disabled}>${ready.map((p) => `<option value="${p.id}" ${provider === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>${modelPicker}</div>${template.clique.map((p) => `<label class="qw-choice"><input type="checkbox" data-person="${p.name}" ${pick(p) ? 'checked' : ''} ${disabled}>${p.name} · ${p.job}</label>`).join('')}` : ''))}
      ${section('Devices', row('Use CLIque on your phone', '', button('phone', 'Pair phone'), ICONS.phone) + row('Link another computer', '', button('computer','Link'), ICONS.computers))}
      <footer><div>${button('close', next.workspace ? 'Cancel' : 'Skip')}${!next.workspace ? button('guided','Meet Q') : ''}</div>
      <span role="status" class="err">${esc(error)}</span><button class="btn primary" data-welcome-action="start" ${!provider || busy ? 'disabled' : ''}>${busy || (selected.size ? canScan ? 'Import ' + count() + ' and start' : 'Start' : 'Choose folder and start')}</button></footer>
    </div>`)
  }
  async function refresh() {
    if (!state?.maintenance) {
      rows = ['pi','opencode'].map((id) => ({ id, label:state?.providers?.[id]?.label || id, installed:true }))
    } else rows = (await clique.call('setup','versions')) ?? []
    if (!Array.isArray(rows)) rows = []
    draw()
  }
  async function apply(key) {
    if (busy) return
    error = ''
    if (key === 'accounts') return actions.onAccounts()
    if (key === 'phone') return actions.onPhone()
    if (key === 'computer') return actions.onComputers()
    if (key === 'add') return actions.addProvider()
    if (key === 'guided' || key === 'close') {
      abort.abort()
      clique.call('setup','clear').catch(() => {})
      return actions[key]()
    }
    if (key === 'team') team = !team
    if (key === 'more') more = !more
    if (key === 'review') review = !review
    try {
      if (key === 'scan') {
        busy = 'Finding projects…'
        draw()
        const result = await clique.call('setup','scan')
        scanned = true
        limited = result.limited
        for (const p of result.projects) {
          if (!projects.some((x) => x.folder === p.folder)) projects.push(p)
          if (p.selected) selected.add(p.folder)
        }
        review = !selected.size
      }
      if (key === 'folder' || (key === 'start' && !selected.size)) {
        const folder = await clique.call('pickFolder')
        if (!folder) return
        addFolder(folder)
      }
      if (key === 'check' || key.includes('-')) {
        busy = 'Checking…'
        draw()
        const [op,id] = key.split('-')
        if (op === 'models') models[id] = id === 'local' ? (await clique.call('setup','provider',id)).running : state.maintenance ? await clique.call('setup','refreshModels',id) : (await clique.call('setup','provider',id)).models
        else {
          if (id) await clique.call('setup',op,id)
          await clique.call('setup','check')
          await refresh()
        }
      }
      if (key === 'start') {
        if (!provider || !selected.size) return
        busy = 'Starting…'
        team = false
        draw()
        const model = chosenModel(provider)
        await actions.start({ folders:[...selected], agents:template.clique.filter(pick), provider, model, archive }, template.id)
        abort.abort()
      }
    } catch (e) { error = errorLine(e) }
    finally { busy = ''; draw() }
  }
  function addFolder(folder) {
    if (!projects.some((p) => p.folder === folder)) projects.unshift({ folder, name:folder.split(/[\\/]/).pop() })
    selected.add(folder)
    draw()
  }
  listen('click', (e) => {
    const key = e.target.closest('[data-welcome-action]')?.dataset.welcomeAction
    if (key) apply(key)
  })
  listen('change', ({target: t}) => {
    if (t.dataset.project) t.checked ? selected.add(t.dataset.project) : selected.delete(t.dataset.project)
    if (t.dataset.person) t.checked ? removed.delete(t.dataset.person) : removed.add(t.dataset.person)
    if (t.hasAttribute('data-template')) { template = templates.find((w) => w.id === t.value); removed.clear() }
    if (t.hasAttribute('data-brain')) provider = t.value
    if (t.hasAttribute('data-team-model')) modelByProvider.set(provider,t.value)
    if (t.hasAttribute('data-archive')) archive = t.checked
    draw()
  })
  listen('dragover', (e) => e.preventDefault())
  listen('drop', (e) => {
    e.preventDefault()
    if (!busy) for (const f of e.dataTransfer.files) addFolder(clique.pathOf(f))
  })
  refresh().catch(() => {})
  clique.call('account','check',{}).catch(() => {})
  return { draw, dispose() { abort.abort(); clique.call('setup','clear').catch(() => {}) } }
}
