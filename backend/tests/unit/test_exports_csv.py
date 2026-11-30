"""Downloads open in Excel: text typed by people must never run there as a formula."""

from __future__ import annotations

import csv
import io

from pathwise.modules.attempts.exports import csv_text, inert


def test_text_that_looks_like_a_formula_is_made_inert_and_numbers_are_left_alone() -> None:
    assert inert('=HYPERLINK("http://example.test","Marks")') == '\'=HYPERLINK("http://example.test","Marks")'
    assert inert("+91 98765 43210") == "'+91 98765 43210"
    assert inert("@SUM(A1:A9)") == "'@SUM(A1:A9)"
    assert inert("-2+3") == "'-2+3" and inert("- revise units") == "'- revise units"
    # Negative marking and ordinary cells stay as they are.
    assert [inert(c) for c in ("-1", "-0.25", "12.5", "", "CO3", "Dr. Meera Iyer", "A-1")] == [
        "-1",
        "-0.25",
        "12.5",
        "",
        "CO3",
        "Dr. Meera Iyer",
        "A-1",
    ]


def test_every_cell_of_a_download_goes_through_it() -> None:
    text = csv_text([["Roll No", "Name", "Total"], ["24CSE1001", "=cmd|' /C calc'!A0", "-1"]])
    assert text.startswith("﻿")
    rows = list(csv.reader(io.StringIO(text.lstrip("﻿"))))
    assert rows[1] == ["24CSE1001", "'=cmd|' /C calc'!A0", "-1"]
