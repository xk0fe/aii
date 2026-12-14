/* global operations, clique, state, setup, esc, store, morph, oops, errorLine */
;(() => {
  const { start, sheet, rows, readable } = operations
  async function updates() {
    const { list, foot, current } = start('Providers on this computer')
    let providers = state.maintenance?.rows ?? [], busy = '', message = ''
    const button = (op,id,label) => `<button class="btn" data-op="${op}" data-id="${id}" ${busy || state.maintenance?.busy ? 'disabled' : ''}>${label}</button>`
    function draw() {
      if (!current()) return
      list.innerHTML = providers.map((r) => {
        const version = r.installed ? r.current || 'Version unknown' : 'Not installed'
        const sub = r.error || (r.installed && !r.method ? 'Use the original installer to update' : r.update ? r.method : '')
        return `<div class="ops-row"><div><b>${esc(r.label)}</b> · ${esc(version)}${r.update ? ' → '+esc(r.latest) : ''}<small>${esc(sub)}</small></div>
          ${r.installed && r.id !== 'claude' ? button('refreshModels',r.id,'Models') : ''}
          ${!r.installed ? button('install',r.id,'Install') : r.update && r.method ? button('upgrade',r.id,'Update') : ''}</div>`
      }).join('')
      foot.innerHTML = `<small role="status">${esc(busy || message || 'New versions apply to new sessions.')}</small>${button('versions','','Check again')}${button('add','','Add provider…')}`
    }
    async function run(op,id) {
      if (!current() || busy) return
      if (op === 'add') { sheet.close(); return openAddProvider() }
      busy = { refreshModels:'Reading models…', install:'Installing…', upgrade:'Updating…', versions:'Checking versions…' }[op]
      draw()
      try {
        if (op === 'refreshModels') {
          const count = await clique.call('setup',op,id)
          message = count ? count + ' models found' : 'No models found. Check your sign-in.'
        } else {
          if (id) message = await clique.call('setup',op,id) ? 'Installation verified' : 'Cancelled'
          else { message = ''; await clique.call('setup','check') }
          const result = await clique.call('setup','versions')
          if (Array.isArray(result)) providers = result
        }
      } catch (err) { message = errorLine(err) }
      finally { busy = ''; draw() }
    }
    const click = (e) => {
      const b = e.target.closest('[data-op]')
      if (b) run(b.dataset.op, b.dataset.id)
    }
    list.onclick = foot.onclick = click
    await run('versions')
  }

  operations.updates = updates
  const up = document.querySelector('#ops-up')
  up.hidden = true
  up.onclick = updates
  operations.renders.push(() => {
    const n = state.maintenance?.rows?.filter((r) => r.update).length || 0
    up.hidden = !n
    up.title = 'Update ' + n + (n === 1 ? ' provider' : ' providers')
    up.setAttribute('aria-label',up.title)
  })
})()
