/* global operations, clique, state, setup, esc, store, morph, oops, errorLine */
;(() => {
  const { start, sheet, rows, readable } = operations
  async function imported() {
    const { list, current } = start('Imported chats', '<small>Local excerpts from setup. Open a chat to read it or prepare a draft.</small>')
    const ws = state.workspace?.id
    const chats = await clique.call('setup','imported').catch(() => [])
    if (!current() || ws !== state.workspace?.id) return
    rows(list, (Array.isArray(chats) ? chats : []).map((t) => ({
      name: t.messages[0].text.slice(0,110), sub: t.provider + ' · ' + readable(t.at), keep:true,
      run: () => {
        const detail = start('Chat excerpt')
        const text = t.messages.map((m) => m.by + '\n' + m.text).join('\n\n')
        detail.list.innerHTML = '<code>' + esc(text) + '</code>'
        detail.foot.innerHTML = '<button class="btn plain">Back</button><button class="btn">Use as draft</button>'
        detail.foot.firstElementChild.onclick = imported
        detail.foot.lastElementChild.onclick = () => {
          if (ws !== state.workspace?.id) return sheet.close()
          goPlace('chat')
          if (document.querySelector('.compose textarea')?.value.trim()) {
            detail.foot.lastElementChild.textContent = 'Clear your existing draft first'
            return
          }
          sheet.close()
          composer.setText('Context from a previous chat, for reference only\n\n> ' + text.replaceAll('\n','\n> ') + '\n\n')
        }
      }
    })), 'No chats imported in this workspace.')
  }

  operations.imported = imported
  operations.projects = async () => {
    if (setup.welcome) return setup.welcome()
    const {list,foot,current} = start('Find my projects')
    list.textContent = 'Looking for local project folders…'
    try {
      const result = await clique.call('setup','scan')
      if (!current()) return
      const found = result.projects
      list.innerHTML = found.map((p,i) => `<label class="ops-row"><input type="checkbox" value="${i}" ${p.selected ? 'checked' : ''}><div>${esc(p.name)}<small>${esc(p.folder)} · ${p.count} chats</small></div></label>`).join('') || 'No new projects found.'
      if (!found.length) return
      foot.innerHTML = `<small>${result.limited ? 'Partial scan. ' : ''}Starts the first workspace with Q.</small><label><input type="checkbox" checked>Keep excerpts</label><button class="btn">Import</button>`
      const button = foot.querySelector('button')
      button.onclick = async () => {
        const folders = [...list.querySelectorAll(':checked')].map((el) => found[el.value].folder)
        if (!folders.length) return
        button.disabled = true
        try {
          const provider = state.setup?.clis?.find((c) => c.state === 'ready')?.id
          if (!provider) throw new Error('Set up a provider first.')
          await clique.call('setup','import',{folders,provider,agents:[],archive:foot.querySelector('input').checked})
          if (current()) sheet.close()
        } catch (e) { foot.querySelector('small').textContent = errorLine(e); button.disabled = false }
      }
    } catch (e) { if (current()) list.textContent = errorLine(e) }
  }
})()
