// Shared decision controls for Tasks and Pull requests. The main process owns every timer
// that can lead to a write. Renderer timers only hide expired Undo buttons.
const mergePending = (t) => t?.merge?.state === 'merging'
const mergeHidden = (t) => mergePending(t) || t?.merge?.state === 'later'
const mergeReceipt = (t) => `Merged · ${esc(t.merge.method)} · as ${esc(t.merge.account)} · ${esc(tookText(Math.max(0, Date.now() - t.merge.at)))} ago`
const mergeUndo = (t) => t.merge.until > Date.now() ? `<button class="link" data-mg="undo" data-ticket="${t.id}">Undo</button>` : ''
function mergeRows(list) {
  if (!list.length) return ''
  return `<div class="rv-group mg-rows"><h5 class="section-label">Merging</h5>${list.map((t) =>
    `<div class="mg-row"><i></i><span>${esc(t.merge.progress)}</span>${mergeUndo(t)}</div>`).join('')}</div>`
}

function mergeButton(r, pr = false) {
  const labels = { squash: 'Squash and merge', merge: 'Create a merge commit', rebase: 'Rebase and merge' }
  const methods = r.methods ?? ['squash']
  const method = r.method ?? methods[0]
  const title = `Merges #${r.number} into ${r.base}${method === 'squash' ? ' as one commit' : ' · ' + labels[method]}, then moves on (A)`
  return `<div class="mg-buttons">
    <button class="btn brand-btn" data-mg="accept" ${pr ? 'data-pr="merge"' : ''} title="${esc(title)}" ${method && r.sha ? '' : 'disabled'}>Accept and merge</button>
    ${methods.length > 1 ? `<details class="mg-menu"><summary class="btn brand-btn" aria-label="Merge method" title="${labels[method]}">⌄</summary>
      <div>${methods.map((m) => `<button data-mg="method" data-method="${esc(m)}" aria-pressed="${method === m}">${labels[m]} ${method === m ? ICONS.check : ''}</button>`).join('')}</div></details>` : ''}
  </div>`
}

function mergeFiles(names) {
  if (!names?.length) return ''
  const list = (paths) => paths.map((path) => `<code>${esc(path)}</code>`).join('')
  const rest = names.slice(3)
  return `<div class="mg-files">${list(names.slice(0, 3))}
    ${rest.length ? `<details><summary>+${rest.length} more</summary>${list(rest)}</details>` : ''}</div>`
}

