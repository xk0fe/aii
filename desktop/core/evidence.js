// PR descriptions are untrusted Markdown. Extract image references, never embed the supplied HTML or send
// credentials to arbitrary URLs. Private repository images use the same signed-in CLI as the PR itself.
import { remoteThumbnail } from './thumbnails.js'

export function evidence(text, limit = 24) {
  const images = []
  const pattern = /!\[([^\]\n]*)\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)|<img\b[^>]*>|https:\/\/github\.com\/user-attachments\/assets\/[\da-f-]+/gi
  const body = String(text).replace(pattern, (tag, alt, src) => {
    if (images.length >= limit) return tag
    if (!src) {
      src = tag.startsWith('<') ? /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1] : tag
      alt = /\balt=["']([^"']+)["']/i.exec(tag)?.[1]
    }
    if (!src || /\.(mp4|webm|mov)(\?|$)/i.test(src)) return tag
    images.push({ alt: alt || '', src: src.replaceAll('&amp;', '&') })
    return ''
  }).replace(/^\s*\|[\s|:-]*\|\s*$/gm, '').trim()
  return { body, images }
}

const MAX = 10 * 1024 ** 2
const trusted = new Set(['github.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com', 'github-production-user-asset-6210df.s3.amazonaws.com', 'github-production-repository-file-5c1aeb.s3.amazonaws.com', 'objects.githubusercontent.com'])

// Public user attachments can redirect to GitHub's storage. Follow only known hosts, with no cookies or token.
async function attachment(url, redirects = 3) {
  if (redirects < 0 || url.protocol !== 'https:' || !trusted.has(url.host)) return null
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(12000) })
  if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
    await res.body?.cancel()
    return attachment(new URL(res.headers.get('location'), url), redirects - 1)
  }
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/') || Number(res.headers.get('content-length')) > MAX) {
    await res.body?.cancel()
    return null
  }
  const chunks = []
  let total = 0
  for await (const chunk of res.body) {
    total += chunk.length
    if (total > MAX) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function preview(forge, pull, src, thumbnail = false) {
  const repo = forge.repo
  const url = new URL(src, `https://${repo.host}/${repo.name}/blob/${pull.sha}/`)
  if (url.protocol !== 'https:' || url.username || url.password) return null
  if (thumbnail) return remoteThumbnail(JSON.stringify([repo.host, repo.name, pull.sha, url.href]), () => preview(forge, pull, src))
  let bytes
  if ((url.host === 'github.com' && url.pathname.startsWith('/user-attachments/assets/')) || url.host === 'user-images.githubusercontent.com') {
    bytes = await attachment(url)
  } else {
    const prefix = `/${repo.name}/`
    if (!url.pathname.toLowerCase().startsWith(prefix.toLowerCase())) return null
    const parts = url.pathname.slice(prefix.length).split('/')
    if (url.host === repo.host) {
      if (forge.lab && parts[0] === '-') parts.shift()
      if (!['raw', 'blob'].includes(parts.shift())) return null
    } else if (url.host !== 'raw.githubusercontent.com' || forge.lab) return null
    const ref = decodeURIComponent(parts.shift())
    if (!/^[\w./-]+$/.test(ref) || !parts.length) return null
    const file = parts.map(decodeURIComponent)
    if (file.some((v) => !v || /[/\\\0]/.test(v) || /^\.+$/.test(v))) return null
    const endpoint = forge.lab
      ? `${forge.root}/repository/files/${encodeURIComponent(file.join('/'))}`
      : `${forge.root}/contents/${file.map(encodeURIComponent).join('/')}`
    // Some CLI versions transcode binary stdout. Both APIs can return the bytes as base64.
    // GitHub's contents API omits content for larger files but still supplies the blob SHA.
    let result = await forge.api(`${endpoint}?ref=${encodeURIComponent(ref)}`)
    if (result.size > MAX) return null
    if (!forge.lab && result.encoding === 'none' && /^[a-f0-9]{40}$/.test(result.sha)) {
      result = await forge.api(`${forge.root}/git/blobs/${result.sha}`)
    }
    if (result.encoding !== 'base64' || !result.content) return null
    bytes = Buffer.from(result.content, 'base64')
  }
  if (!bytes?.length || bytes.length > MAX) return null
  const magic = bytes.subarray(0, 12).toString('latin1')
  const mime = magic.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : magic.startsWith('\xff\xd8\xff') ? 'jpeg'
    : magic.startsWith('GIF8') ? 'gif' : /^RIFF....WEBP/s.test(magic) ? 'webp' : null
  return mime && `data:image/${mime};base64,${bytes.toString('base64')}`
}
