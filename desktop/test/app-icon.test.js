import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Config } from '../core/config.js'
import { DEFAULT_ICON, iconChoice, iconTile, saveIcon, dyeTile } from '../core/app-icon.js'

const sky = { color: 'milo', letters: 'cli', texture: 'knit' }

test('the shipping icon and reset use lowercase cli, while uppercase CLI remains a distinct choice', () => {
  assert.deepEqual(DEFAULT_ICON, { color: 'q', letters: 'cli', texture: 'fluffy' })
  const sheet = { getSize: () => ({ width: 1254 }), crop: (bounds) => bounds }
  assert.deepEqual(iconTile(sheet, DEFAULT_ICON.letters), { x: 627, y: 0, width: 627, height: 627 })
  assert.ok(fs.existsSync(new URL('../ui/app-icons/uppercase.png', import.meta.url)))
  const config = { data: {}, save() {} }
  const upper = { ...DEFAULT_ICON, letters: 'CLI' }
  saveIcon(config, upper)
  assert.deepEqual(config.data.appIcon, upper)
  saveIcon(config, DEFAULT_ICON)
  assert.deepEqual(config.data, {})
})

test('all six palette colors, four letterings and three fabrics are available', () => {
  for (const color of ['q', 'iris', 'theo', 'ada', 'milo', 'june']) {
    assert.ok(fs.existsSync(new URL(`../../shared/portraits/${color}.png`, import.meta.url)))
    for (const texture of ['fluffy', 'knit', 'felt']) {
      assert.ok(fs.existsSync(new URL(`../ui/app-icons/${texture}.jpg`, import.meta.url)))
      for (const letters of ['CLI', 'cli', 'C', 'Q']) {
        const choice = { color, letters, texture }
        assert.deepEqual(iconChoice(choice), choice)
      }
    }
  }
})

test('icon choices only accept bundled artwork and discard unrelated fields', () => {
  for (const value of [undefined, null, 'q', {}, { ...sky, color: 'constructor' }, { ...sky, texture: '../../secret' }, { ...sky, letters: 'Cli' }]) {
    assert.equal(iconChoice(value), null)
    assert.throws(() => saveIcon({}, value), /Choose/)
  }
  assert.deepEqual(iconChoice({ ...sky, file: 'something.png' }), sky)
})

test('an icon survives a restart, a failed write leaves it alone and restoring the default removes only the icon', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-icon-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'config.json')
  const config = new Config(file, { theme: 'dark' })
  config.load()
  saveIcon(config, sky)
  const next = new Config(file, {})
  next.load()
  assert.deepEqual(next.data.appIcon, sky)
  const saved = fs.readFileSync(file)
  fs.writeFileSync(file, '{')
  assert.throws(() => saveIcon(next, DEFAULT_ICON))
  assert.deepEqual(next.data.appIcon, sky)
  assert.equal(fs.readFileSync(file, 'utf8'), '{')
  fs.writeFileSync(file, saved)
  next.load()
  saveIcon(next, DEFAULT_ICON)
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { theme: 'dark' })
})

test('the dye changes the wool while keeping the cream lettering and the Mac mask', () => {
  const pink = [100, 12, 241, 255], cream = [221, 244, 252, 255], shadow = [0, 0, 0, 18]
  const base = Buffer.from([...pink, ...cream, ...shadow, ...pink])
  const result = dyeTile(base, null, 2, 2, 'milo')
  assert.ok(result[0] > result[2])
  assert.deepEqual([...result.subarray(4, 12)], [...cream, ...shadow])
})
