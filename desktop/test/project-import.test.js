import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { space } from '../core/workspaces.js'
const { ProjectImport } = await import('../core/project-import.js')
const temp = (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'clique-features-')))
  t.after(() => fs.rmSync(dir,{ recursive:true,force:true,maxRetries:10 }))
  return dir
}


test('project discovery combines both histories, omits tools, parks extras and stores only opted-in excerpts', async (t) => {
  const dir = temp(t), home = path.join(dir,'home')
  const logs = path.join(dir,'.claude','projects','demo')
  const codex = path.join(dir,'.codex','sessions','2026','01','02')
  const first = path.join(dir,'one'), second = path.join(dir,'two')
  for (const d of [logs,codex,path.join(first,'.git'),second]) fs.mkdirSync(d,{ recursive:true })
  const log = (cwd) => JSON.stringify({cwd,message:{role:'user',content:[{type:'text',text:'Hello'},{type:'tool_result',text:'OMIT'}]}})
  for (let i=0;i<2;i++) fs.writeFileSync(path.join(logs,i+'.jsonl'),log(first))
  fs.writeFileSync(path.join(logs,'extra.jsonl'),log(second))
  fs.writeFileSync(path.join(logs,'agent-hidden.jsonl'),log(first))
  fs.writeFileSync(path.join(codex,'one.jsonl'), JSON.stringify({type:'session_meta',payload:{cwd:first}})+'\n'+JSON.stringify({type:'response_item',payload:{type:'message',role:'assistant',content:[{type:'output_text',text:'Answer'}]}}))
  const projects = new ProjectImport(home,{},dir)
  const cfg = {file:path.join(home,'config.json'),data:{}, save() { this.saved = true }}
  const {projects:found} = await projects.scan(cfg.data)
  assert.equal(found.length,2)
  assert.equal(found.find((x) => x.folder === first).selected,true)
  assert.equal(found.find((x) => x.folder === first).count,3)
  assert.equal(found.find((x) => x.folder === second).selected,false)
  assert.ok(!JSON.stringify(found).includes('Hello'))
  const arg = {folders:[first,second],agents:[{name:'Ada',area:'UI'}],provider:'glm'}
  const ids = await projects.create(cfg,arg)
  assert.equal(cfg.saved,true)
  assert.deepEqual(ids,['one','two'])
  assert.equal(cfg.data.current,'one')
  assert.equal(cfg.data.workspaces[1].parked,true)
  assert.equal(space(cfg.data,ids[0]).agents.find((a) => a.name === 'ada').cwd,first)
  assert.deepEqual(cfg.data.addedProviders,['glm'])
  const threads = await projects.read(ids[0])
  assert.equal(threads.length,3)
  assert.ok(!JSON.stringify(threads).includes('OMIT'))
  assert.equal((await projects.scan(cfg.data)).projects.length,0)
  await assert.rejects(projects.create(cfg,arg),/already/)
  const fresh = new ProjectImport(path.join(dir,'fresh'),{},dir)
  await fresh.scan({})
  await fresh.create({file:path.join(dir,'fresh','config.json'),data:{},save(){}},{...arg,archive:false})
  assert.deepEqual(await fresh.read('one'),[])
})
