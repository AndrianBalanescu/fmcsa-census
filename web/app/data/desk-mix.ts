/**
 * Twenty-two USDOTs from generation 20261205T194333Z-69ba20d5569c.
 * One row per filing shape on carriers_details.parquet joined to safety.parquet.
 * Mix shuffles this list. It does not draw a new sample from the census.
 */
export const DESK_MIX_GENERATION = '20261205T194333Z-69ba20d5569c'

export const DESK_MIX_NOTE =
  '22 USDOTs from generation 20261205T194333Z-69ba20d5569c. Each row is a filing shape the others are not: common and contract active, broker only, contract only, all three active, authority letter N, no authority row, inactive common, an out-of-service order, a rescinded order, pending registration, unsatisfactory, conditional, partnership, a bus fleet, hazmat inspections, no inspection rows, and a blank operation. Mix shuffles this same list.'

export const DESK_MIX: { dot: number; why: string }[] = [
  { dot: 184405, why: 'Interstate individual. Satisfactory. Common and contract active, broker inactive. Cargo yes, bond no. Hazmat yes.' },
  { dot: 1307199, why: 'Operation B, intrastate hazmat. 35 hazmat inspections in the 24-month file. No authority letters.' },
  { dot: 603897, why: 'Operation blank. Corporation. Authority letters N, I, I. BIPD $0. MCS-150 outdated.' },
  { dot: 165438, why: 'Safety rating unsatisfactory. Common active. A fatal crash row in the 24-month file.' },
  { dot: 1156825, why: 'Safety rating conditional. BIPD minimum 0. A rescind date and no current order date. Hazmat yes.' },
  { dot: 2321, why: 'Broker active. Common N, contract inactive. Bond yes. Power units 0.' },
  { dot: 372163, why: 'Contract active only. Common N. 8,527 power units. Two fatal crash rows in the 24-month file.' },
  { dot: 86876, why: 'Common, contract, and broker all active. Corporation. Cargo yes, bond yes. 87 fatal crash rows. Largest filed fleet in this pick.' },
  { dot: 3798006, why: 'Common inactive. Intrastate. 26,000 filed power units. MCS-150 outdated.' },
  { dot: 4555555, why: 'Authority letter N on common, contract, and broker. Hazmat yes. BIPD minimum $1,000k. Filed power units 858,001.' },
  { dot: 64, why: 'No authority row. Corporation. Satisfactory. 5 power units.' },
  { dot: 4482433, why: 'Out-of-service order date 2026-12-04. Common active.' },
  { dot: 4358912, why: 'Rescinded order date 2026-12-04 and no current order date. Power units 0.' },
  { dot: 7983611, why: 'Registration status P. 140,000 filed power units. No authority letters.' },
  { dot: 342305, why: 'Structure partnership. Hazmat yes. No authority letters.' },
  { dot: 661173, why: 'All three authorities active. 3,364 hazmat inspections in the 24-month file. Bond yes, cargo no. MCS-150 outdated.' },
  { dot: 9999711, why: 'Intrastate. 1 power unit. No inspection rows and no crash rows in the 24-month file.' },
  { dot: 3336264, why: '51 revocation-history rows. Common active. 4 power units.' },
  { dot: 4827016, why: 'Carrier/shipper flag F only. Intrastate. No authority row. Power units 0.' },
  { dot: 22423, why: 'Conditional. Common active. Power units 0. BIPD $750k.' },
  { dot: 53467, why: 'Werner. All three authorities active. 42 buses. MCS-150 outdated. Hazmat inspections and crash rows in the 24-month file.' },
  { dot: 74293, why: 'New Jersey Transit. 2,394 buses, 0 straight trucks. Common active. Satisfactory. Corporation.' }
]

export function isDeskMix(dots: number[]): boolean {
  if (dots.length !== DESK_MIX.length) return false
  const want = new Set(DESK_MIX.map(row => row.dot))
  return dots.every(dot => want.has(dot))
}
