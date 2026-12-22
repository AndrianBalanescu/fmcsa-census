/**
 * Filing-shape USDOTs from generation 20261205T194333Z-69ba20d5569c, plus
 * change-step USDOTs measured on generation 20261219T102107Z-3f5509caf860.
 * Mix shuffles this list. It does not draw a new sample from the census.
 */
export const DESK_MIX_GENERATION = '20261205T194333Z-69ba20d5569c'

export const DESK_MIX_NOTE =
  'Filing-shape USDOTs from generation 20261205T194333Z-69ba20d5569c, plus change-step USDOTs measured on generation 20261219T102107Z-3f5509caf860. Each filing-shape row is a shape the others are not: common and contract active, broker only, contract only, all three active, authority letter N, no authority row, inactive common, an out-of-service order, a rescinded order, pending registration, unsatisfactory, conditional, partnership, a bus fleet, hazmat inspections, no inspection rows, and a blank operation. The added rows each have a retained ledger step whose new value still matches the filing, covering fleet, drivers, CDL, mileage, MCS-150 date, operation, hazmat, general freight, rating, authority checks, status, and reactivation. Mix shuffles this same list.'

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
  { dot: 74293, why: 'New Jersey Transit. 2,394 buses, 0 straight trucks. Common active. Satisfactory. Corporation.' },
  { dot: 7527, why: 'Latest ledger steps on 2026-12-19 still match the filing: power units 225→441, straight trucks 225→257, drivers 264→229, CDL 264→229, MCS-150 date 20260401→20261217.' },
  { dot: 36779, why: 'Latest ledger steps on 2026-12-19 still match the filing: drivers 12→22, straight trucks 15→13, power units 15→24.' },
  { dot: 12780, why: 'Latest ledger steps on 2026-12-19 still match the filing: reported miles 2,542,358→2,035,781, mileage year 2013→2026, MCS-150 date 20240805→20261216.' },
  { dot: 182649, why: 'Safety rating step C→S on 2026-12-19. The current filing is S.' },
  { dot: 256284, why: 'Operation A→C and safety rating U→blank on 2026-12-19. Both new values still match the filing.' },
  { dot: 273818, why: 'Hazmat indicator N→Y on 2026-12-19. The current filing is Y.' },
  { dot: 2309329, why: 'General freight blank→X on 2026-12-19. The current filing is X.' },
  { dot: 4180560, why: 'Household-goods and private checks both N→Y on 2026-12-11. Both new values still match the filing.' },
  { dot: 2507496, why: 'Property check N→Y on 2026-12-09. The current filing is Y.' },
  { dot: 4177116, why: 'Passenger check Y→N on 2026-12-08. The current filing is N.' },
  { dot: 4489472, why: 'Enterprise check Y→N on 2026-12-08. The current filing is N.' },
  { dot: 3879065, why: 'Status A→P on 2026-12-19. The current filing is P.' },
  { dot: 160396, why: 'Returned from inactive I→A on 2026-12-19. The current filing is A.' },
  { dot: 2365562, why: 'Reported miles 67,009,400→167,009,400 on 2026-12-19 still match the filing. The 2026-12-03 fleet steps 4,500→450 do not: the current filing is 4,500, so those marks stay off the numbers.' }
]

export function isDeskMix(dots: number[]): boolean {
  if (dots.length !== DESK_MIX.length) return false
  const want = new Set(DESK_MIX.map(row => row.dot))
  return dots.every(dot => want.has(dot))
}
