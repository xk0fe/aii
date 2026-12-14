/* global operations, clique, state, setup, esc, store, morph, oops, errorLine */
;(() => {
  const { start, sheet, rows, readable } = operations
  const button = document.querySelector('#ops-live')
  operations.activity = () => operations.overview(false)
  button.onclick = operations.activity
})()
