/* global mentionWords, agentColor, avatarHTML, esc, ICONS, modelName, needsYou, notify, mdDone, activityWords */
// Rendering only. Neither the composer's picker nor the delivery rules use this matcher.
const personCues = new Set('is was has had will would can could says said asked answered fixed found wrote built reviewed checked thinks handed sent opened merged started finished took gave ran made picked'.split(' '))
const defaultMention = (name) => name.length === 1 || mentionWords.has(name.toLowerCase()) ? 'cue' : 'always'
const mentionMode = (a) => a.mention || defaultMention(a.seed || a.name)
const mentionEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function mentionMatcher(agents, others = []) {
  const names = new Map()
  const aliases = new Map()
  for (const a of agents) {
    if (a.cloneOf) continue
    names.set(a.name.toLowerCase(), a)
    if (a.seed && a.home) {
      const n = a.seed.toLowerCase()
      aliases.set(n, aliases.has(n) ? null : a)
    }
  }
  for (const [n, a] of aliases) if (a && !names.has(n)) names.set(n, a)
  for (const a of agents) if (a.cloneOf) {
    const base = names.get(a.cloneOf.toLowerCase())
    if (base) names.set(a.name.toLowerCase(), base)
  }
  for (const a of others) if (!names.has(a.name.toLowerCase())) names.set(a.name.toLowerCase(), a)
  const handles = [...names.keys()].sort((a, b) => b.length - a.length).map(mentionEscape)
  const pattern = handles.length && new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_.@/\\\\-])(@?)(${handles.join('|')})(?![\\p{L}\\p{M}\\p{N}_@/\\\\-]|\\.[\\p{L}\\p{N}_.])`, 'giu')

  function matches(text, before = '', after = '') {
    if (!pattern) return []
    const hits = []
    pattern.lastIndex = 0
    for (let m; (m = pattern.exec(text));) {
      const [, at, handle] = m
      const a = names.get(handle.toLowerCase())
      if (!a || (!at && (a.workspaceId || mentionMode(a) === 'at'))) continue
      const left = before + text.slice(0, m.index)
      const right = text.slice(pattern.lastIndex) + after
      if (/[\p{L}\p{M}\p{N}_@./\\-]$/u.test(left) || /^[\p{L}\p{M}\p{N}_@/\\-]/u.test(right)) continue
      if (/(?:https?:\/\/|www\.|[\\/])[^\s<>]*$/i.test(left) || /^[^\s<>]*[\\/]/.test(right)) continue
      if (!at && mentionMode(a) === 'cue') {
        if (handle !== handle[0].toUpperCase() + handle.slice(1).toLowerCase() || !/^\p{Lu}/u.test(handle)) continue
        if (handle.length === 1 && (/^(&|['’]s\b)/i.test(right) || /&$/.test(left))) continue
        const possessive = /^['’]s\b/i.test(right)
        const first = /(?:^|[.?!\n])[\s"'‘“([{>*•-]*(?:\d+[.)]\s*)?$/.test(left)
        if (first && !possessive && !personCues.has(right.match(/^[ \t]+([a-z]+)\b/i)?.[1].toLowerCase())) continue
      }
      hits.push({ at: m.index, end: pattern.lastIndex, agent: a })
    }
    return hits
  }
  return { names, matches, possible(text) { if (!pattern) return false; pattern.lastIndex = 0; return pattern.test(text) } }
}

// Check the hover tint too. The foreground is a shade of the same hue, adjusted
// once per palette colour, independent of the theme selected when text was cached.
const mentionColors = new Map()
function mentionInk(color) {
  if (mentionColors.has(color)) return mentionColors.get(color)
  const rgb = color.slice(1).match(/../g).map((part) => parseInt(part, 16))
  const mix = (bg, fg, p) => bg.map((n, i) => Math.round(n + (fg[i] - n) * p))
  const luma = (rgb) => rgb.reduce((sum, n, i) => {
    const v = n / 255
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  }, .05)
  function shade(base, target) {
    const tint = luma(mix([base, base, base], rgb, .22))
    for (let step = 0; step <= 20; step++) {
      const ink = mix(rgb, [target, target, target], step / 20)
      const ratio = luma(ink) / tint
      if (ratio >= 4.5 || ratio <= 1 / 4.5) return 'rgb(' + ink.join(' ') + ')'
    }
    return target ? '#fff' : '#000'
  }
  const style = `--c:${color};--mention-light:${shade(225, 0)};--mention-dark:${shade(54, 255)}`
  mentionColors.set(color, style)
  return style
}

function mentionButton(a) {
  const color = agentColor(a)
  return `<button type="button" class="mention" data-agent="${esc(a.name)}" aria-haspopup="dialog" aria-expanded="false" style="${mentionInk(/^#[\da-f]{6}$/i.test(color) ? color : '#888888')}">@${esc(a.seed || a.name)}</button>`
}

// Preserve the context on either side of inline emphasis, but never rewrite
// markup, quoted attributes, link labels, code, canvases or controls.
function mentionHTML(html, matcher, plain) {
  if (!matcher?.possible(html)) return html
  const template = document.createElement('template')
  template.innerHTML = html
  const blocks = /^(P|LI|TD|TH|H[1-6]|BLOCKQUOTE|DIV|UL|OL|BR)$/
  let nodes = [], line = '', changed = false
  function flush() {
    const excluded = plain ? [...line.matchAll(/```[\s\S]*?```|`[^`\n]*`|\[[^\]]*\]\([^)]+\)/g)] : []
    for (const [node, start] of nodes) {
      const text = node.data
      const hits = matcher.matches(text, line.slice(0, start), line.slice(start + text.length))
      if (!hits.length) continue
      let pos = 0, out = ''
      for (const hit of hits) {
        if (excluded.some((m) => start + hit.at >= m.index && start + hit.at < m.index + m[0].length)) continue
        out += esc(text.slice(pos, hit.at)) + mentionButton(hit.agent)
        pos = hit.end
      }
      if (!pos) continue
      changed = true
      const fragment = document.createElement('template')
      fragment.innerHTML = out + esc(text.slice(pos))
      node.replaceWith(fragment.content)
    }
    nodes = []
    line = ''
  }
  function visit(parent) {
    for (const child of [...parent.childNodes]) {
      if (child.nodeType === 3) {
        nodes.push([child, line.length])
        line += child.data
      } else if (child.nodeType === 1) {
        if (blocks.test(child.tagName)) flush()
        if (child.matches('pre, code, a, button, .mention, svg, .canvas, [contenteditable]')) line += ' object '
        else visit(child)
        if (blocks.test(child.tagName)) flush()
      }
    }
  }
  visit(template.content)
  flush()
  return changed ? template.innerHTML : html
}

