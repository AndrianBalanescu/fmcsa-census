# Measured receipts

A number here is a receipt for one generation, not a rule. The rule lives in the
linked `DATA-SEMANTICS.md` row; this file keeps the measurement that justified it.
Add a section when a rule is written or checked against real artifacts, and leave
the rule row pointing here instead of carrying the counts.

## Desk signals size — generation `20261211T114337Z-5348b3f70729`

- 1,136,752 rows, 11.26 MB, plus 129 KB of JSON.
- Replaces per-browser scans: 17.4 s + 64.45 MB (run table), 9.8 s + 72.4 MB (VIN
  counts and date window), 8.0 s + 48.6 MB (category stops).
- Rule: `DATA-SEMANTICS.md` → Desk signals (harvest-computed).

## Violation-code catalog match — generation `20261219T102107Z-3f5509caf860`, measured 2026-12-19

- `inspection_violations.parquet`: 13,696,335 rows with a code, 2,369 distinct
  punctuated codes; none of those strings equal an SMS catalog code.
- After the punctuation is stripped: 1,906 normalized codes, 1,909 punctuated codes,
  and 11,212,352 rows match a catalog code; 459 normalized codes, 460 punctuated
  codes, and 2,483,983 rows do not.
- Four stripped forms are written two ways on the inspection file.
- The same day's SMS file: 6,642,314 rows and 1,923 codes; every code has one BASIC
  and one group; 4 codes have two section texts; 197 codes have two severity weights.
- Rule: `DATA-SEMANTICS.md` → Violation code page.

## Reported mileage — generation `20261209T034446Z-e186067ea2f8`, measured 2026-12-08

- Profile rows (active and pending): 2,251,109.
- Mileage year 0 on 968,053 (967,064 of those have 0 miles; 989 have miles above 0);
  year 2009 on 14,653; year 2024 on 319,534; 2025 on 300,465; 2026 on 82,867.
- Among 8-digit MCS-150 dates in 2024 or later: 608,702 mileage years are one year
  behind the filing year, and 3,226 are 11 or more years behind.
- USDOT 578307: MCS-150 date 20260508, mileage year 2009, 1,883,000 miles.
- Rule: `DATA-SEMANTICS.md` → Reported mileage.

## Filing DIFF ledger — generation `20261219T102107Z-3f5509caf860`, measured 2026-12-19

- `changes.parquet`: 461,002 rows. Filing types with rows: MCS-150 date 33,736;
  power units 16,428; drivers 14,191; straight trucks 13,012; CDL 12,168;
  deactivation 9,315; mileage year 8,025; miles 7,842; reactivation 3,857;
  hazmat 3,709; operation 2,726; general freight 383; safety rating 210;
  status 128; household goods 114; property 108; private 106; passenger 8;
  enterprise 6.
- Common, contract, broker, BIPD, bond, cargo, and required BIPD have no rows on
  that file. That generation's ledger has no identity or contact rows: those fields
  were stored on the snapshot and not compared.
- Latest fleet new-value versus the current filing: power units 173 of 15,496
  mismatched, straight trucks 134 of 12,254, drivers 150 of 13,390, CDL 129 of
  11,494, miles 101 of 7,670.
- USDOT 2365562 currently files 4,500 drivers; the latest driver step is 4,500→450
  observed 2026-12-03.
- Profile-to-profile diff `20261216T230154Z-d9355bffd028` (2,273,326 rows) against
  `20261219T164343Z-0a6c770ebfac` (2,254,604 rows), measured 2026-12-20 by joining
  2,271,779 USDOTs present in both files: officer 1 differed on 3,444 rows,
  officer 2 on 2,674, email 2,433, street 1,182, ZIP 1,128, phone 1,089, MC 6,714,
  city 670, DBA 354, legal name 363, state 166, bus units 153, intrastate drivers
  1,655, bond required 455, cargo required 92, rating date 70, review date 68,
  review type 45, carship 37. Country, organization, and census add date differed
  on 0 of those joined rows. Those profile diffs are not ledger rows.
- Rule: `DATA-SEMANTICS.md` → Filing DIFF marks.
