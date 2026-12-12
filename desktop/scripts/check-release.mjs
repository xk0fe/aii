// Check what an installed app will read, including both architectures. Run on the
// build runner before uploading any installers or metadata to the draft.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { feedFrom } from '../core/updates.js'
import { hostProtocol } from './update-info.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const { version, productName } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

export async function checkRelease(platform, repo, dir = path.join(root, 'release'), signing = {}) {
  assert.ok(platform === 'mac' || platform === 'win', 'expected mac or win')
  assert.ok(repo, 'missing RELEASE_REPO')
  const mac = platform === 'mac'
  const manifest = mac ? 'latest-mac.yml' : 'latest.yml'
  const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8')
  const info = yaml.load(read(manifest))
  assert.equal(info.version, version, manifest)
  assert.equal(info.hostProtocol, hostProtocol(), manifest)
  const expected = new Set()
  for (const arch of ['x64', 'arm64']) {
    const suffix = arch === 'arm64' ? '-arm64' : ''
    const resources = mac ? `mac${suffix}/${productName}.app/Contents/Resources` : `win${suffix}-unpacked/resources`
    const baked = read(`${resources}/app-update.yml`)
    assert.equal(feedFrom({ baked })?.repo, repo, resources)
    const config = yaml.load(baked)
    assert.ok(!config.private && !config.token && !config.host, 'expected a public GitHub feed')
    assert.equal(config.channel ?? 'latest', 'latest')
    if (!mac && signing.SIGN_WIN) {
      const names = [config.publisherName].flat().filter(Boolean)
      if (signing.SIGN_WIN === 'unsigned') assert.equal(names.length, 0, resources)
      else assert.ok(names.length, `missing update publisher in ${resources}`)
      if (signing.SIGN_WIN === 'azure') assert.ok(names.includes(signing.AZURE_SIGN_PUBLISHER), resources)
    }
    expected.add(mac ? `${productName}-${version}-mac-${arch}.zip` : `${productName}-Setup-${version}-${arch}.exe`)
    if (mac) assert.ok(fs.statSync(path.join(dir, `${productName}-${version}-mac-${arch}.dmg`)).size)
  }
  for (const { url, sha512, size } of info.files) {
    assert.equal(path.basename(url), url)
    assert.ok(expected.delete(url) || (mac && url.endsWith('.dmg')), `unexpected asset ${url}`)
    const file = path.join(dir, url)
    assert.equal(fs.statSync(file).size, size, url)
    const hash = createHash('sha512')
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
    assert.equal(hash.digest('base64'), sha512, url)
    assert.ok(fs.statSync(`${file}.blockmap`).size, url)
  }
  assert.deepEqual([...expected], [], `missing update assets in ${manifest}: ${[...expected].join(', ')}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await checkRelease(process.argv[2], process.env.RELEASE_REPO, undefined, process.env)
  console.log(`Verified ${process.env.RELEASE_REPO} v${version} update feed for ${process.argv[2]} x64 and arm64`)
}
