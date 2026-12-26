#!/usr/bin/env python3
"""Keep the field-rule register about fields.

Two rules, both structural:

1. DATA-SEMANTICS.md rows carry no UI layout prose (px, hover, dialog, sheet...).
   FEATURES.md is the visitor-facing register; layout narration in the data
   register is duplication that rots when the component changes.
2. A measured receipt block belongs in MEASUREMENTS.md. A rule row may point at
   the receipt, but it may not carry the counts.

Exit 1 names every offending row so the fix is a deletion, not a investigation.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
REGISTER = ROOT / "docs" / "DATA-SEMANTICS.md"
RECEIPTS = ROOT / "docs" / "MEASUREMENTS.md"

LAYOUT = re.compile(r"\b(px|pixel|hover|focus|breakpoint|scroll|tooltip|dialog|sheet|button)\b", re.I)
RECEIPT_BLOCK = re.compile(r"Measured on generation|On generation `")
POINTER = re.compile(r"`MEASUREMENTS\.md` \(([^)]+)\)")


def rows(text: str) -> list[str]:
    return [line for line in text.splitlines() if line.startswith("|") and line.count("|") == 4]


def main() -> None:
    failures: list[str] = []
    text = REGISTER.read_text(encoding="utf-8")
    for row in rows(text):
        name = row.split("|")[1].strip()
        layout = sorted({match.lower() for match in LAYOUT.findall(row)})
        if layout:
            failures.append(f'{name}: layout prose in the register ({", ".join(layout)})')
        if RECEIPT_BLOCK.search(row):
            failures.append(f"{name}: measured receipt block in the register; move it to MEASUREMENTS.md")
    if not RECEIPTS.is_file():
        failures.append("docs/MEASUREMENTS.md is missing")
    else:
        sections = {
            match.group(1).split(" — ")[0].strip().lower()
            for match in re.finditer(r"^## (.+)$", RECEIPTS.read_text(encoding="utf-8"), re.M)
        }
        for row in rows(text):
            for name in POINTER.findall(row):
                if name.strip().lower() not in sections:
                    failures.append(f'{row.split("|")[1].strip()}: points at missing receipt "{name}"')
    if failures:
        for failure in failures:
            print(f"doc lint: {failure}", file=sys.stderr)
        raise SystemExit(1)
    print("doc lint: field rules, layout prose, and measured receipts are in their own files")


if __name__ == "__main__":
    main()
