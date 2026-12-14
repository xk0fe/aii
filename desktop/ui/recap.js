/* global operations, clique, state, setup, esc, store, morph, oops, errorLine */
;(() => {
  const { start, sheet, rows, readable } = operations
  let away = 0
  const liveButton = document.createElement('button')
  liveButton.className = 'btn'
  liveButton.hidden = true
  liveButton.textContent = 'While you were away'
  document.querySelector('.side-foot').before(liveButton)
  const key = 'clique.lastHere'
  function remember() { if (state?.workspace) store.set(key,String(Date.now())) }
  function back() {
    if (!state?.workspace || setup.firstRun() || !document.hasFocus() || document.hidden) return
    const last = Number(store.get(key))
    remember()
    if (last && Date.now()-last >= 30*60000) {
      away = last
      liveButton.hidden = false
      liveButton.title = 'While you were away'
    }
  }
  window.addEventListener('blur',remember)
  window.addEventListener('focus',back)
  setInterval(() => { if (document.hasFocus() && !document.hidden) remember() },60000)
  let first = true
  operations.recap = () => {
    liveButton.hidden = true
    operations.overview(true,away)
  }
  liveButton.onclick = operations.recap
  operations.renders.push(() => {
    if (first && state.workspace) { first = false; back() }
  })
})()
