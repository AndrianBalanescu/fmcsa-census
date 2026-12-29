// Emit the browser's filter SQL for a desk URL so the Python server port of
// the same builders can be compared against it. Run from web/:
//   bun scripts/desk-sql.ts 'st.in=TX&power_units.gte=10'
import { censusClauses, safetyClauses, sqlLiteral, vehicleClauses } from '../app/composables/carrierSql'
import { decodePredicates, encodeDeskQuery } from '../app/composables/useCarrierFilters'
import { snapshotPresetSql, isSnapshotPreset, snapshotPresetNeeds } from '../app/composables/useSnapshotPresets'
import { parseBoardStep } from '../app/composables/useBoardStep'

const raw = process.argv[2] || ''
const params = new URLSearchParams(raw)
const predicates = decodePredicates(params)
const preset = params.get('preset')
const step = parseBoardStep(params)

const safety = "'SAFETY'"
const history = "'HISTORY'"
const roadside = "'ROADSIDE'"
const vehicles = "'VEHICLES'"
const out = {
  predicates,
  census: censusClauses(predicates, 'c.'),
  safety: safetyClauses(predicates, ''),
  vehicle: vehicleClauses(predicates, 'c.dot', vehicles),
  preset: preset && isSnapshotPreset(preset)
    ? snapshotPresetSql(preset, 'c.dot', { safety, history, roadside }, 'c.')
    : '',
  step,
  roundtrip: encodeDeskQuery(predicates, null),
  search: sqlLiteral((params.get('q') || '').toUpperCase()),
}
console.log(JSON.stringify(out))
