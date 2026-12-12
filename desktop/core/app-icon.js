// Local to this computer. Each sheet contains CLI, cli, C and Q in reading order.
// Only these keys can select artwork. The renderer never supplies image data or a path.
import path from 'node:path'

const DYES = {
  q: null, // Q's raspberry wool is the original material
  iris: [1.11, .29, .57],
  june: [1.1, .52, .31],
  theo: [.65, .86, .09],
  ada: [.06, .87, .64],
  milo: [.08, .61, 1.06],
}
const LETTERS = ['CLI', 'cli', 'C', 'Q']
const TEXTURES = ['fluffy', 'knit', 'felt']
export const DEFAULT_ICON = { color: 'q', letters: 'cli', texture: 'fluffy' }

// The generator and the running app both read the same four squares.
export function iconTile(sheet, letters) {
  const n = LETTERS.indexOf(letters)
  const cell = sheet.getSize().width / 2
  return sheet.crop({ x: (n % 2) * cell, y: Math.floor(n / 2) * cell, width: cell, height: cell })
}

export function iconChoice(value) {
  if (typeof value?.color !== 'string' || !Object.hasOwn(DYES, value.color) || !LETTERS.includes(value.letters) || !TEXTURES.includes(value.texture)) return null
  return { color: value.color, letters: value.letters, texture: value.texture }
}

export const sameIcon = (a, b) => a.color === b.color && a.letters === b.letters && a.texture === b.texture

export function saveIcon(config, value) {
  const choice = iconChoice(value)
  if (!choice) throw new Error('Choose one of the available app icons.')
  const before = config.data.appIcon
  if (sameIcon(choice, DEFAULT_ICON)) delete config.data.appIcon
  else config.data.appIcon = choice
  try {
    config.save()
  } catch (err) {
    if (before === undefined) delete config.data.appIcon
    else config.data.appIcon = before
    throw err
  }
  return choice
}

// NativeImage bitmaps are premultiplied BGRA. Reuse the shipping icon's exact silhouette
// and shadow. Pink fibers have more blue than green, unlike the cream yarn and its stitches.
export function dyeTile(base, pixels, side, tile, color) {
  const dye = DYES[color]
  const inset = (side - tile) / 2
  for (let y = 0; y < tile; y++) {
    let i = ((y + inset) * side + inset) * 4
    for (let x = 0; x < tile; x++, i += 4) {
      const j = pixels ? (y * tile + x) * 4 : i
      const src = pixels ?? base
      const b = src[j], g = src[j + 1], r = src[j + 2]
      const alpha = base[i + 3]
      if (alpha < 96) continue // outside the tile
      const k = pixels ? alpha / 255 : 1
      const pink = dye && r > g ? Math.min(1, Math.max(0, (b - g) * 4 / (r - g) + .48)) : 0
      if (pink) {
        const chroma = (r - g) * pink
        base[i] = Math.min(alpha, Math.round((b + (g - b) * pink + chroma * dye[2]) * k))
        base[i + 1] = Math.min(alpha, Math.round((g + chroma * dye[1]) * k))
        base[i + 2] = Math.min(alpha, Math.round((r + chroma * (dye[0] - 1)) * k))
      } else if (pixels) {
        base[i] = Math.round(b * k)
        base[i + 1] = Math.round(g * k)
        base[i + 2] = Math.round(r * k)
      }
    }
  }
  return base
}

export function iconRenderer(nativeImage, root) {
  const images = new Map()
  function read(file) {
    if (!images.has(file)) {
      const image = nativeImage.createFromPath(path.join(root, file))
      if (image.isEmpty()) throw new Error('Couldn’t load the app icon artwork.')
      images.set(file, image)
    }
    return images.get(file)
  }
  return (value, side = 768) => {
    const choice = iconChoice(value)
    if (!choice) throw new Error('Choose one of the available app icons.')
    const { color, letters, texture } = choice
    // Keep the original uppercase artwork available alongside the lowercase default.
    const upper = texture === 'fluffy' && letters === 'CLI'
    const original = read(upper ? 'ui/app-icons/uppercase.png' : 'assets/icon.png').resize({ width: side, quality: 'best' })
    const ready = upper || (texture === DEFAULT_ICON.texture && letters === DEFAULT_ICON.letters)
    if (ready && color === DEFAULT_ICON.color) return original
    const tile = Math.round(side * 824 / 1024 / 2) * 2
    let pixels = null
    if (!ready) {
      const sheet = read(`ui/app-icons/${texture}.jpg`)
      pixels = iconTile(sheet, letters).resize({ width: tile, quality: 'best' }).toBitmap()
    }
    const data = dyeTile(original.toBitmap(), pixels, side, tile, color)
    return nativeImage.createFromBitmap(data, { width: side, height: side })
  }
}
