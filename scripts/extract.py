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

# Inclusionary trigger: does the basement count toward the 10,000 sf? (site addition)
scen["current"]["izBsmt"] = 0
scen["proposed"]["izBsmt"] = 1
meta["izBsmt"] = {"label": "Basement counts toward the inclusionary trigger", "unit": "bool", "note": "Existing zoning excludes the basement from the 10,000 sf; the CDD proposal includes it. Caps the no-inclusionary option."}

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

# Site default: above-grade condo prices raised $100/nsf over the workbook (Raffi, 12/13/2026).
# The workbook's own prices are kept for the test suite.
WORKBOOK_ZIPS = {z: dict(v) for z, v in zips.items()}
ABOVE_ADJ = 100
for z in zips:
    zips[z]["above"] += ABOVE_ADJ

include = {}
class_notes = {}
for r in range(56, 133):
    c = cell(f"B{r}")
    if c is None:
        continue
    include[str(c).strip()] = (str(cell(f"C{r}")).strip().upper() == "Y")
    class_notes[str(c).strip()] = cell(f"E{r}") or ""

# ---------------------------------------------------------------- rental (site assumptions, not in the workbook)
# Placeholders for the rental comparison. Every value is a guess to be replaced with local data.
RENT_BY_ZIP = {"02138": 4300, "02139": 4100, "02140": 3900, "02141": 3900, "02142": 4300}
for z in zips:
    zips[z]["rent"] = RENT_BY_ZIP.get(z, 4000)
rental_rows = [
    ("tenure", "condo", "Building type", "text", "condo = the workbook's for-sale model; rental = income approach; best = whichever pays better per parcel."),
    ("rentUnitNsf", 850, "Rental average unit size (net sf)", "sf", "GUESS: rental units run smaller than the 1,200 sf condo default. Drives rental unit count, opex and the 10-unit test."),
    ("bsmtRentDisc", 0.25, "Basement (garden-level) rent discount", "pct", "GUESS: below-grade units rent this much below above-grade units (condo prices imply ~33%)."),
    ("izRentDisc", 0.45, "Inclusionary rent discount vs market", "pct", "GUESS: inclusionary units at roughly 80% AMI rents, about 45% below new market rents."),
    ("vacancy", 0.05, "Vacancy and credit loss", "pct", "GUESS: stabilized."),
    ("opexUnit", 12000, "Operating expenses per unit per year", "usd", "GUESS: property tax, insurance, common utilities, repairs, management."),
    ("reserveUnit", 300, "Replacement reserves per unit per year", "usd", "GUESS."),
    ("capRate", 0.05, "Cap rate (stabilized value)", "pct", "GUESS: value = NOI / cap rate."),
    ("rentSaleCost", 0.02, "Cost of sale / capitalization on value", "pct", "GUESS: deducted from stabilized value, like the condo sales cost."),
    ("rentTest", 0, "Rental viability test", "choice", "0 = profit on cost at stabilized value >= rental hurdle (same test as condos); 1 = yield on cost >= cap rate + spread."),
    ("rentHurdle", 0.15, "Rental hurdle: profit on cost at stabilized value", "pct", "GUESS: same 15% as condos for an even comparison."),
    ("yocSpread", 0.0125, "Required yield-on-cost spread over cap rate", "pct", "GUESS: 125 bps. Used when the test is yield on cost."),
]
for key, val, label, unit, note in rental_rows:
    g[key] = val
    meta[key] = {"label": label, "unit": unit, "note": note}

