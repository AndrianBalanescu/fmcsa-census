<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CarrierChange } from '~/composables/useDuckDB'
import {
  isIdentityChange,
  isFilingChange
} from '~/composables/useCarrierChanges'
import {
  operationLabel,
  safetyRatingLabel,
  authorityLabel,
  flagLabel
} from '~/composables/useFieldLabels'
import { formatInsurance } from '~/composables/useCarrierPresentation'

const props = defineProps<{
  changes: CarrierChange[]
  loadedCount: number
  summaryTotal: number
  truncated: boolean
}>()

const lane = ref<'all' | 'identity' | 'filing'>('all')

function day(value: string | null): string {
  if (!value) return ''
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 10)
  return parsed.toISOString().slice(0, 10)
}

function show(name: 'identity' | 'filing') {
  return lane.value === 'all' || lane.value === name
}

function fleetStep(change: CarrierChange): string {
  const was = change.old_value == null || change.old_value.trim() === '' ? '—' : change.old_value
  const now = change.new_value == null || change.new_value.trim() === '' ? '—' : change.new_value
  if (change.category !== 'fleet' || change.change_type === 'mcs150_mileage_year_changed') return `${was} → ${now}`
  const oldN = Number(change.old_value)
  const newN = Number(change.new_value)
  if (!Number.isFinite(oldN) || !Number.isFinite(newN)) return `${was} → ${now}`
  const delta = newN - oldN
  if (delta === 0) return '0'
  return delta > 0 ? `+${delta}` : String(delta)
}

const identityRows = computed(() => props.changes.filter(isIdentityChange))
const filingRows = computed(() => props.changes.filter(row => isFilingChange(row) && !isIdentityChange(row)))

const otherRows = computed(() => props.changes.filter(row =>
  !isIdentityChange(row) && !isFilingChange(row) && row.category !== 'crash' && row.category !== 'inspection'
))

