"""Out-of-service order selection for carriers_details.parquet.

p2mt-9ige has no order-status field. Per FMCSA's OOS Data Dictionary (Rev03,
2025-01-24) STATUS is the USDOT *registration* status, and order state lives only
in OOS_RESCIND_DATE. This module owns the four rules that the producer
(ingest/pipeline.py) and the audit (scripts/audit_health.py) must share, so the
two cannot drift apart:

1. Which rows are structurally shifted, and therefore excluded.
2. Which orders are in effect (the rescind boundary, evaluated on the UTC date).
3. Which in-effect orders carry a date the file cannot read (counted, not dropped).
4. Which rows carry a rescind date the file cannot read (refused, not dropped).

Authenticated 27-DOT QCMobile comparison on 2026-12-01 (docs/DATA-SEMANTICS.md):
the API flag is N iff any unrescinded order exists, independent of registration
status, and QCMobile returns the EARLIEST unrescinded order date (DOT 1000206:
two unrescinded orders => 2011-03-01). Registration status filters the carrier
population, not individual OOS rows.
"""
import os

# DuckDB's current_date follows the session TimeZone, which is the machine's local
# zone (America/Chicago on a developer laptop). Every other producer window in this
# repo is UTC (get_24_month_cutoff), so the rescind boundary is evaluated on the
# UTC date explicitly instead of on whatever zone the host happens to use.
TODAY_UTC = "(now() AT TIME ZONE 'UTC')::DATE"

# One date grammar for detection, derivation and audit. Probing only %Y-%m-%d
# would flag a legitimate YYYYMMDD order date as shifted (a false ACTIVE shift
# fails the build) and miss a shifted MM/DD/YYYY reason.
PARSED_OOS_DATE = """coalesce(
        try_strptime(nullif(trim(oos_date),''),'%Y-%m-%d'),
        try_strptime(nullif(trim(oos_date),''),'%m/%d/%Y'),
        try_strptime(nullif(trim(oos_date),''),'%Y%m%d'))"""

PARSED_RESCIND_DATE = """coalesce(
        try_strptime(nullif(trim(rescind_date),''),'%Y-%m-%d'),
        try_strptime(nullif(trim(rescind_date),''),'%m/%d/%Y'),
        try_strptime(nullif(trim(rescind_date),''),'%Y%m%d'))"""

PARSED_REASON_DATE = """coalesce(
        try_strptime(trim(coalesce(oos_reason,'')),'%Y-%m-%d'),
        try_strptime(trim(coalesce(oos_reason,'')),'%m/%d/%Y'),
        try_strptime(trim(coalesce(oos_reason,'')),'%Y%m%d'))"""

# An order is in effect when its rescind is blank, or dated after today. A rescind
# dated on or before today is rescinded. An unparseable non-empty rescind fails
# the predicate, so the order is not treated as in effect; shifted_predicate
# refuses the whole file when a non-shifted row carries one.
IN_EFFECT = f"""(nullif(trim(rescind_date),'') IS NULL
                   OR {PARSED_RESCIND_DATE} > {TODAY_UTC})"""

PAST_RESCIND = f"""(nullif(trim(rescind_date),'') IS NOT NULL
                   AND {PARSED_RESCIND_DATE} <= {TODAY_UTC})"""

# A shift signature is unambiguous: no legitimate row carries a STATUS value
# ('ACTIVE'/'INACTIVE') in RESCIND_DATE or a parseable date in OOS_REASON.
# A non-empty unparseable OOS_DATE is NOT a shift: it is an order whose date is
# unknown. Treating it as a shift dropped unrescinded orders silently.
SHIFTED = f"""(
        upper(trim(coalesce(rescind_date,''))) IN ('ACTIVE','INACTIVE')
        OR {PARSED_REASON_DATE} IS NOT NULL
    )"""

DOT_NUM = "try_cast(regexp_replace(coalesce(dot_number,''),'[^0-9]','','g') AS UINTEGER)"

_SHAPE_CACHE = {}


def _sql_string(value):
    return value.replace("'", "''")


def _read_csv(oos_csv):
    return f"read_csv('{_sql_string(oos_csv)}', header=true, all_varchar=true, ignore_errors=true)"


