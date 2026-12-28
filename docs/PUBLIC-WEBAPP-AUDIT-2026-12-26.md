# Public-webapp readiness audit — 2026-12-26

## Scope and verdict

Requested: a skeptical assessment of what OhMyCarrier needs as an already-public application: privacy/storage, legal boundaries, fair presentation, correction/reporting, accessibility, and dependable operations. This is an audit and prioritized backlog, not a compliance certification or legal opinion. No application changes or deployment were made for this audit. Another session is modifying the working tree; source findings refer to files read during this session, not an assumed production revision.

**Verdict:** meaningful data-integrity safeguards exist and the live core search worked, but a complete public-service trust layer is not yet demonstrated. The biggest gaps are accountable identity/contact, privacy transparency, redress, truthful failure/unknown states, portable provenance, and demonstrated operational response. Production showed no console/network errors and no broken links, yet its footer offered no privacy, contact, terms, or correction route. A generic disclaimer modal would not fix them.

Evidence labels:
- **Source-confirmed:** inspected implementation. Deployment/runtime reachability may remain unverified.
- **Live observation:** only findings supported by the production browser audit artifacts.
- **Operational unknown:** configuration or real human workflow not established by repository files.
- **Conditional legal:** depends on operator establishment, audience, data subjects, purpose and applicable law.

Production iBrowse run: `job_a8e5bb21-46a`, target `https://ohmycarrier.com`, finished 2026-12-26 with execution status `succeeded` and verdict **`UNVERIFIED`** (3 vision-scored assertions failed). Execution success is not an audit pass. Artifacts recorded **0 console errors, 0 network failures, 0 aborted requests, 0 broken links**.

### Live observations actually supported by the artifacts

- Exact search `https://ohmycarrier.com/?q=1588474&f=0` rendered the carrier **CONDOR TRANS INC, USDOT 1588474** — core lookup works in production.
- Footer navigation on production is only SEARCH, STATS, STATUS, SETTINGS, FAQ, LICENSE, GITHUB. **No privacy, contact, terms, accessibility or correction/reporting link was visible** — independently confirms T1 on the live site, not only in source.
- Settings shows **“Keep the key in this browser after the tab closes” already checked** — live confirmation of T5's persistence-by-default.
- The site footer displays the comparison under an explicit **“2010 VS 2026”** heading (DRIVER 5.51%→6.3%, VEHICLE 20.72%→23.0%, HAZMAT 4.5%→2.9%). So the main page labels that historical baseline; **T11 is specifically the detached embed, which prints “vs nat.avg” with no vintage.** Do not describe the footer as unlabeled.
- Zero-result and homepage heading/landmark/metadata extraction steps returned empty or “not visible” values while other steps extracted rich content from the same pages. Those specific empty values are **inconclusive extraction results, not evidence of missing heading structure, missing meta tags, or a missing empty state**. Source does set a title/description and the FAQ uses real headings.
- One agent log line says an overlay/cookie banner was dismissed. That is **not** evidence the site shows a consent banner; treat the banner's origin as unknown.
- No production cookie names, storage contents, hosting logs, WAF/analytics settings, or retention were observable — those remain operational unknowns.

## 1. Cookies: the answer is not simply “no tracking, no banner”

Source inspection finds browser storage even without advertising analytics:
- Search history in `localStorage`, saved automatically for manual nonempty searches before completion (`web/app/pages/index.vue:879–899,1116–1129`). Count-bounded, not time-expiring in those paths.
- `localStorage`: `omc_history`, `omc_lists` (and legacy `omc_favorites`), `omc_settings`, `omc_dataset_meta`, `omc_sidebar_collapsed`, and the optional persistent QCMobile key. `sessionStorage`: tab QCMobile key. OPFS: `tdot-cache` with six explicitly downloaded dataset files. Cache Storage: automatic `tdot-shell-v1` navigations/assets and `tdot-stats-scope-v1` verified statistics. Browser HTTP cache/history, clipboard/shared URLs and exported files are separate. These purposes/lifetimes need a real inventory, not a generic cookie-dependency count.
- `web/public/sw.js:48–57` caches navigation responses under the full request URL, including query-bearing URLs; deleting `omc_history` does not remove those cache keys. No age/count eviction is implemented for the current shell cache.
- Settings explicitly offers six-file OPFS download/removal (`BrowserDatasetPanel.vue:53–79,86–149`). This is a user-requested feature, not evidence of advertising tracking.
- Search counters added in this session are in-memory only and are not analytics transmissions (`useTabMeters.ts`).