function mountAgentMentions(navigate) {
  let state, stamp, current, hovered, showTimer, hideTimer, tick, frame
  const card = document.createElement('div')
  card.id = 'mention-profile'
  card.setAttribute('role', 'dialog')
  card.popover = 'manual'
  const chipOf = (target) => target?.closest?.('button.mention[data-agent]')
  const get = (chip) => state.agents.find((a) => a.name === chip.dataset.agent) ??
    state.mentionAgents?.find((a) => a.name === chip.dataset.agent)
  const agoText = (ts) => {
    const min = Math.max(0, Math.floor((Date.now() - ts) / 60000))
    return min < 1 ? 'just now' : min < 60 ? min + ' min' : min < 1440 ? Math.floor(min / 60) + ' h' : Math.floor(min / 1440) + ' d'
  }

  function place() {
    if (!current) return
    if (!current.isConnected || !current.getClientRects().length) return close()
    const box = current.getBoundingClientRect()
    const { offsetWidth: w, offsetHeight: h } = card
    const top = box.bottom + h + 14 <= innerHeight ? box.bottom + 6 : box.top - h - 6
    card.style.left = Math.max(8, Math.min(box.left, innerWidth - w - 8)) + 'px'
    card.style.top = Math.max(8, Math.min(top, innerHeight - h - 8)) + 'px'
  }

  function refresh() {
    if (!current) return
    const a = get(current)
    if (!a || !current.isConnected) return close()
    if (current.getAttribute('aria-expanded') !== 'true') current.setAttribute('aria-expanded', 'true')
    if (!current.hasAttribute('aria-describedby')) current.setAttribute('aria-describedby', card.id)
    const other = a.workspaceId
    const name = a.seed || a.name
    const question = !other && needsYou(state).find((q) => q.agent.name === a.name)
    const off = a.on === false || a.status === 'off'
    const waiting = !off && (question || a.status === 'waiting')
    const working = a.status === 'working'
    const since = question?.since || a.since
    const last = a.stats?.last
    const time = since ? ' · ' + agoText(since) : ''
    const type = off ? 'off' : waiting ? 'waiting' : working ? 'working' : 'free'
    const now = off ? 'Off' : waiting ? (question?.ask?.ask?.type === 'permission' ? 'Needs permission' : 'Has a question for you') + time
      : working ? 'Working' + (a.activity ? ' · ' + activityWords(a.activity) : '') + time
      : a.status === 'starting' ? 'Starting…' : a.status === 'away' ? 'Unreachable'
      : a.status === 'resting' || a.status === 'parked' ? 'Resting'
      : 'Free' + (last ? ' · last worked ' + agoText(last) + (agoText(last) === 'just now' ? '' : ' ago') : '')
    const tasks = other ? [] : (state.tasks?.tickets ?? []).filter((t) => (t.home || '') === (a.home || ''))
    const task = tasks.find((t) => String(t.key ?? t.id) === String(a.onTask ?? a.ticket)) ??
      tasks.filter((t) => [t.fixer, t.owner].includes(a.name) && (!working || t.status === 'fixing')).sort((x, y) => y.updated - x.updated)[0]
    const brain = [state.providers?.[a.provider]?.label ?? a.provider, a.model && modelName(a.model), a.effort].filter(Boolean).join(' · ')
    const row = (label, value) => value ? `<dt>${label}</dt><dd>${value}</dd>` : ''
    const action = (act, label, primary = false) => {
      const title = other ? ` title="Switches to ${esc(a.workspaceName)}"` : ''
      return `<button type="button" class="btn${primary ? ' primary' : ''}" data-profile="${act}"${title}>${label}${other ? ' in ' + esc(a.workspaceName) : ''}</button>`
    }
    const profile = action('profile', 'Profile')
    const actions = off ? `<button class="btn" data-profile="on">Turn on</button>${profile}`
      : waiting ? action('answer', 'Answer', true) + action('message', 'Message')
      : action('message', 'Message', true) + action('terminal', a.home ? 'Watch' : 'Terminal') +
        (other ? profile : `<button class="icon" title="Profile" aria-label="Profile" data-profile="profile">${ICONS.more}</button>`)
    card.setAttribute('aria-label', name + '’s profile')
    card.dataset.status = type
    card.style.setProperty('--c', agentColor(a))
    morph(card, `<div class="mp-tint"></div><div class="mp-content">
      <div class="mp-photo">${avatarHTML(a, { size: 60 })}<i></i></div>
      <b>${esc(name)}</b><div class="mp-area">${esc(a.area || '')}</div>
      <dl>${row('Now', `<span class="mp-now">${esc(now)}</span>`)}
      ${task ? row(working || waiting ? 'On' : 'Last', `<button class="link" data-profile="task" data-key="${esc(String(task.key ?? task.id))}">#${task.id} ${esc(task.title)}</button>`) : ''}
      ${row('Where', other ? 'In ' + esc(a.workspaceName) + ', not this workspace' : a.home ? 'On ' + esc(a.homeName || a.home) : '')}
      ${row('Brain', esc(brain))}</dl><footer>${actions}</footer></div>`)
    place()
  }

  function close(restore = false, keepPending = false) {
    if (!keepPending) clearTimeout(showTimer)
    clearTimeout(hideTimer)
    clearInterval(tick)
    cancelAnimationFrame(frame)
    if (!current) return
    if (restore && current.isConnected) current.focus({ preventScroll: true })
    current.setAttribute('aria-expanded', 'false')
    current.removeAttribute('aria-describedby')
    current = null
    card.hidePopover()
    card.remove()
  }
  function show(chip) {
    clearTimeout(showTimer)
    clearTimeout(hideTimer)
    if (!chip.isConnected || !get(chip) || current === chip) return
    close()
    current = chip
    ;(chip.closest('dialog') || document.body).append(card)
    card.showPopover()
    refresh()
    tick = setInterval(refresh, 10000)
  }
  function delayHide() {
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      if (hovered !== current && hovered !== card && !card.contains(document.activeElement) && document.activeElement !== current) close(false, !!hovered)
    }, 150)
  }
  function invoke(chip, action, key) {
    const a = get(chip)
    if (action !== 'on') close()
    if (!a) return
    const call = action === 'on' ? a.workspaceId ? clique.call('enableMention', a.workspaceId, a.name) : clique.call('update', a.name, { off: false })
      : navigate({ action, name: a.name, key, ws: a.workspaceId })
    Promise.resolve(call).catch((e) => notify(e.message, { warn: true }))
  }

  document.addEventListener('pointerover', (e) => {
    const chip = chipOf(e.target)
    if (card.contains(e.target)) { hovered = card; clearTimeout(hideTimer); return }
    if (!chip || chip === hovered) return
    hovered = chip
    clearTimeout(showTimer)
    showTimer = setTimeout(() => { if (hovered === chip) show(chip) }, 300)
  })
  document.addEventListener('pointerout', (e) => {
    if (!hovered || !hovered.contains(e.target) || hovered.contains(e.relatedTarget)) return
    hovered = null
    clearTimeout(showTimer)
    delayHide()
  })
  document.addEventListener('focusin', (e) => {
    const chip = chipOf(e.target)
    if (chip) show(chip)
    else if (!card.contains(e.target)) close()
  })
  document.addEventListener('focusout', (e) => {
    if (current && (e.target === current || card.contains(e.target))) delayHide()
  })
  document.addEventListener('click', (e) => {
    const chip = chipOf(e.target)
    const action = e.target.closest('[data-profile]')
    if (!chip && !(action && card.contains(action))) return
    e.preventDefault()
    e.stopImmediatePropagation()
    invoke(chip || current, chip ? e.shiftKey ? 'terminal' : 'message' : action.dataset.profile, action?.dataset.key)
  }, true)
  window.addEventListener('keydown', (e) => {
    if (!current) return
    if (e.key === 'Escape') close(true)
    else if (e.key === 'Tab' && e.target === current && !e.shiftKey) card.querySelector('button').focus()
    else if (e.key === 'Tab' && card.contains(e.target) && e.shiftKey) close(true)
    else if (e.key === 'Enter' && e.target === current) invoke(current, 'message')
    else return
    e.preventDefault()
    e.stopImmediatePropagation()
  }, true)
  window.addEventListener('blur', () => close())
  window.addEventListener('resize', place)
  document.addEventListener('scroll', () => { if (current) place() }, true)

  // The feed replaces its contents on new messages and read receipts. Keep a
  // keyboard user's place and the live card on the same occurrence of the name.
  function hold(list) {
    if (!current || !list.contains(current)) return
    const message = current.closest('[id^="m-"]')
    if (!message) return
    const was = current
    const focused = document.activeElement === was
    const selector = 'button.mention[data-agent="' + CSS.escape(was.dataset.agent) + '"]'
    const index = [...message.querySelectorAll(selector)].indexOf(was)
    return () => {
      if (current !== was) return
      const next = list.querySelector('#' + CSS.escape(message.id))?.querySelectorAll(selector)[index]
      if (!next) return close()
      current = next
      if (hovered === was) hovered = next
      if (focused) next.focus({ preventScroll: true })
      refresh()
    }
  }

  return (next) => {
    state = next
    const agents = next.agents
    const others = next.mentionAgents ?? []
    const roster = JSON.stringify([next.workspace?.id, [...agents, ...others].map((a) => [a.name, a.seed, a.cloneOf, a.workspaceId, a.mention, agentColor(a)])])
    if (roster !== stamp) {
      close()
      stamp = roster
      mentionRoster = mentionMatcher(agents, others)
      mentionRoster.hold = hold
      mdDone.clear()
      mentionRevision++
    }
    if (current) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(refresh)
    }
  }
}
