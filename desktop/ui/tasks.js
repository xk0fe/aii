// The Tasks board: work for the clique (bugs, features, chores) as To do → In progress → Review → Done.
// Add one with New task or a column's + (or from the chat). Starting one hands it to its owner in a fresh
// conversation, so tasks don't pile into one long context; you review what comes back. Board or list, filtered by
// kind, owner or search; open a task for everything about it. Data comes from the hub (core/tickets.js) via clique.call('task').
/* global mountPulls, PULL_ICON, taskTiming, timingSummary, rvListHTML, rvReceiptHTML, rvDiffHTML, rvBarHTML, rvLink, RV_LANDED */ // (tasktime.js, review.js)
/* global pageHead, mountSearch, notify, oops, reduceMotion, PRODUCT_NAME, ownerIn, mountMentions, mountInk, clique, store, esc, avatarHTML, agentColor, mountAttach, isPicture, attachedName, morph, ago, md, snippet, nameHTML, ICONS, fileURL, bounce, contextRing, money, tokenCount, SPEND_NOTE, keys, errorLine, openLink */

const STATUS = [
  { id: 'new', label: 'To do' },
  { id: 'fixing', label: 'In progress' },
  { id: 'check', label: 'Review' },
  { id: 'done', label: 'Done' },
]
const STATUS_LABEL = Object.fromEntries(STATUS.map((s) => [s.id, s.label]))
const PRIORITIES = [
  { id: 'blocker', label: 'Urgent' },
  { id: 'high', label: 'High' },
  { id: 'normal', label: 'Medium' },
  { id: 'low', label: 'Low' },
]
const PRIORITY_LABEL = Object.fromEntries(PRIORITIES.map((p) => [p.id, p.label]))
const PRIORITY_RANK = { blocker: 0, high: 1, normal: 2, low: 3 }
const KINDS = [
  { id: 'task', label: 'Task', plural: 'Tasks' },
  { id: 'bug', label: 'Bug', plural: 'Bugs' },
  { id: 'feature', label: 'Feature', plural: 'Features' },
]
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.id, k.label]))
const DONE_SHOWN = 30

// Little glyphs, drawn at 16px: status (Linear-style rings), priority (signal bars) and kind.
const icon = (body, cls = '') => `<svg class="ti ${cls}" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`
const STATUS_ICON = {
  new: icon('<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.3 1.9"/>', 'st-new'),
  fixing: icon('<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.4a3.6 3.6 0 0 1 0 7.2z" fill="currentColor"/>', 'st-fixing'),
  check: icon('<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.4a3.6 3.6 0 1 1-3.6 3.6H8z" fill="currentColor"/>', 'st-check'),
  done: icon('<circle cx="8" cy="8" r="6.4" fill="currentColor"/><path d="M5.3 8.2l1.8 1.8 3.6-3.8" fill="none" stroke="var(--surface)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>', 'st-done'),
}
const bars = (n) => [0, 1, 2].map((i) => `<rect x="${2.5 + i * 4}" y="${10.5 - i * 3}" width="2.6" height="${3.5 + i * 3}" rx=".8" fill="currentColor" opacity="${i < n ? 1 : 0.28}"/>`).join('')
const PRIORITY_ICON = {
  blocker: icon('<rect x="2" y="2" width="12" height="12" rx="3.2" fill="currentColor"/><path d="M8 4.8v4.1" stroke="var(--surface)" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="11.2" r="1" fill="var(--surface)"/>', 'pr-blocker'),
  high: icon(bars(3), 'pr-high'),
  normal: icon(bars(2), 'pr-normal'),
  low: icon(bars(1), 'pr-low'),
}
const KIND_ICON = Object.fromEntries(['task', 'bug', 'feature'].map((k) => [k, `<span class="ki ki-${k}">${ICONS[k]}</span>`]))
const GEAR = icon('<path d="M8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.6v1.7M8 12.7v1.7M14.4 8h-1.7M3.3 8H1.6M12.5 3.5l-1.2 1.2M4.7 11.3l-1.2 1.2M12.5 12.5l-1.2-1.2M4.7 4.7 3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>')
const BOARD = icon('<rect x="2" y="2.5" width="3.4" height="11" rx="1.2" fill="currentColor"/><rect x="6.3" y="2.5" width="3.4" height="7.5" rx="1.2" fill="currentColor"/><rect x="10.6" y="2.5" width="3.4" height="9" rx="1.2" fill="currentColor"/>')
const LIST = icon('<rect x="2" y="3" width="12" height="2.2" rx="1.1" fill="currentColor"/><rect x="2" y="6.9" width="12" height="2.2" rx="1.1" fill="currentColor"/><rect x="2" y="10.8" width="12" height="2.2" rx="1.1" fill="currentColor"/>')
const PICTURE = icon('<rect x="2" y="3" width="12" height="10" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="6" cy="6.7" r="1.2" fill="currentColor"/><path d="M3 12l3.4-3.2 2.4 2 2.2-1.9L14 11.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>')
const BACK = icon('<path d="M6.2 4.2 2.8 7.4l3.4 3.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.2 7.4h6.3a3.6 3.6 0 0 1 0 7.2H8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>')
const CHEVRON = icon('<path d="M5.5 6.5L8 9l2.5-2.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>')
const PICK_ALL = icon('<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="3.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 8.1l2 2 3.8-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>')
const TK_FUNNEL = icon('<path d="M2.6 3.4h10.8L9.3 8.4v4.3l-2.6-1.3v-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>')
const RECEIPT = icon('<path d="M4 2.5h8v11l-1.6-1-1.6 1-1.6-1-1.6 1-1.6-1z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M6.3 6h3.4M6.3 8.6h3.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>')
// The columns you can add to with their +: To do adds, In progress adds and starts it right away.
const TK_ADD_TO = { new: 'Add a task', fixing: 'Start a new task' }