Targeted source inspection found no direct `document.cookie`/`useCookie`/`sendBeacon` use or recognizable advertising/analytics/Google Fonts loader in the inspected app paths. That is not a production no-cookies certificate: edge injection, Cloudflare Web Analytics/Bot/WAF settings, request logging and retention remain unverified. Outbound Google Maps/Images links send the selected address/search when followed; they are not an embedded Google Maps SDK in the inspected implementation (`googleLinks.ts`, `EntityChip.vue`).

**Recommendation:** do not install a blanket Accept/Reject banner merely to look compliant. First classify each storage purpose and verify deployment behavior. Strictly necessary storage for a requested service can qualify for exceptions; automatic persistent history and optional preferences require their own analysis. A button that clearly requests a local download can be a useful just-in-time disclosure, but clicking any button is not automatically valid consent to every storage purpose.

Provide a permanent **Privacy & browser storage** page and intelligible controls. Explain purpose, contents, lifetime, recipient, clearing scope and shared-device risk. Consider making retained search history optional with a stated lifetime; offer a no-history mode. Decide what remains functional when optional storage is declined.

If any applicable non-exempt analytics/advertising/access technology is later introduced, block it before required consent, make refusal/withdrawal easy, and reassess the notice. Do not assume the same rule applies in every country. UK rules changed in 2026: PECR Schedule A1 contains specific conditions for statistics and appearance/functionality exceptions, including information and a simple objection mechanism. EU rules must be assessed separately.

## 2. Priority findings

### P1 — fix or establish proof next

