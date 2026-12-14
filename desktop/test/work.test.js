import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../ui/work.js', import.meta.url), 'utf8')
const index = vm.runInNewContext(source + '\nworkIndex')
const ticket = (key, status = 'fixing', extra) => ({ key, title: 'Fix the totals', status, ...extra })
const user = (id, extra) => ({ id, from: 'you', to: 'Ada', kind: 'msg', text: 'Fix the totals', ts: 1, ...extra })
const reply = (id, thread, extra) => ({ id, from: 'Ada', kind: 'reply', text: 'An update', ts: 2, thread, ...extra })
const build = (tickets = [], feed = [], agents = [], marks) => index({ tasks: { tickets }, agents, feed }, marks)
const only = (x) => {
  assert.equal(x.items.size, 1)
  return x.items.values().next().value
}

test('one task owns multiple threads, a handoff, and one copy of a fan-out request', () => {
  const feed = [
    user('a', { sendId: 'shared' }), user('b', { sendId: 'shared', to: 'Theo' }),
    reply('c', 'a', { kind: 'msg', to: 'Iris', forTask: 4 }),
    reply('d', 'a', { echo: 'c' }), reply('e', 'b', { from: 'Theo' }),
    user('f', { ticket: 4 }), reply('g', 'f', { re: 'f', out: true }),
  ]
  const model = build([ticket('4')], feed, [{ name: 'Iris', status: 'working', onTask: 4 }])
  const item = only(model)
  assert.deepEqual(Array.from(item.lines, (e) => e.id), ['a','c','e','f','g'])
  assert.equal(item.group, 'working')
  assert.equal(item.people.length, 3)
  for (const key of ['a','b','f']) assert.equal(model.byThread.get(key), item)
})

test('identical titles, agents, shared origins and remote task numbers cannot combine independent tasks', () => {
  const origin = { id: 'request' }
  const model = build([ticket('2', 'check', { origin }), ticket('3','new',{ origin }), ticket('2@mac','fixing',{home:'mac'})],
    [user('a',{ticket:2}), user('b',{ticket:3}), user('a@mac',{ticket:'2@mac'})],
    [{name:'Ada@mac', status:'working', onTask:'2@mac'}])
  assert.equal(model.items.size, 3)
  assert.equal(model.byMessage.get('a').label, 'Review')
  assert.equal(model.byMessage.get('b').label, 'To do')
  assert.equal(model.byMessage.get('a@mac').group, 'working')
})

test('an approval, question or terminal wait outranks a running task and is counted only once', () => {
  const tasks = [ticket('4','fixing',{messages:['a']})]
  const agents = [{ name:'Ada', status:'waiting', onTask:4 }]
  const ask = {id:'ask',from:'Ada',kind:'ask',ask:{type:'question'}}
  const item = only(build(tasks, [user('a'), ask, {...ask,id:'b',re:'a'}], agents))
  assert.equal(item.label, 'Answer')
  assert.equal(item.asks.length, 2)
  assert.equal(only(build(tasks, [user('a'),{...ask, answer:'yes'}], agents)).label, 'Terminal')
  assert.equal(only(build(tasks, [user('a'), reply('b','a',{kind:'msg',held:true})])).label, 'Approve')
  assert.equal(only(build([], [], agents)).label, 'Terminal')
  assert.equal(only(build([], [ask])).label, 'Answer')
})

test('acceptance and merge are distinct from automatic completion, closing the backlog and viewing a report', () => {
  const accepted = [{to:'check',by:'Ada'},{to:'done',by:'you'}]
  const group = (status, extra) => only(build([ticket('1',status,extra)])).group
  assert.equal(group('done', {moves:accepted}), 'reviewed')
  assert.equal(group('done', {merge:{state:'landed'}}), 'reviewed')
  assert.equal(group('done', {moves:[accepted[1]]}), 'closed')
  assert.equal(group('done', {moves:[accepted[0],{to:'done',by:'Ada'}]}), 'closed')
  assert.equal(group('check', {moves:accepted}), 'attention')
  assert.equal(group('check', {merge:{state:'merging'}}), 'working')
  assert.equal(group('check', {merge:{state:'later'}}), 'queued')
  assert.equal(group('fixing', {budgetHold:'100 tokens'}), 'attention')
  assert.equal(group('fixing', {stalled:123}), 'attention')
})

test('a reviewed conversation returns on new activity and becomes the same task after tracking', () => {
  const feed = [user('a'), reply('b','a'), reply('c','a',{out:true})]
  const one = only(build([],feed))
  const marks = new Map([[one.key,one.stamp]])
  assert.ok(!one.stamp.includes('An update'))
  assert.equal(one.label, 'Read result')
  assert.equal(only(build([],feed,[],marks)).group, 'reviewed')
  feed.push(reply('d','a',{out:true,ts:3}))
  assert.equal(only(build([],feed,[],marks)).group, 'attention')
  const tracked = only(build([ticket('4','check',{messages:['a']})],feed,[],marks))
  assert.equal(tracked.key, 'task/4')
  assert.equal(tracked.lines.length, 4)
  assert.equal(tracked.label, 'Review')
})

test('plain chats, unprompted agent traffic and duplicate tickets stay out of Work', () => {
  assert.equal(build([ticket('2','done',{dupOf:1})], [user('a'), reply('b','a',{out:true}), reply('z','missing')]).items.size, 0)
  const question = reply('q','a',{asks:true,out:true})
  const feed = [user('a'),reply('b','a'),question]
  assert.equal(only(build([],feed)).label, 'Reply')
  assert.equal(only(build([], [...feed,user('follow',{thread:'a',ts:3})])).question, undefined)
})

test('thread roots survive trimmed history and loops do not hang the renderer', () => {
  const t = ticket('4','check',{origin:{id:'old'}})
  const result = only(build([t], [reply('reply','old'),reply('a','b',{forTask:4}),reply('b','a')]))
  assert.equal(result.lines.length, 3)
})


test('a direct request stays available if its reply arrives while it is open', () => {
  const feed = [user('a')]
  const item = only(build([], feed, [{ name: 'Ada', thread: 'a', status: 'working' }]))
  const state = { agents: [], feed: [...feed, reply('b', 'a', { out: true })] }
  const result = only(index(state, new Map(), item.key))
  assert.equal(result.label, 'Read result')
  assert.equal(only(index(state, new Map([[result.key, result.stamp]]))).group, 'reviewed')
})
