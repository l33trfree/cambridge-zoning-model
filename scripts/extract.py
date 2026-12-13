#!/usr/bin/env python3
"""Extract the C-1 development viability workbook into JSON the website can load.

Usage:  python3 scripts/extract.py [path/to/workbook.xlsx]

Writes:
  site/data/parcels.json   parcel attributes (columnar arrays, compact)
  site/data/defaults.json  every input from the Inputs sheet, with labels and notes
  tests/expected.json      the workbook's own cached results (Summary + Sensitivity),
                           used by tests/verify.mjs to prove the JS engine matches Excel
"""
import json
import os
import sys

import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "model", "C-1_Development_Viability_Model_v8.xlsx")

wb_f = openpyxl.load_workbook(SRC, read_only=True)               # formulas
wb_v = openpyxl.load_workbook(SRC, read_only=True, data_only=True)  # cached values


def num(v, default=0):
    if v is None or v == "":
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------- parcels
ws = wb_v["Parcels"]
cols = {
    "id": 0, "addr": 1, "zip": 2, "cls": 4, "area": 6, "w": 7, "d": 8, "rect": 9,
    "flag": 10, "av": 11, "units0": 12, "liv": 13, "yr": 14, "lat": 16, "lon": 17,
}
out = {k: [] for k in cols}
for row in ws.iter_rows(min_row=2, values_only=True):
    if row[0] is None:
        continue
    for k, i in cols.items():
        v = row[i]
        if k in ("id", "addr", "zip", "cls", "flag"):
            v = "" if v is None else str(v).strip()
            if k == "zip" and v and len(v) < 5:
                v = v.zfill(5)
        elif k in ("lat", "lon"):
            v = round(num(v), 6)
        elif k in ("w", "d", "rect"):
            v = round(num(v), 2)
        else:
            v = num(v)
            v = int(v) if float(v).is_integer() else round(v, 2)
        out[k].append(v)

# property classes: index them to keep the file small
classes = sorted(set(out["cls"]), key=lambda c: -out["cls"].count(c))
cidx = {c: i for i, c in enumerate(classes)}
out["cls"] = [cidx[c] for c in out["cls"]]
flags = sorted(set(out["flag"]))
fidx = {f: i for i, f in enumerate(flags)}
out["flag"] = [fidx[f] for f in out["flag"]]
out["classes"] = classes
out["flags"] = flags
out["n"] = len(out["id"])

os.makedirs(os.path.join(ROOT, "site", "data"), exist_ok=True)
with open(os.path.join(ROOT, "site", "data", "parcels.json"), "w") as f:
    json.dump(out, f, separators=(",", ":"))
print("parcels:", out["n"], "classes:", len(classes))

# ---------------------------------------------------------------- inputs
inp = wb_f["Inputs"]


def cell(ref):
    return inp[ref].value


scenario_rows = [
    ("frontMin", 5, "Front setback, minimum", "ft"),
    ("rearMin", 6, "Rear setback, minimum", "ft"),
    ("frSum", 7, "Front + rear must sum to at least", "ft"),
    ("sideMin", 8, "Side setback, minimum each side", "ft"),
    ("sideSum", 9, "Side setbacks must sum to at least", "ft"),
    ("cov", 10, "Max building coverage", "pct"),
    ("minDim", 11, "Minimum buildable width or depth", "ft"),
]
scen = {"current": {}, "proposed": {}}
meta = {}
for key, r, label, unit in scenario_rows:
    scen["current"][key] = num(cell(f"C{r}"))
    scen["proposed"][key] = num(cell(f"D{r}"))
    meta[key] = {"label": label, "unit": unit, "note": cell(f"E{r}") or ""}

