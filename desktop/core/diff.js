// What changed between two texts, line by line, as the hunks a review reads: the lines that went, the lines that came,
// and a few unchanged ones around them. core/changes.js makes one for each file a task changed. No Electron in here.

export const CONTEXT = 3 // unchanged lines kept on each side of a change
export const MAX_STEPS = 6000 // changes looked for before two texts count as too different to line up
export const LINE_MAX = 600 // a line longer than this (minified code, a data file) is cut where it's shown

// A text's lines. Its last line counts whether or not a newline ends it.
export function linesOf(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  if (lines.length && lines.at(-1) === '') lines.pop()
  return lines
}

// Myers' shortest edit script over what's left once the lines both texts start and end with are set aside (most edits
// are a few lines in a long file). -> [[' ' | '-' | '+', index in a, index in b]], or null when there are more than
// MAX_STEPS changes: the two don't line up, and the caller shows one going and the other coming.
function script(a, b) {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, MAX_STEPS)
  const size = 2 * max + 1
  const trace = []
  let v = new Int32Array(size)
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1])
      let x = down ? v[max + k + 1] : v[max + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) (x++, y++)
      v[max + k] = x
      if (x >= n && y >= m) return walk(trace, a, b, max, d)
    }
    v = v.slice()
  }
  return null
}

// Back along the path Myers found, from the end to the start.
function walk(trace, a, b, max, d) {
  const out = []
  let x = a.length
  let y = b.length
  for (; d > 0; d--) {
    const v = trace[d]
    const k = x - y
    const down = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1])
    const fromK = down ? k + 1 : k - 1
    const fromX = v[max + fromK]
    const fromY = fromX - fromK
    while (x > fromX && y > fromY) out.push([' ', --x, --y])
    if (down) out.push(['+', x, --y])
    else out.push(['-', --x, y])
  }
  while (x > 0 && y > 0) out.push([' ', --x, --y])
  return out.reverse()
}

const cut = (line) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}…` : line)

// before, after: two texts (null for a file that wasn't there). -> { added, removed, hunks }, where a hunk is
// { a, b, lines }: the line it starts at in each text (from 1) and its lines as [sign, text], sign one of ' ', '-', '+'.
// Nothing changed: no hunks.
export function diffLines(before, after, { context = CONTEXT } = {}) {
  const a = linesOf(before)
  const b = linesOf(after)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const midA = a.slice(head, a.length - tail)
  const midB = b.slice(head, b.length - tail)
  const steps = script(midA, midB) ?? [...midA.map((_, i) => ['-', i, 0]), ...midB.map((_, i) => ['+', midA.length, i])]
  // every line of both, in order, with where it sits in each text
  const all = [
    ...a.slice(0, head).map((_, i) => [' ', i, i]),
    ...steps.map(([sign, x, y]) => [sign, x + head, y + head]),
    ...a.slice(a.length - tail).map((_, i) => [' ', a.length - tail + i, b.length - tail + i]),
  ]
  const hunks = []
  let added = 0
  let removed = 0
  let hunk = null
  let quiet = 0 // unchanged lines since the last change
  for (const [i, [sign, x, y]] of all.entries()) {
    if (sign === ' ') {
      quiet++
      if (hunk && quiet <= context) hunk.lines.push([' ', cut(a[x])])
      else if (hunk && quiet > 2 * context) hunk = null // far enough from the last change: the next one starts another
      else if (hunk) hunk.pending.push([' ', cut(a[x])])
      continue
    }
    if (!hunk) {
      // the unchanged lines just before it come along
      const from = Math.max(0, i - Math.min(context, quiet))
      const lead = all.slice(from, i)
      hunk = { a: (lead[0]?.[1] ?? x) + 1, b: (lead[0]?.[2] ?? y) + 1, lines: lead.map(([, lx]) => [' ', cut(a[lx])]), pending: [] }
      hunks.push(hunk)
    } else if (hunk.pending.length) {
      hunk.lines.push(...hunk.pending) // two changes close together are one hunk, with what's between them
    }
    hunk.pending = []
    quiet = 0
    if (sign === '-') (removed++, hunk.lines.push(['-', cut(a[x])]))
    else (added++, hunk.lines.push(['+', cut(b[y])]))
  }
  for (const h of hunks) delete h.pending
  return { added, removed, hunks }
}
