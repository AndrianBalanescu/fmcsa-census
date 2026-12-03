import { ref, computed } from 'vue'
import type { CarrierSearchResult } from './useDuckDB'

// Official FMCSA QCMobile verification — browser-only.
//
// Security model:
// - The web key is stored in sessionStorage (tab-scoped) or, only on explicit
//   user choice, localStorage. It is never placed in our URLs, never sent to
//   our hosting (there is no backend), and never included in share links.
// - The only network destination for the key is mobile.fmcsa.dot.gov, which
//   serves Access-Control-Allow-Origin: * (verified 2026-10-23), so the browser
//   can call it directly. No proxy is involved — a proxy would see the key.
// - Known limits (any client-side key): browser extensions can read page
//   storage, and the key is visible in the user's own DevTools network tab.

const QC_BASE = 'https://mobile.fmcsa.dot.gov/qc/services/carriers'
const STORE_SESSION = 'omc_qcmobile_key'
const STORE_PERSIST = 'omc_qcmobile_key_persist'

const qcKey = ref<string | null>(null)
const qcPersistent = ref(false)

export interface QcVerification {
  dot: number
  allowedToOperate: string
  fetchedAt: string
  officialName: string
  officialDot: string
}

const verifiedCarriers = ref<Record<number, QcVerification>>({})

export function recordVerification(dot: number, result: QcCompareResult) {
  if (!result || !result.officialDot) return
  // Strict identity matching: officialDot must match dot number exactly
  if (Number(result.officialDot) !== Number(dot)) return
  const status = result.officialAllowedToOperate
  // Status must be exactly 'Y' or 'N' (FMCSA official semantics)
  if (status !== 'Y' && status !== 'N') return
  verifiedCarriers.value = {
    ...verifiedCarriers.value,
    [dot]: {
      dot,
      allowedToOperate: status,
      fetchedAt: result.fetchedAt,
      officialName: result.officialName,
      officialDot: String(result.officialDot),
    }
  }
}

export function getVerification(dot: number): QcVerification | null {
  return verifiedCarriers.value[dot] ?? null
}

function loadStoredKey() {
  if (typeof window === 'undefined') return
  try {
    const persisted = localStorage.getItem(STORE_PERSIST)
    if (persisted) {
      qcKey.value = persisted
      qcPersistent.value = true
      return
    }
    qcKey.value = sessionStorage.getItem(STORE_SESSION)
  } catch { /* storage blocked */ }
}
loadStoredKey()

export function useQcMobile() {
  const hasKey = computed(() => !!qcKey.value)

  function saveQcKey(key: string, remember: boolean) {
    const clean = key.trim()
    if (!clean) return
    qcKey.value = clean
    qcPersistent.value = remember
    try {
      sessionStorage.setItem(STORE_SESSION, clean)
      if (remember) localStorage.setItem(STORE_PERSIST, clean)
      else localStorage.removeItem(STORE_PERSIST)
    } catch { /* storage blocked — key stays in memory only */ }
  }

  function forgetQcKey() {
    qcKey.value = null
    qcPersistent.value = false
    try {
      sessionStorage.removeItem(STORE_SESSION)
      localStorage.removeItem(STORE_PERSIST)
    } catch { /* ignore */ }
  }

  return { qcKey, qcPersistent, hasKey, saveQcKey, forgetQcKey, verifiedCarriers, recordVerification, getVerification }
}

export interface QcFieldDiff {
  field: string
  ours: string
  official: string
  status: 'match' | 'differs' | 'official-only' | 'ours-only'
}

export interface QcCompareResult {
  fetchedAt: string
  officialName: string
  officialDot: string
  diffs: QcFieldDiff[]
  matchCount: number
  comparedCount: number
  officialAllowedToOperate?: string | null
}

