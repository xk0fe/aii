import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import yaml from 'js-yaml'
import { NsisUpdater } from 'electron-updater/out/NsisUpdater.js'
import { GitHubProvider } from 'electron-updater/out/providers/GitHubProvider.js'
import { electronUpdater, feedFrom, offReason } from '../core/updates.js'
import { checkRelease } from '../scripts/check-release.mjs'
import { hostProtocol } from '../scripts/update-info.mjs'

const { version, productName } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)))
const repo = 'xk0fe/aii'
const baked = 'provider: github\nowner: xk0fe\nrepo: aii\nreleaseType: draft\nupdaterCacheDirName: clique-updater\n'

for (const platform of ['win32', 'darwin']) {
  const mac = platform === 'darwin'
  const manifest = mac ? 'latest-mac.yml' : 'latest.yml'
  const asset = (arch) => mac ? `${productName}-${version}-mac-${arch}.zip` : `${productName}-Setup-${version}-${arch}.exe`
  const files = ['x64', 'arm64'].map((arch) => ({
    url: asset(arch), size: arch.length, sha512: createHash('sha512').update(arch).digest('base64'),
  }))
  const info = { version, files, hostProtocol: hostProtocol() }

  test(`${platform} checks the latest published GitHub release and resolves both update artifacts`, async (t) => {
    const feed = feedFrom({ baked })
    assert.equal(offReason({ packaged: true, platform, feed, signature: 'none' }), mac ? 'unsigned' : null)
    const base = `/${repo}/releases`
    const tag = `v${version}`
    const responses = new Map([
      [`${base}.atom`, `<feed><entry><title>Development</title><link href="https://github.com${base}/tag/v99.0.0-dev.1"/></entry><entry><title>Stable</title><link href="https://github.com${base}/tag/${tag}"/></entry></feed>`],
      [`${base}/latest`, JSON.stringify({ tag_name: tag })],
      [`${base}/download/${tag}/${manifest}`, yaml.dump(info)],
    ])
    const executor = {
      async request({ hostname, path }) {
        assert.equal(hostname, 'github.com')
        assert.ok(responses.has(path), path)
        return responses.get(path)
      },
    }
    const auto = new EventEmitter()
    const provider = new GitHubProvider(yaml.load(baked), auto, { platform, executor })
    auto.checkForUpdates = async () => ({ updateInfo: await provider.getLatestVersion() })
    const updater = electronUpdater(auto, { feed, version: '0.0.1' })
    assert.deepEqual(await updater.check(), {
      version, notesUrl: `https://github.com${base}/tag/${tag}`, hostProtocol: hostProtocol(),
    })
    const resolved = provider.resolveFiles(await provider.getLatestVersion())
    assert.deepEqual(resolved.map((file) => file.url.href), files.map((f) => `https://github.com${base}/download/${tag}/${f.url}`))
    assert.equal(await electronUpdater(auto, { feed, version }).check(), null)

    if (mac) return
    // Use the real NSIS selection and unsigned package handling. Substitute
    // only the Electron application and transport, and never execute a file.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-nsis-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const appUpdateConfigPath = path.join(dir, 'app-update.yml')
    fs.writeFileSync(appUpdateConfigPath, baked)
    const nsis = new NsisUpdater(null, {
      appUpdateConfigPath, version: '0.0.1', isPackaged: true, userDataPath: dir,
      baseCachePath: dir, whenReady: async () => {}, onQuit() {},
    })
    nsis._testOnlyOptions = { platform }
    nsis.disableDifferentialDownload = true
    let downloaded
    nsis.httpExecutor = {
      ...executor,
      async download(url, file, options) {
        downloaded = url.href
        const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
        assert.equal(options.sha512, createHash('sha512').update(arch).digest('base64'))
        fs.writeFileSync(file, arch)
      },
    }
    const windows = electronUpdater(nsis, { feed, version: '0.0.1', installOnQuit: () => false })
    const newer = await windows.check()
    assert.equal(newer.version, version)
    await windows.download(newer)
    assert.equal(downloaded, `https://github.com${base}/download/${tag}/${asset(process.arch === 'arm64' ? 'arm64' : 'x64')}`)
  })

  test(`${manifest} requires both architectures, the correct embedded feed and intact files`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clique-release-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const write = (name, text) => {
      const file = path.join(dir, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
    for (const arch of ['x64', 'arm64']) {
      const suffix = arch === 'arm64' ? '-arm64' : ''
      const resources = mac ? `mac${suffix}/${productName}.app/Contents/Resources` : `win${suffix}-unpacked/resources`
      write(`${resources}/app-update.yml`, baked)
      write(asset(arch), arch)
      write(`${asset(arch)}.blockmap`, 'map')
      if (mac) write(asset(arch).replace('.zip', '.dmg'), 'dmg')
    }
    const check = (target = repo) => checkRelease(mac ? 'mac' : 'win', target, dir)
    write(manifest, yaml.dump(info))
    await check()
    if (!mac) {
      await checkRelease('win', repo, dir, { SIGN_WIN: 'unsigned' })
      await assert.rejects(checkRelease('win', repo, dir, { SIGN_WIN: 'pfx' }), /missing update publisher/)
      for (const folder of ['win-unpacked', 'win-arm64-unpacked']) {
        write(`${folder}/resources/app-update.yml`, baked + 'publisherName: [Example]\n')
      }
      await checkRelease('win', repo, dir, { SIGN_WIN: 'azure', AZURE_SIGN_PUBLISHER: 'Example' })
      await assert.rejects(checkRelease('win', repo, dir, { SIGN_WIN: 'azure', AZURE_SIGN_PUBLISHER: 'Wrong' }), /resources/)
    }
    await assert.rejects(check('other/repo'), /resources/i)
    write(manifest, yaml.dump({ ...info, files: files.slice(0, 1) }))
    await assert.rejects(check(), /missing update assets/)
    write(manifest, yaml.dump(info))
    write(asset('x64'), 'bad')
    await assert.rejects(check(), /x64/)
  })
}
