// Named regression cases for the carrier filter guards.
// Run from web/: bun run check:filters
import { assertVehicleColumns, carshipHas, censusClauses, safetyClauses, vehicleClauses } from '../app/composables/carrierSql'
import { decodePredicates, encodeDeskQuery, predicateFromDraft, catalogItem, emptyDraft, missingVehicleColumns } from '../app/composables/useCarrierFilters'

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

// A make value with an apostrophe is escaped, not a string break.
const makeSql = vehicleClauses([{ id: 'vehicle_make', kind: 'vehicleList', field: 'make', values: ["TIMPTE, INC' OR '1'='1"] }], 'c.dot', "'carrier_vehicles.parquet'")[0]!
expect(makeSql.includes("''"), `make value was not escaped: ${makeSql}`)
expect(!/INC' OR/.test(makeSql), `make value broke out of the string: ${makeSql}`)
expect(makeSql.includes("'carrier_vehicles.parquet'"), `make clause lost the file source: ${makeSql}`)

// A trailer body value with a comma survives intact (GRAIN, CHIP, OR GRAVEL TRAILER).
const bodySql = vehicleClauses([{ id: 'trailer_body', kind: 'vehicleList', field: 'trailer_body', values: ['GRAIN, CHIP, OR GRAVEL TRAILER'] }], 'c.dot', "'carrier_vehicles.parquet'")[0]!
expect(bodySql.includes("'GRAIN, CHIP, OR GRAVEL TRAILER'"), `trailer body lost its comma: ${bodySql}`)

// A year range is inclusive on the upper bound: max 2022 matches list_min < 2023.
const yearSql = vehicleClauses([{ id: 'vehicle_year', kind: 'vehicleRange', field: 'year', min: 2020, max: 2022 }], 'c.dot', "'carrier_vehicles.parquet'")[0]!
expect(yearSql.includes('list_max(years) >= 2020') && yearSql.includes('list_min(years) < 2023'), `year range was wrong: ${yearSql}`)

// A blank year bound is unset, not a clause that matches everyone.
expect(vehicleClauses([{ id: 'vehicle_year', kind: 'vehicleRange', field: 'year' }], 'c.dot', "'carrier_vehicles.parquet'").length === 0, 'an empty year range built a clause')

// A vehicle filter on a file missing the column throws instead of matching every carrier.
let missingThrew = false
try {
  assertVehicleColumns([{ id: 'vehicle_make', kind: 'vehicleList', field: 'make', values: ['KENWORTH'] }], new Set(['dot']))
} catch {
  missingThrew = true
}
expect(missingThrew, 'a missing makes column did not throw')
expect(missingVehicleColumns([{ id: 'trailer_length', kind: 'vehicleRange', field: 'trailer_length', min: 53 }], new Set(['dot'])).includes('trailer_lengths'), 'trailer_lengths was not reported missing')

// A trailer length above the clamp reads as the 200 ft clamp.
const lengthItem = catalogItem('trailer_length')!
const draft = emptyDraft()
draft.min = '53'
draft.max = '9000'
const lengthPredicate = predicateFromDraft(lengthItem, draft)!
expect(lengthPredicate.kind === 'vehicleRange' && lengthPredicate.max === 200, `trailer length did not clamp: ${JSON.stringify(lengthPredicate)}`)

// Round-trip through the desk URL keeps the comma inside a make value and the pipe separator.
const roundList = [{
  id: 'vehicle_make' as const,
  kind: 'vehicleList' as const,
  field: 'make' as const,
  values: ['TIMPTE, INC', 'KENWORTH']
}, { id: 'vehicle_model' as const, kind: 'vehicleList' as const, field: 'model' as const, values: ['KENWORTH T680'] }]
const params = new URLSearchParams(encodeDeskQuery(roundList, null))
const back = decodePredicates(params)
const backMake = back.find(predicate => predicate.id === 'vehicle_make')
const backModel = back.find(predicate => predicate.id === 'vehicle_model')
expect(backMake?.kind === 'vehicleList' && backMake.values.length === 2 && backMake.values[0] === 'TIMPTE, INC', `make round-trip broke: ${JSON.stringify(backMake)}`)
expect(backModel?.kind === 'vehicleList' && backModel.values[0] === 'KENWORTH T680', `model round-trip broke: ${JSON.stringify(backModel)}`)

// A malformed year bound in the URL is dropped, not turned into a year filter.
const badYear = decodePredicates(new URLSearchParams('f=1&vehicle_year.gte=20X0&vehicle_year.lte='))
expect(!badYear.some(predicate => predicate.id === 'vehicle_year'), 'a malformed year built a vehicle_year predicate')

// A reversed trailer length span in the URL is dropped.
const badLen = decodePredicates(new URLSearchParams('f=1&trailer_length.gte=60&trailer_length.lte=20'))
expect(!badLen.some(predicate => predicate.id === 'trailer_length'), 'a reversed trailer length span built a predicate')

console.log('filter guards hold')