| ID | Finding and evidence | Practical remedy / acceptance evidence |
|---|---|---|
| T1 | **No dedicated discoverable operator/privacy/redress pages on the inspected surfaces.** About redirects to FAQ (`pages/about.vue:4`); the full FAQ and footer have no dedicated privacy/contact/correction route (`data/commonFaq.ts:20–127`, `RoadBar.vue:29–41`). | Publish operator identity and accountable contact, independent/non-government status, privacy/storage notice and a report/correction route reachable from footer and records. Verify every link on production. Do not invent an entity, address, DPO or response SLA. |
| T2 | **Advertised confidential contact is not proven operational.** `security.txt:1–5` advertises `hi@ohmycarrier.com`; `CHANGELOG.md:49` records that routing was not set up as of Dec 24. That is historical evidence, not proof it is still broken. | Demonstrate external inbound delivery and a real reply by the responsible operator. Configure authenticated outbound mail if replying from the domain. Define ownership/triage; replace the security policy homepage link with an actual policy. Never send private reports to public GitHub issues. |
| T3 | **Local query execution can be misunderstood as zero server disclosure.** FAQ asks whether queries go to a server but answers only execution location (`commonFaq.ts:48–49`). `q`, shared contact keys and lists can appear in URLs (`index.vue:1555–1604`, `EntityChip.vue:101–107`). | Say that SQL runs locally, while opening/reloading a query-bearing link sends its URL to hosting infrastructure. Review log retention and referrer minimization. `router.replace` alone is not a document request; do not claim every keystroke is transmitted. Fragment-based view links differ. |
| T4 | **Deletion controls can falsely announce success.** Settings catches failed history removal and still says cleared (`settings.vue:59–61`). Key removal catches both storage removals in one block (`useQcMobile.ts:85–91`). Other tabs/caches can retain data. | Propagate deletion failures, state what was actually cleared, distinguish site history from browser history/downloads, and cover relevant app caches. Coordinate live-tab state. A “Forget key” action must not claim provider-side revocation. |
| T5 | **Credential persistence is on by default in Settings.** `settings.vue:36` initializes `rememberKey = true`; `useQcMobile.ts:73–91` persists credentials without expiry. | Default durable storage off, explain same-origin script/extension access and shared-device exposure, retain explicit tab-only option, and verify save/forget failure handling. The official API puts `webKey` in its HTTPS request query (`useQcMobile.ts:201–220`), not this site's share URLs. |
| T6 | **Embed failure becomes a factual absence claim.** `embed/[dot].vue:63–88` catches Promise.all failure and logs it; `:112–115` then shows “No federal census record…”. An optional shipper/model failure can hide a valid profile. | Separate invalid ID, legitimate absence, core read failure and optional-panel failure. Render retry/error states, not “no record.” Verify with a real valid DOT and an unavailable request path. |
| T7 | **Embed loses its snapshot receipt.** `readDatasetMeta` returns an `ArtifactResult` with the successful payload under `.data` (`usePublishedArtifact.ts:234–241`), but embed reads `meta.generated_at` directly (`embed/[dot].vue:74–83`). | Unwrap the result discriminant correctly, render the actual snapshot/generation or explicit unavailable state, and verify the visible date against the fetched metadata. |
| T8 | **CSV/JSON loses context and can change meaning.** CSV headers lack generation/window/export/query provenance; filename uses download date (`index.vue:1285–1447`). Several unknown numeric values become 0; missing BIPD amount becomes “None” (`:1369–1375,1407`). Official permission export lacks observation time (`:1335–1340`). Raw JSON copy likewise omits a receipt (`:1616–1619`). | Preserve NULL versus 0, emit dataset/generation, cutoff/window, source/derivation version, export time, selection and live-observation time. Separate raw dataset export from spreadsheet-safe export. Validate text-cell formula safety: quoting CSV is not a formula defense. No exploit or malicious current row was established. |
| T9 | **Corrections may not propagate from withdrawn source rows.** Delta refresh merges inspections/crashes and updates violation lines; `pipeline.py:712–719,788–799` has a forced full-download path but the normal path does not reconcile an absent source ID. Source notes explicitly acknowledge this. | Establish and record periodic full reconciliation or a reliable source tombstone procedure. Prove that a federal deletion/correction reaches current aggregates, history, related records and publication. No current stale/deleted example was measured in this audit. |
| T10 | **Recovery and human alert delivery are not demonstrated.** Historical TODO describes incomplete recovery release (`TODO.md:74–80`); ingest rejects incomplete fallback inputs. Monitor creates GitHub issues (`monitor.yml:25–64`); docs say that is not a pager/dead-man monitor (`OPERATIONS.md:251–253`). | Demonstrate publisher restoration, including history inputs—not merely serving retained Parquets. Record realistic recovery targets. Demonstrate alert delivery and missing-run detection for timer/monitor failure; verify heartbeat alerting separately from UI staleness. |
| T11 | **The detached embed compares against a historical baseline without its vintage.** `embed/[dot].vue:177–181` prints “vs nat.avg” and passes `nat_*` fields to `MeterBar.vue:41–51,86–95`, which shows colored deltas. `pipeline.py:1977–1986` hardcodes 5.51, 20.72 and 4.5 and tags them `2009-2010`; unlike the site footer, the embed never prints that year. | Remove the comparison, label the historical vintage in the embed as the footer does, or replace it with a correctly sourced current comparison. Verify on a third-party page, not just the main site. |
| T12 | **Low-denominator arithmetic has a missing-input hole.** In `useFilePoints.ts:27–35`, absent numerator and `rate = null` lead to `Number(null) = 0` for 1–4 inspections. This is source-confirmed formula behavior, not proof any current published row reaches it. | Require a valid numerator or rate before computing a gap; inspect actual artifact inputs and preserve an unknown result rather than manufacturing a favorable comparison. |

### P2 — important next hardening

