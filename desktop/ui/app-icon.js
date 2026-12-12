// The draft stays in this sheet. Other state updates can redraw Settings underneath it.
/* global clique, ICONS, ON_WINDOWS, portraitRoot, upFirst */
function mountAppIcon(sheet) {
  const colors = { q: 'Raspberry', iris: 'Rose', june: 'Peach', theo: 'Lime', ada: 'Mint', milo: 'Sky' }
  const textures = { fluffy: 'Fluffy', knit: 'Knit', felt: 'Felt' }
  const lettering = { cli: 'Lowercase cli', CLI: 'Uppercase CLI', C: 'C', Q: 'Q' }
  const original = { color: 'q', letters: 'cli', texture: 'fluffy' }
  const label = (choice = original) => [colors[choice.color], choice.letters, textures[choice.texture]].join(' · ')
  const keyOf = ({ color, letters, texture }) => [color, letters, texture].join('/')
  const $ = (selector) => sheet.querySelector(selector)
  const option = (name, key, title, content) =>
    `<label title="${title}"><input type="radio" name="${name}" value="${key}" aria-label="${title}"><span>${content}</span></label>`

  sheet.innerHTML = `
    <h2 id="app-icon-title" class="sheet-title">${ICONS.palette}App icon</h2>
    <div class="sheet-body">
      <div class="ai-layout">
        <figure><img class="ai-preview" alt=""><figcaption>${ON_WINDOWS ? 'Window preview' : 'Dock preview'}</figcaption></figure>
        <div class="ai-options">
          <fieldset><legend class="section-label">Color <small data-color></small></legend>
            <div class="ai-colors">${Object.entries(colors).map(([id, color]) => option('color', id, upFirst(id) + ' · ' + color,
              `<img src="${portraitRoot}/${id}.png" alt="">${upFirst(id)}`)).join('')}</div>
          </fieldset>
          <fieldset><legend class="section-label">Lettering</legend>
            <div class="ai-letters">${Object.entries(lettering).map(([id, name]) => option('letters', id, name, id)).join('')}</div>
          </fieldset>
          <fieldset><legend class="section-label">Texture</legend>
            <div class="ai-textures">${Object.entries(textures).map(([id, name]) => option('texture', id, name,
              `<img data-sample="${id}" alt="">${name}`)).join('')}</div>
          </fieldset>
        </div>
      </div>
      <p class="err" role="alert"></p>
    </div>
    <div class="sheet-foot"><button class="btn" data-reset>Restore default</button><span class="grow"></span>
      <button class="btn" data-cancel>Cancel</button><button class="btn primary" data-apply>Use icon</button></div>`
  const preview = $('.ai-preview')
  const apply = $('[data-apply]')
  const reset = $('[data-reset]')
  const error = $('.err')
  const inputs = [...sheet.querySelectorAll('input')]
  const samples = [...sheet.querySelectorAll('[data-sample]')]
  let current, draft, saving = false
  let generation = 0
  const cache = new Map()
  function sample(choice) {
    const key = keyOf(choice)
    if (!cache.has(key)) {
      cache.set(key, clique.call('appIconPreview', choice).catch((err) => {
        cache.delete(key)
        throw err
      }))
    }
    return cache.get(key)
  }

  async function show(choice) {
    const turn = ++generation
    draft = choice
    error.textContent = ''
    for (const input of inputs) input.checked = choice[input.name] === input.value
    $('[data-color]').textContent = colors[choice.color]
    reset.disabled = keyOf(choice) === keyOf(original)
    apply.disabled = true
    try {
      const urls = await Promise.all(samples.map((img) => sample({ ...choice, texture: img.dataset.sample })))
      if (turn !== generation || !sheet.open) return
      samples.forEach((img, i) => {
        img.src = urls[i]
        if (img.dataset.sample === choice.texture) preview.src = urls[i]
      })
      preview.alt = label(choice)
      apply.disabled = keyOf(current) === keyOf(choice)
    } catch (e) {
      if (turn === generation) error.textContent = e.message
    }
  }

  sheet.addEventListener('change', (e) => show({ ...draft, [e.target.name]: e.target.value }))
  reset.addEventListener('click', () => show(original))
  sheet.addEventListener('cancel', (e) => { if (saving) e.preventDefault() })
  sheet.addEventListener('click', (e) => {
    if (!saving && (e.target === sheet || e.target.closest('[data-cancel]'))) sheet.close()
  })
  sheet.addEventListener('close', () => {
    generation++
    cache.clear()
  })
  apply.addEventListener('click', async () => {
    saving = sheet.inert = true
    try {
      await clique.call('appIcon', draft)
      sheet.close()
    } catch (e) {
      error.textContent = e.message
    } finally {
      saving = sheet.inert = false
    }
  })
  function open(choice = original) {
    if (sheet.open) return
    current = choice
    sheet.showModal()
    show(choice)
    $('input[name=color]:checked').focus({ preventScroll: true })
  }
  return { open, label }
}
