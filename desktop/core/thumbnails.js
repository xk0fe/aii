// Only Electron's main process owns the cache. The source (and any credentials needed to
// read it) stays there. A cold thumbnail may need the original once, never on a cache hit.
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { FILE_MAX, imageSize, probe } from './attachments.js'
import { replaceFileAsync, sweepFiles, CACHE_DAYS } from './keep.js'

const hash = (key) => createHash('sha256').update(key).digest('hex')
const jpeg = (bytes) => `data:image/jpeg;base64,${bytes.toString('base64')}`
let cache
export function installThumbnails(nativeImage, home) {
  const dir = path.join(home, 'cache', 'thumbs')
  sweepFiles(dir, { days: CACHE_DAYS })
  cache = thumbnailCache(dir, nativeImage)
}

export function remoteThumbnail(key, read) {
  return cache(key, async () => {
    const src = await read()
    const match = /^data:image\/(jpeg|png|webp|gif);base64,/.exec(src)
    if (!match) throw new Error('The repository did not return a supported image.')
    return { bytes: Buffer.from(src.slice(match[0].length), 'base64'), ext: match[1] }
  })
}

export async function localThumbnail(file) {
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size > FILE_MAX) throw new Error('This attachment is unavailable.')
  return cache(JSON.stringify([file, stat.size, stat.mtimeMs]), async () => ({ file, ext: path.extname(file).slice(1).toLowerCase() }))
}

export function thumbnailCache(dir, nativeImage) {
  const pending = new Map()
  async function get(key, read) {
    const dest = path.join(dir, key)
    const saved = await fs.readFile(dest).catch(() => null)
    if (saved && imageSize(saved, 'jpeg')) return jpeg(saved)
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    const { bytes, file, ext } = await read()
    const meta = file && probe(file)
    const size = file ? (meta.w && meta.h ? meta : null) : imageSize(bytes, ext)
    if ((!size && meta?.kind !== 'image') || size?.w * size?.h > 64000000) throw new Error('Invalid or oversized image.')
    let image
    if (['jpg', 'jpeg', 'png'].includes(ext)) {
      image = file ? nativeImage.createFromPath(file) : nativeImage.createFromBuffer(bytes)
    } else {
      // Electron's buffer decoder handles PNG and JPEG. Use the system thumbnailer for
      // WebP, animated GIF and other local formats. Never persist the original here.
      const temp = !file && path.join(dir, `${randomUUID()}.${ext}`)
      try {
        if (temp) await fs.writeFile(temp, bytes, { mode: 0o600 })
        const scale = size ? Math.min(1, 480 / Math.max(size.w, size.h)) : 1
        image = await nativeImage.createThumbnailFromPath(file || temp, {
          width: size ? Math.max(1, Math.round(size.w * scale)) : 480,
          height: size ? Math.max(1, Math.round(size.h * scale)) : 480,
        })
      } finally {
        if (temp) await fs.unlink(temp).catch(() => {})
      }
    }
    if (image.isEmpty()) throw new Error('This picture could not be decoded.')
    const { width, height } = image.getSize()
    if (Math.max(width, height) > 480) image = image.resize(width > height ? { width: 480 } : { height: 480 })
    const data = image.toJPEG(85)
    await replaceFileAsync(dest, data).catch(() => {}) // a full disk must not hide the picture
    return jpeg(data)
  }
  return (source, read) => {
    const key = hash(source)
    if (!pending.has(key)) pending.set(key, get(key, read).finally(() => pending.delete(key)))
    return pending.get(key)
  }
}
