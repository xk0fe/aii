import { test } from 'node:test'
import assert from 'node:assert/strict'
import { limitsFrom } from '../core/context.js'

test('limits keep per-model weekly windows, valid percentage and future reset only', () => {
  assert.deepEqual(limitsFrom({rate_limits:{seven_day_fable:{used_percentage:66,resets_at:200},seven_day_test:{used_percentage:33,resets_at:9}}},10000),
    [{id:'seven_day_fable', label:'Weekly · Fable', pct:66, resetsAt:200000}])
})