function filingValue(change: CarrierChange, raw: string | null): string {
  if (raw === null || raw.trim() === '') return 'Not on file'
  if (change.change_type === 'mcs150_date_changed' && /^\d{8}$/.test(raw.trim())) {
    const text = raw.trim()
    const d = new Date(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T00:00:00Z`)
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    }
  }
  if (change.category === 'carrier_status') {
    if (raw === 'A') return 'Active'
    if (raw === 'I') return 'Inactive'
    if (raw === 'P') return 'Pending'
    return raw
  }
  if (change.category === 'authority') return authorityLabel(raw)
  if (change.category === 'safety_rating') return safetyRatingLabel(raw)
  if (change.change_type === 'op_type_changed') return operationLabel(raw)
  if (
    change.change_type === 'hazmat_indicator_changed'
    || change.change_type === 'general_freight_changed'
    || (change.change_type.startsWith('crgo_') && change.change_type !== 'crgo_cargoothr_desc_changed')
    || change.change_type.includes('bond_on_file')
    || change.change_type.includes('cargo_file')
  ) return flagLabel(raw)
  if (change.change_type.includes('bipd_on_file') || change.change_type.includes('bipd_required_amount')) {
    return formatInsurance(raw)
  }
  return raw
}

</script>

<template>
  <div class="change-brief">
    <p v-if="truncated" class="brief-note">
      Loaded {{ loadedCount.toLocaleString() }} of {{ summaryTotal.toLocaleString() }} records. Counts below are the loaded rows.
    </p>

    <div class="brief-lanes" role="tablist" aria-label="Change lanes">
      <button type="button" :aria-pressed="lane === 'all'" :class="{ on: lane === 'all' }" @click="lane = 'all'">All</button>
      <button type="button" :aria-pressed="lane === 'identity'" :class="{ on: lane === 'identity' }" @click="lane = 'identity'">Company and contact <span>{{ identityRows.length }}</span></button>
      <button type="button" :aria-pressed="lane === 'filing'" :class="{ on: lane === 'filing' }" @click="lane = 'filing'">Filing <span>{{ filingRows.length }}</span></button>
    </div>

    <section v-if="show('identity')" class="brief-lane">
      <header>
        <h3>Company and contact</h3>
      </header>
      <p v-if="identityRows.length === 0" class="brief-empty">
        This retained ledger has no legal name, DBA, officer, address, phone, fax, cell, or email step for this USDOT. An empty line is not a finding that those fields stayed the same.
      </p>
      <div v-else class="brief-scroll">
        <table>
          <thead>
            <tr><th>Field</th><th>Was</th><th>Now</th><th>Observed</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in identityRows" :key="row.change_id">
              <td>{{ row.title }}</td>
              <td>{{ filingValue(row, row.old_value) }}</td>
              <td>{{ filingValue(row, row.new_value) }}</td>
              <td>{{ day(row.first_observed_at) || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="show('filing')" class="brief-lane">
      <header>
        <h3>Filing diffs</h3>
        <span>{{ filingRows.length }}</span>
      </header>
      <p v-if="filingRows.length === 0" class="brief-empty">
        No status, authority, insurance, fleet, safety-rating, MCS-150, or operation diffs for this USDOT in this window. Inspections and crashes are on the carrier row. A federal out-of-service order is not a row in this feed.
      </p>
      <div v-else class="brief-scroll">
        <table>
          <thead>
            <tr><th>What changed</th><th>Was</th><th>Now</th><th>Step</th><th>Observed</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in filingRows" :key="row.change_id">
              <td>{{ row.title }}</td>
              <td>{{ filingValue(row, row.old_value) }}</td>
              <td>{{ filingValue(row, row.new_value) }}</td>
              <td>{{ fleetStep(row) }}</td>
              <td>{{ day(row.first_observed_at) || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="lane === 'all' && otherRows.length" class="brief-lane">
      <header>
        <h3>Other records</h3>
        <span>{{ otherRows.length }}</span>
      </header>
      <div class="brief-scroll">
        <table>
          <thead>
            <tr><th>Title</th><th>Category</th><th>Was</th><th>Now</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in otherRows" :key="row.change_id">
              <td>{{ row.title }}</td>
              <td>{{ row.category }}</td>
              <td>{{ row.old_value || '—' }}</td>
              <td>{{ row.new_value || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.change-brief { display: flex; flex-direction: column; gap: 10px; }
.brief-note { margin: 0; padding: 8px 10px; border-radius: 8px; background: #fff7ed; color: #9a3412; font-size: 12px; }
.brief-lanes, .brief-stats, .sort-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.brief-lanes button, .brief-stats button, .sort-row button {
  border: 1px solid #d6e2e6; background: var(--omc-surface); color: #344f5c; border-radius: 999px;
  padding: 3px 8px; font-size: 12px; font-weight: 650; cursor: pointer;
}
.brief-lanes button span { margin-left: 4px; font-variant-numeric: tabular-nums; color: var(--omc-slate-500); }
.brief-lanes button.on, .brief-stats button.on, .sort-row button.on { background: #ecfdf5; border-color: var(--omc-accent); color: #065f46; }
.sort-row span, .level-chip { font-size: 11px; color: var(--omc-slate-500); }
.level-chip { padding: 2px 6px; border-radius: 999px; background: var(--omc-slate-50); border: 1px solid var(--omc-slate-200); }
.brief-lane { background: var(--omc-surface); border: 1px solid var(--omc-slate-200); border-radius: 12px; padding: 10px 12px; }
.brief-lane header { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.brief-lane h3 { margin: 0; font-size: 13px; font-weight: 750; color: var(--omc-slate-900); }
.brief-lane header span { font-size: 12px; color: var(--omc-slate-500); font-variant-numeric: tabular-nums; }
.brief-empty { margin: 6px 0 0; font-size: 12px; line-height: 1.45; color: var(--omc-slate-600); }
.brief-scroll { margin-top: 8px; max-height: 240px; overflow: auto; border: 1px solid var(--omc-slate-200); border-radius: 8px; }
.brief-scroll.tall { max-height: 320px; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th, td { padding: 5px 8px; text-align: left; border-bottom: 1px solid #f1f5f9; white-space: nowrap; }
th { position: sticky; top: 0; background: var(--omc-slate-50); color: var(--omc-slate-500); font-size: 10px; letter-spacing: 0.04em; text-transform: uppercase; }
td.is-hot { font-weight: 750; color: #9a3412; }
.month-bars { display: flex; align-items: flex-end; gap: 8px; min-height: 72px; margin-top: 8px; }
.month-bar { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 36px; font-size: 10px; color: var(--omc-slate-500); }
.month-fill { width: 16px; background: #d1fae5; border-radius: 4px 4px 0 0; display: flex; align-items: flex-end; overflow: hidden; }
.month-oos { width: 100%; background: #fb923c; }
.month-bar strong { font-size: 11px; color: var(--omc-slate-900); font-variant-numeric: tabular-nums; }
</style>