// onAgent: the face of whoever is on a task, for your conversation with it; onTerminal: its Terminal button.
function mountTasks(root, { headIn = root, onSkill, onQuestion, onCount, onAgent, onTerminal }) {
  headIn.insertAdjacentHTML('beforeend', pageHead({
    id: 'tasks',
    titleHTML: `<span class="ib-space"></span><div class="ib-heading"><div class="tk-tabs" role="tablist" aria-label="Tasks or pull requests">
      <button id="tasks-tab" role="tab" aria-controls="tasks-page" title="Work in progress">${ICONS.task}Tasks<b></b></button>
      <button id="pulls-tab" role="tab" aria-controls="pulls-page" data-pulls title="Done, waiting for your review">${PULL_ICON}Pull requests<b></b></button>
    </div><small class="ib-counts"></small></div>`,
    tools: `<div class="tk-actions">
      <button class="btn" data-ib-mine aria-pressed="true">Mine ✓</button>
      <button class="btn" data-ib-batch hidden></button>
      <div class="tk-search"></div><span class="tk-active"></span>
      <button class="btn" data-filter-btn title="Filter by kind or owner" aria-label="Filter" aria-haspopup="true" aria-expanded="false">${TK_FUNNEL}<span>Filter</span></button>
      <div class="seg tk-views" role="radiogroup" aria-label="View">
        <button role="radio" data-mode="board" title="Board (B)" aria-label="Board">${BOARD}<span>Board</span></button>
        <button role="radio" data-mode="list" title="List (L)" aria-label="List">${LIST}<span>List</span></button>
      </div>
      <button class="btn primary" data-new-task title="New task (N)" aria-label="New task">${ICONS.plus}<span>New task</span></button>
      </div>
      <button class="icon" data-pr="refresh" title="Refresh" aria-label="Refresh requests"></button>
      <button class="icon" data-board-menu aria-label="More" aria-haspopup="menu">${ICONS.more}</button>`,
  }))
  const head = headIn.lastElementChild
  // what floats over the page (the filters, the list's composer) hangs from the header too: it lives on the page's top
  const floats = document.createElement('div')
  floats.className = 'tk-floats'
  floats.innerHTML = '<div class="menu tk-fpop hidden" data-filter-pop role="menu" aria-label="Filter"></div><div class="tk-add-pop hidden"></div>'
  document.body.append(floats)
  root.innerHTML = `
    <div id="tasks-page" role="tabpanel" aria-labelledby="tasks-tab">
    <section class="tasks">
      <div class="tk-body">
        <div class="tk-board"></div>
        <div class="tk-list"></div>
        <div class="tk-empty"></div>
      </div>
      <div class="tk-add-home hidden">
        <div class="tk-add" data-kind="task">
          <textarea rows="1" spellcheck="true" data-add></textarea>
          <div class="thumbs tk-add-shots hidden"></div>
          <details class="tk-policy"><summary>Routing and budget</summary>
            <label>Prefer <select name="route"><option value="">Automatic</option><option value="economy">Lower effort</option><option value="balanced">Balanced</option><option value="quality">Higher effort</option></select></label>
            <small>Breaks ties between area matches. A named owner or triage agent takes priority.</small>
            <label>Tokens <input name="tokens" type="number" min="1" max="1000000000" placeholder="Unlimited"></label>
            <label>Agent minutes <input name="minutes" type="number" min="1" max="10080" placeholder="Unlimited"></label>
            <label>Agents including lead <input name="agents" type="number" min="1" max="100" placeholder="Unlimited"></label>
            <small>Pauses new assignments on this computer after usage is reported. Running turns can finish.</small>
          </details>
          <div class="tk-add-foot">
            <button class="btn sm has-menu tk-kind" data-kind-pick title="Kind (click to change)" aria-haspopup="menu"></button>
            <span class="tk-to"></span>
            <span class="grow"></span>
            <button class="icon attach" title="Add a screenshot or a file (or paste / drop one)">${PICTURE}</button>
            <button class="btn sm tk-add-go" disabled>Add</button>
          </div>
        </div>
      </div>
      <div class="bulk-bar tk-bulk" role="toolbar" aria-label="Picked tasks"></div>
    </section>
    <section class="rv" aria-label="Review"></section>
    </div>
    <section class="prs" id="pulls-page" role="tabpanel" aria-labelledby="pulls-tab"></section>
    <aside class="tp"></aside>`
  const $ = (s) => root.querySelector(s) ?? head.querySelector(s) ?? floats.querySelector(s)
  const tp = $('.tp')
  const add = $('[data-add]')
  let ink = null // mentions in color (mountInk), set up with the composer's other listeners below
  const addGo = $('.tk-add-go')
  let state = null
  let tickets = []
  let mode = 'work'
  let reviewing = null // the task open in the review (its key)
  let rvFor = null // the task the review's note box was last drawn for
  // what the open task changed, line by line (see readChanges)
  const DIFF_OPEN = 600 // lines shown unfolded to begin with
  let rvView = 'receipt' // the review's view of its task: its receipt, or 'diff' for what changed
  let rvDiff = null // { key, stamp, got: null (being read) | { error } | { files }, shut: the files folded away }
  let rvGoto = null // the file to bring into view once the diff is drawn
  let doneOpen = store.get('clique.tasks.done') === '1'
  let addKind = 'task'
  const filter = { q: '', kind: '', owner: '' }
  let selected = null // the open task's key
  const picked = new Set() // tasks picked to act on all at once (⌘-click, Shift-click, a lane's select-all)
  let anchor = null // the last one picked or let go: Shift-click picks from there
  let panelFor = null // the task the panel was built for
  let shots = null
  let sendingBack = false
  let editingBody = false
  let first = true
  let fresh = null // a task just added: it pops in
  let showAllDone = false
  let composeAt = null // the column the composer adds to while it's open ('new' or 'fixing'), or null
  let composeFrom = null // the button that opened it (the list's popover hangs from it)

  const agent = (n) => (n ? (state.agents.find((a) => a.name === n) ?? { name: n, seed: n.split('@')[0], on: false, status: 'off' }) : null)
  // Who is on a task right now: its owner, or the clone of it that took the task.
  const worker = (t) => (t.fixer ? (state.agents.find((a) => (a.name === t.fixer || a.cloneOf === t.fixer) && String(a.onTask ?? a.ticket) === t.key) ?? agent(t.fixer)) : null)
  const ticket = (key) => tickets.find((t) => t.key === key)
  const who = (n) => (n === 'you' ? 'You' : n === 'clique' ? PRODUCT_NAME : `@${esc(n)}`)
  // what went wrong goes to the window's note at the bottom (common.js notify), like everywhere else
  const call = async (...args) => {
    try {
      return await clique.call('task', ...args)
    } catch (e) {
      notify(errorLine(e), { warn: true })
      throw e
    }
  }

  const livePull = (t) => !t?.home && t?.repoRef?.number && !t.repoRef.closed
  const tabs = $('.tk-tabs')
  const views = $('.tk-views')
  const more = $('[data-board-menu]')
  let mine = true, history = false, reviewed = false
  let model
  const folded = new Set()
  const drafts = new Map()
  const unsent = new Map()
  const storageKey = (type) => 'clique.inbox.' + type + '.' + state.workspace?.id
  const buildModel = () => inboxModel(tickets, mine, drafts, hasQuestion)
  const pulls = mountPulls($('.prs'), {
    state: () => state, active: () => mode === 'pulls', onSync: () => { if (shown) draw() },
    more, refresh: $('[data-pr=refresh]'), details: (id) => open(String(id), { panel: true }),
    review: (t) => openReview(t.key),
  })
  function openPulls(t) {
    if (mode === 'pulls' && !t) return
    closeComposer()
    closeFilters()
    closePop()
    if (selected) close()
    picked.clear()
    mode = 'pulls'
    pulls.select(t)
    draw()
  }
  function showTasks() {
    if (selected) close()
    closePop()
    switchView('work')
  }
  $('#tasks-tab').addEventListener('click', showTasks)
  $('[data-pulls]').addEventListener('click', () => openReview())
  $('[data-ib-batch]').addEventListener('click', () => showBatch())
  $('[data-ib-mine]').addEventListener('click', () => {
    mine = !mine
    reviewed = false
    store.set(storageKey('mine'), String(mine))
    picked.clear()
    draw()
    onCount?.()
  })

  // Tab arrows move focus until Enter/Space commits. Radio arrows select immediately.
  function moveFocus(group, select) {
    group.addEventListener('keydown', (e) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return
      const buttons = [...group.children]
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: select ? 1 : 0, ArrowUp: select ? -1 : 0 }[e.key]
      if (!step) return
      e.preventDefault()
      e.stopPropagation()
      const next = buttons[(buttons.indexOf(e.target) + step + buttons.length) % buttons.length]
      next.focus()
      if (select) next.click()
    })
  }
  moveFocus(tabs, false)
  moveFocus(views, true)

  // ---- pop-up menus: status, priority, kind, owner, the ⋯s and the bulk bar's ----------------------------
  // The app's own menu (common.css .menu, like common.js popMenu's): rows with an icon, a label and a hint, the current
  // pick checked. Tasks places and closes its own so a menu can say what's picked, and its button can close it again.

  let pop = null
  let popFrom = null // the button it hangs from: a scroll that moves it closes the menu
  function closePop() {
    if (!pop) return
    const el = pop
    pop = null
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('scroll', scrolled, true)
    removeEventListener('blur', closePop)
    // it fades away like every menu, quicker than it came, and takes no more clicks or focus while it does
    el.classList.add('leaving')
    if (el.contains(document.activeElement)) document.activeElement.blur()
    el.inert = true
    if (reduceMotion()) el.remove()
    else el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.leave, easing: EASE.in, fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove())
  }
  const outside = (e) => pop && !pop.contains(e.target) && !e.target.closest('[data-board-menu], [data-menu], [data-kind-pick]') && closePop()
  const scrolled = (e) => pop && (e.target === document || e.target.contains?.(popFrom)) && closePop()
  // cls: 'wide' for long rows; form: a few settings rather than a menu (it stays open while a <select> is open)
  function openPop(anchor, html, { cls = '', form = false } = {}) {
    closePop()
    pop = document.createElement('div')
    pop.className = `menu tk-pop ${cls}`
    pop.setAttribute('role', form ? 'dialog' : 'menu')
    pop.innerHTML = html
    document.body.append(pop)
    const r = anchor.getBoundingClientRect()
    const w = pop.offsetWidth
    const h = pop.offsetHeight
    const up = r.bottom + 4 + h > innerHeight - 8 // no room under it: it opens upwards, growing from its button
    pop.classList.toggle('up', up)
    Object.assign(pop.style, { left: `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`, top: `${up ? Math.max(8, r.top - h - 4) : r.bottom + 4}px` })
    popFrom = anchor
    const el = pop
    setTimeout(() => {
      if (pop !== el) return
      document.addEventListener('pointerdown', outside, true)
      document.addEventListener('scroll', scrolled, true)
      if (!form) addEventListener('blur', closePop)
    })
    return pop
  }
  // items: [{ value, label, icon, hint, on, danger, attr }] or '-' for a rule. In a menu that has a current pick, every
  // row keeps room for the check, so the hints line up.
  function menu(anchor, items, onPick, { wide = false } = {}) {
    const picks = items.some((it) => it.on)
    const row = (it, i) => `<button role="${picks ? 'menuitemradio' : 'menuitem'}" class="${it.on ? 'on' : ''}${it.danger ? ' danger' : ''}" data-i="${i}"${picks ? ` aria-checked="${Boolean(it.on)}"` : ''} ${it.attr ?? ''}>${it.icon ?? '<i></i>'}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}${picks ? `<i class="check">${ICONS.check}</i>` : ''}</button>`
    const el = openPop(anchor, items.map((it, i) => (it === '-' ? '<hr>' : row(it, i))).join(''), { cls: wide ? 'wide' : '' })
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]')
      if (!b) return
      closePop()
      onPick(items[b.dataset.i].value)
    })
    el.querySelector('.on, button')?.focus({ preventScroll: true })
    el.addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (!step) return
      e.preventDefault()
      const list = [...el.querySelectorAll('button:not(:disabled)')]
      list[(list.indexOf(document.activeElement) + step + list.length) % list.length]?.focus()
    })
  }
  // a rule only between two groups that are both there
  const rules = (items) => items.filter((it, i, all) => it !== '-' || (i > 0 && i < all.length - 1 && all[i - 1] !== '-'))
  const NOBODY = '<i class="tk-nobody">?</i>'
  const ownerItems = (current) => rules([
    ...state.agents.filter((a) => !a.cloneOf && !a.system && (a.on || a.name === current)).map((a) => ({ value: a.name, label: a.home ? `${a.seed}@${a.home}` : a.name, hint: a.area, icon: avatarHTML(a, { size: 16, mood: 'still' }), on: a.name === current })),
    '-',
    { value: '', label: 'Nobody', icon: NOBODY, on: !current },
  ])
  const statusItems = (t) => STATUS.map((s) => ({ value: s.id, label: s.label, icon: STATUS_ICON[s.id], on: t.status === s.id, hint: s.id === 'fixing' && t.status !== 'fixing' ? 'starts it' : '' }))
  const priorityItems = (t) => PRIORITIES.map((p) => ({ value: p.id, label: p.label, icon: PRIORITY_ICON[p.id], on: t.severity === p.id }))
  const kindItems = (current) => KINDS.map((k) => ({ value: k.id, label: k.label, icon: KIND_ICON[k.id], on: current === k.id }))

  // A task's property, changed from a menu.
  function pick(t, prop, anchor) {
    if (prop === 'owner') return menu(anchor, ownerItems(t.owner), (v) => v !== (t.owner ?? '') && call('edit', t.key, { owner: v }).catch(() => {}), { wide: true })
    if (prop === 'priority') return menu(anchor, priorityItems(t), (v) => v !== t.severity && call('edit', t.key, { severity: v }).catch(() => {}))
    if (prop === 'kind') return menu(anchor, kindItems(t.kind), (v) => v !== t.kind && call('edit', t.key, { kind: v }).catch(() => {}))
    if (prop === 'status') return menu(anchor, statusItems(t), (v) => move(t, v))
  }

  async function move(t, status) {
    if (t.status === status) return
    if (status === 'fixing' && !t.owner) {
      notify(`Pick who does #${t.id} first`, { warn: true })
      return open(t.key, { panel: true }) // (the panel has its owner menu)
    }
    await call('move', t.key, status).catch(() => {})
    if (status === 'fixing') notify(`#${t.id} went to @${t.owner}, in a new conversation`)
  }

  // Triage and Auto-start, from the header's ⋯: two settings in the menu's box (a form, so no row lights up)
  function workflow(anchor) {
    const el = openPop(anchor, `
      <div class="tk-flow-pop" data-flow-pop aria-label="Workflow">
        <label class="tk-flow-row"><span><b>Triage</b><small>An agent that makes what you add clear (steps, priority, kind), gives it to the right agent and spots duplicates. Without one, tasks go to whoever's area they match.</small></span>
          <select data-triage><option value="">Nobody</option>${state.agents.filter((a) => !a.home && !a.cloneOf && !a.system).map((a) => `<option value="${esc(a.name)}" ${state.tasks.triage === a.name ? 'selected' : ''}>${esc(a.name)}${a.on ? '' : ' (off)'}</option>`).join('')}</select></label>
        <label class="tk-flow-row"><span><b>Auto-start</b><small>A task goes to its owner as soon as it has one, in a fresh conversation. Off: you start each one.</small></span>
          <input type="checkbox" class="switch sm" data-autofix ${state.tasks.autofix ? 'checked' : ''}></label>
      </div>`, { cls: 'wide tk-flow', form: true })
    el.addEventListener('change', (e) => {
      if ('triage' in e.target.dataset) clique.call('taskSettings', { triage: e.target.value || null })
      if ('autofix' in e.target.dataset) clique.call('taskSettings', { autofix: e.target.checked })
    })
  }

  // ---- adding a task -----------------------------------------------------------------------------
  // One composer: New task or a column's + opens it at the top of that column (in the list, as a popover under the
  // button). Kind, a title where @name assigns it, screenshots and files pasted, dropped or picked. Enter adds, Escape closes;
  // what you typed stays for next time. From In progress's +, the new task starts right away.

  const composer = $('.tk-add')
  const addPop = $('.tk-add-pop')
  const policyBox = composer.querySelector('.tk-policy')
  policyBox.addEventListener('toggle', () => {
    if (composeAt && composer.parentElement === addPop) placeAddPop(composeFrom)
  })
  const attach = mountAttach({
    zone: composer,
    field: add,
    tray: $('.tk-add-shots'),
    button: composer.querySelector('.attach'),
    onChange: () => syncAdd(),
    onError: (msg) => notify(msg, { warn: true }),
  })
  const drafted = () => Boolean(add.value.trim() || attach.get().length)
  function syncAdd() {
    // measured only when it's on screen (a closed composer would measure 0 and squash it); empty, it fits the
    // placeholder, which wraps in a slim column
    add.style.height = 'auto'
    if (add.offsetParent) add.style.height = `${Math.min(add.scrollHeight, 140)}px`
    add.style.overflowY = add.scrollHeight > 140 ? 'auto' : '' // a scrollbar only once it stops growing
    addGo.disabled = !drafted()
    const starting = composeAt === 'fixing'
    if (addGo.textContent !== (starting ? 'Start' : 'Add')) addGo.textContent = starting ? 'Start' : 'Add'
    add.placeholder = starting ? 'Start a task…  @name does it' : 'Add a task…  @name assigns it'
    ink?.paint()
    morph($('[data-kind-pick]'), `${KIND_ICON[addKind]}<span>${KIND_LABEL[addKind]}</span>${ICONS.chevron}`)
    composer.dataset.kind = addKind
    // who it'll go to, as you type @name
    const { owner } = state ? ownerIn(add.value, state.agents) : { owner: null }
    morph($('.tk-to'), owner ? `<span class="tk-to-chip" title="It goes to @${esc(owner)}">→ ${avatarHTML(agent(owner), { size: 18, mood: 'still' })}<span class="tk-to-name">${nameHTML(agent(owner))}</span></span>` : '')
  }

  /* global EASE, DUR */ // the app's motion lengths and curves (common.js)
  // The cards below the composer make room for it (or close the gap it leaves) by sliding, not jumping.
  const slideList = (list, dy) => dy && list?.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: DUR.move, easing: EASE.move })
  function openComposer(lane = 'new', from = $('[data-new-task]')) {
    closeFilters()
    const slot = mode === 'board' ? root.querySelector(`.tk-board [data-lane=${lane}] .lane-compose`) : addPop
    if (!slot) return
    if (composer.parentElement !== slot) {
      if (composeAt) closeComposer()
      const was = slot.offsetHeight
      slot.append(composer)
      if (slot !== addPop) slideList(slot.nextElementSibling, was - slot.offsetHeight)
      composer.animate([{ opacity: 0, transform: 'translateY(-6px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: DUR.move, easing: EASE.out })
      document.addEventListener('pointerdown', composeOutside, true)
    }
    if (slot === addPop) placeAddPop(from) // (again, if another + in the list opened it)
    composeAt = lane
    composeFrom = from
    syncAdd()
    add.focus({ preventScroll: true })
    add.setSelectionRange(add.value.length, add.value.length)
  }
  function closeComposer() {
    if (!composeAt) return
    const slot = composer.parentElement
    const was = slot.offsetHeight
    $('.tk-add-home').append(composer)
    addPop.classList.add('hidden')
    if (slot !== addPop) slideList(slot.nextElementSibling, was - slot.offsetHeight)
    composeAt = null
    composeFrom = null
    document.removeEventListener('pointerdown', composeOutside, true)
  }
  // New task or a +, clicked again: closes an empty composer, or goes back to the one you're writing.
  function toggleComposer(lane, from) {
    if (composeAt === lane && (mode === 'board' || composeFrom === from)) return drafted() ? add.focus() : closeComposer()
    openComposer(lane, from)
  }
  // The list's popover: under the button, its right edge on the button's (above it if there's no room below).
  function placeAddPop(from) {
    addPop.classList.remove('hidden')
    const r = from.getBoundingClientRect()
    const w = addPop.offsetWidth
    const h = addPop.offsetHeight
    addPop.style.left = `${Math.max(16, Math.min(r.right - w, innerWidth - w - 16))}px`
    addPop.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`
  }
  // A click somewhere else closes it, unless something's written in it (Escape always does).
  const composeOutside = (e) => {
    if (composer.contains(e.target) || e.target.closest?.('.tk-pop, .mentions, [data-new-task], [data-add-to]')) return
    if (!drafted()) closeComposer()
  }

  async function submit() {
    if (!state) return
    const { owner, text } = ownerIn(add.value, state.agents)
    const images = attach.get()
    if (!text && !images.length) return
    const start = composeAt === 'fixing'
    addGo.disabled = true
    try {
      const fields = [...policyBox.querySelectorAll('[name]')]
      const policy = Object.fromEntries(fields.filter((el) => el.value).map((el) => [el.name,el.value]))
      const out = (await clique.call('task', 'file', null, { text, images, kind: addKind, ...(owner && { owner }), ...(Object.keys(policy).length && { policy }) })).trim()
      for (const el of fields) el.value = ''
      policyBox.open = false
      const id = out.match(/#(\d+)/)?.[1] ?? null
      fresh = id
      add.value = ''
      attach.set([], false)
      // with a triage agent on it and no @name, the triage agent assigns it first: starting it too would send it twice
      if (start && id && /is triaging it/.test(out)) notify(`${out.charAt(0).toUpperCase() + out.slice(1)}. It starts once it has an owner`)
      else if (start && id) {
        // In progress's +: it goes to its owner (the @name, or whoever's area it is) now, in a new conversation
        const went = await clique.call('task', 'dispatch', id).then(() => true, (e) => (oops(`Couldn't start #${id}`, e), false))
        if (went) notify(`#${id} went to ${owner ? `@${owner}` : 'its owner'}, in a new conversation`)
      } else notify(out.charAt(0).toUpperCase() + out.slice(1))
    } catch (e) {
      oops("Couldn't add the task", e)
    }
    syncAdd()
  }
  add.addEventListener('input', syncAdd)
  // the @ list lines up with the composer, but never narrower than a readable row (a column can be slim)
  const mentionBox = {
    getBoundingClientRect: () => {
      const r = composer.getBoundingClientRect()
      const width = Math.max(r.width, 300)
      return { left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), width, top: r.top, bottom: r.bottom }
    },
  }
  mountMentions(add, { agents: () => state?.agents ?? [], box: mentionBox, place: 'below', heading: () => (composeAt === 'fixing' ? 'Who does it' : 'Assign to') })
  ink = mountInk(add, { agents: () => state?.agents ?? [], strict: () => false })
  add.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation() // the panel or a selection behind it stays
      closeComposer()
    }
  })
  addGo.addEventListener('click', submit)
  $('[data-kind-pick]').addEventListener('click', (e) => menu(e.currentTarget, kindItems(addKind), (v) => ((addKind = v), syncAdd(), add.focus())))
  $('[data-new-task]').addEventListener('click', (e) => toggleComposer('new', e.currentTarget))

  // ---- header: search, filters, board or list, the ⋯ menu ------------------------------------------

  // Search: the places' own (common.js mountSearch), narrowing the board or list to the tasks with the words.
  const search = mountSearch($('.tk-search'), {
    label: 'Search tasks',
    onOpen: () => closeFilters(),
    onSearch: (q) => {
      filter.q = q.trim().toLowerCase()
      draw()
      return Object.values(grouped()).flat().length
    },
  })

  // Filters: kind and owner, in the Filter button's popover. While some are on, one chip beside the button says
  // which ("Bugs · Iris") and its × clears them.
  const fpop = $('[data-filter-pop]')
  const fbtn = $('[data-filter-btn]')
  const filtersOpen = () => !fpop.classList.contains('hidden')
  function openFilters() {
    closePop()
    fpop.classList.remove('hidden')
    fbtn.classList.add('on')
    fbtn.setAttribute('aria-expanded', 'true')
    const r = fbtn.getBoundingClientRect()
    fpop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - fpop.offsetWidth - 8))}px`
    fpop.style.top = `${r.bottom + 6}px`
    document.addEventListener('pointerdown', filtersOutside, true)
    fpop.querySelector('button.on, button')?.focus({ preventScroll: true })
  }
  function closeFilters() {
    if (!filtersOpen()) return
    fpop.classList.add('hidden')
    fbtn.classList.remove('on')
    fbtn.setAttribute('aria-expanded', 'false')
    document.removeEventListener('pointerdown', filtersOutside, true)
  }
  const filtersOutside = (e) => !fpop.contains(e.target) && !e.target.closest('[data-filter-btn], [data-filter-open]') && closeFilters()
  // all: the search too (the empty board's "Clear filters"); the chip's × leaves the search be
  function clearFilters(all) {
    Object.assign(filter, { kind: '', owner: '' })
    if (all) {
      filter.q = ''
      search.close({ keep: true })
    }
    draw()
  }
  const onFilter = (e) => {
    if (e.target.closest('[data-filter-open]')) return filtersOpen() ? closeFilters() : openFilters()
    const f = e.target.closest('[data-filter]')
    if (!f) return
    const spec = f.dataset.filter
    const [k, v] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)] // owner::none is "owner", ":none"
    if (k === 'clear') return clearFilters(false)
    filter[k] = filter[k] === v ? '' : v
    draw()
  }
  fbtn.addEventListener('click', () => (filtersOpen() ? closeFilters() : openFilters()))
  fpop.addEventListener('click', onFilter)
  $('.tk-active').addEventListener('click', onFilter)
  fpop.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const list = [...fpop.querySelectorAll('button:not(:disabled)')]
    list[(list.indexOf(document.activeElement) + step + list.length) % list.length]?.focus()
  })

  views.addEventListener('click', (e) => {
    switchView(e.target.closest('[data-mode]')?.dataset.mode)
  })
  function switchView(m) {
    if (!m || m === mode) return
    if (m === 'review') return openReview()
    if (mode === 'review') reviewing = null
    // the composer follows you across (a column on the board, a popover in the list) if you'd written something
    const lane = composeAt
    const keep = lane && drafted()
    closeComposer()
    receipt = null
    mode = m
    picked.clear()
    first = true // no slide-in animation across the switch
    draw()
    if (keep) openComposer(lane)
  }
  more.addEventListener('click', () => {
    if (pop) return closePop()
    if (mode === 'pulls') return pulls.more(more, menu)
    boardMenu(more)
  })
  // the popovers hang from their buttons: a resized window closes the filters and moves the list's composer along
  // ...and so does a redraw (rows come and go above it) or scrolling the list
  const followPop = () => {
    if (!root.offsetParent || !composeAt || composer.parentElement !== addPop) return
    if (!composeFrom?.isConnected) composeFrom = root.querySelector(`[data-add-to="${CSS.escape(composeAt)}"]`) ?? $('[data-new-task]')
    placeAddPop(composeFrom)
  }
  addEventListener('resize', () => {
    closeFilters()
    followPop()
  })
  $('.tk-list').addEventListener('scroll', followPop, { passive: true })

  const matches = (t) =>
    (!filter.kind || t.kind === filter.kind) &&
    (!filter.owner || (filter.owner === ':none' ? !t.owner : (t.fixer ?? t.owner) === filter.owner || t.owner === filter.owner || t.contributors?.includes(filter.owner))) &&
    (!filter.q || `#${t.id} ${t.short ?? ''} ${t.title} ${t.body} ${t.owner ?? ''} ${t.repoRef?.branch ?? ''} ${t.repoRef?.url ?? ''} #${t.repoRef?.number ?? ''} ${t.contributors?.join(' ') ?? ''}`.toLowerCase().includes(filter.q))

  function drawFilters() {
    const open = tickets.filter((t) => t.status !== 'done')
    const count = (pred) => open.filter(pred).length
    // a menu row (common.css .menu): what, how many open, and a check on the one that's on (its room kept on every row)
    const item = (k, v, label, n, iconHTML) => `<button class="${filter[k] === v ? 'on' : ''}" data-filter="${k}:${esc(v)}" role="menuitemcheckbox" aria-checked="${filter[k] === v}">${iconHTML}<span>${label}</span><small>${n || ''}</small><i class="check">${ICONS.check}</i></button>`
    // owners in name order, so a push never shuffles the list under your pointer (and the one filtered stays)
    const owners = [...new Set([...open.flatMap((t) => [t.fixer ?? t.owner, ...(t.contributors ?? [])]), filter.owner !== ':none' && filter.owner].filter(Boolean))].sort()
    const unassigned = count((t) => !t.owner)
    const any = filter.kind || filter.owner
    morph(fpop,
      `<div class="menu-head">Kind</div>${KINDS.map((k) => item('kind', k.id, k.plural, count((t) => t.kind === k.id), KIND_ICON[k.id])).join('')}` +
      (owners.length || unassigned || filter.owner ? `<hr><div class="menu-head">Owner</div>${owners.map((n) => item('owner', n, nameHTML(agent(n)), count((t) => (t.fixer ?? t.owner) === n || t.contributors?.includes(n)), avatarHTML(agent(n), { size: 16, mood: 'still' }))).join('')}${unassigned || filter.owner === ':none' ? item('owner', ':none', 'Unassigned', unassigned, NOBODY) : ''}` : '') +
      `<hr><button data-filter="clear:pick" ${any ? '' : 'disabled'}>${ICONS.close}<span>Clear filters</span></button>`)
    const words = [filter.kind && KINDS.find((k) => k.id === filter.kind)?.plural, filter.owner && (filter.owner === ':none' ? 'Unassigned' : esc(filter.owner))].filter(Boolean)
    morph($('.tk-active'), words.length ? `<span class="tk-on-chip"><button class="tk-on-what" data-filter-open title="Change the filters">${words.join(' · ')}</button><button class="tk-on-x" data-filter="clear:pick" title="Clear filters">${ICONS.close}</button></span>` : '')
  }

  // ---- what each task looks like -------------------------------------------------------------------

  // What its agent is up to with it: on it, starting fresh, finishing something else first, waiting on you.
  function live(t) {
    const a = worker(t)
    if (!a || !a.on) return { cls: 'off', text: a?.status === 'away' ? 'unreachable' : 'off' }
    if (t.stalled && a.status !== 'working') return { cls: 'waiting', text: 'stalled, have a look' } // CLIque called you about it
    if (String(a.ticket) === t.key) {
      if (a.status === 'working') return { cls: 'working', text: a.activity || `on it · ${ago(a.since)}`, since: ago(a.since), shimmer: Boolean(a.activity) }
      if (a.status === 'waiting') return { cls: 'waiting', text: 'needs you' }
      if (a.status === 'starting') return { cls: 'starting', text: 'starting fresh…' }
      return { cls: 'idle', text: "idle, hasn't reported yet" }
    }
    if (a.status === 'starting' || a.freshPending) return { cls: 'starting', text: 'starting fresh…' }
    return { cls: 'queued', text: a.status === 'working' ? 'up next' : 'queued' }
  }
  // The same, in a word or two for a card or a row: a dot and how long while it works (the sentence is its tooltip,
  // and the panel's). Only "needs you" is in colour besides working's green.
  function stateHTML(t) {
    if (t.repoRef && !t.fixer) return '<span class="tk-state">Tracking branch</span>'
    const s = live(t)
    const word = { working: s.since, starting: 'starting…', waiting: s.text === 'needs you' ? 'needs you' : 'stalled', idle: 'idle' }[s.cls] ?? s.text
    const tip = s.cls === 'working' && s.shimmer ? `${s.text} · ${s.since}` : s.text
    return `<span class="tk-state ${s.cls}" title="${esc(tip)}">${s.cls === 'starting' ? '' : `<i class="dot ${s.cls === 'queued' ? 'idle' : s.cls}"></i>`}${esc(word)}</span>`
  }

  const face = (n, { size = 20, live: moving = false } = {}) => {
    const a = agent(n)
    return `<span class="tk-face" data-agent="${esc(n)}" title="@${esc(n)}">${avatarHTML(a, { size, mood: moving ? undefined : 'still' })}</span>`
  }
  const ownerHTML = (t, size = 20) => {
    const n = (t.status === 'fixing' && worker(t)?.name) || t.fixer || t.owner // a clone on it shows as itself: Theo ②
    if (!n) return `<button class="tk-assign" data-menu="owner" title="Who does it?"><i class="tk-nobody">?</i><span>Assign</span></button>`
    const others = (t.contributors ?? []).filter((name) => name !== (t.fixer ?? t.owner))
    const plus = others.length ? `<small title="${esc(others.map((x) => '@' + x).join(', '))}">+${others.length}</small>` : ''
    return `<span class="tk-owner">${face(n, { size, live: t.status === 'fixing' })}<span class="tk-owner-name">${nameHTML(agent(n))}</span>${plus}</span>`
  }
  // A task whose owner is switched off waits for it: no Start until it's back on.
  const ownerOff = (t) => Boolean(t.owner) && !agent(t.owner).on
  const offHTML = (t) => `<span class="tk-state" title="@${esc(t.owner)} is turned off: turn it on, or give this task to someone else"><i class="dot off"></i>off</span>`
  const startHTML = (t) => `<button class="btn sm tk-start" data-act="start" title="Hand it to @${esc(t.owner)} in a new conversation">Start</button>`
  const urgentHTML = '<span class="tag tk-urgent">Urgent</span>'
  const isUrgent = (t) => t.severity === 'blocker' && t.status !== 'done'

  // The bottom of a card: who, and on the right what's happening with it (or Start, when you point at it).
  function footHTML(t) {
    if (t.status === 'new') {
      const triage = state.tasks.triage
      if (!t.owner && triage && !t.triaged && t.by === 'you') return `<span class="tk-owner">${face(triage, { size: 22 })}<span class="tk-note">${esc(triage)} is triaging…</span></span>`
      if (!t.owner) return ownerHTML(t, 22)
      return `${ownerHTML(t, 22)}<span class="grow"></span>${ownerOff(t) ? offHTML(t) : startHTML(t)}`
    }
    if (t.status === 'fixing') return `${ownerHTML(t, 22)}<span class="grow"></span>${stateHTML(t)}`
    return `${ownerHTML(t, 22)}<span class="grow"></span><span class="tk-age">${esc(ago(t.updated))}</span>`
  }

  // A card: kind and number, Urgent when it is, the title, and its owner. A task to review has what came back and
  // the board's only coloured buttons instead. Cost, tokens and priority live in the panel.
  const sourceLabel = (t) => {
    const r = t.repoRef
    if (!r) return ''
    const name = r.number ? `${r.repo.split('/').at(-1)} #${r.number}` : r.branch
    const status = r.closed ? '' : r.conflict ? ' · Conflicts' : r.draft ? ' · Draft' : r.checks === 'failed' ? ' · Checks failed' : ''
    return `<span class="tk-source" title="${esc(r.url || r.branch)}">${PULL_ICON}${esc(name + status)}</span>`
  }
  function cardHTML(t) {
    // its first pictures, and how many more attachments there are (more pictures, and files that aren't pictures)
    const shots = t.images.filter(isPicture).slice(0, 3)
    const rest = t.images.length - shots.length
    const pics = t.images.length
      ? `<div class="tk-shots">${shots.map((p) => `<img src="${fileURL(p)}" alt="" draggable="false">`).join('')}${rest ? `<span title="${esc(t.images.filter((p) => !shots.includes(p)).map(attachedName).join(', '))}">${shots.length ? `+${rest}` : `${ICONS.doc}${rest}`}</span>` : ''}</div>`
      : ''
    const review = t.status === 'check'
    const summary = review && t.fix ? `<p class="tk-summary">${mentionSummary(t.fix, snippet(t.fix))}</p>` : ''
    const verdict = `<div class="tk-verdict"><button class="btn" data-act="sendBack" title="Tell @${esc(t.fixer ?? 'them')} what's ${t.kind === 'bug' ? 'still broken' : 'missing'}">Send back</button><button class="btn brand-btn" data-act="accept" title="It's done">Accept</button></div>`
    return `<article class="tc st-${t.status} kind-${t.kind}${isUrgent(t) ? ' urgent' : ''}${selected === t.key ? ' sel' : ''}${picked.has(t.key) ? ' picked' : ''}" data-name="${esc(t.key)}" draggable="true">
      <span class="pick tc-check" data-pick title="${picked.has(t.key) ? 'Let go' : 'Pick'} (${keys('⌘-click')})">${ICONS.check}</span>
      <div class="tc-top">${KIND_ICON[t.kind]}<span class="tk-id">#${t.id}</span>${t.home ? `<span class="tk-home" title="On ${esc(t.homeName)}">${esc(t.homeName)}</span>` : ''}${t.dupOf ? `<span class="tk-home">same as #${t.dupOf}</span>` : ''}${isUrgent(t) ? urgentHTML : ''}</div>
      <div class="tc-title">${mentionText(t.title)}</div>
      ${sourceLabel(t)}${pics}${summary}
      ${mergePending(t) ? '<span class="tk-state">Merging</span>' : review && livePull(t) ? '<button class="btn sm" data-act="pull">Review request</button>' : review ? verdict : `<div class="tc-foot">${footHTML(t)}</div>`}
    </article>`
  }

  // One row of the list: the same facts as a card, in columns.
  function rowHTML(t) {
    const right =
      t.status === 'new' && ownerOff(t) ? offHTML(t)
      : t.status === 'new' && t.owner ? startHTML(t)
      : mergePending(t) ? '<span class="tk-state">Merging</span>' : t.status === 'fixing' ? stateHTML(t)
      : livePull(t) ? '<button class="btn sm" data-act="pull">Review</button>'
      : t.status === 'check' ? `<button class="btn sm square" data-act="sendBack" title="Send back" aria-label="Send back">${BACK}</button><button class="btn sm brand-btn" data-act="accept">Accept</button>`
      : ''
    // while some are picked, each row leads with its check instead of its kind
    const lead = picked.size ? `<span class="pick tr-check" data-pick title="${picked.has(t.key) ? 'Let go' : 'Pick'}">${ICONS.check}</span>` : KIND_ICON[t.kind]
    return `<div class="tr st-${t.status}${selected === t.key ? ' sel' : ''}${picked.has(t.key) ? ' picked' : ''}" data-name="${esc(t.key)}" draggable="true">
      ${lead}
      <span class="tk-id">#${t.id}</span>
      <span class="tr-title">${sourceLabel(t)}<span class="tr-name" title="${esc(t.title)}">${mentionText(t.title)}</span>${isUrgent(t) ? urgentHTML : ''}${t.home ? `<span class="tk-home">${esc(t.homeName)}</span>` : ''}${t.images.length ? `<span class="tr-pics" title="${t.images.length} ${t.images.every(isPicture) ? 'screenshot' : 'attachment'}${t.images.length > 1 ? 's' : ''}">${t.images.some(isPicture) ? PICTURE : ICONS.doc}${t.images.length}</span>` : ''}</span>
      <span class="tr-right">${right}</span>
      ${ownerHTML(t)}
      <span class="tk-age" title="${esc(new Date(t.updated).toLocaleString())}">${esc(ago(t.updated))}</span>
    </div>`
  }

  // To do: most urgent first, then most reported, then newest (what you just added is in sight). In progress:
  // most urgent first. Review and Done: latest first.
  const order = {
    new: (x, y) => PRIORITY_RANK[x.severity] - PRIORITY_RANK[y.severity] || y.seen - x.seen || y.created - x.created,
    fixing: (x, y) => PRIORITY_RANK[x.severity] - PRIORITY_RANK[y.severity] || x.updated - y.updated,
    check: (x, y) => y.updated - x.updated,
    done: (x, y) => y.updated - x.updated,
  }
  const lanes = STATUS.slice(0, 2)
  const grouped = () => Object.fromEntries(lanes.map((s) => [s.id, model.work.filter((t) => t.status === s.id && matches(t)).sort(order[s.id])]))

  // The tasks a lane shows (Done stops at DONE_SHOWN until you ask for more).
  const shownIn = (status, list) => (status === 'done' && !showAllDone ? list.slice(0, DONE_SHOWN) : list)

  // A lane's select-all (when you point at the lane), and Done's fold.
  function laneAct(status, list) {
    // select all it shows, or let them all go again (a folded Done lane is just its title)
    const shown = shownIn(status, list)
    const all = shown.length && shown.every((t) => picked.has(t.key))
    const pickAll = shown.length && (status !== 'done' || doneOpen) ? `<button class="icon lane-pick ${all ? 'on' : ''}" data-act="pick-lane" title="${all ? 'Let these go' : `Select all ${shown.length}`}">${PICK_ALL}</button>` : ''
    if (status === 'done') return `${pickAll}<button class="icon tk-fold" data-act="fold-done" title="${doneOpen ? 'Fold Done away' : 'Show Done'}">${CHEVRON}</button>`
    return pickAll
  }
  const laneAdd = (status) => (TK_ADD_TO[status] ? `<button class="icon lane-add" data-add-to="${status}" title="${TK_ADD_TO[status]}">${ICONS.plus}</button>` : '')

  function drawBoard(by) {
    const board = $('.tk-board')
    if (!board.children.length) {
      // the composer opens in .lane-compose, which no redraw touches
      board.innerHTML = lanes.map((s) => `
        <section class="lane" data-lane="${s.id}">
          <header class="lane-head">${STATUS_ICON[s.id]}<b>${s.label}</b><span class="lane-count"></span><span class="grow"></span><span class="lane-act"></span>${laneAdd(s.id)}</header>
          <div class="lane-compose"></div>
          <div class="lane-list"></div>
        </section>`).join('')
      for (const lane of board.querySelectorAll('.lane')) dropZone(lane, lane.dataset.lane)
    }
    board.classList.toggle('done-folded', !doneOpen)
    for (const s of lanes) {
      const lane = board.querySelector(`[data-lane=${s.id}]`)
      let list = by[s.id]
      const hidden = s.id === 'done' && !showAllDone ? Math.max(0, list.length - DONE_SHOWN) : 0
      if (hidden) list = list.slice(0, DONE_SHOWN)
      const count = lane.querySelector('.lane-count')
      const total = String(by[s.id].length || '')
      if (count.textContent !== total) count.textContent = total
      morph(lane.querySelector('.lane-act'), laneAct(s.id, by[s.id]))
      morph(lane.querySelector('.lane-list'), [...list.map(cardHTML), hidden ? `<button class="lane-more" data-act="more">Show ${hidden} more</button>` : ''])
    }
  }

  function drawList(by) {
    morph($('.tk-list'), lanes.map((s) => {
      const list = by[s.id]
      const folded = s.id === 'done' && !doneOpen
      return `<section class="tl-group" data-lane="${s.id}">
        <header class="tl-head">${STATUS_ICON[s.id]}<b>${s.label}</b><span class="lane-count">${list.length || ''}</span><span class="grow"></span>${laneAct(s.id, list)}${laneAdd(s.id)}</header>
        ${folded ? '' : list.slice(0, s.id === 'done' && !showAllDone ? DONE_SHOWN : undefined).map(rowHTML).join('') || '<p class="tl-none">Nothing here</p>'}
      </section>`
    }).join(''))
    for (const g of $('.tk-list').querySelectorAll('.tl-group:not([data-dz])')) (g.dataset.dz = '1'), dropZone(g, g.dataset.lane)
  }

  // Board and List stay mounted with the same task keys. A hidden row measures
  // at (0, 0) and would overwrite its card's position on every chat update.
  const taskItems = () => mode === 'board' ? [...root.querySelectorAll('.tk-board .tc')]
    : mode === 'list' ? [...root.querySelectorAll('.tk-list .tr')] : []

  function draw() {
    drawHead()
    const by = grouped()
    // Slide between positions in the same view only, skipping folded lanes.
    const before = new Map()
    if (!first) for (const el of taskItems()) {
      const box = el.getBoundingClientRect()
      if (box.width) before.set(el.dataset.name, box)
    }
    root.classList.toggle('mode-list', mode === 'list')
    root.classList.toggle('mode-review', mode === 'review' || mode === 'work')
    root.classList.toggle('mode-pulls', mode === 'pulls')
    syncViewControls()
    if (mode === 'pulls') {
      root.classList.remove('picking')
      return pulls.draw()
    }
    if (mode === 'review' || mode === 'work') {
      root.classList.remove('picking')
      drawReview()
      followPop()
      return
    }
    for (const key of picked) if (!model.work.includes(ticket(key))) picked.delete(key) // deleted, or gone from the board
    root.classList.toggle('picking', picked.size > 0)
    drawFilters()
    drawBulk()
    const shown = Object.values(by).flat().length
    const none = !model.work.length
    // nothing yet: the board's columns stay (so nothing jumps when the first task lands), and the clique waits with mugs
    const cliqueNow = state.agents.filter((a) => !a.cloneOf)
    // (common.css .empty-state); some, but none that match: what's narrowing it, and a way back to all of them
    const narrowed = filter.kind || filter.owner
    morph($('.tk-empty'), none ? `<div class="empty-state">${cliqueNow.length ? mugsRoomHTML(cliqueNow.filter((a) => a.on).concat(cliqueNow.filter((a) => !a.on))) : ''}<h1 class="display">${cliqueNow.length ? 'We’re all here. What should we work on?' : 'Nothing to work on yet'}</h1><p class="lead">Add a task, or just ask in the chat: whoever’s free picks it up.</p><div class="acts"><button class="btn primary lg" data-add-to="new">${ICONS.plus}New task</button></div></div>`
      : !shown ? `<div class="empty-state small">${narrowed ? TK_FUNNEL : ICONS.search}<b>No tasks match</b><span>${narrowed && filter.q ? 'Nothing has those words with these filters on.' : narrowed ? 'Nothing open or done fits these filters.' : 'No task has those words.'}</span><div class="acts"><button class="btn" data-filter="clear:1">${narrowed ? 'Clear filters' : 'Clear the search'}</button></div></div>` : '')
    $('.tk-body').classList.toggle('empty', none || !shown)
    used = null
    if (mode === 'board') drawBoard(by)
    else drawList(by)
    const items = taskItems()
    if (!first) for (const el of items) {
      const now = el.getBoundingClientRect()
      if (!now.width) continue
      const was = before.get(el.dataset.name)
      if (!was) {
        if (fresh === null || el.dataset.name === fresh) el.animate([{ opacity: 0, transform: 'translateY(-8px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: DUR.move, easing: EASE.out })
        continue
      }
      const dx = was.left - now.left
      const dy = was.top - now.top
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: DUR.move, easing: EASE.move })
    }
    const added = fresh && items.find((el) => el.dataset.name === fresh)
    if (added) {
      added.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      fresh = null
    }
    followPop()
    first = false
  }

  // State pushes (including chat) do not change the active tab or keyboard focus.
  let displayedMode
  function syncViewControls() {
    if (displayedMode === mode) return
    displayedMode = mode
    const inPulls = mode === 'pulls' || mode === 'review'
    head.classList.toggle('in-pulls', mode === 'pulls')
    head.classList.toggle('ib-head', mode === 'work' || mode === 'review')
    $('[data-pulls]').setAttribute('aria-controls', mode === 'pulls' ? 'pulls-page' : 'tasks-page')
    $('#tasks-page').setAttribute('aria-labelledby', inPulls ? 'pulls-tab' : 'tasks-tab')
    more.title = inPulls ? 'More' : 'Workflow, and acting on many tasks at once'
    for (const tab of tabs.children) {
      const active = tab.hasAttribute('data-pulls') === inPulls
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
    }
    for (const view of views.children) {
      const active = view.dataset.mode === mode
      view.setAttribute('aria-checked', String(active))
      view.tabIndex = active ? 0 : -1
    }
  }

  function drawHead() {
    model = buildModel()
    const ready = model.ready.length, work = model.work.length
    morph($('#tasks-tab b'), String(work))
    morph($('#pulls-tab b'), String(ready))
    morph($('.ib-counts'), `${ready} ready to review · ${work} in progress`)
    morph($('.ib-space'), `CLIque <span>/ ${esc(state.workspace?.name || 'Workspace')}</span>`)
    $('[data-ib-mine]').setAttribute('aria-pressed', String(mine))
    morph($('[data-ib-mine]'), mine ? 'Mine ✓' : 'Mine')
    const batch = $('[data-ib-batch]')
    batch.hidden = !model.pending.length
    morph(batch, 'Feedback ' + model.pending.length)
  }

  // ---- picking several tasks, and the bar that acts on them all at once ----------------------------

  // The tasks on screen right now, in the order they're shown (lane by lane on the board).
  const onScreen = () => taskItems().map((el) => el.dataset.name)

  // ⌘-click picks a task or lets it go; Shift-click picks every task from the last one picked to this one.
  function pickTask(key, range = false) {
    const keys = onScreen()
    const [i, j] = [keys.indexOf(anchor), keys.indexOf(key)]
    if (range && i >= 0 && j >= 0) for (const k of keys.slice(Math.min(i, j), Math.max(i, j) + 1)) picked.add(k)
    else picked.has(key) ? picked.delete(key) : picked.add(key)
    anchor = key
    draw()
  }
  // A lane's select-all: picks what it shows, or lets them all go if they're all picked already.
  function pickAll(keys, toggle = true) {
    const all = toggle && keys.length && keys.every((k) => picked.has(k))
    for (const k of keys) all ? picked.delete(k) : picked.add(k)
    draw()
  }
  function unpick() {
    picked.clear()
    anchor = null
    closePop()
    draw()
  }

  // One call for all of them (see Hub.bulk), and one line in the chat. What's left picked after it: the ones you
  // may want to change some more (a new owner, a priority); the rest have moved on.
  async function bulk(op, keys, arg, { keep = false } = {}) {
    const out = (await call('bulk', null, { op, keys, arg }).catch(() => null))?.trim()
    if (out) notify(out.charAt(0).toUpperCase() + out.slice(1).replace(/\n/g, ' · '))
    if (!keep) unpick()
  }

  function drawBulk() {
    const list = [...picked].map(ticket).filter(Boolean)
    if (!list.length) return morph($('.tk-bulk'), '')
    const open = list.filter((t) => t.status !== 'done')
    const ready = list.filter((t) => t.status === 'new' && t.owner && !ownerOff(t))
    const moves = STATUS.filter((s) => s.id !== 'fixing' && list.some((t) => t.status !== s.id && (s.id !== 'check' || t.status !== 'done')))
    // the app's bulk bar (common.css .bulk-bar): how many, what to do with them all, × to let them go
    const opens = (op, label) => `<button class="btn has-menu" data-bulk="${op}" aria-haspopup="menu">${label}${ICONS.chevron}</button>`
    morph($('.tk-bulk'), `<span class="bulk-count"><b>${list.length}</b> selected</span>` +
      (ready.length ? `<button class="btn" data-bulk="start" title="Hand each to its owner, in a new conversation">${ICONS.fresh}Start ${ready.length}</button>` : '') +
      (open.length ? opens('owner', 'Assign') + opens('priority', 'Priority') : '') +
      (moves.length ? opens('move', 'Move to') : '') +
      (open.length ? `<button class="btn" data-bulk="close" title="Move ${open.length > 1 ? 'them' : 'it'} to Done">${ICONS.check}Close ${open.length}</button>` : '') +
      `<button class="btn danger" data-bulk="remove">Delete</button>` +
      `<button class="icon" data-bulk="unpick" title="Let them go (Esc)" aria-label="Let them go">${ICONS.close}</button>`)
  }

  $('.tk-bulk').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bulk]')
    if (!b) return
    const list = [...picked].map(ticket).filter(Boolean)
    const open = list.filter((t) => t.status !== 'done')
    const keys = (ts) => ts.map((t) => t.key)
    // what they all share, if they do (a menu marks it); undefined when they differ
    const same = (f) => (new Set(open.map(f)).size === 1 ? f(open[0]) : undefined)
    const op = b.dataset.bulk
    if (op === 'unpick') return unpick()
    if (op === 'start') return bulk('start', keys(list.filter((t) => t.status === 'new' && t.owner && !ownerOff(t))))
    if (op === 'close') return bulk('close', keys(open))
    if (op === 'remove') return confirm(`Delete ${list.length > 1 ? `these ${list.length} tasks` : `#${list[0].id}`}? ${list.length > 1 ? "They're" : "It's"} gone for good.`) && bulk('remove', keys(list))
    if (op === 'owner') return menu(b, ownerItems(same((t) => t.owner ?? '') ?? ':mixed'), (v) => bulk('owner', keys(open), v, { keep: true }), { wide: true })
    if (op === 'priority') return menu(b, priorityItems({ severity: same((t) => t.severity) }), (v) => bulk('priority', keys(open), v, { keep: true }))
    if (op === 'move') {
      const items = STATUS.filter((s) => s.id !== 'fixing' && list.some((t) => t.status !== s.id && (s.id !== 'check' || t.status !== 'done')))
      return menu(b, items.map((s) => ({ value: s.id, label: s.label, icon: STATUS_ICON[s.id] })), (v) => bulk('move', keys(list), v))
    }
  })

  // The header's ⋯: the workflow (triage, auto-start), starting every task that's ready, picking everything shown,
  // or clearing the board in one go (work you finished somewhere else).
  function boardMenu(anchor) {
    const filtered = Boolean(filter.kind || filter.owner || filter.q)
    const open = model.work.filter((t) => !filtered || matches(t))
    const ready = model.work.filter((t) => t.status === 'new' && t.owner && !ownerOff(t) && matches(t))
    const done = tickets.filter((t) => t.status === 'done')
    const shown = onScreen()
    const flow = `Triage ${state.tasks.triage ? `@${state.tasks.triage}` : 'off'} · Auto-start ${state.tasks.autofix ? 'on' : 'off'}`
    menu(anchor, rules([
      { value: 'work', label: 'Show as inbox', icon: ICONS.task, on: mode === 'work' },
      { value: 'board', label: 'Show as board', icon: BOARD, on: mode === 'board' },
      { value: 'list', label: 'Show as list', icon: LIST, on: mode === 'list' },
      { value: 'repos', label: 'Repository browser', icon: PULL_ICON },
      { value: 'sync', label: 'Refresh pull requests' },
      '-',
      { value: 'flow', label: 'Workflow…', hint: flow, icon: GEAR, attr: 'data-flow' },
      '-',
      ...(ready.length > 1 ? [{ value: 'start', label: `Start the ${ready.length} ready`, hint: 'each in a new conversation', icon: ICONS.fresh }] : []),
      ...(shown.length ? [{ value: 'pick', label: 'Select all shown', hint: keys('⌘A'), icon: PICK_ALL }] : []),
      ...(open.length ? [{ value: 'close', label: filtered ? `Close the ${open.length} open shown` : `Close all ${open.length} open`, hint: 'to Done', icon: STATUS_ICON.done }] : []),
      '-',
      ...(done.length ? [{ value: 'clear', label: 'Clear Done', hint: 'deletes them', icon: ICONS.trash, danger: true }] : []),
    ]), (v) => {
      if (['board', 'list', 'work'].includes(v)) return switchView(v)
      if (v === 'repos') return openPulls()
      if (v === 'sync') return pulls.sync()
      if (v === 'flow') workflow(anchor)
      if (v === 'start') bulk('start', ready.map((t) => t.key), null, { keep: true })
      if (v === 'pick') pickAll(shown, false)
      if (v === 'close' && confirm(`Close ${open.length > 1 ? `all ${open.length} open tasks${filtered ? ' shown' : ''}` : `#${open[0].id}`}? ${open.length > 1 ? 'They move' : 'It moves'} to Done.`)) bulk('close', open.map((t) => t.key))
      // every task in Done goes, on every computer with some there (older ones beyond what the board shows too)
      if (v === 'clear' && confirm("Delete every task in Done? They're gone for good.")) bulk('clear', done.map((t) => t.key))
    }, { wide: true })
  }

  // ---- dragging between lanes (or list groups) -----------------------------------------------------

  root.addEventListener('dragstart', (e) => {
    const card = e.target.closest?.('.tc, .tr')
    if (!card) return
    e.dataTransfer.setData('text/clique-task', card.dataset.name)
    e.dataTransfer.effectAllowed = 'move'
    requestAnimationFrame(() => card.classList.add('dragging'))
    root.classList.add('dragging-task')
  })
  root.addEventListener('dragend', (e) => {
    e.target.closest?.('.tc, .tr')?.classList.remove('dragging')
    root.classList.remove('dragging-task')
    root.querySelectorAll('.over').forEach((l) => l.classList.remove('over'))
  })
  function dropZone(el, status) {
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/clique-task')) return
      e.preventDefault()
      el.classList.add('over')
    })
    el.addEventListener('dragleave', (e) => el.contains(e.relatedTarget) || el.classList.remove('over'))
    el.addEventListener('drop', (e) => {
      const key = e.dataTransfer.getData('text/clique-task')
      el.classList.remove('over')
      if (!key) return
      e.preventDefault()
      // one of several picked: they all go (to In progress, the ones that can start)
      if (picked.has(key) && picked.size > 1) return void bulk(status === 'fixing' ? 'start' : 'move', [...picked], status)
      const t = ticket(key)
      if (t) move(t, status)
    })
  }

  // ---- clicks on cards and rows ----------------------------------------------------------------------

  $('.tk-body').addEventListener('click', async (e) => {
    if (composer.contains(e.target)) return // the composer, open in a column, has its own
    const f = e.target.closest('[data-filter]')
    if (f) return clearFilters(true)
    const plus = e.target.closest('[data-add-to]')
    if (plus) return toggleComposer(plus.dataset.addTo, plus)
    const item = e.target.closest('.tc, .tr')
    const t = item && ticket(item.dataset.name)
    // ⌘/Ctrl-click or Shift-click picks it (its check does too, while some are picked); a plain click opens it
    if (t && (e.metaKey || e.ctrlKey || e.shiftKey || e.target.closest('[data-pick]'))) return pickTask(t.key, e.shiftKey)
    const m = e.target.closest('[data-menu]')
    if (m && t) return pick(t, m.dataset.menu, m)
    const act = e.target.closest('[data-act]')?.dataset.act
    if (act === 'more') return void ((showAllDone = true), draw())
    if (act === 'fold-done') return void ((doneOpen = !doneOpen), store.set('clique.tasks.done', doneOpen ? '1' : '0'), draw())
    if (act === 'pick-lane') {
      const lane = e.target.closest('[data-lane]').dataset.lane
      return pickAll(shownIn(lane, grouped()[lane]).map((x) => x.key))
    }
    if (act && t) {
      if (act === 'start') {
        bounce(item.querySelector('.av'), 'pop')
        return call('dispatch', t.key).then(() => notify(`#${t.id} went to @${t.owner}, in a new conversation`), () => {})
      }
      if (act === 'accept') {
        burst(e.target.closest('[data-act]'))
        return call('accept', t.key).catch(() => {})
      }
      if (act === 'sendBack') return open(t.key, { sendBack: true })
    }
    if (e.target.closest('.tk-face') && t?.status === 'fixing') return onAgent(worker(t)?.name ?? t.fixer)
    // a folded Done lane opens when you click it
    if (e.target.closest('.done-folded [data-lane=done]')) return void ((doneOpen = true), store.set('clique.tasks.done', '1'), draw())
    if (t) open(t.key)
  })

  // A little cheer when you accept one.
  function burst(el) {
    const r = el.getBoundingClientRect()
    const b = document.createElement('div')
    b.className = 'burst'
    b.style.left = `${r.left + r.width / 2}px`
    b.style.top = `${r.top + r.height / 2}px`
    const colors = ['#34c759', '#0a84ff', '#ffcc00', '#ff6fb5', '#5ac8fa', '#5e5ce6']
    b.innerHTML = Array.from({ length: 16 }, (_, i) => {
      const angle = (i / 16) * Math.PI * 2
      const d = 26 + Math.random() * 24
      return `<i style="--b:${colors[i % colors.length]};--x:${Math.cos(angle) * d}px;--y:${Math.sin(angle) * d}px;--r:${Math.random() * 360}deg"></i>`
    }).join('')
    document.body.append(b)
    setTimeout(() => b.remove(), 900)
  }

  // ---- Work and review inboxes ----------------------------------------------------------------
  const rv = $('.rv')
  // (the one that has waited longest for you first: the board's Review lane has the latest on top)
  const hasQuestion = (t) => t.status === 'fixing' && state.agents.find((a) => a.status === 'waiting' && String(a.onTask ?? a.ticket) === t.key)
  const waitingSince = (t) => hasQuestion(t)?.since ?? t.moves?.findLast((m) => m.to === 'check')?.at ?? t.updated
  const reports = () => [...model?.ready || []]
  const merges = mountMerge(rv, {
    workspace: () => state.workspace.id, current: () => ticket(reviewing),
    note: () => rv.querySelector('[data-rv-note]') || { value: unsent.get(inboxStamp(ticket(reviewing))) || '', focus: () => editFeedback(ticket(reviewing)) }, redraw: draw, refresh: () => pulls.sync(),
    advance,
    review() {
      rvView = 'receipt'
      openParts.more = true
      draw()
      rv.querySelector('#rv-more')?.scrollIntoView({ block: 'start' })
    },
  })
  let editing, pickingAgent, feedbackError, sending
  let lastOrder = []
  const sequence = () => mode === 'work' ? model.work : model.ready
  function advance(t) {
    reviewed = true
    const i = lastOrder.indexOf(t.key)
    const next = lastOrder.slice(i + 1).concat(lastOrder.slice(0, i)).map(ticket).filter((v) => v && v.key !== t.key && model.ready.includes(v))
    reviewing = (next.find((v) => t.origin?.id && v.home === t.home && v.origin?.id === t.origin.id) || next[0])?.key || null
    rvView = 'receipt'
  }
  function openWaiting() {
    const first = reports().sort((a, b) => waitingSince(a) - waitingSince(b))[0]
    if (first) openReview(first.key)
  }
  function timingOf(t) {
    const x = taskTiming(t, { agents: state.agents, presence: state.tasks.presence })
    const asker = hasQuestion(t)
    const prompt = asker && state.feed?.findLast((e) => e.kind === 'ask' && e.from === asker.name && !e.answer)
    const question = asker && { name: asker.name, text: prompt?.ask?.say || prompt?.ask?.title || prompt?.text || 'Open the conversation to answer.' }
    return { files: [], checks: [], agents: [], steps: [], ...x, question }
  }

  // Keep heavy patches and images for the selected task only. A response after switching tasks
  // or workspaces cannot replace the current receipt.
  let receipt = null
  let openParts = { report: false }
  const expanded = new Set()
  function reviewData(t) {
    const refs = t.reviewPulls ?? []
    const stamp = JSON.stringify([state.workspace?.id, t.key, t.updated, t.repoRef?.sha, refs])
    if (receipt?.stamp !== stamp) {
      const mine = receipt = { stamp, pulls: refs.map((p) => ({ ...p, loading: true })) }
      for (const pull of mine.pulls) {
        const { url } = pull
        clique.call('task', 'reviewPull', t.key, { url }).then((data) => {
          if (receipt !== mine) return
          const images = (data.pictures ?? []).map((image, index) => {
            const read = (thumbnail) => clique.call('task', 'reviewPicture', t.key, { url, index, id: image.id, thumbnail })
            return { ...fxEvidence(image, pull, read), cacheKey: JSON.stringify([stamp, url, image.id || image.src, index]) }
          })
          Object.assign(pull, data, { loading: false, images })
          rvDiff = null
          draw()
        }, (e) => {
          if (receipt !== mine) return
          Object.assign(pull, { loading: false, error: errorLine(e) })
          draw()
        })
      }
    }
    const x = timingOf(t)
    x.pulls = receipt.pulls
    const linked = x.pulls.filter((p) => p.files?.length)
    if (linked.length) {
      const files = linked.flatMap((p) => p.files.map((f) => linked.length === 1 ? f : { ...f, file: `PR #${p.number}/${f.file}` }))
      x.patch = { files, more: linked.reduce((n, p) => n + (p.more || 0), 0) }
      x.files = files.map((f) => ({ file: f.file, lines: [f.added, f.removed] }))
    } else if (x.pulls.some((p) => p.loading)) x.files = []
    return x
  }

  // The agent to draw for one of a task's rows: one on another computer by its full name, a clone as its original
  // with its number.
  // (a name from a task's time record is as its own computer wrote it; its owner and fixer are already as this page has them)
  function rowAgent(row, t) {
    const a = agent(!row.known && t.home && !String(row.base).includes('@') ? `${row.base}@${t.home}` : row.base)
    return row.clone ? { ...a, name: `${a.name}.${row.clone}`, cloneOf: a.name, clone: row.clone, avatar: { seed: a.avatar?.seed ?? a.seed ?? a.name, ...a.avatar } } : a
  }

  function openReview(key, { sendBack = false } = {}) {
    closeComposer()
    closeFilters()
    closePop()
    picked.clear()
    if (selected) (selected = panelFor = null), tp.classList.remove('open'), root.classList.remove('panel-open')
    const t = ticket(String(key))
    if (t && mine && !inboxMine(t)) {
      mine = false
      drawHead()
      onCount?.()
    }
    mode = t && ['new', 'fixing'].includes(t.status) ? 'work' : 'review'
    rvView = 'receipt'
    if (t) {
      if (drafts.has(inboxStamp(t))) {
        draw()
        return showBatch()
      }
      reviewing = t.key
      if (sendBack) editing = inboxStamp(t)
    }
    first = true
    draw()
    if (sendBack) focusFeedback()
    rv.querySelector('.ib-row[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }

  let used = null
  function skillsUsed(t) {
    const ws = state.workspace?.id
    if (!shown || !ws || t.home) return ''
    if (used?.key !== t.key || used.ws !== ws) {
      const request = used = { key: t.key, ws, html: '' }
      clique.call('skillPage', ws, 'usage', { task: t.id }).then((data) => {
        if (used !== request || !data?.skills?.length) return
        const chips = data.skills.map(({ name, source, agents, count }) => {
          const faces = Object.keys(agents).map((n) => avatarHTML(agent(n), { size: 18 })).join('')
          return `<button class="sp-chip" data-used="${esc(name)}" data-source="${esc(source ?? '')}">${faces}${esc(name)}${count > 1 ? ' ×' + count : ''}</button>`
        })
        request.html = `<div><small>Skills used</small><div class="sp-chips">${chips.join('')}</div></div>`
        if (shown && rvFor === t.key && mode === 'review') drawReview()
      }).catch(() => {}) // A missing local history never blocks review.
    }
    return used.html
  }

  function inboxEmpty() {
    const { pending, merging, work } = model
    const team = state.agents.filter((a) => !a.cloneOf)
    let body
    if (mode === 'work') body = `${mugsRoomHTML(team)}<h2>We’re all here. What should we work on?</h2><button class="btn primary" data-ib="new">New task</button>`
    else if (pending.length) body = `<h2>Send your feedback?</h2><button class="btn brand-btn" data-ib="batch">Review feedback ${pending.length}</button>`
    else if (reviewed || merging.length) body = `${team[0] ? avatarHTML(team[0], { size: 84 }) : ICONS.check}<h2>All reviewed</h2>
      ${merging.length ? merging.length + ' merging in the background' : ''}`
    else if (pulls.status().loading) return '<div class="ib-ghost shimmer"></div>'
    else body = `<h2>Nothing to review</h2>${work.length ? `<button data-ib="tasks">${rvPlural(work.length, 'task')} in progress →</button>` : 'Nothing in progress either. Start one with New task.'}`
    return `<div class="empty-state">${body}</div>`
  }

  function drawReview() {
    const work = mode === 'work'
    const items = sequence()
    if (reviewing && !work && !items.some((t) => t.key === reviewing) && lastOrder.includes(reviewing)) {
      const old = ticket(reviewing)
      if (old && (old.status !== 'check' || mergePending(old))) advance(old)
    }
    const t = items.find((t) => t.key === reviewing) ?? items[0]
    reviewing = t?.key ?? null
    lastOrder = items.map((v) => v.key)
    if (!rv.firstElementChild) rv.innerHTML = '<div class="ib-merging"></div><nav class="rv-list" aria-label="Inbox"></nav><div class="rv-main"><div class="rv-scroll" tabindex="-1"></div><footer class="rv-bar"></footer></div>'
    morph(rv.querySelector('.ib-merging'), merges.line(model.merging))
    morph(rv.querySelector('.rv-list'), inboxList(model, { work, agent, worker, key: reviewing, folded, history, sync: pulls.status() }))
    const scroll = rv.querySelector('.rv-scroll')
    const bar = rv.querySelector('.rv-bar')
    rv.classList.toggle('none', !t)
    if (!t) {
      rvFor = editing = null
      morph(bar, '')
      return morph(scroll, inboxEmpty())
    }
    if (rvFor !== t.key) {
      expanded.clear()
      openParts = {}
      rvGoto = null
      rvView = 'receipt'
      pickingAgent = feedbackError = null
    }
    const stamp = inboxStamp(t)
    if (editing !== stamp) editing = null
    const a = worker(t) || agent(inboxOwner(t))
    const top = inboxTop(t, a, items.indexOf(t), items.length)
    const x = work ? timingOf(t) : reviewData(t)
    if (work || !x.files.length) rvView = 'receipt'
    scroll.classList.toggle('diffing', rvView === 'diff')
    if (work) {
      morph(scroll, top + inboxWork(t, x, a))
      morph(bar, '')
    } else {
      const card = merges.card(t)
      const remote = t.home && t.repoRef?.number
      const composer = editing && !remote ? inboxComposer(t, pickingAgent, state.agents, feedbackError, sending) : ''
      if (rvView === 'diff') {
        readChanges(t, x.patch)
        morph(scroll, rvDiffHTML(t, x, rvDiff?.key === t.key ? rvDiff.got : null, { agentOf: rowAgent, shut: rvDiff?.shut }))
      } else if (t.merge?.reason === 'resolution') morph(scroll, top + card + composer)
      else morph(scroll, top + card + inboxReceipt(t, x, { agentOf: rowAgent, open: openParts, expanded, skills: skillsUsed(t), composer }))
      fxLoadTiles(scroll)
      const box = scroll.querySelector('[data-rv-note]')
      if (box && box.value !== (unsent.get(stamp) || '')) box.value = unsent.get(stamp) || ''
      const primary = remote ? `<a href="${esc(t.repoRef.url)}">Review request ↗</a>` : livePull(t) ? mergeButton(t.repoRef) : '<button class="btn brand-btn" data-rv="accept">Accept</button>'
      morph(bar, merges.strip(t) + `<button class="btn" data-ib="skip">Skip ${rvKey('J')}</button><span class="grow"></span>
        ${remote ? '' : `<button class="btn" data-ib="feedback">Leave feedback ${rvKey('F')}</button>`}${card ? '' : primary}`)
    }
    if (rvFor !== t.key) scroll.scrollTop = 0
    rvFor = t.key
    // a file picked from the receipt's list: its block, once its lines are here
    if (rvView === 'diff' && rvGoto && rvDiff?.key === t.key && rvDiff.got?.files) {
      const i = rvDiff.got.files.findIndex((f) => f.file === rvGoto)
      rvGoto = null
      if (i >= 0) scroll.querySelector(`[data-rv-df="${i}"]`)?.scrollIntoView({ block: 'start' })
    }
  }

  // ---- what a task changed, line by line (review.js rvDiffHTML; core/changes.js) --------------------------
  // The review's second view of a task. Its lines are asked for when it's opened, and again once the task has moved on
  // (an agent still at work on it changes them). A long diff starts with its later files folded.
  function readChanges(t, patch) {
    const stamp = `${t.key}:${t.updated}:${t.status}`
    if (rvDiff?.stamp === stamp) return
    const again = rvDiff?.key === t.key // the same task, further on: what's shown stays until the new lines are here
    rvDiff = { key: t.key, stamp, got: again ? rvDiff.got : null, shut: again ? rvDiff.shut : new Set() }
    const mine = rvDiff
    const read = patch ? Promise.resolve(patch) : clique.call('task', 'changes', t.key)
    read.then(
      ({ files, more = 0 }) => {
        if (rvDiff !== mine) return
        if (!again) {
          let lines = 0
          for (const f of files) {
            if (lines > DIFF_OPEN) mine.shut.add(f.file)
            lines += f.hunks.reduce((n, h) => n + h.lines.length, 0)
          }
        }
        if (rvGoto) mine.shut.delete(rvGoto)
        mine.got = { files, more }
        draw()
      },
      (e) => {
        if (rvDiff !== mine) return
        // a task on a linked computer whose CLIque is from before it kept what tasks change
        const old = t.home && /unknown task action/.test(String(e?.message))
        mine.got = { error: old ? `${t.homeName} runs an older ${PRODUCT_NAME}, which doesn't keep what a task changed. Update it there.` : errorLine(e) }
        draw()
      },
    )
  }
  function showDiff(file = null) {
    rvView = 'diff'
    rvGoto = file
    if (file) rvDiff?.shut.delete(file)
    draw()
    if (!file) rv.querySelector('.rv-scroll').scrollTop = 0
  }
  function showReceipt() {
    rvView = 'receipt'
    rvGoto = null
    draw()
    rv.querySelector('.rv-scroll').scrollTop = 0
  }

  async function acceptReview(t, btn) {
    const ws = state.workspace.id
    if (btn) burst(btn)
    try { await call('accept', t.key) } catch { return }
    if (ws !== state.workspace.id) return
    if (reviewing === t.key) advance(t)
    draw()
  }
  const sheet = document.createElement('dialog')
  sheet.className = 'ib-sheet'
  sheet.setAttribute('aria-labelledby', 'ib-sheet-title')
  document.body.append(sheet)
  function persist() {
    store.set(storageKey('feedback'), JSON.stringify([...drafts]))
    model = buildModel()
    onCount?.()
  }
  function focusFeedback() {
    const box = rv.querySelector('[data-rv-note]')
    box?.focus({ preventScroll: true })
    box?.closest('.ib-editor').scrollIntoView({ block: 'nearest' })
  }
  function editFeedback(t, pick = false) {
    if (t.home && t.repoRef?.number) return
    editing = inboxStamp(t)
    pickingAgent = pick
    feedbackError = null
    rvView = 'receipt'
    draw()
    focusFeedback()
  }

  async function deliver(ws, t, note, to) {
    const current = ticket(t.key)
    if (state.workspace.id !== ws || !current || current.status !== 'check' || mergePending(current)
        || inboxStamp(current) !== inboxStamp(t)) throw new Error('The review changed. Please check it again.')
    if (!note?.trim()) throw new Error('Write feedback first.')
    if (!livePull(t)) return clique.call('task', 'reviewFeedback', t.key, note)
    const r = t.repoRef
    const op = to ? 'send' : inboxPublic(t) ? 'publicFeedback' : 'sendBack'
    return clique.call('repository', ws, op, { key: r.repo + '#' + r.number, sha: r.sha, base: r.base, as: r.account, note, to })
  }
  async function sendFeedback(t, batch) {
    if (sending) return
    const stamp = inboxStamp(t)
    const note = unsent.get(stamp)?.trim()
    const ws = state.workspace.id
    if (!note) return focusFeedback()
    const to = pickingAgent && rv.querySelector('.ib-editor select')?.value
    if (pickingAgent && !to) return
    sending = true
    try {
      if (batch) {
        drafts.set(stamp, note)
        persist()
      } else await deliver(ws, t, note, to || undefined)
      if (state.workspace.id !== ws) return
      unsent.delete(stamp)
      if (reviewing === t.key) advance(t)
    } catch (err) {
      if (editing === stamp && state.workspace.id === ws) feedbackError = errorLine(err)
    } finally {
      sending = false
      draw()
    }
  }
  function showBatch(message = '') {
    const list = model.pending
    if (!list.length) return sheet.close()
    const ws = state.workspace.id
    sheet.innerHTML = inboxSheet(list, drafts)
    sheet.querySelector('[role=alert]').textContent = message
    sheet.oninput = (e) => {
      const t = list[e.target.dataset.edit]
      if (t) {
        drafts.set(inboxStamp(t), e.target.value)
        persist()
      }
    }
    sheet.onclick = async (e) => {
      if (sending) return
      if (e.target.hasAttribute('data-later')) return sheet.close()
      const t = list[e.target.dataset.return]
      if (t) {
        const stamp = inboxStamp(t)
        unsent.set(stamp, drafts.get(stamp))
        drafts.delete(stamp)
        persist()
        sheet.close()
        openReview(t.key, { sendBack: true })
        return
      }
      if (!e.target.hasAttribute('data-send')) return
      sending = true
      for (const el of sheet.querySelectorAll('button, textarea')) el.disabled = true
      let error = ''
      try {
        for (const item of list) {
          const key = inboxStamp(item)
          await deliver(ws, item, drafts.get(key))
          if (ws !== state.workspace.id) return
          drafts.delete(key)
          persist()
        }
        reviewed = true
      } catch (err) {
        error = errorLine(err)
      } finally {
        sending = false
        draw()
        if (sheet.open && ws === state.workspace.id) showBatch(error)
      }
    }
    sheet.oncancel = (e) => { if (sending) e.preventDefault() }
    if (!sheet.open) sheet.showModal()
  }
  function stepReview(by) {
    const items = sequence()
    if (!items.length) return
    const i = items.findIndex((t) => t.key === reviewing)
    reviewing = items[(i + by + items.length) % items.length].key
    const group = model.batches.find((g) => g.items.some((t) => t.key === reviewing))
    if (group) folded.delete(group.id)
    draw()
    rv.querySelector('.ib-row[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }
  function reviewKey(e) {
    if (fxViewer || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || selected || pop || filtersOpen()) return
    if (e.key === 'Escape') {
      if (rvView === 'diff') return showReceipt()
      editing = null
      draw()
      return rv.querySelector('.ib-row[aria-current=true]')?.focus()
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key.toLowerCase()
    if (k === 'n') return void (e.preventDefault(), openComposer('new'))
    if (k === 'j' || e.key === 'ArrowDown') return void (e.preventDefault(), stepReview(1))
    if (k === 'k' || e.key === 'ArrowUp') return void (e.preventDefault(), stepReview(-1))
    const t = ticket(reviewing)
    if (!t || mode !== 'review') return
    if (k === 'd' && reviewData(t).files.length) return void (e.preventDefault(), rvView === 'diff' ? showReceipt() : showDiff())
    if (k === 'f' || k === 's') return void (e.preventDefault(), editFeedback(t))
    if (k === 'a' && !e.repeat) {
      e.preventDefault()
      rv.querySelector('[data-mg=accept], [data-rv=accept]')?.click()
    }
  }

  rv.addEventListener('click', (e) => {
    const el = e.target.closest('button')
    if (!el) return
    const d = el.dataset
    if (d.group) {
      folded.has(d.group) ? folded.delete(d.group) : folded.add(d.group)
      return draw()
    }
    if (d.start) {
      folded.delete(d.start)
      return openReview(model.batches.find((g) => g.id === d.start).items[0].key)
    }
    if (d.archive) return open(d.archive, { panel: true })
    if (d.rvOpen) {
      const q = hasQuestion(ticket(d.rvOpen))
      if (q) return onQuestion(q.name)
      reviewing = d.rvOpen
      draw()
      return rv.querySelector('.rv-scroll').focus({ preventScroll: true })
    }
    const t = ticket(reviewing)
    switch (d.ib) {
      case 'history': history = !history; return draw()
      case 'new': return openComposer()
      case 'tasks': return showTasks()
      case 'reviews': return openReview()
      case 'batch': return showBatch()
      case 'retry': receipt = null; pulls.sync(); return draw()
      case 'prev': return stepReview(-1)
      case 'skip':
      case 'next': return stepReview(1)
      case 'feedback': return editFeedback(t)
      case 'picker': return editFeedback(t, true)
      case 'cancel': editing = pickingAgent = null; unsent.delete(inboxStamp(t)); return draw()
      case 'save':
      case 'send': return sendFeedback(t, d.ib === 'save')
      case 'enlarge': return rv.querySelector('.ib-proof .rv-tile')?.click()
      case 'start': return call('dispatch', t.key).catch(() => {})
      case 'message': return onAgent(inboxOwner(t))
      case 'terminal': return onTerminal(worker(t)?.name || inboxOwner(t))
      case 'stop': {
        const a = worker(t) || agent(inboxOwner(t))
        if (inboxActive(t, a)) stopNow(a.name)
        return
      }
    }
  })
  rv.addEventListener('click', (e) => {
    const skill = e.target.closest('[data-used]')
    if (skill) return onSkill?.(skill.dataset.used, skill.dataset.source)
    if (rvLink(e)) return // a link in what was asked or what came back: your browser (review.js)
    const t = reviewing ? ticket(reviewing) : null
    const toggle = e.target.closest('[data-rv-toggle]')
    if (toggle) {
      const id = toggle.dataset.rvToggle
      openParts[id] = !openParts[id]
      draw()
      return
    }
    const file = e.target.closest('[data-rv-file]')
    if (t && file) return showDiff(file.dataset.rvFile) // a file in the receipt's list: what changed, at that file
    const b = e.target.closest('[data-rv]')
    if (!t || !b) return
    const op = b.dataset.rv
    if (op === 'pull') return openPulls(t)
    if (op === 'diff') return showDiff()
    if (op === 'receipt') return showReceipt()
    if (op === 'details') return open(t.key, { panel: true })
    if (op === 'accept') return acceptReview(t, b)
    if (op === 'answer') return onQuestion(hasQuestion(t)?.name)
    if (op === 'reopen') return call('move', t.key, 'new').catch(() => {})
  })
  // a file's block folded or unfolded (toggle doesn't bubble: caught on its way down). Its lines are drawn only while
  // it's open, so a long diff costs what's looked at.
  rv.addEventListener('toggle', (e) => {
    if (e.target.matches?.('details[data-check]')) {
      const index = Number(e.target.dataset.check)
      if (e.target.open) expanded.add(index)
      else expanded.delete(index)
      return
    }
    const block = e.target.closest?.('[data-rv-df]')
    const f = block && rvDiff?.got?.files?.[Number(block.dataset.rvDf)]
    if (!f || block.open === !rvDiff.shut.has(f.file)) return
    if (block.open) rvDiff.shut.delete(f.file)
    else rvDiff.shut.add(f.file)
    draw()
  }, true)
  rv.addEventListener('input', (e) => {
    if (!e.target.matches('[data-rv-note]')) return
    unsent.set(editing, e.target.value)
    fit(e.target)
  })
  rv.addEventListener('keydown', (e) => {
    if (!e.target.matches('[data-rv-note]')) return
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) (e.preventDefault(), rv.querySelector('[data-ib=send]')?.click())
    if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), e.target.blur()) // out of the box; Esc again is the board
  })


  // ---- one task, open ----------------------------------------------------------------------------------

  // A task that came back (to review, or landed) opens in the review, with its receipts; any other in the panel.
  // panel: the panel all the same (the review's Details: its description, notes and history).
  function open(key, { sendBack = false, panel = false } = {}) {
    const t = ticket(String(key))
    if (!panel && t && t.status !== 'done' && (mode !== 'board' && mode !== 'list' || t.status === 'check')) return openReview(key, { sendBack })
    selected = key
    sendingBack = sendBack
    editingBody = false
    drawPanel()
    draw()
    if (sendBack) setTimeout(() => tp.querySelector('[data-sendback-note]')?.focus({ preventScroll: true }), 320)
  }

  function close() {
    selected = null
    panelFor = null
    sendingBack = false
    tp.classList.remove('open')
    root.classList.remove('panel-open')
    closePop()
    draw()
  }

  const prop = (name, value, menuName) =>
    `<div class="tp-prop"><span class="tp-key">${name}</span>${menuName ? `<button class="tp-val" data-menu="${menuName}">${value}${CHEVRON}</button>` : `<span class="tp-val plain">${value}</span>`}</div>`

  function propsHTML(t) {
    const owner = t.owner ? agent(t.owner) : null
    return prop('Status', `${STATUS_ICON[t.status]}<span>${STATUS_LABEL[t.status]}</span>`, 'status') +
      prop('Priority', `${PRIORITY_ICON[t.severity]}<span>${PRIORITY_LABEL[t.severity]}</span>`, 'priority') +
      prop('Kind', `${KIND_ICON[t.kind]}<span>${KIND_LABEL[t.kind]}</span>`, 'kind') +
      prop('Owner', owner ? `${avatarHTML(owner, { size: 20, mood: 'still' })}<span>${nameHTML(owner)}</span>` : '<i class="tk-nobody">?</i><span class="muted">Nobody</span>', 'owner') +
      prop('Added', `${who(t.by)} · ${esc(ago(t.created))}${ago(t.created) === 'just now' ? '' : ' ago'}${t.seen > 1 ? ` · <b>×${t.seen}</b>` : ''}${t.home ? ` · on ${esc(t.homeName)}` : ''}`) +
      (t.spent?.cost >= 0.005 || t.spent?.tokens ? prop('Spent', `<span title="${esc(SPEND_NOTE)}">${t.spent.cost >= 0.005 ? money(t.spent.cost) : `${tokenCount(t.spent.tokens)} tokens`}${t.spent.added || t.spent.removed ? ` · +${t.spent.added} −${t.spent.removed} lines` : ''}</span>`) : '')
  }

  // While it's being worked on: who, what they're doing right now, how full their conversation is.
  function liveHTML(t) {
    if (t.status !== 'fixing' || !t.fixer) return ''
    const a = worker(t)
    const s = live(t)
    return `<div class="tp-live well ${s.cls}" style="--c:${agentColor(a)}">
      <span class="tp-live-av" data-agent="${esc(a.name)}">${avatarHTML(a, { size: 38 })}</span>
      <div class="tp-live-what"><b>${nameHTML(a)}</b><span class="${s.shimmer ? 'shimmer' : ''}">${esc(s.text)}</span></div>
      ${contextRing(a)}
      <button class="btn" data-tp="terminal">Terminal</button>
    </div>`
  }

  function reviewHTML(t) {
    if (!t.fix) return ''
    const a = agent(t.fixer)
    const review = t.status === 'check' && !livePull(t)
    return `<div class="tp-review well ${review ? 'open' : ''}">
      <div class="tp-review-head">${a ? avatarHTML(a, { size: 24, mood: 'still' }) : ''}<b>${who(t.fixer)}</b><span>${t.kind === 'bug' ? 'fixed it' : 'did it'}</span>${review ? '<span class="count-badge needs tp-badge">to review</span>' : ''}</div>
      <div class="tp-review-text bubble">${md(t.fix)}</div>
      ${review ? `<div class="tp-review-acts"><button class="btn" data-tp="sendback" aria-pressed="${sendingBack}">Send back…</button><span class="grow"></span><button class="btn brand-btn" data-tp="accept">${ICONS.check}Accept</button></div>
        <div class="tp-sendback ${sendingBack ? 'open' : ''}"><textarea rows="2" data-sendback-note placeholder="What's ${t.kind === 'bug' ? 'still broken' : 'missing'}? It goes back to @${esc(t.fixer)}, in the same conversation."></textarea><button class="btn primary" data-tp="send-back">Send back</button></div>` : ''}
    </div>`
  }

  function logHTML(t) {
    return [...t.log].reverse().map((l) => {
      const a = l.by === 'you' || l.by === 'clique' ? null : agent(l.by)
      return `<li class="${l.kind === 'note' ? 'note' : ''}">
        <span class="lg-face">${a ? avatarHTML(a, { size: 22, mood: 'still' }) : `<i class="lg-you">${l.by === 'clique' ? '✦' : 'you'}</i>`}</span>
        <div class="lg-body"><span class="lg-who">${who(l.by)}</span> ${l.kind === 'note' ? 'noted' : esc(l.text)}<time title="${esc(new Date(l.ts).toLocaleString())}">${esc(ago(l.ts))}</time>${l.kind === 'note' ? `<div class="lg-note">${md(l.text)}</div>` : ''}</div>
      </li>`
    }).join('')
  }

  function footHTMLPanel(t) {
    const more = `<button class="icon" data-tp="more" title="More">${icon('<circle cx="3.5" cy="8" r="1.4" fill="currentColor"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><circle cx="12.5" cy="8" r="1.4" fill="currentColor"/>')}</button>`
    const main =
      t.status === 'new' ? `<button class="btn primary" data-tp="start" ${t.owner && !ownerOff(t) ? '' : 'disabled'} title="A new conversation with just this task in it">${ICONS.fresh}${ownerOff(t) ? `Turn @${esc(t.owner)} on to start` : t.owner ? `Start with @${esc(t.owner)}` : 'Pick an owner to start'}</button>`
      : t.status === 'fixing' && t.repoRef && !t.repoRef.number && !t.fixer ? `<button class="btn primary" data-tp="start" ${t.owner && !ownerOff(t) ? '' : 'disabled'}>${t.owner ? 'Start with @' + esc(t.owner) : 'Pick an owner to start'}</button>`
      : t.status === 'fixing' ? `<button class="btn" data-tp="mark-done" title="Move it to Review yourself">Mark done</button>`
      : t.status === 'done' ? '<button class="btn" data-tp="reopen">Reopen</button>'
      : ''
    return `${more}<span class="grow"></span>${main}`
  }

  function drawPanel() {
    const t = selected && ticket(selected)
    if (!t) {
      if (selected) close()
      return
    }
    root.classList.add('panel-open')
    // Built once per task (the screenshot picker and what you're typing live in it), then patched.
    if (panelFor !== t.key) {
      panelFor = t.key
      tp.innerHTML = `
        <button class="icon sheet-x" data-tp="close" title="Close (Esc)" aria-label="Close">${ICONS.close}</button>
        <header class="tp-head"></header>
        <div class="tp-body">
          <textarea class="tp-title" rows="1" data-field="title" spellcheck="false"></textarea>
          <input class="field tp-short" data-field="short" aria-label="Short review title" maxlength="60" placeholder="Short review title (optional)">
          <div class="tp-props"></div>
          <div class="tp-live-slot"></div>
          <section class="tp-sec tp-team"></section>
          <div class="tp-review-slot"></div>
          <section class="tp-sec"><h5 class="section-label">Description <button class="link" data-tp="edit-body">Edit</button></h5>
            <div class="tp-desc" data-tp="edit-body"></div>
            <textarea class="tp-details hidden" data-field="body" rows="5" placeholder="What's wanted, how to tell it's done${t.kind === 'bug' ? ', steps to reproduce' : ''}…"></textarea></section>
          <section class="tp-sec tp-orig-slot"></section>
          <section class="tp-sec"><h5 class="section-label">Attachments <button type="button" class="link" data-shot>+ Add</button></h5><div class="thumbs tp-shots"></div><p class="tp-none" data-no-shots>None. Paste or drop screenshots or files here.</p></section>
          <section class="tp-sec"><h5 class="section-label">Activity</h5>
            <div class="tp-note"><textarea rows="1" data-note placeholder="Leave a note for whoever does it…"></textarea><button class="btn" data-tp="note">Add</button></div>
            <ol class="tp-log"></ol></section>
        </div>
        <footer class="tp-foot sheet-foot"></footer>`
      shots = mountAttach({
        zone: tp.querySelector('.tp-body'),
        field: tp.querySelector('.tp-details'),
        tray: tp.querySelector('.tp-shots'),
        button: tp.querySelector('[data-shot]'),
        onChange: (images) => call('edit', t.key, { images }).catch(() => {}),
        onError: (msg) => notify(msg, { warn: true }),
      })
      shots.set(t.images, false)
      tp.dataset.images = JSON.stringify(t.images)
      for (const f of tp.querySelectorAll('[data-field]')) f.value = t[f.dataset.field] ?? ''
      requestAnimationFrame(() => {
        tp.classList.add('open')
        fit(tp.querySelector('.tp-title'))
        tp.querySelector('.tp-body').scrollTop = 0
      })
    }
    morph(tp.querySelector('.tp-head'), `${KIND_ICON[t.kind]}<span class="tk-id">#${t.id}</span><span class="tp-status st-${t.status}">${STATUS_ICON[t.status]}${STATUS_LABEL[t.status]}</span>${t.dupOf ? `<span class="tp-status">same as #${t.dupOf}</span>` : ''}`)
    morph(tp.querySelector('.tp-props'), propsHTML(t))
    const p = t.policy
    const limits = p && [p.route, p.tokens && `${(t.spent?.tokens ?? 0).toLocaleString()} of ${p.tokens.toLocaleString()} tokens`,
      p.minutes && `${Math.floor((t.time?.spans ?? []).reduce((n,x) => x.k === 'work' ? n+x.ms : n,0)/60000)} of ${p.minutes} agent minutes`,
      p.agents && `Up to ${p.agents} agents`].filter(Boolean).join(' · ')
    morph(tp.querySelector('.tp-live-slot'), liveHTML(t) + (limits ? `<div class="tk-policy"><b>${t.budgetHold ? 'Assignments paused' : 'Routing and budget'}</b><p>${esc(limits)}</p>
      ${!t.home && t.status !== 'done' && (p.tokens || p.minutes || p.agents) ? `${t.budgetHold ? '<button data-tp="extend" class="btn">Extend budget</button>' : ''} <button data-tp="unlimit" class="btn">Remove limits</button>` : ''}</div>` : ''))
    const team = [...new Set([t.fixer, t.owner, ...(t.contributors ?? []), ...state.agents.filter((a) => String(a.onTask) === t.key).map((a) => a.cloneOf ?? a.name)].filter(Boolean))]
    const helpers = state.agents.filter((a) => a.on && !a.home && !a.cloneOf && !a.system && a.name !== (t.fixer ?? t.owner))
    const canHelp = !t.home && t.status !== 'done' && (t.owner || t.fixer) && helpers.length
    morph(tp.querySelector('.tp-team'), `
      ${t.repoRef ? `<button class="btn tp-source" data-tp="pull">${sourceLabel(t)}</button>` : ''}
      ${team.length || canHelp ? `<h5 class="section-label">Working together</h5><div class="tp-people">${team.map((n) => `<button class="btn sm" data-person="${esc(n)}">${face(n)}${nameHTML(agent(n))}</button>`).join('')}</div>` : ''}
      ${canHelp ? `<div class="tp-note"><select aria-label="Choose a helper" data-helper>${helpers.map((a) => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join('')}</select><textarea rows="1" data-part placeholder="Ask for a specific part…"></textarea><button class="btn" data-tp="help">Ask to help</button></div>` : ''}`)
    const reviewSlot = tp.querySelector('.tp-review-slot')
    const typing = reviewSlot.querySelector('[data-sendback-note]')?.value ?? ''
    morph(reviewSlot, reviewHTML(t))
    const box = reviewSlot.querySelector('[data-sendback-note]')
    if (box && typing) box.value = typing
    morph(tp.querySelector('.tp-desc'), t.body ? md(t.body) : '<p class="tp-none">No description. Click to add one.</p>')
    tp.querySelector('.tp-desc').classList.toggle('hidden', editingBody)
    tp.querySelector('.tp-details').classList.toggle('hidden', !editingBody)
    const reworded = t.report && t.report !== t.body && t.report !== t.title
    morph(tp.querySelector('.tp-orig-slot'), reworded ? `<h5 class="section-label">As you wrote it</h5><blockquote class="tp-orig">${esc(t.report)}</blockquote>` : '')
    tp.querySelector('.tp-orig-slot').classList.toggle('hidden', !reworded)
    tp.querySelector('[data-no-shots]').classList.toggle('hidden', t.images.length > 0)
    morph(tp.querySelector('.tp-log'), logHTML(t))
    morph(tp.querySelector('.tp-foot'), footHTMLPanel(t))
    // Someone else changed it (a triage agent): show it, unless you're typing there.
    for (const f of tp.querySelectorAll('[data-field]')) if (document.activeElement !== f && f.value !== (t[f.dataset.field] ?? '')) (f.value = t[f.dataset.field] ?? ''), fit(f)
    if (tp.dataset.images !== JSON.stringify(t.images)) (shots.set(t.images, false), (tp.dataset.images = JSON.stringify(t.images)))
  }

  const fit = (el, min = 0) => {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(min, el.scrollHeight)}px`
  }

  tp.addEventListener('input', (e) => {
    if (e.target.matches('.tp-title, .tp-short')) fit(e.target)
    if (e.target.matches('.tp-details')) fit(e.target, 110)
    if (e.target.matches('[data-note], [data-sendback-note]')) fit(e.target)
  })
  // Title and description save when you leave them (Enter in the title too).
  tp.addEventListener('focusout', (e) => {
    const f = e.target.dataset?.field
    const t = ticket(panelFor)
    if (!f || !t) return
    if (f === 'body') {
      editingBody = false
      setTimeout(drawPanel)
    }
    if (e.target.value.trim() === (t[f] ?? '')) return
    if (f === 'title' && !e.target.value.trim()) return void (e.target.value = t.title)
    call('edit', t.key, { [f]: e.target.value }).catch(() => {})
  })
  tp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && e.target.matches('.tp-title, .tp-short')) (e.preventDefault(), e.target.blur())
    if (e.key === 'Enter' && !e.shiftKey && e.target.matches('[data-note]')) (e.preventDefault(), tp.querySelector('[data-tp=note]').click())
    if (e.key === 'Enter' && !e.shiftKey && e.target.matches('[data-sendback-note]')) (e.preventDefault(), tp.querySelector('[data-tp=send-back]').click())
    if (e.key === 'Escape' && e.target.matches('.tp-details')) e.target.blur()
  })
  tp.addEventListener('click', async (e) => {
    const t = ticket(panelFor)
    if (!t) return
    const m = e.target.closest('[data-menu]')
    if (m) return pick(t, m.dataset.menu, m)
    const person = e.target.closest('[data-person]')
    if (person) return onAgent(person.dataset.person)
    if (e.target.closest('.tp-live-av')) return onAgent(worker(t)?.name ?? t.fixer)
    if (openLink(e)) return // a link in the description, a note or the review: your browser, not the editor
    const op = e.target.closest('[data-tp]')?.dataset.tp
    if (!op) return
    if (op === 'close') return close()
    if (op === 'extend' || op === 'unlimit') return call('extendBudget',t.key,op === 'unlimit' ? 'remove' : 'extend').catch(() => {})
    if (op === 'pull') {
      if (t.home || t.repoRef.closed) return t.repoRef.url && clique.call('openUrl', t.repoRef.url)
      return openPulls(t)
    }
    if (op === 'help') {
      const box = tp.querySelector('[data-part]')
      if (!box.value.trim()) return box.focus()
      const to = tp.querySelector('[data-helper]').value
      const button = e.target.closest('[data-tp]')
      button.disabled = true
      try {
        await call('assist', t.key, { to, note: box.value.trim() })
        box.value = ''
        notify(`Asked @${to} to help on #${t.id}`)
      } catch {} finally { button.disabled = false }
      return
    }
    if (op === 'edit-body') {
      editingBody = true
      drawPanel()
      const box = tp.querySelector('.tp-details')
      fit(box, 110)
      return box.focus()
    }
    if (op === 'note') {
      const box = tp.querySelector('[data-note]')
      if (!box.value.trim()) return box.focus()
      await call('note', t.key, box.value.trim()).catch(() => {})
      box.value = ''
      return fit(box)
    }
    if (op === 'start') return call('dispatch', t.key).then(() => notify(`#${t.id} went to @${t.owner}, in a new conversation`), () => {})
    if (op === 'terminal') return onTerminal(worker(t)?.name ?? t.fixer)
    if (op === 'mark-done') return call('move', t.key, 'check').catch(() => {})
    if (op === 'accept') {
      burst(e.target.closest('[data-tp]'))
      await call('accept', t.key).catch(() => {})
      return setTimeout(close, 450)
    }
    if (op === 'sendback') {
      sendingBack = !sendingBack
      drawPanel()
      if (sendingBack) setTimeout(() => tp.querySelector('[data-sendback-note]')?.focus({ preventScroll: true }), 150)
      return
    }
    if (op === 'send-back') {
      const box = tp.querySelector('[data-sendback-note]')
      await call('sendBack', t.key, box.value.trim()).catch(() => {})
      sendingBack = false
      notify(t.fixer ? `Sent #${t.id} back to @${t.fixer}` : `#${t.id} is open again`)
      return drawPanel()
    }
    if (op === 'reopen') return call('move', t.key, 'new').catch(() => {})
    if (op === 'more') {
      const dups = tickets.filter((x) => x.status !== 'done' && x.key !== t.key && x.home === t.home)
      return menu(e.target.closest('[data-tp]'), rules([
        ...(dups.length ? [{ value: 'dup', label: 'Same as another task…', icon: icon('<rect x="2" y="4.5" width="8" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 4.5V3.6A1.6 1.6 0 0 1 7.6 2H12.4A1.6 1.6 0 0 1 14 3.6v6.8A1.6 1.6 0 0 1 12.4 12H10" fill="none" stroke="currentColor" stroke-width="1.5"/>') }] : []),
        '-',
        { value: 'remove', label: 'Delete', icon: ICONS.trash, danger: true },
      ]), (v) => {
        if (v === 'remove' && confirm(`Delete #${t.id}? It's gone for good.`)) call('remove', t.key).then(close, () => {})
        if (v === 'dup') {
          setTimeout(() => menu(tp.querySelector('[data-tp=more]'), dups.map((x) => ({ value: x.id, label: `#${x.id} ${x.title}`, icon: KIND_ICON[x.kind] })), (id) => {
            if (confirm(`Close #${t.id} as the same as #${id}? It counts as another report there.`)) call('dup', t.key, id).then(close, () => {})
          }, { wide: true }))
        }
      })
    }
  })

  document.addEventListener('keydown', (e) => {
    if (!root.offsetParent || sheet.open) return
    if (e.key === 'Escape' && pop) return closePop()
    if (e.key === 'Escape' && filtersOpen()) return void (closeFilters(), fbtn.focus({ preventScroll: true }))
    if (e.key === 'Escape' && selected && !e.target.matches?.('.tp-details')) return close()
    if (selected) return
    if (fxViewer || e.defaultPrevented || e.isComposing) return
    if (!pop && !filtersOpen() && !e.metaKey && !e.ctrlKey && !e.altKey &&
        !document.activeElement?.matches('input, textarea, select, [contenteditable=true]')) {
      const k = e.key.toLowerCase()
      if (k === 'p' || k === 't') {
        e.preventDefault()
        const tab = k === 'p' ? $('[data-pulls]') : $('#tasks-tab')
        tab.click()
        tab.focus()
        return
      }
      const view = { b: 'board', l: 'list', r: 'review' }[k]
      if (view && mode !== 'pulls') {
        e.preventDefault()
        switchView(view)
        return
      }
    }
    if (mode === 'pulls') return pulls.key(e)
    if (e.key === 'Escape' && composeAt) return closeComposer()
    if (mode === 'review' || mode === 'work') return reviewKey(e)
    if (e.key === 'Escape' && picked.size) return unpick()
    // ⌘A outside a text field: pick every task shown
    if (e.key === 'a' && (e.metaKey || e.ctrlKey) && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) {
      e.preventDefault()
      return pickAll(onScreen(), false)
    }
    // "/" or "n": add a task (New task), like a search box
    if ((e.key === '/' || e.key === 'n') && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) {
      e.preventDefault()
      openComposer('new')
    }
  })

  syncAdd()
  // While another view is up, the board isn't redrawn on every push: it catches up just before it's shown again,
  // without the slide-ins it would have played out of sight.
  let shown = true
  let stale = false
  return {
    render(next) {
      if (state && state.workspace?.id !== next.workspace?.id) {
        selected = panelFor = reviewing = null
        tp.classList.remove('open')
        root.classList.remove('panel-open')
        picked.clear()
        receipt = null
        mode = 'work'
        lastOrder = []
        history = reviewed = false
        sheet.close()
        folded.clear()
        unsent.clear()
        rvDiff = rvFor = null
      }
      const changed = !state || state.workspace?.id !== next.workspace?.id
      state = next
      tickets = next.tasks?.tickets ?? []
      if (changed) {
        mine = store.get(storageKey('mine')) !== 'false'
        drafts.clear()
        try {
          for (const [k, text] of JSON.parse(store.get(storageKey('feedback')) || '[]')) drafts.set(k, text)
        } catch { drafts.clear() }
      }
      pulls.update(shown)
      if (!shown) drawHead()
      if (shown) {
        draw()
        if (selected) drawPanel()
        syncAdd()
        if (filter.q) search.setCount(Object.values(grouped()).flat().length) // a push can add or take away matches
      } else stale = true
    },
    setVisible(on) {
      if (!on && used) { used = null; stale = true }
      shown = on
      if (state) pulls.update(on)
      floats.classList.toggle('hidden', !on) // its popovers go with it (they're on the page's top layer)
      if (!on) (closeFilters(), closePop()) // and its menus close, so nothing open is left behind for Esc to find
      if (!on || !stale || !state) return
      stale = false
      first = true
      draw()
      if (selected) drawPanel()
      syncAdd()
    },
    openRequest: (key) => openPulls(ticket(String(key))),
    open: (key) => (state ? open(String(key)) : setTimeout(() => open(String(key)), 300)),
    openWaiting,
    focus: () => openComposer('new'),
    search: () => {
      if (mode === 'pulls') return pulls.search()
      if (mode === 'work' || mode === 'review') switchView('list')
      search.open()
    },
    close: () => selected && close(),
    // Needs You already counts blocking questions. Only add completed reports there.
    reviewCount: () => reports().length,
  }
}
