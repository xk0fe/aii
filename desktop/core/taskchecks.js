// Parse only bounded test details, never save a terminal transcript. An unknown outcome isn't a pass.
export function checkResult(e) {
  const input = e.tool_input ?? {}
  const command = String(input.command ?? input.cmd ?? '')
  const name = /\b(lint|eslint|ruff)\b/.test(command) ? 'Lint'
    : /\b(typecheck|tsc|mypy)\b/.test(command) ? 'Type check'
    : /\b(build|xcodebuild)\b/.test(command) ? 'Build'
    : /\bplaywright\b/.test(command) ? 'Browser tests' : 'Tests'
  const r = e.tool_response ?? e.tool_result ?? {}
  const output = (typeof r === 'string' ? r : [r.stdout, r.stderr, r.output].filter(Boolean).join('\n')).slice(-250000).replace(/\x1b\[[\d;]*m/g, '')
  const code = r.exitCode ?? r.exit_code ?? r.code
  const tests = []
  let passed, failed, duration, current
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim().slice(0, 500)
    const tap = /^(not ok|ok)\s+\d+\s*[-–]?\s*(.+)/.exec(line)
    const spec = /^([✓✔✗✘✖×])\s+(.+?)(?:\s+\(?([\d.]+)\s*ms\)?)?$/.exec(line)
    const go = /^--- (PASS|FAIL): (.+?) \(([\d.]+)s\)/.exec(line)
    const py = /^(\S+::\S+)\s+(PASSED|FAILED)/.exec(line)
    const m = tap || spec || go
    if (m || py) {
      current = null
      if (/# (?:SKIP|TODO)\b/i.test(line)) continue
      const ok = py ? py[2] === 'PASSED' : /^(?:ok|✓|✔|PASS)$/.test(m[1])
      current = { ok, name: (py ? py[1] : m[2]).slice(0, 160) }
      if (m?.[3]) current.ms = Number(m[3]) * (go ? 1000 : 1)
      tests.push(current)
      continue
    }
    const timing = /^duration_ms:\s*([\d.]+)/.exec(line)
    if (timing && current) current.ms = Number(timing[1])
    const mocha = /^(\d+) (passing|failing)\b/.exec(line)
    if (mocha) {
      if (mocha[2] === 'passing') passed = Number(mocha[1])
      else failed = Number(mocha[1])
      continue
    }
    const summary = /^(?:#|ℹ)\s*(pass|fail|duration_ms)\s+([\d.]+)/.exec(line)
    if (summary) {
      if (summary[1] === 'pass') passed = Number(summary[2])
      if (summary[1] === 'fail') failed = Number(summary[2])
      if (summary[1] === 'duration_ms') duration = Number(summary[2])
      current = null
    } else if (/^(?:Tests?\s*:?\s+|=+\s*|\d+ (?:passed|failed)\b)/i.test(line)) {
      const pass = /(\d+) passed/.exec(line)
      const fail = /(\d+) failed/.exec(line)
      if (pass || fail) {
        passed = Number(pass?.[1] ?? 0)
        failed = Number(fail?.[1] ?? 0)
        current = null
      }
    } else if (current && !current.ok && !timing && line && !/^(?:---|\.\.\.)$/.test(line)) {
      const details = current.output ??= []
      if (details.length < 6) details.push(line.slice(0, 200))
    }
  }
  // A few individual successes do not prove that a run completed.
  const success = code === 0 || passed > 0 || (/\bgo test\b/.test(command) && /^ok\s+\S+\s+(?:[\d.]+s|\(cached\))/m.test(output))
  if (tests.length) {
    failed ??= tests.filter((t) => !t.ok).length
    passed ??= tests.filter((t) => t.ok).length
  }
  const badExit = Number.isFinite(Number(code)) && Number(code) !== 0
  const broken = r.interrupted || r.is_error || badExit || failed > 0 ||
    /^(?:FAIL\b|npm (?:ERR!|error)\s|Error: Cannot find module)/im.test(output)
  const ok = broken ? false : success ? true : null
  const result = { name, ok, passed, failed, status: ok === null ? 'unknown' : ok ? 'passed' : 'failed' }
  if (duration > 0) result.ms = Math.round(duration)
  if (tests.length) {
    result.tests = tests.sort((a, b) => Number(a.ok) - Number(b.ok)).slice(0, 200)
    result.more = Math.max(0, tests.length - 200)
  }
  return result
}
