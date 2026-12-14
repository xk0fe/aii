;(() => {
  const {start, rows, readable} = operations
  operations.overview = overview
  function overview(summary, away) {
    const since = away || Date.now() - 86400000
    const { list, foot, current } = start(summary ? 'While you were away' : 'Live activity',
      `<small>${summary ? 'Since ' + readable(since) + ' · includes outstanding reviews and blocks' : 'Agents across open workspaces on this computer'}</small>`)
    const other = summary ? operations.activity : operations.recap
    if (other) {
      foot.innerHTML = '<button class="btn">' + (summary ? 'Live activity' : 'While you were away') + '</button>'
      foot.firstChild.onclick = other
    }
    const jump = async (id, run) => {
      if (id !== state.workspace?.id) await switchTo(id)
      if (id === state.workspace?.id) run()
    }
    let reading = false
    async function load() {
      if (reading || !current()) return
      reading = true
      try {
        const all = await clique.call('overview', since)
        if (!current() || !Array.isArray(all)) return
        const entries = []
        for (const h of all) {
          for (const a of h.agents) {
            if (summary && a.status !== 'waiting') continue
            const sub = [h.name,a.provider,a.model,a.activity,a.task && '#'+a.task,a.queue && a.queue+' queued',
              a.context != null && a.context+'% context',a.waiting.length && 'Waiting for '+a.waiting.join(', '), ...a.files].filter(Boolean)
            entries.push({name:'@'+a.name,sub:sub.join(' · '), hint:a.status,run:() => jump(h.ws, () => openDM(a.name))})
          }
          if (summary) for (const t of h.tasks) entries.push({
            name:'#'+t.id+' '+t.title, sub:[h.name,t.owner && '@'+t.owner,readable(t.updated),t.tokens && t.tokens.toLocaleString()+' tokens'].filter(Boolean).join(' · '),
            hint:t.budgetHold ? 'Budget reached' : t.stalled ? 'Stalled' : t.status === 'check' ? 'Review' : t.status, run:() => jump(h.ws, () => openTask(String(t.id))),
          })
        }
        rows(list,entries,summary ? 'All caught up.' : 'No active agents.')
      } catch (err) { if (current()) list.textContent = errorLine(err) }
      finally { reading = false }
    }
    load()
    if (!summary) operations.poll(load)
  }
})()
