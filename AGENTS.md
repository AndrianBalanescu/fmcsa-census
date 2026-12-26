# fmcsa-census

Browser search over a dated public FMCSA snapshot. Nuxt, DuckDB-WASM in the visitor's browser, Python/DuckDB ETL that writes the Parquet and JSON files.

The app shows the published record: the filing, the fleet, the inspections, the crashes, and the gaps versus the pool. A tooltip names the file, the window, and the formula. A blank field stays blank. A missing safety rating is Unrated.

## Where the behavior lives

- `ingest/pipeline.py` — source refresh, seven Parquets, change ledger, `meta.json`.
- `ingest/carrier_insights.py` — contact keys, scope stats, inspection analytics.
- `web/app/composables/useDuckDB.ts` — shared worker, search, query queue.
- `web/app/composables/useDatasetCache.ts` — artifact resolution and OPFS.
- `web/app/pages/index.vue` — search, filters, URL state, lists, export.
- `web/app/composables/useFieldLabels.ts`, `useCarrierPresentation.ts` — codes and formatting.
- [docs/FEATURES.md](docs/FEATURES.md) — visitor-facing feature register. Add or retire a row when a feature ships or leaves.
- [docs/DATASETS.md](docs/DATASETS.md) — source IDs and output files.
- [docs/DATA-SEMANTICS.md](docs/DATA-SEMANTICS.md) — field rules that are easy to get wrong.
- [docs/MEASUREMENTS.md](docs/MEASUREMENTS.md) — measured receipts for one generation; rules point here instead of carrying counts.
- [docs/OOS-REGRESSION.md](docs/OOS-REGRESSION.md) — named acceptance cases for OOS order selection before changing that SQL.
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — publication, secrets, rollback. A green workflow is not a deployed site until that page's checks have actually passed.

## When you change code

1. Follow the value: producer function → DuckDB query → component → export. Update the row in `docs/DATA-SEMANTICS.md` in the same change. If the change adds, retires, or changes the status of a visitor-facing feature, update `docs/FEATURES.md` in the same change. Write the CHANGELOG entry for the driver: plain words for what changed on screen, the bug it fixes, and what stays the same.
2. Keep NULL, `0`, `N`, `Y`, and `X` distinct. Map codes explicitly. A missing safety rating is Unrated.
3. Stay on the shared DuckDB connection. Reuse `resolveDataSource` and `siteUrl`. Do not open a database per row.
4. Show loading, empty, error, and stale as different states. A failed query is not "no records."
5. Counts come from the artifact you queried. Say whether the number is raw rows, a time window, or an output file, and name the snapshot date.
6. Credentials stay out of public Nuxt config and out of exports.

## Do not

- Invent a row count, a date, or a federal rule that is not in the file you just read.
- Treat OOS `STATUS` as the order status. Selection uses `RESCIND_DATE`.
- Rewrite a bad rescind year such as `0019` into 2019.
- Change `allowed_to_operate` from its current SQL NULL policy without validating the derived rule against current bulk OOS rows and authenticated QCMobile responses. Keep registration, OOS state and operation-specific authority separate; see the measured sample in `docs/DATA-SEMANTICS.md`.
- Present `5.51`, `20.72`, and `4.5` as a current national OOS benchmark. They are literals in `build_safety_24mo`, tagged `2009-2010`.
- Treat `rowsUpdatedAt` as a list of changed rows. A version change triggers a full CSV download.
- Add another guide that repeats this file.

## Check

From `web/`: `bun run typecheck`, `bun run check:filters`, and `bun run generate`. For a behavior change, run the affected flow against real artifacts and write down what you ran. Docs: `python3 scripts/doc_lint.py` — the field register carries rules only, with no layout prose and no receipt blocks. Publication checks are in `docs/OPERATIONS.md`.
