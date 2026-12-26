# OOS selection regression checks

These describe what `ingest/pipeline.py:build_carriers_details` must produce for OOS selection. `python scripts/oos_regression.py` runs the rows below. Census `STATUS_CODE` `I` stays out of the profile.

| Case | Census profile rows | OOS rows | Required selection |
|---|---|---|---|
| No order | DOT 7989, registration `A` | none | `oos_date` NULL, `oos_rescinded_date` NULL |
| Multiple orders, one unrescinded | DOT 1000206, `A` | 2010-04-13 rescinded 2010-04-23; 2011-07-11 unrescinded; 2011-03-01 unrescinded | **`oos_date` = 2011-03-01** (earliest unrescinded). `oos_rescinded_date` = 2010-04-23 (latest past rescind, a different order). |
| Non-A/P registration excluded | DOT 999999, census `status_code='I'` | 2024-02-01 unrescinded | **absent from output** — profile population is `STATUS_CODE IN ('A','P')`, so an `I` carrier never reaches `carriers_details`. This is the census population filter, unrelated to the removed OOS-source `STATUS` gate. |
| Single order, `STATUS=INACTIVE` | DOT 1001, census `A` | 2024-02-01 unrescinded, OOS-source `STATUS=INACTIVE`, no rescind | **`oos_date` = 2024-02-01** — the minimal case proving the removed gate must not drop an effective order from an A/P carrier. |
| Past rescind only | DOT 1002, census `A` | 2019-01-01 order, rescinded 2020-01-01 (past) | `oos_date` NULL, `oos_rescinded_date` = 2020-01-01 |
| Unparseable order date, unrescinded | DOT 1003, census `A` | order dated `03/31/20xx` (unparseable), no rescind | `oos_date` NULL, `oos_unknown_date_orders` = 1. The order is counted, not dropped. |
| Rescind dated today | DOT 1004, census `A` | 2024-01-01 order, rescinded on the UTC date (`oos_selection.TODAY_UTC`) | `oos_date` NULL, `oos_rescinded_date` = today (rescinded on or before today) |
| Unreadable rescind date | DOT 1005, census `A` | 2024-01-01 order, rescind `N/A` (non-empty, unparseable) | **build refuses** — `shifted_predicate` raises before any row is written, because the order is neither in effect nor rescinded and dropping it could hide a live order. |
| Bulk flag | all cases | — | `allowed_to_operate` NULL on every row |

## Reproduction shape

```python
from ingest.pipeline import build_carriers_details
import duckdb
c = duckdb.connect()
build_carriers_details(c, census_csv_path, None, oos_csv_path, None, out_path)
rows = c.execute(
    f"SELECT dot, oos_date, oos_reason, oos_rescinded_date, allowed_to_operate "
    f"FROM read_parquet('{out_path}') ORDER BY dot"
).fetchall()
```

Assert the table above by DOT. Selecting the latest qualifying order, dropping an order because registration `STATUS` is not `ACTIVE`, or emitting any non-NULL `allowed_to_operate` fails the script.
