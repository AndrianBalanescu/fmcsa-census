"""DD-MON-YY dates from rbkj-cgst and the violation file.

The year is 20xx. That is the reading in the fleet parser and in the
roadside producer. DuckDB ``strptime(..., '%y')`` is a different rule
(00–68 → 2000s, 69–99 → 1900s on the DuckDB this repo runs) and is not
used for these columns.
"""

from datetime import datetime, timedelta, timezone

_MONTHS = {
    "JAN": "01", "FEB": "02", "MAR": "03", "APR": "04",
    "MAY": "05", "JUN": "06", "JUL": "07", "AUG": "08",
    "SEP": "09", "OCT": "10", "NOV": "11", "DEC": "12",
}

# Two-digit years the three old parsers disagreed on. All four are 20xx here.
VECTORS = (
    ("01-JAN-68", 20680101),
    ("01-JAN-69", 20690101),
    ("01-JAN-70", 20700101),
    ("01-JAN-99", 20990101),
    ("31-OCT-25", 20251031),
    ("15-DEC-00", 20001215),
)


def dd_mon_yy_to_ymd(text: str | None) -> int | None:
    """YYYYMMDD integer, or None when the text is not DD-MON-YY."""
    raw = (text or "").strip().upper()
    if len(raw) != 9 or raw[2] != "-" or raw[6] != "-":
        return None
    day, month, year = raw[:2], raw[3:6], raw[7:]
    if not (day.isdigit() and year.isdigit()) or month not in _MONTHS:
        return None
    return int(f"20{year}{_MONTHS[month]}{day}")


def federal_ymd_sql(column: str) -> str:
    """SQL integer YYYYMMDD. ``column`` is a SQL expression, not a literal."""
    col = f"upper(trim({column}))"
    month = f"substr({col}, 4, 3)"
    arms = " ".join(f"WHEN '{name}' THEN '{num}'" for name, num in _MONTHS.items())
    return (
        f"CASE WHEN regexp_matches({col}, '^[0-9][0-9]-[A-Z][A-Z][A-Z]-[0-9][0-9]$') "
        f"THEN try_cast('20' || substr({col}, 8, 2) || CASE {month} {arms} "
        f"ELSE NULL END || substr({col}, 1, 2) AS INTEGER) ELSE NULL END"
    )


def federal_date_sql(column: str) -> str:
    """SQL DATE for a DD-MON-YY expression. Unparseable text is NULL."""
    return f"try_strptime(printf('%08d', {federal_ymd_sql(column)}), '%Y%m%d')"


def get_24_month_cutoff() -> str:
    """YYYYMMDD cut-off of the 24-month file, in UTC.

    Every producer that filters on the 24-month window calls this one helper so
    a local-time shift cannot move the cut-off by a day between outputs.
    """
    return (datetime.now(timezone.utc) - timedelta(days=731)).strftime("%Y%m%d")
