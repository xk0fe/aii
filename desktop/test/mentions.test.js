import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const { mentionMatcher, defaultMention } = vm.runInNewContext(['mention-words', 'mentions']
  .map((file) => fs.readFileSync(new URL('../ui/' + file + '.js', import.meta.url), 'utf8'))
  .join('\n') + '\n;({ mentionMatcher, defaultMention })')
const roster = 'uma dex milo perf rex june q'.split(' ').map((name) => ({ name }))
const matcher = mentionMatcher(roster, [{ name: 'iris', workspaceId: 'docs' }])
const handles = (text, m = matcher) => Array.from(m.matches(text), (hit) => hit.agent.name).join(' ')

test('distinct and common names default to the two matching modes', () => {
  for (const name of ['uma', 'Dex', 'milo']) assert.equal(defaultMention(name), 'always', name)
  for (const name of ['perf', 'Rex', 'june', 'iris', 'q']) assert.equal(defaultMention(name), 'cue', name)
})

for (const [sentence, expected] of [
  ['@perf is measuring it', 'perf'],
  ['dex fixed it', 'dex'],
  ['When Perf builds it', 'perf'],
  ['Perf is checking the logs', 'perf'],
  ["Ask Rex's opinion", 'rex'],
  ['Q handed it over', 'q'],
  ['perf numbers come first', ''],
  ['Perf matters more than looks', ''],
  ['Q3 plan, Q&A, q', ''],
  ['run `perf record`, see rex.js', ''],
  ['Iris is on the cart', ''],
  ['uma’s Uma-ish mockups', 'uma'],
  ['Q sent a note. Q opened the PR. Q merged it.', 'q q q'],
  ['Q started early. Q finished it. Q took the task.', 'q q q'],
  ['Q gave approval. Q ran lint. Q made coffee. Q picked it up.', 'q q q q'],
  ['@Iris and iris. Ask Iris tomorrow.', 'iris'],
  ['Rex’s task. June 12. Ask June to check with Q.', 'rex june q'],
  ['a Q&A, a Q3, a q, a Q’s, a A&Q', ''],
  ['Perf alone.\n- Perf numbers\n2. Perf metrics\nPerf\nis a common word.', ''],
  ['@you @types/node joe@uma.io abc-uma foo_uma uma2 1dex üdex uma.txt uma/dex', ''],
  ['https://example.com/?a=uma C:\\dev\\uma ~/src/dex /uma ./dex ../dex', ''],
  ['(uMA), MILO! @PERF. dex.', 'uma milo perf dex'],
]) test(sentence, () => assert.equal(handles(sentence), expected))

test('overrides affect bare names only', () => {
  const m = mentionMatcher([{ name: 'perf', mention: 'always' }, { name: 'uma', mention: 'cue' }, { name: 'dex', mention: 'at' }])
  assert.equal(handles('perf uma dex. Uma said Dex. @uma @perf @dex', m), 'perf uma uma perf dex')
})

test('match the longest name, map clones to originals and prefer a local agent over a linked alias or another workspace', () => {
  const linked = { name: 'dex@work', seed: 'dex', home: 'work' }
  const m = mentionMatcher([...roster, { name: 'dex-2', cloneOf: 'dex' }, { name: 'dex-ui' }, linked], [{ name: 'dex', workspaceId: 'docs' }])
  assert.equal(handles('dex-2 dex-ui @dex @dex@work dex', m), 'dex dex-ui dex dex@work dex')
  assert.equal(handles('dex @dex', mentionMatcher([linked])), 'dex@work dex@work')
  assert.equal(handles('dex @dex', mentionMatcher([])), '')
})
