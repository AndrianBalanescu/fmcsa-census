# Plan: Carrier-Attested Data Layer & Monetization Roadmap

Status: **plan only — no code written yet.** Saved 2026-12-13 for later execution.
Session base: analysis of 7 monetization/utility ideas against project invariants (AGENTS.md, docs/DATA-SEMANTICS.md).

---

## 1. Premisa strategică

Platforma are deja un semnal de integritate calculat: contactele partajate
(`insight_phone_key` / `insight_email_key` / `insight_address_key` +
`phone/email/address_carrier_count` și `_inactive_count`), produse în
`ingest/carrier_insights.py:generate_carrier_insights`, consumate de
`CarrierInsightChips.vue` → `open-group` → `index.vue:openSharedGroup` +
`useDuckDB.ts:getSharedCarrierGroup` / `getInsightKeyCarrierPage`.

**Singura valoare nouă, necopiabilă** nu este reîmpachetarea datelor publice,
ci **datasetul atestat de carrier**: contacte confirmate cu metodă, dată și
consimțământ + diferențele MCS-150 rezolvate de carrier. Nimeni nu are asta
gratuit, pentru că nu există la FMCSA. Efect de rețea real: valoarea crește
cu fiecare carrier participant.

Clasificare onestă:
- **Valoare de date (șanț defensiv):** #1 verificare contact, #2 fișă revendicată, #3 pre-check MCS-150 (cârlig de adopție).
- **Valoare de utilitate (commoditizable):** #4 roster local, #5 modal contacte (infrastructă UI, necesar oricum).
- **Ambalaj / retenție:** #6 șabloane mesaj, #7 pachet șofer (doar local).

## 2. Cele 7 idei (specificate)

### #1 Verificare de contact cu cod
Carrierul cere un cod trimis la emailul din registru sau unul nou declarat.
Rezultat afișat: „confirmat pe 9 dec. prin cod la adresa din registru“.
Expierare după N zile → „confirmat acum 12 zile“.
**Ce dovedește:** cineva a primit mesajul. **Ce NU dovedește:** că e persoana
potrivită sau că firma e de încredere. Niciodată badge, niciodată scor.

### #2 Fișă revendicată (claimed profile)
Carrierul confirmă contactele, adaugă cine răspunde la încărcături,
echipamente, program. Pagina arată **două straturi vizual separate**:
„registrul FMCSA, data X“ vs „declarat de transportator, confirmat pe data Y,
metodă Z“. Nimic declarat nu înlocuiește câmpurile publice.
Substrat dif: `profile_history.parquet` (ledger 1098 zile veche→nouă, nu se
încarcă în browser azi) — compararea declared-vs-registered poate rămâne
producer-side.

### #3 Pre-check MCS-150
Compară declarația carrierului (contacte, nr camioane, ofițeri) cu registrul,
arată diferențele cu date, totul în browser pe snapshot local.
Bază de date existentă: `mcs150_date`, `mcs150_mileage(_year)`,
`power_units`, `drivers` în `carriers_details.parquet`; flag-ul
`mcs150_outdated` deja există (blank = necunoscut).
Durerea reală confirmată: ~967k DOT-uri cu an kilometraj 0, ~3.2k fișiere
mileage ≥11 ani stale (msmt. în docs/DATA-SEMANTICS.md).
Carrierul depune singur la FMCSA — noi nu depunem nimic în numele lui.

### #4 Roster local de flotă
Fleet managerul încarcă tractoarele (VIN, plăcuță) local, în OPFS, fără upload.
Comparație cu observațiile roadside: „12 din 40 de unități apar în inspecții
în ultimele 24 de luni“. Șoferii rămân pe dispozit (date personale; identitatea
șoferului NU e reconstructibilă din fișierele publice — decizie din sesiunile
anterioare).
Infrastructură existentă: încărcare și lookup fără server în browser (DuckDB-WASM, OPFS), `vin_plate_index.parquet` + `roadside_units.parquet` +
`useDuckDB.getSharedEquipment`, OPFS din `useDatasetCache.ts`, normalizare
VIN 17-char `vin_norm` din `build_vin_plate_index`.

### #5 Modal de contacte
Toate emailurile/telefoanele din registru + ce a confirmat carrierul, cu
sursă, dată și marcaj de partajare („același email pe alte 14 DOT-uri“).
**Refolosește verbatim** cheile și query-urile de contacte partajate existente
(listate în §1). Nu recalculate, nu duplicate.
Disclaimer-ul existent rămâne: contactele partajate nu implică afiliere/fraudă.

### #6 Șabloane de mesaj
Mesaj de onboarding cu câmpuri completate din fișă, editabil. Zero afirmații
despre alt carrier. Unealtă, nu produs.

### #7 Pachet șofer — doar local
Expirări CDL și medical card, lista documentelor de la bord. Fără cont, fără
server, fără sync. Date personale rămân pe dispozitiv.

## 3. Etapizare

### Etapa 0 — ACUM, zero backend, zero schimbare de infrastructură
- #5 modal de contacte (substrat UI pentru #1/#2).
- #4 roster local în OPFS.
- #6 șabloane, #7 pachet șofer local.
- #3 pre-check ca artefact local (upload fișier + dif în browser), nu serviciu găzduit.
- Doar date publicate + stocare locală. Nimic din AGENTS.md nu se schimbă.

### Etapa 1 — primul backend (SINGURUL punct de ruptură deliberat)
Cont + autentificare + trimiterea codului + stocarea confirmărilor.
- Aici se schimbă invariantul „credentials stay out of public Nuxt config“ /
  „zero backend“: necesită hosting, secrete, decis **explicit**.