| ID | Finding and evidence | Recommendation |
|---|---|---|
| F1 | **Derived comparisons can look like official verdicts.** Trophy/TOP/green-red presentation (`CarrierScoreCompact.vue:30–40,70–79`) communicates more than a hidden formula. The separate missing-input arithmetic gap is T12. | Clearly distinguish federal fields from site arithmetic; label comparison population/window, non-random inspection sample and uncertainty. Do not call a carrier fraudulent, safe or unsafe from gaps. Guard missing inputs. Assess sample/miles/operation mix before stronger claims. |
| F2 | **A live permission observation can age invisibly.** `CarrierOperatingStatus.vue:23–30,65–72` has time only in a tooltip, with no age check; getter retains observation (`useQcMobile.ts:52–54`). | Display “FMCSA response at [time]” visibly, make refresh available and define staleness honestly. Never turn that observation into a site warranty for a particular load, identity or operation. |
| F3 | **Unsupported legal assertion in UI.** `pages/stats.vue:1249` says driver names and truck VINs are excluded “by federal privacy law,” while VIN search is offered (`commonFaq.ts:33`). | Replace with the precise measured scope of that artifact, or cite the actual rule and explain the difference. A law-sounding tooltip is not evidence. |
| F4 | **Evidence access is not consistently keyboard-accessible.** Clickable receipt spans in `CarrierScoreCompact.vue:49–69,79`; local focus handling missing in `DeskDex.vue:53–70`; tooltip dismissal/association incomplete (`InfoTooltip.vue:71–94`). | Native buttons, meaningful accessible names, visible focus, keyboard/Escape support, dialog focus management, no hover-only essential information. Verify with keyboard and a screen reader; target WCAG 2.2 AA without claiming conformance from one automated scan. |
| F5 | **No general CSP in inspected headers.** `_headers:1–8`; embed `frame-ancestors *` is not a full resource policy. | Stage Report-Only first, then validate a policy covering Nuxt, worker/blob/WASM, data host, QCMobile and external resources. Do not deploy a guessed policy that breaks the application. No compromise is alleged. |
| F6 | **External execution/availability dependency exists without ad tracking.** DuckDB calls `getJsDelivrBundles`, imports worker script and fetches WASM (`useDuckDB.ts:81–91`). | Disclose the CDN boundary, inspect actual requests and resource versioning; consider self-hosting versioned assets to reduce privacy, supply-chain and outage dependencies. Do not falsely say all runtime assets are first-party. |
| F7 | **Third-party notices incomplete at visible license surface.** License page covers AGPL/data only; icon source comments identify Font-GIS CC-BY and Arcticons CC-BY-SA (`BrandMark.vue:2`, `MapsMark.vue:2`). | Inventory shipped dependencies/assets and their actual licenses, preserve required notices/attribution and document modifications where required. A comment existing in source is not proof visible attribution obligations are satisfied. |
| F8 | **Maintenance reproducibility can improve.** Frozen lockfile is used, but Bun latest, mutable Actions major tags and on-demand Wrangler major are used in publication workflow. | Pin reviewed toolchains, automate reviewed dependency updates and vulnerability response. Do not interpret a dependency scan as an exploit or complete security proof. |

## 3. What a trustworthy reporting/correction flow should do

One quiet **Report a problem** link can route three distinct cases:

1. **App error:** wrong mapping, calculation, missing record due to our code, broken UI or accessibility barrier. We own this.
2. **Federal source dispute:** explain that we cannot edit FMCSA's original record; link to DataQs for disputed safety data and the appropriate official registration/update process for filing changes. DataQs is not the universal route for every address or insurance correction.
3. **Private privacy/safety/security request:** monitored private channel, never a mandatory public GitHub issue or a prefilled public issue containing a person's details.

Collect the minimum: USDOT/record/event ID, field, observed value, expected value, dataset generation/time, optional return contact and supporting evidence. Ask people not to send SSNs, credentials or unnecessary identity documents. Allow urgent personal-safety concerns to be distinguished without automatically accepting malicious takedowns.

