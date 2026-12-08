// The Memory place: what the workspace on screen keeps for every conversation its agents have there (core/memory.js).
// How its agents use it (Off, Use, Learn) in the header; what's kept below, each one changed in place (click it) or
// taken out (its ×); one more from the field; and whether each CLI keeps its own memory as well. Every change goes in
// at once, as anywhere else in the dashboard: there's nothing to save. The list itself isn't in the state pushes (only
// how many, and a number that changes with it), so it's asked for when the place opens and whenever that changes.
/* global pageHead, segmented, clique, esc, plural, morph, dayLabel, shownName, errorLine, ICONS */

function mountMemory(root, { headIn = root }) {
  const MODES = [['off', 'Off'], ['use', 'Use'], ['learn', 'Learn']]
  const SAYS = {
    off: "Its agents start without it. What's kept stays here for when it's on again.",
    use: 'Its agents get it in every conversation. Only you add to it: here, or Remember on any message in the chat.',
    learn: 'Its agents get it, and keep what they learn too. Each one they keep shows in the chat, with Forget.',
  }
  const ITEM_MAX = 300 // (core/memory.js ITEM_MAX, MAX)
  const MAX = 40

  headIn.insertAdjacentHTML('beforeend', pageHead({
    id: 'memory', glyph: ICONS.memory, title: 'Memory', sub: '',
    tools: `<div class="seg mem-mode" role="group" aria-label="How its agents use its memory">${MODES.map(([v, label]) => `<button type="button" data-mode="${v}">${label}</button>`).join('')}</div>`,
  }))
  const head = headIn.querySelector('.page-head[data-for=memory]')
  root.innerHTML = `<div class="mem-scroll"><div class="mem-wrap">
      <p class="mem-says"></p>
      <p class="mem-err" role="alert"></p>
      <div class="mem-add"><input class="field" data-mem-new placeholder="Something every conversation here should know" maxlength="${ITEM_MAX * 2}" spellcheck="true" autocomplete="off" aria-label="Something to remember"><button type="button" class="btn primary" data-mem-add>Add</button></div>
      <ul class="group-list mem-list" aria-label="What's kept"></ul>
      <div class="mem-empty empty-state small hidden">${ICONS.memory}<b>Nothing kept yet</b><span>Add something above, or hover a message in the chat and pick Remember. Every agent here gets what's kept, in each new conversation.</span></div>
      <label class="group-list mem-cli"><span class="mem-cli-words"><b>Each CLI's own memory too</b><small>Claude Code's auto memory (per folder, shared with your own sessions there) and Codex's memories (for all your projects). Off: its agents have this workspace's memory alone.</small></span><input type="checkbox" class="switch" data-mem-cli aria-label="Each CLI's own memory too"></label>
    </div></div>
    <div class="mem-away empty-state hidden"></div>`
  const $ = (s) => root.querySelector(s)

  let state = null
  let visible = false
  let ws = null // the workspace the list below is of
  let got = null // what the list was asked for at: ws and the summary's rev
  let mem = null // { mode, cli, items } as the hub last said
  let editing = null // { id, input }: one being changed in place (pushes don't redraw it away)

  const summary = () => state?.memory ?? null
  const away = () => Boolean(state?.workspace?.ownerName) || Boolean(summary()?.hosted)

  // The list, asked for when the place is open and the workspace or what's kept changed since it was last asked.
  function load() {
    const s = summary()
    const id = state?.workspace?.id
    if (!visible || !s || !id || away()) return
    const key = `${id}:${s.rev}:${s.mode}:${s.cli}`
    if (got === key) return
    got = key
    clique.call('memory', 'get', id).then((m) => {
      if (state?.workspace?.id !== id) return // another workspace since
      ws = id
      mem = m
      draw()
    }, (x) => say(errorLine(x)))
  }

  function say(text) {
    $('.mem-err').textContent = text ?? ''
  }

  function drawHead() {
    const s = summary()
    const n = mem?.items.length ?? s?.count ?? 0
    head.querySelector('.ph-sub').textContent = away() ? '' : n ? `${n} of ${MAX} kept` : 'Nothing kept yet'
    const seg = head.querySelector('.mem-mode')
    seg.classList.toggle('hidden', away())
    segmented(seg, (b) => b.dataset.mode === (mem?.mode ?? s?.mode ?? 'use'))
  }

  function draw() {
    drawHead()
    const owner = state?.workspace?.ownerName
    $('.mem-scroll').classList.toggle('hidden', away())
    $('.mem-away').classList.toggle('hidden', !away())
    if (away()) {
      morph($('.mem-away'), `${ICONS.memory}<h2>Kept on ${esc(owner ?? 'the computer it belongs to')}</h2><p class="lead">${esc(state?.workspace?.name ?? 'This workspace')} belongs to ${esc(owner ?? 'another computer')}, and so does its memory. Its agents there get it; yours here have their CLI's own memory, as your settings say.</p>`)
      return
    }
    if (!mem) return
    $('.mem-says').textContent = SAYS[mem.mode]
    $('[data-mem-cli]').checked = mem.cli
    $('.mem-add').classList.toggle('hidden', mem.items.length >= MAX)
    $('.mem-empty').classList.toggle('hidden', mem.items.length > 0)
    const list = $('.mem-list')
    list.classList.toggle('hidden', !mem.items.length)
    list.classList.toggle('off', mem.mode === 'off')
    if (editing) return // (the one being changed stays as it is; the rest catch up when it's done)
    const by = (x) => (x.by === 'you' ? 'You' : `@${esc(shownName(x.by))}`)
    morph(list, mem.items.map((x) => `<li class="mem-item" data-id="${esc(x.id)}">
        <button type="button" class="mem-text" data-mem-edit="${esc(x.id)}" title="Click to change it">${esc(x.text)}</button>
        <small>${by(x)}${x.at ? ` · ${esc(dayLabel(x.at))}` : ''}</small>
        <button type="button" class="icon mem-x" data-mem-forget="${esc(x.id)}" title="Take it out" aria-label="Take it out">${ICONS.close}</button>
      </li>`).join(''))
  }

  // A change, sent at once; the hub's answer is the list as it is now.
  async function change(patch) {
    say('')
    try {
      mem = await clique.call('memory', 'set', ws, patch)
      draw()
      return true
    } catch (x) {
      say(errorLine(x))
      draw()
      return false
    }
  }

  // Words as they'd be kept: one line, one fact, not kept already. -> them, or why they can't be
  function words(text, id) {
    const w = String(text ?? '').replace(/\s+/g, ' ').trim()
    if (w.length > ITEM_MAX) return { why: `A memory is one fact: keep it under ${ITEM_MAX} characters (that one is ${w.length})` }
    if (mem.items.some((x) => x.id !== id && x.text.toLowerCase() === w.toLowerCase())) return { why: "That's kept already" }
    return { w }
  }

  async function add() {
    const input = $('[data-mem-new]')
    const { w, why } = words(input.value)
    say(why)
    if (why || !w) return
    input.disabled = true
    if (await change({ add: [w] })) input.value = ''
    input.disabled = false
    input.focus()
  }

  // Changed in place: its words in a field. Enter or leaving it keeps them, Esc puts back what it said, emptied it's
  // taken out. Words that can't be kept stay in the field with the reason.
  function edit(id) {
    if (editing) return editing.input.focus()
    const item = mem?.items.find((x) => x.id === id)
    const text = root.querySelector(`[data-mem-edit="${CSS.escape(id)}"]`)
    if (!item || !text) return
    const input = document.createElement('input')
    Object.assign(input, { className: 'field mem-input', value: item.text, maxLength: ITEM_MAX * 2, spellcheck: true })
    input.setAttribute('aria-label', 'What it says')
    text.replaceWith(input)
    editing = { id, input }
    input.focus()
    const finish = async (keep) => {
      if (editing?.input !== input) return
      const { w, why } = keep ? words(input.value, id) : { w: item.text }
      say(why)
      if (why) return
      editing = null
      if (!w) await change({ remove: [id] })
      else if (w !== item.text) await change({ edit: { [id]: w } })
      else draw()
    }
    input.addEventListener('keydown', (k) => {
      if (k.key === 'Enter' && !k.isComposing) return void (k.preventDefault(), finish(true))
      if (k.key === 'Escape') return void (k.preventDefault(), k.stopPropagation(), say(''), finish(false))
    })
    input.addEventListener('blur', () => input.isConnected && finish(true))
  }

  head.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]')
    if (!b || !mem || b.dataset.mode === mem.mode) return
    segmented(head.querySelector('.mem-mode'), (x) => x === b) // (at once; the answer settles it)
    change({ mode: b.dataset.mode })
  })
  root.addEventListener('click', (e) => {
    if (!mem) return
    const gone = e.target.closest('[data-mem-forget]')
    if (gone) return void change({ remove: [gone.dataset.memForget] })
    const text = e.target.closest('[data-mem-edit]')
    if (text) return edit(text.dataset.memEdit)
    if (e.target.closest('[data-mem-add]')) add()
  })
  root.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && e.target.matches('[data-mem-new]') && (e.preventDefault(), add()))
  root.addEventListener('input', (e) => e.target.matches('[data-mem-new]') && say(''))
  root.addEventListener('change', (e) => e.target.matches('[data-mem-cli]') && mem && change({ cli: e.target.checked }))

  return {
    render(next) {
      state = next
      if (state?.workspace?.id !== ws) (mem = null), (editing = null), (ws = state?.workspace?.id ?? null), say(''), ($('[data-mem-new]').value = '')
      drawHead()
      if (visible) (load(), draw())
    },
    setVisible(on) {
      visible = on
      if (on && state) (load(), draw())
    },
  }
}
