import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

test('incremental review keeps seen files by content, and includes partial patches', () => {
  const memory = new Map()
  const ctx = vm.createContext({store:memory})
  vm.runInContext(fs.readFileSync(new URL('../ui/review.js',import.meta.url),'utf8'),ctx)
  const f = (text) => ({file:'foo.ts',hunks:[{lines:[text]}]})
  const key = ctx.reviewKeyFor('one',{key:'1',created:12})
  const buttons = (i) => ({dataset:{round:String(i)}})
  const old = ctx.reviewRound(key,[f('private source')])
  old.click(buttons(0))
  old.sent()
  assert.ok(!memory.get(key).includes('private source'))
  const next = ctx.reviewRound(key,[f('private source'), f('changed'), {...f('partial'),cut:true}])
  assert.equal(next.show(0),false)
  assert.equal(next.seen(0),true)
  assert.equal(next.show(1),true)
  assert.equal(next.seen(1),false)
  assert.equal(next.show(2),true)
  next.click(buttons('all'))
  assert.equal(ctx.reviewRound(key,[f('private source')]).show(0),true)
})