Operationally: acknowledge actual delivery, queue and assign an owner, record decisions, let the person understand the outcome, fix our errors promptly, and propagate fixes through derivatives. Identity verification should be proportionate and cannot rely only on a display name or possession of a public filed phone/address. Do not promise immediate universal deletion from federal sources, third-party downloads or immutable copies.

Correction discovery is also a technical requirement: `useDatasetSync.ts:92–104` rechecks the resolved metadata URL, and its own comment at `:101` states that a generation-pinned base never changes that value. A tab pinned to an old generation will not learn of a successor by polling that same immutable metadata. Verify an independent mutable generation/update signal and an accessible update action. OPFS copies and exported files have separate lifetimes; changing a live page does not retract them.

Publishing an accurate snapshot and handling a person's legitimate concern are compatible. Keep federal-source facts separate from site corrections/redaction decisions; never quietly rewrite the official record or sell suppression/positive ranking.

## 4. A minimal friendly trust surface—not modal clutter

Suggested stable pages/sections (can share a small number of pages):
- **About & contact:** responsible operator, non-government/non-endorsed status, intended use, business/funding model and real contact.
- **Privacy & browser storage:** visitors versus people named in published records; purposes, data categories/sources, hosts/CDNs/official API, storage/logging/retention, URL exposure, clearing and applicable rights/contact.
- **Data & limitations:** existing Status/source receipts plus explanations of source age, missingness, transformations and comparison formulas. Clearly identify internal statistics as ours, not FMCSA SMS percentiles or official safety ratings.
- **Report/correct:** three paths above, with accessible contact and an honest process.
- **Use/terms:** plain scope and limitations, misuse boundaries, redistribution context, no government endorsement; do not disguise code license as website terms or purport to waive mandatory rights.
- **Accessibility/help and security policy:** concise, honest current support and private reporting routes; do not advertise a compliance badge or bug bounty that does not exist.
- **Licenses/credits:** code versus data versus external assets.

A persistent, compact line near results could say:

> Independent view of a dated FMCSA snapshot—not an FMCSA service. Verify current authority/insurance through official sources before relying on it. [Sources & date] [Report an error]

Review exact copy against actual functionality and operator facts. Put special caveats next to their decision-bearing field: crash involvement is not fault; shared contacts are not ownership or fraud; missing rating is Unrated; a filing is not authenticated identity; historical VIN sightings are not proof of current possession; no visible OOS order is not permission to operate.

Use dialogs for a specific action that warrants interruption: destructive local deletion, explicitly requested large download, sharing a list/private search, or an external credential decision. No universal “I agree that anything could be wrong” gate and no synthetic “report sent” confirmation.

## 5. Legal perimeter: get answers before drafting definitive policy

The site is online globally; that alone neither proves GDPR applies everywhere nor exempts it everywhere. Establish:
- Who operates it, and where that operator is legally established.
- Intended audiences and whether EU/UK residents are targeted/monitored; natural-person data versus corporation-only records, including sole proprietors, officers and home contacts.
- Actual purposes, monetization, resale, profiling and expected use. A free or nonprofit basis is not a blanket FCRA exemption.
- Hosting/CDN logging, analytics/WAF/Workers, retention, processors, locations, contracts and anyone with administrative access.
- Whether any applicable state data-broker registration/deletion regime is triggered; public-record exclusions and derived information must be analyzed specifically, not by counting all carriers as consumers.

**FCRA review boundary:** a B2B carrier-directory use is not automatically consumer reporting, but assembling/evaluating information about individuals for employment, personal credit/insurance or other covered eligibility purposes can change the analysis. Intended/expected actual use matters; a “not a consumer reporting agency” sentence does not nullify the statute. Avoid building hiring/blacklist/eligibility features before advice and an appropriate process.

**Public domain boundary:** federal copyright status does not answer personal-data duties, accuracy, defamation/false-light risk, government seal/endorsement rules, source-specific restrictions or asset licenses. The license page's broad public-domain language should be reviewed against actual source provenance, including material originally submitted by third parties.