function mountMerge(root, { workspace, current, note, advance, redraw, refresh, review }) {
  let choice, error, busy, timer, diff
  const call = (op, t, args = {}) => {
    const r = t.repoRef
    return clique.call('repository', workspace(), op, { key: r.repo + '#' + r.number, sha: r.sha, base: r.base, ticket: t.id, ...args })
  }
  const button = (action, label, primary = false) => `<button class="btn ${primary ? 'primary' : ''}" data-mg="${action}">${esc(label)}</button>`
  function prompt(t, input, options) {
    const r = t.repoRef
    const n = r.running?.length || 1
    const failed = r.failed ?? []
    if (input && !options.comment) return ["Your comment won't be posted.", 'omit', 'Merge without it', 'post', 'Post it, then merge']
    if (r.draft && !options.ready) return ['This is still a draft.', 'ready', 'Mark ready and merge', 'cancel', 'Cancel']
    if ((r.checks === 'failed' || failed.length) && !options.anyway) return [
      failed.length ? `${failed.length} check${failed.length === 1 ? '' : 's'} failed: ${failed.join(', ')}.` : 'Checks failed.',
      'anyway', 'Merge anyway', 'failures', 'Send back with the failures']
    if ((r.checks === 'pending' || r.running?.length) && !options.auto) return [`${n} check${n === 1 ? ' is' : 's are'} still running.`, 'auto', 'Merge when they pass', 'cancel', 'Wait']
  }

  function strip(t) {
    if (!t || choice?.key !== identity(t)) choice = null
    const msg = error?.key === identity(t) ? error.text : null
    if (!choice && !msg) return ''
    const [text, ...actions] = choice?.prompt ?? [msg, 'refresh', 'Refresh', 'cancel', 'Dismiss']
    return `<div class="mg-strip" role="status"><span>${esc(text)}</span>${button(actions[0], actions[1], true)}${button(actions[2], actions[3])}</div>`
  }
  function line(list) {
    const deadlines = list.map((t) => t.merge.until).filter((at) => at > Date.now())
    clearTimeout(timer)
    if (deadlines.length) timer = setTimeout(redraw, Math.min(...deadlines) - Date.now() + 10)
    if (!list.length) return ''
    return `<div class="mg-line" role="status">${list.map((t) =>
      `#${t.repoRef.number} merging ${mergeUndo(t)}`).join(' · ')}</div>`
  }

  function card(t) {
    const m = t?.merge
    if (m?.state !== 'needs') return ''
    const who = t.fixer || t.owner
    const host = t.repoRef.repo.startsWith('gitlab.com/') ? 'GitLab' : 'GitHub'
    const open = ['open', 'Open on ' + host]
    const actions = {
      access: ['login', 'Sign in another account', ...open],
      undoInterrupted: ['accept', 'Accept and merge', 'review', 'Open review'],
      conflict: ['conflict', who ? 'Send back to ' + who : 'Send to agent', 'open', 'Open the conflict'],
      resolution: ['accept', 'Accept and merge', 'back', 'Send back'],
      checks: ['failures', 'Send back with the failures', 'anyway', 'Merge anyway'],
      review: [...open, 'later', 'Remind me later'],
      changed: ['refresh', 'Refresh', ...open],
    }
    let [a, first, b, second] = actions[m.reason] ?? ['accept', 'Try again', ...open]
    let patch = mergeFiles(m.files)
    if (m.reason === 'resolution') {
      if (diff?.key !== identity(t)) {
        const entry = diff = { key: identity(t) }
        call('resolution', t).catch(() => null).then((files) => {
          if (entry !== diff) return
          diff.files = files
          redraw()
        })
      }
      if (diff.files) {
        if (diff.files.length > 1) patch = mergeFiles(diff.files.map((f) => f.file))
        patch += diff.files.map((f, i) => rvFileHTML(f, i, true).replace('data-rv-df', 'data-resolution')).join('')
      } else [a, first] = open
    }
    const title = m.reason === 'undoInterrupted' ? 'Not merged: the app closed during Undo' : `Couldn't merge #${t.repoRef.number}`
    return `<section class="mg-card"><h3>${esc(title)}</h3><p>${esc(m.message)}</p>
      ${m.account ? `<small>${esc(t.repoRef.repo.split('/').slice(1).join('/'))} · as ${esc(m.account)}</small>` : ''}
      ${m.details ? `<details><summary>Details</summary>${esc(m.details)}</details>` : ''}
      ${patch}<div>${button(a, first, true)}${button(b, second)}</div></section>`
  }
  const identity = (t) => t && [workspace(), t.id, t.repoRef?.sha, t.repoRef?.base, t.merge?.state].join('/')
  async function act(el) {
    const action = el.dataset.mg
    if (action === 'undo') {
      await clique.call('repository', workspace(), 'undo', { ticket: Number(el.dataset.ticket) }).catch(redraw)
      return
    }
    const t = current()
    if (!t?.repoRef || busy || mergeHidden(t)) return
    const ws = workspace()
    const key = identity(t)
    const here = () => identity(current()) === key
    const input = note()?.value.trim() ?? ''
    const options = choice?.key === key && choice.input === input ? choice.options : {}
    choice = error = null
    busy = true
    try {
      if (action === 'cancel') return
      if (action === 'review') return review(t)
      if (action === 'refresh') return refresh()
      if (action === 'open') return clique.call('openUrl', t.repoRef.url)
      if (action === 'method') {
        el.closest('details').open = false
        return await call('method', t, { method: el.dataset.method })
      }
      if (['back', 'failures', 'conflict'].includes(action)) {
        const feedback = action === 'conflict' ? 'Please resolve the merge conflicts and verify the result.'
          : action === 'failures' ? t.merge?.message || 'Please fix the failed checks: ' + (t.repoRef.failed?.join(', ') || 'CI') : input
        if (!feedback) return note()?.focus()
        await call('sendBack', t, { note: feedback })
      } else if (action === 'later') await call('later', t)
      else {
        if (!['accept', 'login', 'post', 'omit', 'anyway', 'auto', 'ready'].includes(action)) return
        if (action === 'login' && (!await githubSignIn() || !here())) return
        if (action === 'post' || action === 'omit') Object.assign(options, { comment: true, post: action === 'post' })
        if (['anyway', 'auto', 'ready'].includes(action)) options[action] = true
        const ask = prompt(t, input, options)
        if (ask) {
          choice = { key, input, options, prompt: ask }
          return
        }
        await call('merge', t, { ...options, method: t.repoRef.method, note: input })
      }
      if (current()?.id === t.id && workspace() === ws) advance(t)
    } catch {
      error = { key, text: 'Couldn’t start that action. Refresh the request and try again.' }
    } finally {
      busy = false
      redraw()
    }
  }
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-mg]')
    if (!el) return
    e.stopImmediatePropagation()
    act(el)
  }, true)
  root.addEventListener('input', () => {
    if (!choice) return
    choice = null
    redraw()
  })
  document.addEventListener('click', (e) => {
    const menu = root.querySelector('.mg-menu[open]')
    if (menu && !menu.contains(e.target)) menu.open = false
  })
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    const menu = root.querySelector('.mg-menu[open]')
    if (!menu && !choice) return
    e.preventDefault()
    e.stopPropagation()
    if (menu) menu.open = false
    else { choice = null; redraw() }
  }, true)
  return { card, strip, line }
}

function githubSignIn() {
  return new Promise((resolve) => {
    const sheet = document.createElement('dialog')
    sheet.className = 'mg-login'
    sheet.innerHTML = `<h3>Sign in another GitHub account</h3>
      <p><span aria-hidden="true">ⓘ</span> Signing in here also makes this account the active one for <code>gh</code> in your other terminals.</p>
      <div></div><button class="btn">Cancel</button>`
    document.body.append(sheet)
    sheet.showModal()
    const term = new Terminal({ cols: 76, rows: 16, fontSize: 13, theme: THEME })
    term.open(sheet.querySelector('div'))
    term.focus()
    term.onData((text) => clique.githubLogin('input', text))
    let success = false
    const off = clique.onGithubTerminal((type, data) => {
      if (type === 'data') return term.write(data)
      success = data === 0
      sheet.close()
    })
    sheet.querySelector('button').onclick = () => sheet.close()
    sheet.onclose = () => {
      off()
      if (!success) clique.githubLogin('cancel')
      term.dispose()
      sheet.remove()
      resolve(success)
    }
    clique.githubLogin('start')
  })
}
