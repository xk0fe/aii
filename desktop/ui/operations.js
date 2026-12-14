/* global state, clique, store, esc, setup, usage, tasks, accounts, workspaces, openSettings, openComputers, openAddProvider, openTask, openDM, goPlace, addAgent, composer, switchTo, oops, errorLine, ON_WINDOWS, morph */
// Shared desktop commands. Look up the destination again after a workspace switch.
function mountOperations() {
  const sheet = document.createElement('dialog')
  sheet.className = 'ops sheet'
  sheet.setAttribute('aria-labelledby', 'ops-title')
  document.body.append(sheet)
  let generation = 0, timer
  const stop = () => { generation++; clearInterval(timer) }
  sheet.addEventListener('close', () => { if (!sheet.open) { stop(); sheet.replaceChildren() } })
  const start = (title, before = '') => {
    stop()
    sheet.innerHTML = `<header><h2 id="ops-title">${esc(title)}</h2><button class="btn plain" data-close aria-label="Close">×</button></header>${before}<div class="ops-list"></div><footer></footer>`
    sheet.querySelector('[data-close]').onclick = () => sheet.close()
    if (!sheet.open) sheet.showModal()
    const mine = generation
    return { list: sheet.querySelector('.ops-list'), foot: sheet.querySelector('footer'), current: () => sheet.open && mine === generation }
  }
  function rows(list, entries, empty = 'No results') {
    morph(list, entries.map(({ name, sub, hint }, i) =>
      `<button class="ops-row" data-index="${i}"><div>${esc(name)}<small>${esc(sub ?? '')}</small></div><small>${esc(hint ?? '')}</small></button>`).join('') || `<p>${esc(empty)}</p>`)
    list.onclick = (e) => {
      const b = e.target.closest('[data-index]')
      if (!b) return
      const choice = entries[b.dataset.index]
      if (!choice.keep) sheet.close()
      Promise.resolve().then(choice.run).catch((err) => oops('Couldn’t open that', err))
    }
  }
  const readable = (ts) => new Date(ts).toLocaleString([], { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' })
  const renders = []
  return { sheet, start, rows, readable, renders, render: () => renders.forEach((fn) => fn()), poll(fn) { timer = setInterval(fn,2500) } }
}
const operations = mountOperations()
