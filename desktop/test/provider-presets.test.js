import { test } from 'node:test'
import assert from 'node:assert/strict'
import { providersFrom, checkProvider, expandEnv } from '../core/providers.js'
const { signsIn } = await import('../core/accounts.js')

test('gateway profiles require their own key and never borrow subscription login', async () => {
  const all = providersFrom({})
  for (const id of ['deepseek','openrouter','minimax']) {
    const p = all[id]
    assert.equal(p.cli,'claude')
    assert.equal(signsIn(p),false)
    const key = p.needs[0]
    assert.equal((await checkProvider(id,{env:{}})).key,false)
    assert.equal((await checkProvider(id,{env:{[key]:'key'}})).key,true)
    assert.ok(p.models.length)
    assert.match(p.env.ANTHROPIC_BASE_URL,/^https:/)
    const was = process.env[key]
    try {
      process.env[key] = 'only-this'
      const env = expandEnv(p.env)
      assert.deepEqual([env.ANTHROPIC_API_KEY,env.ANTHROPIC_AUTH_TOKEN,env.CLAUDE_CODE_OAUTH_TOKEN].filter(Boolean),['only-this'])
    } finally { if (was === undefined) delete process.env[key]; else process.env[key] = was }
  }
})