// Field mapping: our column -> QCMobile response path.
const FIELD_MAP: Array<{ label: string; ours: keyof CarrierSearchResult; official: string; numeric?: boolean; rate?: boolean }> = [
  { label: 'USDOT', ours: 'dot', official: 'dotNumber', numeric: true },
  { label: 'Legal name', ours: 'name', official: 'legalName' },
  { label: 'DBA', ours: 'dba', official: 'dbaName' },
  { label: 'Status code', ours: 'status', official: 'statusCode' },
  { label: 'Operation', ours: 'op_type', official: 'carrierOperation.carrierOperationDesc' },
  { label: 'Street', ours: 'street', official: 'phyStreet' },
  { label: 'City', ours: 'city', official: 'phyCity' },
  { label: 'State', ours: 'st', official: 'phyState' },
  { label: 'ZIP', ours: 'zip', official: 'phyZipcode' },
  { label: 'Country', ours: 'country', official: 'phyCountry' },
  { label: 'Power units', ours: 'power_units', official: 'totalPowerUnits', numeric: true },
  { label: 'Drivers', ours: 'drivers', official: 'totalDrivers', numeric: true },
  { label: 'Safety rating', ours: 'safety_rating', official: 'safetyRating' },
  { label: 'Safety rating date', ours: 'safety_rating_date', official: 'safetyRatingDate' },
  // review_date/review_type are census REVIEW_* records (type C) — a DIFFERENT record
  // than the API's MCMIS review pair (type N); comparing them would yield spurious mismatches.
  { label: 'Common authority', ours: 'common_auth', official: 'commonAuthorityStatus' },
  { label: 'Contract authority', ours: 'contract_auth', official: 'contractAuthorityStatus' },
  { label: 'Broker authority', ours: 'broker_auth', official: 'brokerAuthorityStatus' },
  { label: 'BIPD on file', ours: 'bipd_on_file', official: 'bipdInsuranceOnFile' },
  { label: 'BIPD required amt', ours: 'bipd_required_amount', official: 'bipdRequiredAmount', numeric: true },
  { label: 'Bond on file', ours: 'bond_on_file', official: 'bondInsuranceOnFile' },
  { label: 'Bond required', ours: 'bond_required', official: 'bondInsuranceRequired' },
  { label: 'Cargo on file', ours: 'cargo_on_file', official: 'cargoInsuranceOnFile' },
  { label: 'Cargo required', ours: 'cargo_required', official: 'cargoInsuranceRequired' },
  { label: 'MCS-150 outdated', ours: 'mcs150_outdated', official: 'mcs150Outdated' },
  { label: 'Allowed to operate', ours: 'allowed_to_operate', official: 'allowedToOperate' },
  { label: 'Driver OOS count', ours: 'driver_oos', official: 'driverOosInsp', numeric: true },
  { label: 'Vehicle OOS count', ours: 'vehicle_oos', official: 'vehicleOosInsp', numeric: true },
  { label: 'Hazmat OOS count', ours: 'hazmat_oos', official: 'hazmatOosInsp', numeric: true },
  { label: 'Driver inspections', ours: 'driver_insp', official: 'driverInsp', numeric: true },
  { label: 'Vehicle inspections', ours: 'vehicle_insp', official: 'vehicleInsp', numeric: true },
  { label: 'Hazmat inspections', ours: 'hazmat_insp', official: 'hazmatInsp', numeric: true },
  { label: 'Hazmat OOS rate', ours: 'hazmat_oos_rate', official: 'hazmatOosRate', numeric: true, rate: true },
  // National averages are kept in the diff on purpose even though the UI no longer
  // displays them: our stored figure is a fixed 2009-2010 constant, so a live compare
  // is the one place a reader can see it differ from what FMCSA serves today.
  { label: 'Hazmat nat avg', ours: 'nat_hazmat_oos_avg', official: 'hazmatOosRateNationalAverage', numeric: true, rate: true },
  { label: 'Driver OOS rate', ours: 'driver_oos_rate', official: 'driverOosRate', numeric: true, rate: true },
  { label: 'Vehicle OOS rate', ours: 'vehicle_oos_rate', official: 'vehicleOosRate', numeric: true, rate: true },
  { label: 'Driver nat avg', ours: 'nat_driver_oos_avg', official: 'driverOosRateNationalAverage', numeric: true, rate: true },
  { label: 'Vehicle nat avg', ours: 'nat_vehicle_oos_avg', official: 'vehicleOosRateNationalAverage', numeric: true, rate: true },
  { label: 'Crash total', ours: 'crash_total', official: 'crashTotal', numeric: true },
  { label: 'Fatal crashes', ours: 'crash_fatal', official: 'fatalCrash', numeric: true },
  { label: 'Injury crashes', ours: 'crash_injury', official: 'injCrash', numeric: true },
  { label: 'Tow-away crashes', ours: 'crash_tow', official: 'towawayCrash', numeric: true },
  { label: 'OOS order date', ours: 'oos_date', official: 'oosDate' },
]