**GDPR/UK review boundary:** if applicable, assess lawful basis, balancing/proportionality, indirect-collection transparency, rights/objections, retention, international transfers, profiling and any DPIA/DPO/representative requirements. Do not assert a DPO/DPIA is universally required. Do not assume a database's size or public origin automatically grants an Article 14 exception.

A privacy notice is useful now regardless of final applicability; a template claiming nonexistent rights infrastructure or impossible “we collect nothing” guarantees is worse than a precise modest notice.

## 6. Ethical completeness and data minimization

The site makes fragmented records easier to find, link, export and interpret. That is a real change in exposure even if every source row was public.

Assess field by field: business usefulness versus unnecessary amplification of home addresses, personal cell numbers/emails, officer names, historical contact trails, VIN/plate observations and inferred shared-contact networks. Decide what belongs in an aggregate, a deliberate expand action, search, bulk CSV, an embed and search-engine index. `noindex` is not access control, and blocking crawlers is not deletion.

Carry receipts into exports/embeds; discourage spam/harassment and unsupported guilt-by-association; explain sampling and data lags visibly. A correction mechanism must serve the person bearing the error's cost, not just developers collecting bug reports. No paid removals or pay-to-improve derived ranking.

## 7. What is already worth preserving

- Browser-side shared DuckDB avoids a conventional server search/profile backend; do not accidentally add one for telemetry.
- Source/manifest hashes, generation selection and range verification are substantive publication safeguards, not merely green UI.
- FAQ distinguishes Unrated and shared contact matches from fraud (`commonFaq.ts:76–85,106–109`).
- OOS unknown/date-unknown display and separation of registration/order/authority are implemented (`CarrierOosBadge.vue`).
- QCMobile enforces exact USDOT identity and explicit Y/N; keep those controls (`useQcMobile.ts:33–49,201–225`).
- Artifact reader distinguishes missing from HTTP/network/parse/invalid responses (`usePublishedArtifact.ts`). Fix consumers that erase that distinction.
- Explicit OPFS download/removal and list/settings export already exist. Improve scope/consent/clearing truthfulness instead of replacing useful controls with a blanket banner.

## 8. Suggested delivery order and concrete acceptance

1. **Accountability:** real private inbox round trip; owner/operator facts; footer report/privacy/contact links. No mock submission UI.
2. **Truthfulness fixes:** embed error/vintage handling and historical benchmark labeling; missing-input arithmetic guards; failed-clear messages; optional key persistence; accurate query privacy and unsupported legal-copy correction.
3. **Portable evidence:** exports/embeds preserve unknowns, dated source receipt, observation age and safe spreadsheet behavior.
4. **Data justice:** source-deletion reconciliation, correction propagation and proportionate personal-data exposure decisions.
5. **Operational proof:** recover producer state; deliver an alert; detect a stopped publisher/monitor; rehearse rollback. Retention decisions must cover public generations, local caches, backups and correction needs without claiming to retract downloaded copies.
6. **Access/security:** real keyboard/screen-reader/mobile flows, targeted accessibility fixes, staged CSP, dependency/asset notices and reviewed updates.
7. **Legal review:** resolve operator/jurisdiction/purpose questions and have counsel review the resulting facts, not an imaginary future app.

“Done” means production links work, failures/absence differ, private reporting actually arrives, a correction travels through outputs, a restore succeeds, and critical flows are usable—not merely that all policy pages render or a scanner emits a score.

## Primary references consulted on 2026-12-26

