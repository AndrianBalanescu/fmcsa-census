// Named regression cases for the carrier filter guards.
// Run from web/: bun run check:filters
import { carshipHas, censusClauses, safetyClauses } from '../app/composables/carrierSql'

const expect = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message)
}

// A huge "within" day count must build a date, not throw RangeError. It reads as
// the 100-year cap, which against this snapshot is every row.
const huge = safetyClauses([{ id: 'last_insp_date', kind: 'age', field: 'last_insp_date', op: 'within', days: Number.MAX_SAFE_INTEGER }], '')
expect(huge.length === 1 && /DATE '\d{4}-\d{2}-\d{2}'/.test(huge[0]!), `huge within built no date: ${huge[0]}`)
expect(!huge[0]!.includes('NaN'), `huge within produced NaN: ${huge[0]}`)

// A negative or non-finite day count matches nobody.
expect(safetyClauses([{ id: 'last_insp_date', kind: 'age', field: 'last_insp_date', op: 'within', days: -1 }], '')[0] === 'FALSE', 'negative within must be FALSE')

// Enum letters are escaped where the SQL is built, even if a caller bypasses the decoder.
const escaped = censusClauses([{ id: 'op', kind: 'op', values: ["X' OR '1'='1" as never] }], '')[0]!
expect(escaped.includes("''"), `op letter was not escaped: ${escaped}`)
expect(!/X' OR/.test(escaped), `op letter broke out of the string: ${escaped}`)

// A malformed date filter fails loudly instead of interpolating.
let threw = false
try {
  censusClauses([{ id: 'add_date', kind: 'date', field: 'add_date', op: 'after', day: "20240101' OR 1=1--" }], '')
} catch {
  threw = true
}
expect(threw, 'malformed date filter did not throw')

// A carship value that is not one uppercase letter fails loudly.
for (const bad of ['c', 'CB', '%']) {
  threw = false
  try {
    carshipHas('carship', bad)
  } catch {
    threw = true
  }
  expect(threw, `carship value did not throw: ${bad}`)
}

console.log('filter guards hold')