- Precedentul unic existent de sursă autentificată: fluxul QCMobile
  (`scripts/qcmobile_sample.py`, `FMCSA_WEBKEY` env-only, paced lookups after harvest until HTTP 429 or the day's lists are empty).
- Condiție de intrare: cerere reală demonstrată de la carrieri (Etapa 0
  folosită + cerere de persistare), nu speculație.
- **AGPL:** dacă există serviciu găzduit cu conturi, sursa trebuie disponibilă
  utilizatorilor din rețea. Confirmare juridică necesară înainte de Etapa 1.

### Etapa 2 — fișă revendicată + pre-check persistat
Carrierul are spațiu de lucru propriu și exportă ce a declarat.

### Etapa 3 — dataset atestat, versionat
Produsul propriu-zis: licență limitată strict la ce a consimțit carrierul.
Aici apare venitul și șanțul defensiv.

## 4. Reguli care nu se negociază (invarianți proiect + plan)

1. „Verificat“ = „cod livrat la adresa X pe data Y, metodă Z“, cu expirare.
   Nu înseamnă „sigur“ și nu devine scor. Nu evaluăm carrierul — afișăm registrul.
2. Datele declarate de carrier apar **vizual separate** de cele FMCSA, cu
   dată și sursă (pattern existent: `SemanticCarrierRow` filing-glance).
3. Confirmările altor carrieri nu se afișează ca fapt despre un al treilea.
4. Consimțământ, export și ștergere pentru fiecare carrier.
5. Blank ≠ bad. Field lipsă = necunoscut, nu suspect (invariant AGENTS.md).
6. Failed read ≠ no records — stările loading/empty/error/stale rămân distincte.
7. Orice număr numește sursa: rânduri brute / fereastră / fișier output +
   data snapshotului.
8. Credențiale rămân în afara Nuxt public și a exporturilor.

## 5. Ordinea de execuție recomandată (când începem coding)

1. **#5 modal de contacte** — Etapa 0, refolosind structura existentă
   (`CarrierInsightChips` → shared-group modal), fără backend, fără producer nou.
2. **#3 pre-check MCS-150** ca dif locală în browser — cel mai puternic cârlig
   de adopție; aduce carrierii la #1 fără cost de hosting.
3. **#4 roster local** — cost aproape zero datorită precedentelor existente.
4. **#1/#2** — dezvoltare Etapa 0 ca UI + model de date pregătit; Etapa 1
   (backend) doar după cerere demonstrată + clarificare AGPL.
5. **#6/#7** — la final, ca retenție.

Model de schimb corect (Est/cântarul): carrierul primește utilitate imediată
(pre-check 5 minute), noi primim consimțământul (contact confirmat). Nimeni nu
plătește pentru „siguranță“; orice afirmație poartă triada
(sursă, timestamp, query reproductibil) sau eticheta „Neverificat“.

---

## 6. Shared query server: donation and paid-lane framing

Added 2026-12-29. **Assessment only — the endpoint exists, no billing or
account code is written.**

### What the server actually changes for a visitor

The browser path downloads the generation's Parquet files before the first
result (measured ~265.9 MB, `carriers_details.parquet` alone 249.6 MB). The
shared server answers the same desk search over files already in its disk
cache in about 0.8–4 s (measured in `docs/MEASUREMENTS.md`). So the server
removes *download cost and cold-start time*; it changes nothing about the
data, the counts, or the rules. A visitor who never searches twice still gets
a first answer without fetching 250 MB.

Consequences that matter for money:

- The value is **latency and bandwidth on the first visit**, not content. Any
  paid tier must sell a faster or guaranteed copy of a public record, never a
  different answer.
- Capacity is finite and measured: throughput flattened near 3 req/s on a
  10-CPU host with the files cached. Every paying visitor consumes a shared
  resource. A free tier that always hits the server would crowd out payers,
  so the free path must keep the browser fallback (it already does).
- Client-side DuckDB-WASM is **not** a premium feature. Charging for "local
  data" would just move the bandwidth cost onto the visitor and sell back what
  is already free. The current default (no server configured) is the honest
  baseline.

### Three options, honestly ranked

| Option | Who pays | What they get | Risk / honesty note |
|---|---|---|---|
| **Donation / sponsorship** (one-time or monthly) | Visitors who value a no-login public lookup | Nothing gated; a thanks line on `/status` | Lowest friction; no new backend or account invariant change; income is unpredictable and should not be planned against |
| **Priority lane** (paid or donor) | Frequent professional users (brokers, insurers, fleets) | Higher admission priority: a reserved slot or a longer queue wait on the same server, same rows | Needs identification so one caller cannot starve the free pool; **does not change any result**, only queue position; requires an account or API key — the first deliberate break of "zero backend", and AGPL obligations must be checked first (already flagged in §3 Etapa 1) |
| **Bulk API access** | Anyone integrating the query server | Higher per-IP request caps, pagination above the current 50,000-offset cap, CSV-shaped responses | This is the only option with a defensible price: it replaces their own ETL download, not a free UI action. It also exposes the server to abuse, so it needs rate keys and its own quota from the start |

What does **not** make sense as a paid feature: faster in-browser queries, a
"verified" badge, or priority in the relevance ranking. The first is not ours
to sell (the browser is the visitor's), and the last two would turn the order
of public records into a product, which `docs/DATA-SEMANTICS.md` and the
project invariants forbid.

### Recommended sequence

1. Keep the server optional and unmetered at current scale; measure real
   `/api/load` traffic and the 503 rate.
2. Add a donation line on `/status` if the hosting cost is ever worth
   recovering. No account.
3. Only if professional demand shows up in logs or emails, add API keys with
   a priority lane (same rows, different queue position) and per-key quotas
   on bulk responses. Validate AGPL and privacy implications before writing
   account code.
