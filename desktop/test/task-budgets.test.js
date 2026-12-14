import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { taskPolicy, budgetReason } from '../core/task-policy.js'
const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'clique-task-policy-')))
process.env.CLIQUE_HOME = sandbox
after(() => fs.rmSync(sandbox,{recursive:true,force:true,maxRetries:10}))

test('per-task routing, caps, holds and extensions work through the hub', async (t) => {
  const {Hub,CONFIG} = await import('../core/hub.js')
  assert.equal(CONFIG,path.join(sandbox,'config.json'))
  assert.equal(fs.existsSync(CONFIG),false)
  const runner = Object.assign(new EventEmitter(),{running:()=>true,start(){},stop(){},submit(){},write(){}})
  fs.writeFileSync(CONFIG,JSON.stringify({autopilot:true,agents:[{name:'ada',area:'backend',effort:'high'},{name:'bob',area:'backend',effort:'low'}]}))
  const hub = new Hub(runner,{bin:'/nonexistent'})
  t.after(async () => {
    await hub.saving
    for (const a of hub.agents.values()) for (const key of ['ack','timer','readyTimer','steerTimer']) clearTimeout(a[key])
    for (const key of ['statsTimer','convoTimer','ticketsTimer','runtimeTimer']) clearTimeout(hub[key])
  })
  assert.throws(() => taskPolicy({agents:-1}))
  assert.equal(budgetReason({policy:{minutes:1},time:{spans:[{k:'you',ms:200000},{k:'work',ms:1200}]}}),undefined)
  hub.fileTask({text:'backend task',policy:{route:'economy',tokens:100,agents:1}})
  const first = hub.tickets.all[0]
  assert.equal(first.owner,'bob')
  hub.fileTask({text:'backend task 2',policy:{route:'quality'}})
  assert.equal(hub.tickets.all[1].owner,'ada')
  hub.fileTask({text:'backend task 3',owner:'bob',policy:{route:'quality'}})
  assert.equal(hub.tickets.all[2].owner,'bob')
  const b = hub.agents.get('bob')
  b.taskNow = {kind:'work', id:first.id}
  assert.throws(() => hub.send({from:'bob',to:'ada',text:'help'}),/limited to 1/)
  hub.addSpend(b,{tokens:101})
  assert.equal(first.budgetHold,'100 tokens')
  await assert.rejects(hub.dispatch(first.id),/Extend its budget/)
  await hub.ticket('extendBudget',first.id,'extend')
  assert.ok(!first.budgetHold && first.policy.tokens > 101)
  await hub.ticket('extendBudget',first.id,'remove')
  assert.deepEqual(first.policy,{route:'economy'})
})
