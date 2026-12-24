<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  getAuthorityHistory, getCarrierChanges, getInsuranceFilings,
  type AuthorityEvent, type CarrierChange, type CarrierSearchResult, type InsuranceFilingRow
} from '~/composables/useDuckDB'
import {
  formatCityState, formatCount, formatDate, formatInsurance, formatPhoneDisplay, truncateTradeName
} from '~/composables/useCarrierPresentation'
import { authorityLabel, flagLabel, operationLabel, safetyRatingLabel } from '~/composables/useFieldLabels'
import { useDeskSettings } from '~/composables/useDeskSettings'
import { filingStepMatchesCurrent } from '~/composables/useCarrierChanges'
import { CENSUS_COMPANY_FIELDS, CENSUS_CARGO_KEYS, CENSUS_EQUIPMENT_KEYS } from '~/composables/useCensusCompanyFields'

const props = defineProps<{
  carrier: CarrierSearchResult
  vintage?: string | null
}>()

const emit = defineEmits<{ (e: 'close'): void }>()

const ABSENT = new Set(['No filing', 'Not on filing', 'NOT ON FILE', 'None on filing', 'Not specified', '—'])

interface FilingCell {
  key: string
  label: string
  title: string
  text: string
  tone: string
  sub?: string
  gitKey?: string
  action?: 'insurance'
  full?: string
}

const PROVENANCE = {
  census: 'FMCSA census az4n-8mr2 (Motor Carrier Census)',
  auth: 'FMCSA authority 6eyk-hxee (Operating Authority)',
  insp: 'FMCSA safety fx4q-ay7w (24-month inspection window)',
  oos: 'FMCSA Out of Service Orders p2mt-9ige',
  contact: 'FMCSA census contact fields (az4n-8mr2)'
}

function statusText(raw: string | null | undefined): string {
  const code = raw == null ? '' : String(raw).trim().toUpperCase()
  if (code === 'A') return 'Active'
  if (code === 'I') return 'Inactive'
  if (code === 'P') return 'Pending'
  return code ? `Code ${code}` : 'NOT ON FILE'
}

const { showInactiveFilings } = useDeskSettings()
const diffs = ref<CarrierChange[]>([])
const authority = ref<AuthorityEvent[]>([])
const authorityState = ref<'loading' | 'ready' | 'error'>('loading')
const authorityError = ref('')
const insuranceOpen = ref(false)
const insuranceRows = ref<InsuranceFilingRow[]>([])
const insuranceState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const insuranceError = ref('')
const closeBtn = ref<HTMLButtonElement | null>(null)

function onFile(text: string): boolean {
  return !ABSENT.has(text)
}

function toneFor(text: string, ...extra: string[]): string {
  return [onFile(text) ? '' : 'absent', ...extra].filter(Boolean).join(' ')
}

function sharedLabel(count: number | null | undefined, inactive?: number | null): string {
  if (count == null) return 'NOT ON FILE'
  const base = count <= 1 ? 'Only this filing' : `${count.toLocaleString('en-US')} filings`
  if (!showInactiveFilings.value || inactive == null) return base
  return `${base} · ${inactive.toLocaleString('en-US')} inactive`
}

function censusTenure(raw: string | null | undefined): string | undefined {
  const digits = String(raw || '').replace(/\D/g, '')
  if (digits.length < 8) return undefined
  const year = Number(digits.slice(0, 4))
  const month = Number(digits.slice(4, 6))
  const day = Number(digits.slice(6, 8))
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return undefined
  const now = new Date()
  let months = (now.getFullYear() - year) * 12 + (now.getMonth() + 1 - month)
  if (now.getDate() < day) months -= 1
  if (months < 0) return undefined
  const years = Math.floor(months / 12)
  const rem = months % 12
  if (years <= 0) return `${months} mo since this census add date`
  if (rem === 0) return `${years} yr since this census add date`
  return `${years} yr ${rem} mo since this census add date`
}

