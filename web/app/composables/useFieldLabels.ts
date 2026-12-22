// Human labels for FMCSA census codes.
//
// CARRIER_OPERATION is a single letter in the Socrata census file (az4n-8mr2):
//   A = Interstate, B = Intrastate – Hazmat, C = Intrastate – Non-Hazmat
// Never substitute a guessed value when the field is null: the bulk record simply
// does not say, so the UI must say so too.

const OPERATION_LABELS: Record<string, string> = {
  A: 'Interstate',
  B: 'Intrastate · Hazmat',
  C: 'Intrastate · Non-Hazmat',
}

export function operationLabel(raw: string | null | undefined): string {
  if (!raw) return 'Not specified'
  const code = String(raw).trim().toUpperCase()
  return OPERATION_LABELS[code] || `Code ${code}`
}

// Census CARSHIP is one or more letters, semicolon-separated on this snapshot:
//   C Carrier, S Shipper, B Broker, R Registrant, F Freight forwarder,
//   I Intermodal equipment provider, T Cargo tank.
// A filing can hold several letters (C;B). A blank stays blank.
const CARSHIP_LABELS: Record<string, string> = {
  C: 'Carrier',
  S: 'Shipper',
  B: 'Broker',
  R: 'Registrant',
  F: 'Freight forwarder',
  I: 'Intermodal equipment',
  T: 'Cargo tank'
}

export function carshipLabel(raw: string | null | undefined): string {
  if (!raw) return 'Not on filing'
  const letters = String(raw).trim().toUpperCase().split(';').map(part => part.trim()).filter(Boolean)
  if (!letters.length) return 'Not on filing'
  return letters.map(letter => CARSHIP_LABELS[letter] || `Code ${letter}`).join(' · ')
}

export function carshipLetterLabel(letter: string): string {
  const code = letter.trim().toUpperCase()
  if (code === 'BLANK') return 'Not on filing'
  return CARSHIP_LABELS[code] || `Code ${code}`
}

// SAFETY_RATING in the census file is a single letter:
//   S = Satisfactory, C = Conditional, U = Unsatisfactory, null = never rated.
const SAFETY_LABELS: Record<string, string> = {
  S: 'Satisfactory',
  C: 'Conditional',
  U: 'Unsatisfactory',
}

export function safetyRatingLabel(raw: string | null | undefined): string {
  if (!raw) return 'Unrated'
  const code = String(raw).trim().toUpperCase()
  if (code === 'NONE') return 'Unrated'
  return SAFETY_LABELS[code] || `Code ${code}`
}

// COMMON_AUTHORITY_STATUS / CONTRACT / BROKER in the authority dataset (6eyk-hxee):
//   A = active, I = inactive. A blank means FMCSA holds no filing for that authority
// type at all, which is different from "inactive" and must not be written as "None"
// next to a red or green colour.
const AUTHORITY_LABELS: Record<string, string> = {
  A: 'Active',
  I: 'Inactive',
}

export function authorityLabel(raw: string | null | undefined): string {
  if (!raw) return 'No filing'
  const code = String(raw).trim().toUpperCase()
  return AUTHORITY_LABELS[code] || `Code ${code}`
}

// ---------------------------------------------------------------------------
// Census/filing FLAGS. These are the fields where a bare truthiness test in a
// template or CSV export silently inverts the federal record, because the
// string 'N' is truthy in JavaScript.
//
// Measured on the 2026-10-27 artifact: `hazmat_indicator` is 'N' for 2,093,355
// carriers (93.3%) and 'Y' for 150,946. `c.hazmat_indicator ? 'Y' : 'N'` wrote
// 'Y' for ALL of them — the export asserted hazmat on 2.09M carriers whose
// federal record says the opposite. `bond_insurance_on_file` is 'N' for 632,487
// and NULL for 1,583,820, so `bond_on_file ? 'Y' : 'N'` both inverted the 'N's
// and rendered 1.58M absences as a negative finding.
//
// The three states are distinct and must stay distinct:
//   'Y'            -> Yes
//   'N'            -> No
//   'X'            -> Yes  (CRGO_GENFREIGHT marks the box with 'X', never 'Y')
//   null / ''      -> Not on filing   (absence, NOT a negative)
// ---------------------------------------------------------------------------

export type FlagLabel = 'Yes' | 'No' | 'Not on filing'

export function flagLabel(raw: string | null | undefined): FlagLabel {
  if (raw === null || raw === undefined) return 'Not on filing'
  const code = String(raw).trim().toUpperCase()
  if (code === 'Y' || code === 'X') return 'Yes'
  if (code === 'N') return 'No'
  return 'Not on filing'
}

/** Raw federal value for machine output (CSV/JSON): never invent a value. */
export function flagRaw(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return ''
  return String(raw).trim()
}