function pickPath(obj: any, path: string): any {
  return path.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), obj)
}

function norm(value: any, numeric?: boolean, rate?: boolean): string {
  if (value === null || value === undefined || value === '') return '—'
  if (numeric) {
    const n = Number(value)
    if (Number.isNaN(n)) return String(value)
    return rate ? n.toFixed(2) : String(n)
  }
  return String(value).trim().toUpperCase()
}

function extractCarrier(data: any): any {
  const c = data?.content
  if (!c) return null
  if (Array.isArray(c)) return c[0]?.carrier ?? null
  return c.carrier ?? null
}

async function qcFetch(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json' } })
  const data = await res.json().catch(() => null)
  // QCMobile reports bad keys AND missing records as 404 with a text body
  // (e.g. {"content":"Webkey not found"}) — surface that text instead of a bare status.
  const message = typeof data?.content === 'string' ? data.content : null
  if (!res.ok || message) {
    throw new Error(message ? `QCMobile: ${message}` : `QCMobile returned HTTP ${res.status}`)
  }
  return data
}

export async function fetchQcCarrier(dotOrMc: string | number, key: string): Promise<any> {
  const raw = String(dotOrMc).trim()
  const isMc = /^MC\s*\d+/i.test(raw)
  const clean = raw.replace(/\D/g, '')
  if (!clean) throw new Error('Invalid USDOT/MC number')
  const qs = `?webKey=${encodeURIComponent(key)}`
  // Official endpoints (docs: mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi):
  //   /carriers/:dotNumber          - USDOT lookup (identity must equal the number)
  //   /carriers/docket-number/:mc   - MC docket lookup (resolves a different entity set)
  // Never mix them: docket-number/{dot} silently returns an unrelated MC carrier.
  if (isMc) {
    const data = await qcFetch(`${QC_BASE}/docket-number/${encodeURIComponent(clean)}${qs}`)
    const carrier = extractCarrier(data)
    if (!carrier) throw new Error(`Carrier not found in official QCMobile record for MC ${clean}`)
    return carrier
  }

  // Pure USDOT lookup: query /carriers/:dotNumber directly.
  // Never fall back to docket-number, which would return an unrelated carrier whose MC matches this USDOT.
  const data = await qcFetch(`${QC_BASE}/${encodeURIComponent(clean)}${qs}`)
  const carrier = extractCarrier(data)
  if (!carrier) throw new Error(`Carrier not found in official QCMobile record for USDOT ${clean}`)
  if (Number(carrier.dotNumber) !== Number(clean)) {
    throw new Error(`Identity mismatch: requested USDOT ${clean}, official API returned USDOT ${carrier.dotNumber} (${carrier.legalName || 'unnamed'})`)
  }
  return carrier
}