function filingDate(raw: string): string | null {
  const text = raw.trim()
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  const iso = compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : (/^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '')
  if (!iso) return null
  const d = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

function filingWas(raw: string | null): string {
  if (raw === null || raw.trim() === '') return '—'
  return filingDate(raw) || raw
}

function diffFor(key: string | undefined): CarrierChange | null {
  if (!key) return null
  const row = diffs.value.find(item => item.change_type === key) ?? null
  if (!row || !filingStepMatchesCurrent(row, props.carrier)) return null
  return row
}

function stepText(row: CarrierChange | null): string {
  if (!row) return ''
  if (row.category !== 'fleet' || row.change_type === 'mcs150_mileage_year_changed') return `${filingWas(row.old_value)} → ${filingWas(row.new_value)}`
  const oldN = Number(row.old_value)
  const newN = Number(row.new_value)
  if (!Number.isFinite(oldN) || !Number.isFinite(newN)) return '—'
  const delta = newN - oldN
  if (delta === 0) return '0'
  const grouped = Math.abs(delta).toLocaleString('en-US')
  return delta > 0 ? `+${grouped}` : `-${grouped}`
}

function stepTitle(row: CarrierChange | null): string {
  if (!row) return ''
  return `${row.title}: ${filingWas(row.old_value)} → ${filingWas(row.new_value)}. Observed ${filingDate(row.first_observed_at || '') || (row.first_observed_at || '').slice(0, 10) || '—'}. One census snapshot step.`
}

const groups = computed(() => {
  const c = props.carrier
  const oosMissing = c.oos_col_present === false
  const oosText = oosMissing ? 'Not in this snapshot' : (c.oos_date ? String(c.oos_date) : 'None on filing')
  const oosTone = oosMissing ? 'absent mono' : (c.oos_date ? 'danger mono' : toneFor('None on filing', 'mono'))
  const review = c.review_date
    ? `${formatDate(c.review_date)}${c.review_type ? ` (${c.review_type})` : ''}`
    : 'NOT ON FILE'
  const mailingMissing = c.mailing_cols_present === false
  const mailingText = (value: string | null | undefined) => mailingMissing ? 'Not in this snapshot' : (value || 'NOT ON FILE')
  const mailingTone = (value: string | null | undefined) => mailingMissing ? 'absent' : toneFor(value || 'NOT ON FILE')
  const profileMissing = c.census_profile_cols_present === false
  const extraText = (field: typeof CENSUS_COMPANY_FIELDS[number]) => {
    if (profileMissing) return 'Not in this snapshot'
    const value = c[field.key]
    if (field.kind !== 'text') return value == null ? 'NOT ON FILE' : formatCount(Number(value))
    if (field.key.startsWith('crgo_') && field.key !== 'crgo_cargoothr_desc') return flagLabel(value == null ? null : String(value))
    return value == null || value === '' ? 'NOT ON FILE' : String(value)
  }
  const extraCells = (keys: readonly string[]) => CENSUS_COMPANY_FIELDS
    .filter(field => keys.includes(field.key))
    .map(field => ({
      key: field.key,
      label: field.label,
      title: profileMissing ? 'This snapshot has no extra census company columns.' : PROVENANCE.census,
      text: extraText(field),
      tone: profileMissing ? 'absent' : toneFor(extraText(field), field.kind === 'text' ? '' : 'mono'),
      gitKey: `${field.key}_changed`
    }))
  const otherExtraKeys = CENSUS_COMPANY_FIELDS
    .filter(field => !CENSUS_CARGO_KEYS.includes(field.key) && !CENSUS_EQUIPMENT_KEYS.includes(field.key))
    .map(field => field.key)
  const cells: Record<string, FilingCell[]> = {
    authority: [
      { key: 'common', label: 'Common', title: PROVENANCE.auth, text: authorityLabel(c.common_auth), tone: toneFor(authorityLabel(c.common_auth), c.common_auth === 'A' ? 'accent' : ''), gitKey: 'common_auth_changed' },
      { key: 'contract', label: 'Contract', title: PROVENANCE.auth, text: authorityLabel(c.contract_auth), tone: toneFor(authorityLabel(c.contract_auth), c.contract_auth === 'A' ? 'accent' : ''), gitKey: 'contract_auth_changed' },
      { key: 'broker', label: 'Broker', title: PROVENANCE.auth, text: authorityLabel(c.broker_auth), tone: toneFor(authorityLabel(c.broker_auth), c.broker_auth === 'A' ? 'warn' : ''), gitKey: 'broker_auth_changed' },
      { key: 'property', label: 'Property', title: 'FMCSA 6eyk-hxee property_chk. Yes is the checkbox on the authority row kept for this DOT. It is not a grant date.', text: flagLabel(c.property_chk), tone: toneFor(flagLabel(c.property_chk)), gitKey: 'property_chk_changed' },
      { key: 'passenger', label: 'Passenger', title: 'FMCSA 6eyk-hxee passenger_chk on the same authority row.', text: flagLabel(c.passenger_chk), tone: toneFor(flagLabel(c.passenger_chk)), gitKey: 'passenger_chk_changed' },
      { key: 'hhg', label: 'Household goods', title: 'FMCSA 6eyk-hxee hhg_chk. A property grant is not a household-goods grant.', text: flagLabel(c.hhg_chk), tone: toneFor(flagLabel(c.hhg_chk)), gitKey: 'hhg_chk_changed' },
      { key: 'private', label: 'Private', title: 'FMCSA 6eyk-hxee private_auth_chk on the same authority row.', text: flagLabel(c.private_auth_chk), tone: toneFor(flagLabel(c.private_auth_chk)), gitKey: 'private_auth_chk_changed' },
      { key: 'enterprise', label: 'Enterprise', title: 'FMCSA 6eyk-hxee enterprise_chk on the same authority row.', text: flagLabel(c.enterprise_chk), tone: toneFor(flagLabel(c.enterprise_chk)), gitKey: 'enterprise_chk_changed' },
      { key: 'revocations', label: 'Revocation orders', title: 'Count of revocation rows in FMCSA wb4f-neki for this USDOT. The history table below is the served-date record.', text: formatCount(c.auth_revocations, 'NOT ON FILE'), tone: toneFor(formatCount(c.auth_revocations, 'NOT ON FILE'), 'mono') },
      { key: 'oos', label: 'OOS order', title: oosMissing ? 'This snapshot has no oos_date column, so a blank here is not "no order".' : `${PROVENANCE.oos}${c.oos_reason ? `\n${c.oos_reason}` : ''}`, text: oosText, tone: oosTone, sub: c.oos_date && c.oos_reason ? c.oos_reason : undefined },
      { key: 'rescinded', label: 'OOS rescinded', title: PROVENANCE.oos, text: c.oos_rescinded_date ? formatDate(c.oos_rescinded_date) : 'NOT ON FILE', tone: toneFor(c.oos_rescinded_date ? formatDate(c.oos_rescinded_date) : 'NOT ON FILE', 'mono') }
    ],
    insurance: [
      { key: 'bipd', label: 'BIPD on file', title: `${PROVENANCE.auth} BIPD amount on the authority filing. Not a coverage opinion.`, text: formatInsurance(c.bipd_on_file), tone: toneFor(formatInsurance(c.bipd_on_file), 'mono'), gitKey: 'bipd_on_file_changed' },
      { key: 'bipdmin', label: 'BIPD minimum', title: 'FMCSA 6eyk-hxee MIN_COV_AMOUNT. BIPD minimum on the authority row.', text: formatInsurance(c.bipd_required_amount), tone: toneFor(formatInsurance(c.bipd_required_amount), 'mono'), gitKey: 'bipd_required_amount_changed' },
      { key: 'forms', label: 'Form rows', title: 'Count of Motus insurance form rows for this DOT on c5y8-a4uz. Open the table for company, form, policy, and effective date.', text: formatCount(c.insurance_filings, 'NOT ON FILE'), tone: toneFor(formatCount(c.insurance_filings, 'NOT ON FILE'), 'mono'), action: 'insurance' },
      { key: 'cargo', label: 'Cargo', title: `${PROVENANCE.auth} Cargo filing.`, text: flagLabel(c.cargo_on_file), tone: toneFor(flagLabel(c.cargo_on_file)), gitKey: 'cargo_file_changed' },
      { key: 'cargoReq', label: 'Cargo required', title: PROVENANCE.auth, text: flagLabel(c.cargo_required), tone: toneFor(flagLabel(c.cargo_required)), gitKey: 'cargo_required_changed' },
      { key: 'bond', label: 'Bond / trust', title: `${PROVENANCE.auth} Bond / trust.`, text: flagLabel(c.bond_on_file), tone: toneFor(flagLabel(c.bond_on_file)), gitKey: 'bond_on_file_changed' },
      { key: 'bondReq', label: 'Bond required', title: PROVENANCE.auth, text: flagLabel(c.bond_required), tone: toneFor(flagLabel(c.bond_required)), gitKey: 'bond_required_changed' }
    ],
    record: [
      { key: 'operation', label: 'Operation', title: PROVENANCE.census, text: operationLabel(c.op_type), tone: toneFor(operationLabel(c.op_type)), gitKey: 'op_type_changed' },
      { key: 'legal', label: 'Legal name', title: PROVENANCE.census, text: c.name || 'NOT ON FILE', tone: toneFor(c.name || 'NOT ON FILE'), gitKey: 'name_changed' },
      { key: 'structure', label: 'Structure', title: PROVENANCE.census, text: c.business_org_desc || 'NOT ON FILE', tone: toneFor(c.business_org_desc || 'NOT ON FILE'), gitKey: 'business_org_desc_changed' },
      { key: 'mc', label: 'MC / docket', title: PROVENANCE.auth, text: c.mc != null ? String(c.mc) : 'NOT ON FILE', tone: toneFor(c.mc != null ? String(c.mc) : 'NOT ON FILE', 'mono'), gitKey: 'mc_changed' },
      { key: 'dba', label: 'DBA', title: c.dba ? `${PROVENANCE.census}\nFull trade name: ${c.dba}` : PROVENANCE.census, text: c.dba ? truncateTradeName(c.dba, 72) : 'NOT ON FILE', tone: toneFor(c.dba ? truncateTradeName(c.dba, 72) : 'NOT ON FILE'), full: c.dba || undefined, gitKey: 'dba_changed' },
      { key: 'carship', label: 'Carrier/shipper', title: PROVENANCE.census, text: c.carship || 'NOT ON FILE', tone: toneFor(c.carship || 'NOT ON FILE', 'mono'), gitKey: 'carship_changed' },
      { key: 'added', label: 'Census add', title: 'Day this USDOT was added to the census. The year count is from that day to today. It is not an authority grant and it is not continuous active authority.', text: formatDate(c.add_date, 'NOT ON FILE'), tone: toneFor(formatDate(c.add_date, 'NOT ON FILE'), 'mono'), sub: censusTenure(c.add_date), gitKey: 'add_date_changed' },
      { key: 'miles', label: 'Reported miles', title: 'FMCSA census az4n-8mr2 mcs150_mileage for mcs150_mileage_year. The current census row stores this pair. The year can be older than the MCS-150 date. It is not an odometer.', text: c.mcs150_mileage == null ? 'NOT ON FILE' : formatCount(c.mcs150_mileage), tone: toneFor(c.mcs150_mileage == null ? 'NOT ON FILE' : formatCount(c.mcs150_mileage), 'mono'), sub: c.mcs150_mileage_year ? `MCS-150 year ${c.mcs150_mileage_year}` : undefined, gitKey: 'mcs150_mileage_changed' },
      { key: 'milesYear', label: 'Mileage year', title: 'FMCSA census mcs150_mileage_year. The year can be older than the MCS-150 date.', text: c.mcs150_mileage_year || 'NOT ON FILE', tone: toneFor(c.mcs150_mileage_year || 'NOT ON FILE', 'mono'), gitKey: 'mcs150_mileage_year_changed' },
      { key: 'mcs', label: 'MCS-150 filed', title: PROVENANCE.census, text: formatDate(c.mcs150_date, 'NOT ON FILE'), tone: toneFor(formatDate(c.mcs150_date, 'NOT ON FILE'), 'mono'), sub: c.mcs150_outdated === 'Y' ? 'Filing older than 24 months' : undefined, gitKey: 'mcs150_date_changed' },
      { key: 'status', label: 'Status code', title: 'Census status. I is inactive registration. It is not an out-of-service order and it is not a revoked authority.', text: c.status || 'NOT ON FILE', tone: toneFor(c.status || 'NOT ON FILE', 'mono'), gitKey: 'status_changed' },
      { key: 'rating', label: 'Safety rating', title: PROVENANCE.insp, text: safetyRatingLabel(c.safety_rating), tone: '', gitKey: 'safety_rating_changed' },
      { key: 'rated', label: 'Rating date', title: PROVENANCE.insp, text: formatDate(c.safety_rating_date, 'NOT ON FILE'), tone: toneFor(formatDate(c.safety_rating_date, 'NOT ON FILE'), 'mono'), gitKey: 'safety_rating_date_changed' },
      { key: 'review', label: 'Compliance review', title: PROVENANCE.insp, text: review, tone: toneFor(review, 'mono'), gitKey: 'review_date_changed' },
      { key: 'reviewType', label: 'Review type', title: PROVENANCE.insp, text: c.review_type || 'NOT ON FILE', tone: toneFor(c.review_type || 'NOT ON FILE', 'mono'), gitKey: 'review_type_changed' },
      { key: 'hazmat', label: 'Hazmat', title: PROVENANCE.census, text: flagLabel(c.hazmat_indicator), tone: toneFor(flagLabel(c.hazmat_indicator)), gitKey: 'hazmat_indicator_changed' },
      { key: 'freight', label: 'General freight', title: PROVENANCE.census, text: flagLabel(c.general_freight), tone: toneFor(flagLabel(c.general_freight)), gitKey: 'general_freight_changed' }
    ],
    contact: [
      { key: 'street', label: 'Street', title: PROVENANCE.contact, text: c.street || 'NOT ON FILE', tone: toneFor(c.street || 'NOT ON FILE'), gitKey: 'street_changed' },
      { key: 'city', label: 'City', title: PROVENANCE.contact, text: c.city || 'NOT ON FILE', tone: toneFor(c.city || 'NOT ON FILE'), gitKey: 'city_changed' },
      { key: 'state', label: 'State', title: PROVENANCE.contact, text: c.st || 'NOT ON FILE', tone: toneFor(c.st || 'NOT ON FILE', 'mono'), gitKey: 'st_changed' },
      { key: 'zip', label: 'ZIP', title: PROVENANCE.contact, text: c.zip || 'NOT ON FILE', tone: toneFor(c.zip || 'NOT ON FILE', 'mono'), gitKey: 'zip_changed' },
      { key: 'country', label: 'Country', title: PROVENANCE.contact, text: c.country || 'NOT ON FILE', tone: toneFor(c.country || 'NOT ON FILE', 'mono'), gitKey: 'country_changed' },
      { key: 'mailStreet', label: 'Mailing street', title: mailingMissing ? 'This snapshot has no mailing columns.' : PROVENANCE.contact, text: mailingText(c.mail_street), tone: mailingTone(c.mail_street), gitKey: 'mail_street_changed' },
      { key: 'mailCity', label: 'Mailing city', title: mailingMissing ? 'This snapshot has no mailing columns.' : PROVENANCE.contact, text: mailingText(c.mail_city), tone: mailingTone(c.mail_city), gitKey: 'mail_city_changed' },
      { key: 'mailState', label: 'Mailing state', title: mailingMissing ? 'This snapshot has no mailing columns.' : PROVENANCE.contact, text: mailingText(c.mail_st), tone: mailingMissing ? 'absent mono' : toneFor(c.mail_st || 'NOT ON FILE', 'mono'), gitKey: 'mail_st_changed' },
      { key: 'mailZip', label: 'Mailing ZIP', title: mailingMissing ? 'This snapshot has no mailing columns.' : PROVENANCE.contact, text: mailingText(c.mail_zip), tone: mailingMissing ? 'absent mono' : toneFor(c.mail_zip || 'NOT ON FILE', 'mono'), gitKey: 'mail_zip_changed' },
      { key: 'mailCountry', label: 'Mailing country', title: mailingMissing ? 'This snapshot has no mailing columns.' : PROVENANCE.contact, text: mailingText(c.mail_country), tone: mailingMissing ? 'absent mono' : toneFor(c.mail_country || 'NOT ON FILE', 'mono'), gitKey: 'mail_country_changed' },
      { key: 'phone', label: 'Telephone', title: PROVENANCE.contact, text: c.phone ? formatPhoneDisplay(c.phone) : 'NOT ON FILE', tone: toneFor(c.phone ? formatPhoneDisplay(c.phone) : 'NOT ON FILE', 'mono'), gitKey: 'phone_changed' },
      { key: 'fax', label: 'Fax', title: mailingMissing ? 'This snapshot has no fax column.' : PROVENANCE.contact, text: mailingMissing ? 'Not in this snapshot' : (c.fax ? formatPhoneDisplay(c.fax) : 'NOT ON FILE'), tone: mailingMissing ? 'absent mono' : toneFor(c.fax ? formatPhoneDisplay(c.fax) : 'NOT ON FILE', 'mono'), gitKey: 'fax_changed' },
      { key: 'cell', label: 'Cell phone', title: mailingMissing ? 'This snapshot has no cell phone column.' : PROVENANCE.contact, text: mailingMissing ? 'Not in this snapshot' : (c.cell_phone ? formatPhoneDisplay(c.cell_phone) : 'NOT ON FILE'), tone: mailingMissing ? 'absent mono' : toneFor(c.cell_phone ? formatPhoneDisplay(c.cell_phone) : 'NOT ON FILE', 'mono'), gitKey: 'cell_phone_changed' },
      { key: 'email', label: 'Email', title: PROVENANCE.contact, text: c.email || 'NOT ON FILE', tone: toneFor(c.email || 'NOT ON FILE'), gitKey: 'email_changed' },
      { key: 'officer1', label: 'Officer 1', title: PROVENANCE.contact, text: c.officer_1 || 'NOT ON FILE', tone: toneFor(c.officer_1 || 'NOT ON FILE'), gitKey: 'officer_1_changed' },
      { key: 'officer2', label: 'Officer 2', title: PROVENANCE.contact, text: c.officer_2 || 'NOT ON FILE', tone: toneFor(c.officer_2 || 'NOT ON FILE'), gitKey: 'officer_2_changed' },
      { key: 'addrShare', label: 'Address shared', title: 'Active count is distinct status A filings on this address. The inactive count, when shown, is status I filings on the same key.', text: sharedLabel(c.address_carrier_count, c.address_inactive_count), tone: toneFor(sharedLabel(c.address_carrier_count, c.address_inactive_count), 'mono') },
      { key: 'phoneShare', label: 'Phone shared', title: 'Active count is distinct status A filings on this phone. The inactive count, when shown, is status I filings on the same key.', text: sharedLabel(c.phone_carrier_count, c.phone_inactive_count), tone: toneFor(sharedLabel(c.phone_carrier_count, c.phone_inactive_count), 'mono') },
      { key: 'emailShare', label: 'Email shared', title: 'Active count is distinct status A filings on this email. The inactive count, when shown, is status I filings on the same key.', text: sharedLabel(c.email_carrier_count, c.email_inactive_count), tone: toneFor(sharedLabel(c.email_carrier_count, c.email_inactive_count), 'mono') }
    ]
  }
  return [
    { id: 'authority', label: 'Authority & orders', rows: cells.authority },
    { id: 'insurance', label: 'Insurance', rows: cells.insurance },
    { id: 'record', label: 'Registration & rating', rows: cells.record },
    { id: 'contact', label: 'Contact on the filing', rows: cells.contact },
    { id: 'census', label: 'Other census filing fields', rows: extraCells(otherExtraKeys) },
    { id: 'cargoTypes', label: 'Cargo types on the filing', rows: extraCells(CENSUS_CARGO_KEYS) },
    { id: 'equipment', label: 'Owned, term-leased, and trip-leased equipment', rows: extraCells(CENSUS_EQUIPMENT_KEYS) }
  ]
})

const insuranceJsonUrl = computed(() => {
  const dot = Math.floor(props.carrier.dot)
  return `https://data.transportation.gov/resource/c5y8-a4uz.json?${new URLSearchParams({
    '$where': `usdot_number='${dot}' OR usdot_number='${String(dot).padStart(8, '0')}'`,
    '$order': 'effective_date DESC',
    '$limit': '200'
  })}`
})

function moneyOnFile(raw: string | null): string {
  if (!raw) return '—'
  const amount = Number(raw)
  if (!Number.isFinite(amount)) return raw
  return amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
}

async function loadSideFiles(dot: number) {
  diffs.value = []
  authority.value = []
  authorityState.value = 'loading'
  authorityError.value = ''
  insuranceOpen.value = false
  insuranceRows.value = []
  insuranceState.value = 'idle'
  insuranceError.value = ''
  void getCarrierChanges({ dot, windowDays: null, limit: 500 })
    .then(rows => { if (props.carrier.dot === dot) diffs.value = rows })
    .catch(() => { if (props.carrier.dot === dot) diffs.value = [] })
  try {
    const rows = await getAuthorityHistory(dot)
    if (props.carrier.dot !== dot) return
    authority.value = rows
    authorityState.value = 'ready'
  } catch (error) {
    if (props.carrier.dot !== dot) return
    authority.value = []
    authorityState.value = 'error'
    authorityError.value = error instanceof Error ? error.message : String(error)
  }
}

async function openInsurance() {
  insuranceOpen.value = true
  if (insuranceState.value === 'loading' || insuranceState.value === 'ready') return
  const dot = props.carrier.dot
  insuranceState.value = 'loading'
  insuranceError.value = ''
  insuranceRows.value = []
  try {
    const rows = await getInsuranceFilings(dot)
    if (props.carrier.dot !== dot) return
    insuranceRows.value = rows
    insuranceState.value = 'ready'
  } catch (error) {
    if (props.carrier.dot !== dot) return
    insuranceState.value = 'error'
    insuranceError.value = error instanceof Error ? error.message : String(error)
  }
}

function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  emit('close')
}

