// Per-task limits are measured from provider reports and completed work
// intervals. They gate subsequent work, never kill an in-flight CLI.
export function taskPolicy(input) {
  if (!input) return
  const p = {}
  if (['economy','balanced','quality'].includes(input.route)) p.route = input.route
  for (const [key,max] of Object.entries({ tokens:1e9, minutes:10080, agents:100 })) {
    if (input[key] == null || input[key] === '') continue
    const n = Number(input[key])
    if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error(`Choose between 1 and ${max} ${key}.`)
    p[key] = n
  }
  return Object.keys(p).length ? p : undefined
}

export function budgetReason(t) {
  const p = t.policy
  if (!p) return
  if (p.tokens && t.spent?.tokens >= p.tokens) return `${p.tokens.toLocaleString()} tokens`
  if (p.minutes) {
    const ms = (t.time?.spans ?? []).reduce((n,x) => x.k === 'work' ? n + x.ms : n,0)
    if (ms >= p.minutes * 60000) return `${p.minutes} agent minutes`
  }
}

// A preference among equally good area matches with similar quota headroom.
// Explicit choices and the existing triage workflow take priority.
export function effortRank(a) {
  const effort = { off:0, minimal:0, low:1, medium:2, high:3, xhigh:4, max:5 }[a.effort]
  if (typeof effort === 'number') return effort
  if (/haiku|mini|flash|turbo|nano/i.test(a.model)) return 1
  if (/opus|fable|\bpro\b/i.test(a.model)) return 3
  return 2
}
export function policyText(p) {
  if (!p) return ''
  return [p.route, p.tokens && p.tokens+' tokens', p.minutes && p.minutes+' agent minutes', p.agents && p.agents+' teammates including the lead'].filter(Boolean).join(' · ')
}
