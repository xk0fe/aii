import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { SYSTEM_AGENT_AVATAR } from '../core/system-agent.js'

// Exercise the renderer exactly as the app loads it, without starting Electron.
const desktop = path.resolve(import.meta.dirname, '..')
const bundled = (file) => assert.ok(fs.existsSync(path.join(desktop, '../shared/portraits', file)), file)
let defs = ''
const ui = vm.createContext({
  document: { getElementById: () => defs, body: { insertAdjacentHTML: (_, svg) => { defs = svg } } },
})
vm.runInContext(fs.readFileSync(path.join(desktop, 'ui/avatar.js'), 'utf8') + '\nthis.portraitOf = portraitOf; this.looks = FELT_LOOKS; this.bodies = PARTS.body', ui)

test('the six felt looks follow appearance through renames and clones, including Q', () => {
  assert.deepEqual(Object.keys(ui.looks), ['q', 'iris', 'milo', 'june', 'ada', 'theo'])
  assert.equal(ui.portraitOf(SYSTEM_AGENT_AVATAR), 'q')
  for (const [name, spec] of Object.entries(ui.looks)) {
    bundled(name + '.png')
    const avatar = { ...spec, seed: 'another name' }
    const html = ui.avatarHTML({ name: 'new@studio', avatar, status: 'working' }, { size: 32 })
    assert.ok(html.includes('/portraits/' + name + '.png'))
    assert.match(html, /pose-laptop/)
    assert.equal(ui.portraitOf({ ...avatar, cheeks: !spec.cheeks }), undefined)
    assert.equal(ui.portraitOf({ ...avatar, color: 'purple' }), undefined)
    assert.equal(ui.portraitOf({ ...avatar, hat: 'crown' }), undefined)
    assert.equal(ui.portraitOf({ ...avatar, mouth: 'o' }), undefined)
    assert.equal(ui.portraitOf({ ...avatar, eyes: 'line' }), undefined)
  }
})

test('every custom body has a matching mask and wool texture, and sleeping keeps the pose', () => {
  for (const body of ui.bodies) {
    bundled(body + '-mask.png')
    bundled(body + '.png')
    const html = ui.avatarHTML({ name: 'A', avatar: { body, color: 'blue' }, on: false, status: 'off' }, { size: 90, pose: 'sleep' })
    assert.match(html, /pose-sleep asleep/)
    assert.ok(html.includes('mask="url(#av-' + body + ')"'))
    assert.ok(defs.includes('/portraits/' + body + '-mask.png'))
    assert.ok(html.includes('/portraits/' + body + '.png'))
  }
  const html = ui.avatarHTML({ name: 'unknown', avatar: { body: '../private' } })
  assert.ok(!html.includes('private'))
  assert.ok(html.includes('/portraits/blob.png'))
})