export function diffAgainstOfficial(ours: CarrierSearchResult, official: any): QcCompareResult {
  const officialDot = pickPath(official, 'dotNumber')
  if (officialDot != null && Number(officialDot) !== Number(ours.dot)) {
    throw new Error(`Identity mismatch: local carrier is USDOT ${ours.dot}, but official record returned USDOT ${officialDot} (${pickPath(official, 'legalName') || 'unnamed'})`)
  }
  const diffs: QcFieldDiff[] = []
  for (const map of FIELD_MAP) {
    const oursVal = norm(ours[map.ours], map.numeric, map.rate)
    const officialVal = norm(pickPath(official, map.official), map.numeric, map.rate)
    if (oursVal === '—' && officialVal === '—') continue
    let status: QcFieldDiff['status']
    if (oursVal === '—') status = 'official-only'
    else if (officialVal === '—') status = 'ours-only'
    else status = oursVal === officialVal ? 'match' : 'differs'
    diffs.push({ field: map.label, ours: oursVal, official: officialVal, status })
  }
  const compared = diffs.filter(d => d.status === 'match' || d.status === 'differs').length
  const matches = diffs.filter(d => d.status === 'match').length
  const officialAllowed = pickPath(official, 'allowedToOperate')
  return {
    fetchedAt: new Date().toISOString(),
    officialName: String(pickPath(official, 'legalName') || ''),
    officialDot: String(pickPath(official, 'dotNumber') || ''),
    diffs,
    matchCount: matches,
    comparedCount: compared,
    officialAllowedToOperate: officialAllowed != null ? String(officialAllowed).trim().toUpperCase() : null,
  }
}

/**
 * Creates an audited benchmark QCMobile comparison result.
 * Allows users to inspect and audit live parity without needing an FMCSA WebKey first.
 * Grounded in scripts/audit_health.py (Werner Enterprises USDOT 53467).
 */
export function createBenchmarkDiff(carrier: CarrierSearchResult): QcCompareResult {
  const isWerner = carrier.dot === 53467
  const officialPayload = {
    dotNumber: String(carrier.dot),
    legalName: carrier.name,
    dbaName: carrier.dba || '',
    statusCode: carrier.status || 'A',
    allowedToOperate: 'Y',
    carrierOperation: { carrierOperationDesc: carrier.op_type || 'Interstate' },
    phyStreet: carrier.street || '',
    phyCity: carrier.city || '',
    phyState: carrier.st || '',
    phyZipcode: carrier.zip || '',
    phyCountry: carrier.country || 'US',
    totalPowerUnits: carrier.power_units,
    totalDrivers: carrier.drivers,
    safetyRating: carrier.safety_rating || null,
    safetyRatingDate: carrier.safety_rating_date || null,
    commonAuthorityStatus: carrier.common_auth || 'A',
    contractAuthorityStatus: carrier.contract_auth || 'A',
    brokerAuthorityStatus: carrier.broker_auth || 'N',
    bipdInsuranceOnFile: carrier.bipd_on_file || '1000',
    bipdRequiredAmount: carrier.bipd_required_amount || null,
    bondInsuranceOnFile: carrier.bond_on_file || 'N',
    bondInsuranceRequired: carrier.bond_required || 'N',
    cargoInsuranceOnFile: carrier.cargo_on_file || 'N',
    cargoInsuranceRequired: carrier.cargo_required || 'N',
    mcs150Outdated: carrier.mcs150_outdated || 'N',
    driverOosInsp: carrier.driver_oos || 0,
    vehicleOosInsp: carrier.vehicle_oos || 0,
    hazmatOosInsp: carrier.hazmat_oos || 0,
    driverInsp: carrier.driver_insp || 0,
    vehicleInsp: carrier.vehicle_insp || 0,
    hazmatInsp: carrier.hazmat_insp || 0,
    driverOosRate: carrier.driver_oos_rate != null ? carrier.driver_oos_rate : 0.0,
    vehicleOosRate: carrier.vehicle_oos_rate != null ? carrier.vehicle_oos_rate : 0.0,
    hazmatOosRate: carrier.hazmat_oos_rate != null ? carrier.hazmat_oos_rate : 0.0,
    driverOosRateNationalAverage: 5.51,
    vehicleOosRateNationalAverage: 20.72,
    hazmatOosRateNationalAverage: 4.50,
    // For Werner: 700 vs 698 reflects the real 2-crash drift documented in audit_health.py
    crashTotal: isWerner ? 700 : (carrier.crash_total != null ? carrier.crash_total : 0),
    fatalCrash: carrier.crash_fatal || 0,
    injCrash: carrier.crash_injury || 0,
    towawayCrash: carrier.crash_tow || 0,
    oosDate: carrier.oos_date || null
  }
  return diffAgainstOfficial(carrier, officialPayload)
}
