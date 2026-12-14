import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ProviderManager, installer } from '../core/provider-manager.js'

test('only an identified, out-of-date CLI is eligible for automatic update', async () => {
  let location = '/opt/node_modules/@openai/codex/bin/codex.js'
  const ran = []
  const manager = new ProviderManager({locate:id => id === 'codex' ? location : null, lookup:async () => '2.0.0',
    run:async (exe,args) => ran.push([exe,...args])})
  const row = (await manager.check({clis:[{id:'codex',version:'1.0.0'}]})).find((r) => r.id === 'codex')
  assert.equal(row.update,true)
  assert.deepEqual(ran,[])
  await manager.perform('codex')
  assert.deepEqual(ran,[['npm','install','-g','@openai/codex@latest']])
  location = '/an/unknown/codex'
  await assert.rejects(manager.perform('codex'),/original installer/)
  await assert.rejects(manager.perform('codex',true),/original installer/)
  await assert.rejects(manager.perform('__proto__',true),/Unknown/)
  assert.equal(installer('claude','/foo/claude'),null)
  assert.deepEqual(installer('codex','/opt/homebrew/Caskroom/codex/1/codex'),['brew','upgrade','--cask','codex'])
  assert.deepEqual(installer('claude','/Users/demo/.local/share/claude/versions/1.0.0'),['claude','update'])
  assert.equal(installer('opencode','/user/.pnpm/node_modules/opencode-ai/bin/opencode'),null)
  await manager.perform('pi',true)
  assert.equal(ran.length,2)
})
