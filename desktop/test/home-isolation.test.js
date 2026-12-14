// The runner must establish a sandbox before static imports resolve.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { HOME } from '../core/home.js'

test('static imports never point tests at either personal settings folder', () => {
  assert.notEqual(HOME,path.join(os.homedir(),'.clique'))
  assert.notEqual(HOME,path.join(os.homedir(),'.crew'))
  assert.ok(HOME)
})