# ---------------------------------------------------------------- itemized soft cost + financing (site, not in the workbook)
# Development soft cost: Raffi's sample budget (cheapest vendors, ~$40/gsf excluding loan origination/broker,
# which the financing block now models) scaled up to $75/gsf, keeping the category shares.
cost_rows = [
    ("costMode", "itemized", "Soft cost method", "choice", "itemized = development soft cost + modeled financing (default); flat = the workbook's single $/gsf soft cost, no financing line."),
    ("sDesign", 46, "Design, engineering and pre-construction", "usd", "Per gross sf. Architecture, structural/MEPFP/civil, survey, geotech, HERS, tree mitigation, neighbor access, utility coordination. 62% of the sample budget, scaled to $75 total."),
    ("sCons", 22, "Permits, insurance, taxes and fees during construction", "usd", "Per gross sf. Building permit, builder's risk, property tax while building, utility connection, staging, legal. 30% of the sample budget."),
    ("sClose", 5, "Appraisal, title and closing", "usd", "Per gross sf. Appraisal, title insurance, legal and closing. Loan origination and broker fees are in the financing block instead."),
    ("sCont", 2, "Soft cost contingency", "usd", "Per gross sf."),
    ("prime", 0.0675, "Prime rate", "pct", "WSJ prime. Update to today's rate."),
    ("debtSpread", 0.005, "Debt spread over prime", "pct", "Construction and land loans at prime + 0.5%."),
    ("debtFee", 0.005, "Debt fee (origination)", "pct", "Charged once on each loan amount."),
    ("ltc", 0.70, "Construction leverage (loan to hard + soft cost)", "pct", "Share of hard + development soft cost funded by the construction loan."),
    ("landLtv", 0.75, "Land acquisition debt share", "pct", "Share of the land price funded by debt."),
    ("equityRate", 0.16, "Cost of equity (per year)", "pct", "Return charged on the equity share, compounded over the hold."),
    ("effLo", 0.88, "Efficiency, lower (4-story + basement) option", "pct", "Net-to-gross for the no-inclusionary option held under the trigger (used when capLo = 1)."),
    ("baseCase", "A", "Current-zoning baseline case", "choice", "Current zoning is always shown at today's 20% inclusionary rule (Case A); the proposal is shown under the case picked in the header."),
    ("capLo", 1, "Hold the lower option under the inclusionary trigger", "bool", "1 = the no-inclusionary (4-story) option is capped below 10 units and 10,000 gsf, shrinking its footprint if needed; anything larger is the taller inclusionary option. 0 = workbook (lower option uses the full envelope)."),
    ("profitTest", "min", "Viability test", "choice", "min = profit after all financing costs >= the greater of the $ minimum and the % of total cost (default); poc = the workbook's profit-on-cost hurdle."),
    ("minProfit", 600000, "Minimum developer profit ($)", "usd", "Profit required on top of interest, fees and the equity return."),
    ("minProfitPct", 0.05, "Minimum developer profit (% of total cost)", "pct", "The greater of this and the $ minimum applies."),
    ("eqInCost", 1, "Count the equity return as a cost", "choice", "1 = equity's required return is a project cost (then the hurdle is profit above it); 0 = only debt costs count."),
    ("siteMonths", 6, "Site studies (months)", "mo", "Pre-development: survey, geotech, design. Land and design spend carried, no construction loan yet."),
    ("permitMonths", 6, "Permitting (months)", "mo", "Pre-development: zoning and building permits."),
    ("bmSmall", 15, "Construction months, small projects", "mo", "For buildings up to the small-project unit count. Construction loan drawn evenly (average balance half)."),
    ("projSmall", 9, "Small project: up to this many units", "units", "9-unit buildings take the small-project schedule."),
    ("bmLarge", 24, "Construction months, larger projects", "mo", "For buildings at or above the larger-project unit count; linear in between."),
    ("projLarge", 20, "Larger project: from this many units", "units", "Construction months rise in a straight line from the small-project count to this one. Set it to 10 for a step at 10 units."),
    ("sellMonths", 6, "Sell-out or lease-up period (months)", "mo", "Loans fully outstanding until units close or the rental stabilizes."),
    ("addOn", 0, "Allow additions to existing buildings", "bool", "Off by default (switch in the header): when on, each parcel with a building can keep it and add on (no land cost) where no teardown pencils. The workbook check turns it off."),
    ("exStories", 2.5, "Existing building stories (assumed)", "n", "GUESS: the assessor data has living area but no footprint or story count; existing footprint = living area / this."),
    ("addHardPrem", 0.15, "Addition hard-cost premium", "pct", "GUESS: building onto an existing structure costs this much more per sf than new construction."),
    ("addUp", 1, "Additions can add a floor", "bool", "1 = add one floor on top (never more than one, nor above the no-inclusionary height) as well as building outward; 0 = outward / back-yard additions only, at the existing height."),
]
for key, val, label, unit, note in cost_rows:
    g[key] = val
    meta[key] = {"label": label, "unit": unit, "note": note}
meta["soft"]["label"] = "Flat soft cost per gross sf (workbook method)"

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
expected = {"summary": {}, "zip": {}, "lot": {}, "sens": {}, "workbookZips": WORKBOOK_ZIPS}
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