- EU official online privacy guidance: https://europa.eu/youreurope/business/dealing-with-customers/data-protection/online-privacy/index_en.htm — purpose/strict necessity and prior consent boundaries. Page says last checked 2026-08-05.
- EU official GDPR overview: https://europa.eu/youreurope/business/dealing-with-customers/data-protection/data-protection-gdpr/index_en.htm — territorial scope, personal data, lawful basis and transparency.
- UK PECR Regulation 6 and amended Schedule A1: https://www.legislation.gov.uk/uksi/2003/2426/regulation/6 and https://www.legislation.gov.uk/uksi/2003/2426/schedule/A1 — retrieved revised text includes changes effective 2026-02-05. UK rules, not a substitute for EU analysis.
- UK GDPR indirect collection transparency: https://www.legislation.gov.uk/eur/2016/679/article/14 — retrieved UK-amended text; not presented as current EU Article 14.
- US FCRA definitions, 2023 statutory edition: https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap41-subchapIII-sec1681a.htm — individuals, covered purposes and consumer reporting agencies. Check subsequent amendments/current advice before legal conclusions.
- California AG CCPA FAQ: https://oag.ca.gov/privacy/ccpa — retrieved page dated 2026-08-28, includes government-public-record exclusions and coverage conditions; FAQ is not a complete current statutory analysis.
- FMCSA DataQs: https://dataqs.fmcsa.dot.gov/ — official request/review path for incomplete/incorrect federal/state FMCSA data; source-specific registration corrections need their proper route.
- FMCSA SMS/help: https://ai.fmcsa.dot.gov/SMS/ and https://ai.fmcsa.dot.gov/SMS/HelpCenter/Index.aspx — separate source/update vintage and methodology context.
- WCAG 2.2: https://www.w3.org/TR/WCAG22/ — accessibility standard; this audit does not certify conformance.
- US Copyright Office §105: https://www.copyright.gov/title17/92chap1.html#105 — copyright restriction scope; not a blanket privacy or endorsement authorization.

Some regulator/FTC/EUR-Lex pages returned 403/404/429 or empty responses. Those failed fetches are not treated as retrieved evidence; accessible official alternatives are identified above. Legal applicability and current configuration remain explicitly conditional.

## Resolution status — rechecked 2026-12-28

Added after the 2026-12-26 findings were re-read against the committed tree. This column records what the code now shows; it is not a certification that the operational proof exists.

| ID | Status on 2026-12-28 | Evidence in tree / open proof |
|---|---|---|
| T1 | partially fixed | `/privacy` and `/report` exist in footer (`RoadBar.vue:36-37`); operator identity and funding facts still not on a page |
| T2 | open | `hi@ohmycarrier.com` named on `/report`; inbound delivery still unproven |
| T3 | fixed | FAQ says the page address leaves the browser; `DATA-SEMANTICS.md` Browser storage row |
| T4 | fixed | Settings reports removal failure; `DATA-SEMANTICS.md` Browser storage row |
| T5 | fixed | `settings.vue` `rememberKey = ref(false)` |
| T6 | fixed | embed shows read-error state, not "No federal census record"; `DATA-SEMANTICS.md` Detached embed states |
| T7 | fixed | embed prints snapshot date from unwrapped metadata; `DATA-SEMANTICS.md` Detached embed states |
| T8 | fixed | CSV/JSON carry generation, snapshot time, export time, source label; unknown stays blank; formula guard (`DATA-SEMANTICS.md` Export receipt and cell safety) |
| T9 | fixed | `MAX_DELTA_MERGES = 7` forces full download; `DATA-SEMANTICS.md` Delta reconciliation |
| T10 | open | no external alert/dead-man monitor; recovery release `data-latest` still incomplete (14 assets, 2026-11-30) |
| T11 | fixed | embed labels `nat_avg_year` 2009-2010 vintage; `benchmarkVintage` in `embed/[dot].vue` |
| T12 | fixed | `useFilePoints.ts` returns null when numerator and rate are absent below the floor |
| F1 | open | derived score presentation still green/red trophy style |
| F2 | open | QCMobile observation age still tooltip-only |
| F3 | fixed | "federal privacy law" copy removed from `stats.vue` |
| F4 | open | keyboard access on receipt spans and tooltips not rechecked |
| F5 | open | `web/public/_headers` still has no CSP |
| F6 | open | jsDelivr bundle fetch still external and undisclosed |
| F7 | open | license page still lacks icon license notices |
| F8 | open | `bun-version: latest`, `wrangler@4`, `actions/checkout@v4` still mutable |
