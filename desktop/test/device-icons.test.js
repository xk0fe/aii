// The Computers sheet and the other places that show a device use the same local preferences.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const common = fs.readFileSync(new URL('../ui/common.js', import.meta.url), 'utf8')
function renderer(items = new Map()) {
  const localStorage = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key) }
  const context = { localStorage, document: { addEventListener() {}, querySelector() {}, documentElement: { dataset: {} } }, window: { addEventListener() {} }, addEventListener() {} }
  return vm.runInNewContext(common + ';({ computerIcon, computerKey, deviceChoice, saveDeviceChoice, deviceEmoji, ICONS })', context)
}

test('a local rename, a linked computer and a phone with the same identifier keep their own icons across reloads', () => {
  const items = new Map()
  const { computerKey, saveDeviceChoice } = renderer(items)
  saveDeviceChoice(computerKey(''), '🚀')
  saveDeviceChoice(computerKey('studio'), 'terminal')
  saveDeviceChoice('phone.studio', '🇧🇷')
  const { computerIcon, deviceChoice, ICONS } = renderer(items)
  assert.match(computerIcon('MacBook', ''), /🚀/)
  assert.equal(computerIcon('Studio', 'studio'), ICONS.terminal)
  assert.equal(deviceChoice('phone.studio'), '🇧🇷')
  assert.equal(computerIcon('Studio'), ICONS.desktop, 'a nearby computer has no preference')
  saveDeviceChoice(computerKey(''), '')
  assert.equal(computerIcon('MacBook', ''), ICONS.laptop)
  assert.equal(computerIcon('Studio', 'studio'), ICONS.terminal)
})

test('custom icons accept a single emoji and ignore invalid saved choices', () => {
  const { computerIcon, computerKey, deviceEmoji, saveDeviceChoice, ICONS } = renderer()
  for (const emoji of ['👩🏽‍💻', '🇧🇷', '🏳️‍🌈', '1️⃣', '❤️']) assert.equal(deviceEmoji(emoji), emoji)
  assert.equal(deviceEmoji('❤'), '❤️')
  for (const value of ['', 'x', '1', '🚀🚀', 'fox', '<svg>', 'constructor']) {
    assert.equal(deviceEmoji(value), '')
    saveDeviceChoice(computerKey(''), value)
    assert.equal(computerIcon('Studio', ''), ICONS.desktop)
  }
})
