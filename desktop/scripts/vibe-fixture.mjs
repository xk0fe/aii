// Demo data only. Runs in the screenshot window, never in a live workspace.
export function vibeFixture(files) {
  const state = window.__cliqueState
  const t = (mins) => Date.now() - mins * 60000
  const q = {
    name: 'q',
    on: true,
    system: true,
    status: 'idle',
    avatar: { body: 'bean', color: 'pink', eyes: 'sparkle', mouth: 'smile', hat: 'none', cheeks: true },
  }
  const crew = [
    q,
    ...['Milo', 'Theo', 'Iris', 'Ada'].map((n) => ({
      ...state.agents.find((a) => a.name === n),
      status: 'idle',
      on: true,
      onTask: null,
      ticket: null,
    })),
  ]
  const project = (id, name) => ({ id, name, agents: structuredClone(crew), tickets: [], feed: [] })
  const home = project('default', 'Default')
  const store = project('storefront', 'Storefront')
  const docs = project('docs', 'Docs site')
  const other = project('prices', 'Price tracker')
  const all = [store, docs, other]
  let tracked = false
  const emit = () => window.__cliqueEmit('state', state)
  const call = clique.call
  window.vibeCalls = []
  clique.call = async (action, ...args) => {
    if (action === 'setVibe') {
      Object.assign(state.vibe, args[0])
      if (!state.vibe.enabled) state.vibe.mode = 'ide'
      emit()
      return
    }
    if (action !== 'vibe') return call(action, ...args)
    window.vibeCalls.push(args)
    const [, op, , arg] = args
    if (op === 'reviewPull') return { url: arg.url, state: tracked ? 'OPEN' : 'MERGED', files: [{}, {}, {}], additions: 84, deletions: 6 }
  }
  state.vibe = { enabled: true, mode: 'ide', projects: all }
  localStorage.setItem('clique.vibe.intro', 'seen')
  const ask = (id, from, mins, data) => ({ id, from, ts: t(mins), kind: 'ask', ask: data })
  const msg = (id, mins, text, from = 'you') => ({ id, from, ts: t(mins), kind: from === 'you' ? 'msg' : 'reply', text })
  const question = ask('iris', 'Iris', 3, {
    type: 'question',
    questions: [
      {
        question: 'Should the suggestions show on phones too?',
        options: [
          { label: 'Yes, the same row', description: 'Four products, swipe sideways' },
          { label: 'Only on desktop', description: 'Phones keep the empty cart plain' },
        ],
      },
    ],
  })
  const permission = ask('build', 'Milo', 1, {
    type: 'permission',
    say: 'Can I build the site to check the cart page?',
    title: 'Build the site',
    code: 'npm run build',
    always: [{ i: 0, label: 'Always allow builds here' }],
  })
  const plan = {
    key: '5',
    id: 5,
    status: 'fixing',
    title: 'Empty cart suggestions',
    fixer: 'Milo',
    created: t(4),
    updated: t(3),
    steps: [
      { name: 'Milo', text: 'Build the suggestions row' },
      { name: 'Theo', text: 'Test checkout with an empty cart' },
      { name: 'Iris', text: 'Check the look on phone and desktop' },
    ],
  }
  const result = {
    ...plan,
    status: 'check',
    created: t(23),
    updated: t(5),
    shown: files,
    fix: 'An empty cart now suggests four best sellers, on phones and on desktop.',
    unchecked: 'Safari on an iPhone.',
    reviewPulls: [{ url: 'https://github.com/example/storefront/pull/212', number: 212 }],
    time: { checks: [{ status: 'passed', passed: 48 }], spans: [{ at: t(23), k: 'work', w: 'Milo', ms: 18 * 60000 }] },
  }
  window.vibeScene = (scene) => {
    tracked = scene === 'tracked'
    state.vibe.projects = scene === 'offer' ? [home, docs, other] : all
    for (const p of [home, ...all]) {
      p.agents = structuredClone(crew)
      p.feed = []
      p.tickets = []
    }
    const status = (p, n, s, activity) =>
      Object.assign(
        p.agents.find((a) => a.name === n),
        { status: s, activity, onTask: 5, since: t(3) },
      )
    state.workspace = { ...state.workspace, id: store.id, name: store.name }
    state.vibe.mode = 'vibe'
    if (scene === 'start') {
      status(store, 'Milo', 'working')
      status(store, 'Theo', 'working')
    }
    if (scene === 'plan' || scene === 'offer') {
      status(store, 'Milo', 'working', 'Edit cart.tsx')
      store.feed = [
        msg('a', 8, 'Can the empty cart suggest a few products? The code is in ~/dev/storefront.'),
        msg(
          'b',
          7,
          'That folder isn’t a workspace yet. Shall I make one? Then the team remembers how it builds and tests, and its work stays together.',
          'q',
        ),
        ask('offer', 'q', 6.5, { offer: { name: 'Storefront', folder: '~/dev/storefront', stack: 'Next.js', branch: 'main' } }),
        { id: 'made', ts: t(6), kind: 'event', madeWorkspace: store.id, text: 'Made the Storefront workspace. Milo, Theo and Iris joined it.' },
        msg(
          'c',
          5,
          'On it. Milo builds it, then Theo tests checkout and Iris checks how it looks. I’ll come back when there’s something to see.',
          'q',
        ),
      ]
      if (scene === 'offer') {
        state.workspace = { ...state.workspace, id: home.id, name: home.name }
        home.feed = store.feed.slice(0, 3)
        status(home, 'q', 'waiting')
      } else {
        store.feed.splice(2, 1)
        store.tickets = [plan]
      }
    }
    if (['needs', 'pinned', 'float'].includes(scene)) {
      status(store, 'Milo', 'waiting')
      status(store, 'Iris', 'waiting')
      status(store, 'Theo', 'working')
      store.tickets = [{ ...plan, created: t(11) }]
      store.feed = [question, permission]
      if (scene === 'pinned')
        store.feed.push(
          msg('shipping', 0.9, 'Can we leave the shipping options alone for now?'),
          msg('same', 0.8, 'Yes. The suggestions only show when the cart is empty. The shipping choices stay the same.', 'q'),
          msg('extra', 0.7, 'What happens once someone adds a product?'),
          msg('checkout', 0.6, 'The row disappears and checkout works as usual. Theo is testing that flow now.', 'q'),
          msg('pricing', 0.5, 'Will the suggestions show the current price?'),
          msg('catalog', 0.4, 'Yes. They use the price from the catalog. Products that sell out disappear from the row.', 'q'),
          msg('copy', 0.3, 'Call the row “Best sellers” and keep the product names on one line.'),
          msg('copy-ok', 0.2, 'I’ll pass that on to Iris.', 'q'),
          msg('done', 0.1, 'Great. Let me know how the checkout test goes.'),
          msg(
            'update',
            0.08,
            'Theo verified that the row disappears after adding a product. He’s checking that it comes back when you remove the last item.',
            'q',
          ),
          msg('empty', 0.06, 'Is this just for signed-in customers?'),
          msg('everyone', 0.04, 'Everyone sees the same suggestions, including guests. They come from the store’s best sellers.', 'q'),
          msg('guest', 0.02, 'Please check guest checkout too.'),
          msg('testing', 0.01, 'Theo added guest checkout to the test run.', 'q'),
        )
    }
    if (scene === 'result' || scene === 'localResult' || tracked) {
      const ticket = { ...result, updated: t(5) }
      if (tracked) ticket.repoRef = { number: 212, url: result.reviewPulls[0].url }
      store.tickets = [ticket]
      store.feed = [
        msg('d', 6, 'The empty cart is ready for you to look at.', 'q'),
        { kind: 'event', id: 'mem', memory: 1, ts: t(4), text: 'kept “checkout tests run with npm test -- checkout” in memory' },
        msg('e', 3, 'Looks good. Next, put it in the docs.'),
      ]
      if (tracked) {
        store.feed = store.feed.slice(0, 1)
        return emit()
      }
      if (scene === 'localResult') return emit()
      docs.feed = [msg('f', 2, 'Moved over to the docs site. Ada is writing the page about cart suggestions now.', 'q')]
      status(docs, 'Ada', 'working')
      state.workspace = { ...state.workspace, id: docs.id, name: docs.name }
    }
    emit()
  }
  emit()
}
