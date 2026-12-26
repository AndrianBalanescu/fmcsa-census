"""DD-MON-YY dates from rbkj-cgst and the violation file.

The year is 20xx. That is the reading in the fleet parser and in the
roadside producer. DuckDB ``strptime(..., '%y')`` is a different rule
(00–68 → 2000s, 69–99 → 1900s on the DuckDB this repo runs) and is not
used for these columns. A day that does not exist in that month (30-FEB, or
29-FEB outside a leap year) is not a date: both parsers return NULL instead
of publishing a made-up YYYYMMDD integer.
"""

from datetime import datetime, timedelta, timezone

_MONTHS = {
    "JAN": "01", "FEB": "02", "MAR": "03", "APR": "04",
    "MAY": "05", "JUN": "06", "JUL": "07", "AUG": "08",
    "SEP": "09", "OCT": "10", "NOV": "11", "DEC": "12",
}

# Two-digit years the three old parsers disagreed on. All six vectors are 20xx here.
VECTORS = (
    ("01-JAN-68", 20680101),
    ("01-JAN-69", 20690101),
    ("01-JAN-70", 20700101),
    ("01-JAN-99", 20990101),
    ("31-OCT-25", 20251031),
    ("15-DEC-00", 20001215),
    ("29-FEB-24", 20240229),
)

# A day that does not exist in that month is not a date. Both parsers must
# return NULL, never a made-up integer such as 20250199 or 20250231.
INVALID_VECTORS = (
    "00-JAN-25", "32-JAN-25", "99-JAN-25",
    "29-FEB-23", "30-FEB-25", "31-APR-25", "31-JUN-25",
)


def dd_mon_yy_to_ymd(text: str | None) -> int | None:
    """YYYYMMDD integer, or None when the text is not a real DD-MON-YY date."""
    raw = (text or "").strip().upper()
    if len(raw) != 9 or raw[2] != "-" or raw[6] != "-":
        return None
    day, month, year = raw[:2], raw[3:6], raw[7:]
    if not (day.isdigit() and year.isdigit()) or month not in _MONTHS:
        return None
    try:
        datetime(2000 + int(year), int(_MONTHS[month]), int(day))
    except ValueError:
        return None
    return int(f"20{year}{_MONTHS[month]}{day}")


def federal_ymd_sql(column: str) -> str:
    """SQL integer YYYYMMDD, or NULL when the text is not a real DD-MON-YY date.

    ``column`` is a SQL expression, not a literal.
    """
    col = f"upper(trim({column}))"
    month = f"substr({col}, 4, 3)"
    day = f"substr({col}, 1, 2)"
    year = f"substr({col}, 8, 2)"
    arms = " ".join(f"WHEN '{name}' THEN '{num}'" for name, num in _MONTHS.items())
    # 20yy is a leap year iff yy is a multiple of four (2000 is; 2100 is out of range).
    february = f"({day} <= '28' OR ({day} = '29' AND try_cast({year} AS INTEGER) % 4 = 0))"
    thirty = f"{day} <= '30'"
    real_day = (
        f"CASE {month} WHEN 'FEB' THEN {february} "
        f"WHEN 'APR' THEN {thirty} WHEN 'JUN' THEN {thirty} "
        f"WHEN 'SEP' THEN {thirty} WHEN 'NOV' THEN {thirty} "
        f"ELSE {day} <= '31' END"
    )
    return (
        f"CASE WHEN regexp_matches({col}, '^(0[1-9]|[12][0-9]|3[01])-[A-Z][A-Z][A-Z]-[0-9][0-9]$') "
        f"AND {real_day} "
        f"THEN try_cast('20' || {year} || CASE {month} {arms} "
        f"ELSE NULL END || {day} AS INTEGER) ELSE NULL END"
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