def shifted_predicate(con, oos_csv):
    """Validate the raw OOS file and return the SQL predicate marking shifted rows.

    p2mt-9ige is read with `all_varchar=true, ignore_errors=true` so one bad row
    can never abort a 2.2M-row ingest. The cost of that tolerance: a row whose
    fields have SHIFTED (an unescaped quote pushing a status word into
    RESCIND_DATE) is read as if it were well-formed, and would then be used as
    ground truth for oos_date.

    Measured on the 2026-10-25 file: 118 of 402,957 rows are shifted this way,
    all of them INACTIVE. They are dropped by the ACTIVE filter anyway, so
    nothing wrong shipped — but that was luck, not a guard. One ACTIVE row among
    them could publish a fabricated oos_date or hide a real one.

    So this does three things:
      1. Returns the SQL predicate, which the derivation uses to EXCLUDE those
         rows explicitly, rather than relying on a downstream filter catching
         them by accident.
      2. Fails the build if any shifted row is ACTIVE, because dropping an
         actively-effective order would silently hide a real one.
      3. Fails the build if a non-shifted row carries a non-empty rescind date
         the file cannot read: that order is neither in effect nor rescinded, so
         dropping it could hide a live one.
    """
    cache_key = (os.path.abspath(oos_csv), os.path.getmtime(oos_csv), os.path.getsize(oos_csv))
    if cache_key in _SHAPE_CACHE:
        return _SHAPE_CACHE[cache_key]

    total, shifted, shifted_active, unknown_rescind = con.execute(f"""
        SELECT count(*),
               count(*) FILTER (WHERE {SHIFTED}),
               count(*) FILTER (WHERE {SHIFTED} AND upper(trim(coalesce(status,''))) = 'ACTIVE'),
               count(*) FILTER (WHERE NOT ({SHIFTED})
                                  AND nullif(trim(rescind_date),'') IS NOT NULL
                                  AND {PARSED_RESCIND_DATE} IS NULL)
        FROM {_read_csv(oos_csv)}
    """).fetchone()

    if shifted_active:
        raise RuntimeError(
            f"OOS source shape moved: {shifted_active} of {shifted} structurally shifted "
            "rows are ACTIVE. Their fields no longer line up with the header, so oos_date "
            "cannot be derived from them correctly, and dropping them could hide a live "
            "order. Refusing to build — inspect the raw CSV before re-running."
        )
    if unknown_rescind:
        raise RuntimeError(
            f"OOS source shape moved: {unknown_rescind:,} of {total:,} rows carry a non-empty "
            "rescind date the file cannot read. Such an order is neither in effect nor "
            "rescinded, so dropping it could hide a live order. Refusing to build — extend "
            "PARSED_RESCIND_DATE for the new format, or inspect the raw CSV before re-running."
        )
    if shifted:
        print(
            f"  [validate] {shifted:,} of {total:,} raw OOS rows have fields that no longer "
            f"match the header; they are excluded from derivation."
        )
    else:
        print(f"  [validate] OOS source shape intact ({total:,} rows, 0 shifted)")
    _SHAPE_CACHE[cache_key] = SHIFTED
    return SHIFTED


def oos_joins(con, oos_csv):
    """Return the LEFT JOIN and SELECT text for the three OOS outputs.

    Keys: ``oos_join`` (earliest in-effect order with a readable date),
    ``oos_unknown_join`` (count of in-effect orders whose date does not parse),
    ``oos_hist_join`` (latest rescind on or before today), ``oos_select``.
    With no source file every output is NULL, and the count is NULL rather than 0:
    a file that was not read is not a counted empty set.
    """
    if not (oos_csv and os.path.exists(oos_csv)):
        return {
            "oos_join": "",
            "oos_unknown_join": "",
            "oos_hist_join": "",
            "oos_select": ("NULL AS oos_date, NULL AS oos_reason, NULL AS oos_rescinded_date,"
                           " CAST(NULL AS UINTEGER) AS oos_unknown_date_orders,"),
        }

    not_shifted = f"NOT {shifted_predicate(con, oos_csv)}"
    source = _read_csv(oos_csv)
    has_dot = f"{DOT_NUM} IS NOT NULL"

    # Earliest in-effect order with a readable date. Ties on the date break on the
    # reason so the chosen row does not change between runs.
    oos_join = f"""
        LEFT JOIN (
            SELECT dot_num, oos_date, oos_reason FROM (
                SELECT
                    {DOT_NUM} AS dot_num,
                    strftime({PARSED_OOS_DATE},'%Y-%m-%d') AS oos_date,
                    nullif(trim(oos_reason),'') AS oos_reason,
                    row_number() OVER (PARTITION BY {DOT_NUM}
                        ORDER BY {PARSED_OOS_DATE} ASC NULLS LAST,
                            nullif(trim(oos_reason),'') ASC NULLS LAST) rn
                FROM {source}
                WHERE {has_dot}
                  AND {not_shifted}
                  AND {IN_EFFECT}
            )
            WHERE rn = 1 AND oos_date IS NOT NULL
        ) oos ON c.dot = oos.dot_num
        """

    # In-effect orders whose own date the file cannot read. They are never
    # selected as oos_date, and never reported as "no order".
    oos_unknown_join = f"""
        LEFT JOIN (
            SELECT
                {DOT_NUM} AS dot_num,
                count(*)::UINTEGER AS oos_unknown_date_orders
            FROM {source}
            WHERE {has_dot}
              AND {not_shifted}
              AND {PARSED_OOS_DATE} IS NULL
              AND {IN_EFFECT}
            GROUP BY 1
        ) oosu ON c.dot = oosu.dot_num
        """

    # Latest rescind on or before today. This can be a different order than oos_date.
    oos_hist_join = f"""
        LEFT JOIN (
            SELECT dot_num, rescind_date FROM (
                SELECT
                    {DOT_NUM} AS dot_num,
                    strftime({PARSED_RESCIND_DATE},'%Y-%m-%d') AS rescind_date,
                    row_number() OVER (PARTITION BY {DOT_NUM}
                        ORDER BY {PARSED_RESCIND_DATE} DESC NULLS LAST) rn
                FROM {source}
                WHERE {has_dot}
                  AND {not_shifted}
                  AND {PAST_RESCIND}
            )
            WHERE rn = 1
        ) oosh ON c.dot = oosh.dot_num
        """

    return {
        "oos_join": oos_join,
        "oos_unknown_join": oos_unknown_join,
        "oos_hist_join": oos_hist_join,
        "oos_select": ("oos.oos_date, oos.oos_reason, oosh.rescind_date AS oos_rescinded_date,"
                       " coalesce(oosu.oos_unknown_date_orders, 0) AS oos_unknown_date_orders,"),
    }