globals_rows = [
    ("izA", 14, "Case A: inclusionary share", "pct"),
    ("izB", 15, "Case B: inclusionary share", "pct"),
    ("izC", 16, "Case C: inclusionary share", "pct"),
    ("izDisc", 17, "Discount on inclusionary sf vs market", "pct"),
    ("lotThresh", 27, "Minimum lot area for the taller option", "sf"),
    ("storiesHi", 28, "Stories above grade, taller option", "n"),
    ("storiesLo", 29, "Stories above grade, base option", "n"),
    ("bsmt", 30, "Basement levels", "n"),
    ("smallGsf", 31, "Small-building threshold: gross sf below", "sf"),
    ("smallUnits", 32, "Small-building threshold: units below", "n"),
    ("bsmtInTest", 33, "Count basement in the size test", "bool"),
    ("effSmall", 34, "Efficiency, small building", "pct"),
    ("effLarge", 35, "Efficiency, large building", "pct"),
    ("unitNsf", 36, "Average unit size (net sf)", "sf"),
    ("hard", 37, "Hard cost per gross sf", "usd"),
    ("soft", 38, "Soft cost per gross sf", "usd"),
    ("saleCost", 39, "Sales / brokerage cost", "pct"),
    ("landPrem", 40, "Land cost premium over assessed value", "pct"),
    ("hurdle", 41, "Viability hurdle: minimum profit on cost", "pct"),
]
g = {}
for key, r, label, unit in globals_rows:
    g[key] = num(cell(f"C{r}"))
    meta[key] = {"label": label, "unit": unit, "note": cell(f"E{r}") or ""}

zips = {}
for r in range(20, 25):
    z = str(cell(f"B{r}")).zfill(5)
    zips[z] = {"above": num(cell(f"C{r}")), "below": num(cell(f"D{r}"))}

include = {}
class_notes = {}
for r in range(56, 133):
    c = cell(f"B{r}")
    if c is None:
        continue
    include[str(c).strip()] = (str(cell(f"C{r}")).strip().upper() == "Y")
    class_notes[str(c).strip()] = cell(f"E{r}") or ""

defaults = {
    "scenarios": scen,
    "globals": g,
    "zips": zips,
    "include": include,
    "meta": meta,
    "classNotes": class_notes,
    "source": os.path.basename(SRC),
}
with open(os.path.join(ROOT, "site", "data", "defaults.json"), "w") as f:
    json.dump(defaults, f, indent=1)
print("defaults written")

# ---------------------------------------------------------------- expected results
sv = wb_v["Summary"]
expected = {"summary": {}, "zip": {}, "lot": {}, "sens": {}}
labels = {
    5: "included", 6: "viableCur", 7: "viableProp", 8: "lost", 9: "gained",
    12: "unitsLost", 13: "unitsLostPropEnvelope", 14: "unitsGained",
    15: "unitsCur", 16: "unitsProp", 18: "gsfCur", 19: "gsfProp", 21: "gsfLost",
    22: "nsfCur", 23: "nsfProp", 25: "capCur", 26: "capProp",
    28: "sixCur", 29: "sixProp", 30: "excluded",
}
for r, k in labels.items():
    expected["summary"][k] = {c: sv[f"{col}{r}"].value for c, col in (("A", "C"), ("B", "E"), ("C", "G"))}
for r in range(33, 38):
    z = str(sv[f"B{r}"].value).zfill(5)
    expected["zip"][z] = [sv[f"{c}{r}"].value for c in "CDEFGHIJKLMNOPQR"]
for r in range(41, 48):
    expected["lot"][sv[f"B{r}"].value] = [sv[f"{c}{r}"].value for c in "CDEFGHIJKLMNOPQR"]

ss = wb_v["Sensitivity"]
one = {}
for r in range(6, 12):
    one[ss[f"B{r}"].value] = [ss[f"{c}{r}"].value for c in "CDEFGHIJK"]
expected["sens"]["oneAtATime"] = one
for name, r0, r1 in (("frSweep", 17, 37), ("sideSweep", 42, 57), ("covSweep", 62, 77)):
    rows = []
    for r in range(r0, r1 + 1):
        rows.append({
            "x": ss[f"B{r}"].value,
            "viable": [ss[f"C{r}"].value, ss[f"D{r}"].value, ss[f"E{r}"].value],
            "units": [ss[f"I{r}"].value, ss[f"J{r}"].value, ss[f"K{r}"].value],
            "gsfC": ss[f"O{r}"].value, "sixC": ss[f"P{r}"].value, "unbuildable": ss[f"Q{r}"].value,
        })
    expected["sens"][name] = rows

os.makedirs(os.path.join(ROOT, "tests"), exist_ok=True)
with open(os.path.join(ROOT, "tests", "expected.json"), "w") as f:
    json.dump(expected, f, indent=1)
print("expected written")