onMounted(() => {
  closeBtn.value?.focus()
  window.addEventListener('keydown', onKey, true)
  void loadSideFiles(props.carrier.dot)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true))
watch(() => props.carrier.dot, dot => { void loadSideFiles(dot) })
</script>

<template>
  <Teleport to="body">
    <div class="filing-sheet" @click.self="emit('close')">
      <div class="filing-card" role="dialog" aria-modal="true" aria-labelledby="filing-sheet-title">
        <header class="filing-bar">
          <div class="filing-id">
            <p class="filing-kicker">Filing & authority</p>
            <h2 id="filing-sheet-title">{{ carrier.dba || carrier.name || `USDOT ${carrier.dot}` }}</h2>
            <p class="filing-meta">
              <span>USDOT {{ carrier.dot }}</span>
              <span v-if="carrier.dba && carrier.name">{{ carrier.name }}</span>
              <span v-if="vintage">Snapshot {{ vintage }}</span>
            </p>
          </div>
          <button ref="closeBtn" type="button" class="filing-close" @click="emit('close')">Close</button>
        </header>

        <div class="filing-scroll">
          <p v-if="carrier.live_census" class="filing-note">{{ statusText(carrier.status) }} registration from the inactive census file. This USDOT is not in the active and pending snapshot. Inspection, crash, and insurance counts were not loaded with this row.</p>

          <div class="filing-board">
            <section v-for="group in groups" :key="group.id" class="filing-pane">
              <h3>{{ group.label }}</h3>
              <div class="filing-table-wrap">
                <table class="filing-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>On file</th>
                      <th>Step</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="cell in group.rows" :key="cell.key" :class="{ blank: cell.tone.includes('absent') }">
                      <th :title="cell.title">{{ cell.label }}</th>
                      <td :class="cell.tone" :title="cell.full || cell.title">
                        <button v-if="cell.action === 'insurance'" type="button" class="filing-link" @click="openInsurance">{{ cell.text }}</button>
                        <template v-else>{{ cell.text }}</template>
                        <small v-if="cell.sub">{{ cell.sub }}</small>
                      </td>
                      <td class="step" :class="{ up: stepText(diffFor(cell.gitKey)).startsWith('+'), down: stepText(diffFor(cell.gitKey)).startsWith('-') }" :title="stepTitle(diffFor(cell.gitKey))">{{ stepText(diffFor(cell.gitKey)) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section class="filing-history">
            <div class="filing-history-head">
              <h3>Authority history</h3>
              <p>Live AuthHist rows for this USDOT, newest served date first, at most 40. A disposition is the later action on that same row.</p>
            </div>
            <p v-if="authorityState === 'loading'" class="filing-note">Reading the authority history file…</p>
            <p v-else-if="authorityState === 'error'" class="filing-note" role="alert"><template v-if="!authorityError.startsWith('This snapshot')">Authority history did not load. </template>{{ authorityError }}</p>
            <p v-else-if="!authority.length" class="filing-note">No authority history row for this USDOT in the file.</p>
            <div v-else class="filing-table-wrap filing-table-wide">
              <table class="filing-table">
                <thead>
                  <tr>
                    <th>Served</th>
                    <th>Docket</th>
                    <th>Authority</th>
                    <th>Action</th>
                    <th>Disposition</th>
                    <th>Disposition served</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(event, index) in authority" :key="event.docket + event.served + event.action + index">
                    <td class="mono">{{ event.served || '—' }}</td>
                    <td class="mono">{{ event.docket || '—' }}</td>
                    <td>{{ event.authority || '—' }}</td>
                    <td>{{ event.action || '—' }}</td>
                    <td :class="{ absent: !event.disposition }">{{ event.disposition || '—' }}</td>
                    <td class="mono" :class="{ absent: !event.dispositionServed }">{{ event.dispositionServed || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section v-if="insuranceOpen" class="filing-history">
            <div class="filing-history-head">
              <h3>Insurance form rows</h3>
              <p>Rows from insurance_filings.parquet for this USDOT. That file has no cancellation date, so a revoked or cancelled policy is not a row here.</p>
            </div>
            <p v-if="insuranceState === 'loading'" class="filing-note">Reading the insurance file…</p>
            <p v-else-if="insuranceState === 'error'" class="filing-note" role="alert"><template v-if="!insuranceError.startsWith('This snapshot')">The insurance file did not load. </template>{{ insuranceError }}</p>
            <p v-else-if="!insuranceRows.length" class="filing-note">No form row for this USDOT in the live file.</p>
            <div v-else class="filing-table-wrap filing-table-wide">
              <table class="filing-table">
                <thead>
                  <tr>
                    <th>Effective</th>
                    <th>Posted</th>
                    <th>Form</th>
                    <th>Type</th>
                    <th>Class</th>
                    <th>Company</th>
                    <th>Policy</th>
                    <th>Docket</th>
                    <th>Max coverage</th>
                    <th>Underlying</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(row, index) in insuranceRows" :key="`${row.docket}-${row.formCode}-${row.policyNo}-${index}`">
                    <td class="mono">{{ row.effectiveDate || '—' }}</td>
                    <td class="mono">{{ row.posted || '—' }}</td>
                    <td class="mono">{{ row.formCode || '—' }}</td>
                    <td class="mono">{{ row.typeCode || '—' }}</td>
                    <td class="mono">{{ row.classCode || '—' }}</td>
                    <td>{{ row.company || '—' }}</td>
                    <td class="mono">{{ row.policyNo || '—' }}</td>
                    <td class="mono">{{ row.docket || '—' }}</td>
                    <td class="mono">{{ moneyOnFile(row.maxCoverage) }}</td>
                    <td class="mono">{{ moneyOnFile(row.underlyingLimit) }}</td>
                  </tr>
                </tbody>
              </table>
              <p v-if="insuranceRows.length === 200" class="filing-note">Showing the newest 200 rows. <a :href="insuranceJsonUrl" target="_blank" rel="noopener noreferrer">JSON for this USDOT</a></p>
              <p v-else class="filing-note"><a :href="insuranceJsonUrl" target="_blank" rel="noopener noreferrer">JSON for this USDOT</a></p>
            </div>
          </section>

          <p class="filing-foot">Every value is the federal field on this snapshot. A blank phrase is the field as published. Shared-contact counts are build-time observations. Yes, No, Active, Inactive, Code N, and Unrated stay as written.</p>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.filing-sheet {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 12px;
  background: rgba(15, 32, 42, 0.46);
  backdrop-filter: blur(3px);
}
.filing-card {
  width: min(1180px, 100%);
  max-height: min(86vh, 920px);
  display: flex;
  flex-direction: column;
  background: #f4f8f9;
  border: 1px solid #d5e2e8;
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(15, 38, 52, 0.28);
  overflow: hidden;
}
.filing-bar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px 12px;
  background: var(--omc-surface);
  border-bottom: 1px solid #e5eef2;
}
.filing-kicker {
  margin: 0;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #0b645b;
}
.filing-id h2 {
  margin: 2px 0 0;
  font-size: 18px;
  line-height: 1.2;
  letter-spacing: -0.02em;
  color: #122a36;
}
.filing-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin: 4px 0 0;
  font-size: 12px;
  color: #5c7482;
}
.filing-meta span { font-variant-numeric: tabular-nums; }
.filing-close {
  border: 1px solid #d5e2e8;
  background: var(--omc-surface);
  color: #1c3342;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 700;
  padding: 7px 12px;
  cursor: pointer;
}
.filing-close:hover { background: #e7f3f1; }
.filing-scroll {
  min-height: 0;
  overflow: auto;
  padding: 12px;
}
.filing-board {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.filing-pane, .filing-history {
  min-width: 0;
  background: var(--omc-surface);
  border: 1px solid #dce6ec;
  border-radius: 12px;
  overflow: hidden;
}
.filing-pane h3, .filing-history h3 {
  margin: 0;
  padding: 10px 12px 0;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #3c5665;
}
.filing-history { margin-top: 12px; }
.filing-history-head p, .filing-note, .filing-foot {
  margin: 0;
  padding: 4px 12px 8px;
  font-size: 12px;
  line-height: 1.4;
  color: #5c7482;
}
.filing-foot { padding: 10px 4px 2px; }
.filing-note a { color: #0b645b; font-weight: 700; }
.filing-table-wrap { overflow: auto; }
.filing-table-wide { max-height: 320px; }
.filing-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}
.filing-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #f3f7f9;
  color: #3c5665;
  font-size: 10.5px;
  font-weight: 750;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid #dce6ec;
  white-space: nowrap;
}
.filing-table tbody tr { border-bottom: 1px solid #edf3f6; }
.filing-table tbody tr:hover { background: #f6fbfa; }
.filing-table tbody tr.blank { color: #8aa0ad; }
.filing-table th, .filing-table td {
  padding: 7px 10px;
  vertical-align: top;
  text-align: left;
}
.filing-table tbody th {
  width: 34%;
  font-weight: 650;
  color: #3d5562;
  white-space: nowrap;
}
.filing-table td small {
  display: block;
  margin-top: 1px;
  font-size: 11px;
  font-weight: 500;
  color: #6b8492;
}
.filing-table .step {
  width: 28%;
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  font-weight: 500;
  color: #0b645b;
  white-space: nowrap;
}
.filing-table .step.down { color: #b45309; }
.filing-table .mono, .filing-table td.mono { font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.accent { color: #0b645b; font-weight: 750; }
.warn { color: #b45309; font-weight: 750; }
.danger { color: #be123c; font-weight: 750; }
.absent { color: #8aa0ad; font-weight: 550; }
.filing-link {
  border: 0;
  padding: 0;
  background: none;
  color: #0b645b;
  font: inherit;
  font-weight: 750;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
@media (min-width: 980px) {
  .filing-sheet { align-items: center; padding: 28px; }
}
@media (max-width: 820px) {
  .filing-board { grid-template-columns: 1fr; }
  .filing-card { max-height: calc(100dvh - 24px); border-radius: 14px 14px 10px 10px; }
}
</style>
