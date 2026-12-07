// A workspace's memory the way the app reaches it: the page's clique.call('memory', …) is main.js's memory action, which
// is Clique.memoryAction (core/clique.js): the settings sheet's get and set, Remember and Forget in the chat on screen.
// Throwaway CLIQUE_HOME. Run with `npm test`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.CLIQUE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-memory-app-'))
const { CONFIG } = await import('../core/hub.js')
const { Clique } = await import('../core/clique.js')
fs.writeFileSync(CONFIG, JSON.stringify({ layout: 2, autopilot: true, agents: [{ name: 'ada', area: 'checkout' }], workspaces: [{ id: 'shop', name: 'Shop', members: { ada: {} } }, { id: 'docs', name: 'Docs', members: {} }], current: 'shop' }))
let clique
after(() => {
  for (const hub of clique?.hubs.values() ?? []) {
    for (const a of hub.agents.values()) clearTimeout(a.ack), clearTimeout(a.timer)
    for (const t of ['statsTimer', 'convoTimer']) clearTimeout(hub[t])
  }
  fs.rmSync(process.env.CLIQUE_HOME, { recursive: true, force: true, maxRetries: 10 })
})

test("main.js hands the page's memory calls to Clique.memoryAction, as they're sent", () => {
  const main = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'main.js'), 'utf8')
  assert.match(main, /\n {2}memory: \(op, id, arg\) => clique\.memoryAction\(String\(op\), id, arg\),\n/)
})

test('the settings sheet gets and sets each workspace\'s own; Remember and Forget go to the one on screen', async () => {
  clique = new Clique({ bin: '/nonexistent', computerName: 'Studio' })
  Object.assign(clique.runner, { running: () => false, submit() {}, write() {} })
  assert.deepEqual(clique.memoryAction('get', 'shop'), { mode: 'use', cli: false, hosted: false, broken: false, items: [] })
  const set = clique.memoryAction('set', 'docs', { mode: 'learn', cli: true, items: [{ text: 'The docs build with npm run docs' }] })
  assert.deepEqual([set.mode, set.cli, set.items.map((m) => m.text)], ['learn', true, ['The docs build with npm run docs']])
  const saved = JSON.parse(fs.readFileSync(CONFIG, 'utf8')).workspaces
  assert.deepEqual(saved.map((w) => [w.id, w.memory, w.cliMemory]), [['shop', undefined, undefined], ['docs', 'learn', true]])
  assert.deepEqual(clique.memoryAction('get', 'shop').items, []) // (each its own)
  // Remember on a message in the chat on screen (Shop)
  assert.match(clique.memoryAction('remember', null, { text: 'Deploys go through staging first.', msg: 'm1' }), /#1/)
  const shop = clique.hubs.get('shop')
  assert.deepEqual(shop.memory.items.map((m) => [m.text, m.by, m.from]), [['Deploys go through staging first.', 'you', 'm1']])
  assert.equal(shop.feed.findLast((e) => e.kind === 'event').memory, '1')
  assert.throws(() => clique.memoryAction('remember', null, { text: 'x'.repeat(301) }), /under 300/)
  clique.memoryAction('forget', null, '1')
  assert.deepEqual(shop.memory.items, [])
  assert.throws(() => clique.memoryAction('get', 'nowhere'), /no such workspace/)
  assert.throws(() => clique.memoryAction('nonsense', 'shop'), /unknown memory action/)
  await shop.saving
})
