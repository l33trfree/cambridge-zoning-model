// Proves the JS engine reproduces the workbook's own cached results.
// Run: node tests/verify.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { prepareParcels, compare, clone, sweep, breakdown, lotBand, CASES } from "../site/js/engine.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const P = prepareParcels(JSON.parse(readFileSync(join(root, "site/data/parcels.json"))));
const D = JSON.parse(readFileSync(join(root, "site/data/defaults.json")));
const X = JSON.parse(readFileSync(join(root, "tests/expected.json")));

let fails = 0, checks = 0;
function eq(label, got, want, tol = 1e-6) {
  checks++;
  const ok = Math.abs(got - want) <= tol * Math.max(1, Math.abs(want));
  if (!ok) { fails++; console.log(`FAIL ${label}: got ${got}, want ${want}`); }
}

const p = clone(D);
p.globals.costMode = "flat"; // the workbook's flat $/sf soft cost, no financing line
p.globals.profitTest = "poc"; // and its profit-on-cost hurdle
p.globals.capLo = 0; // lower option uses the full envelope
p.globals.addOn = 0; // the workbook only tears down
p.globals.tenure = "condo"; // the workbook is for-sale only
p.globals.midHardPrem = 0; p.globals.hiHardPrem = 0; // the workbook has no height premium
p.globals.hardCut = 0; // nor a size-based hard-cost cut
p.globals.hard = 375; // the workbook's hard cost (the site default is now set per height)
p.globals.effByStories = 0; // efficiency by the small / large building test, not by height
p.globals.baseCase = null; // workbook compares each case to itself
for (const z in X.workbookZips) Object.assign(p.zips[z], X.workbookZips[z]); // the workbook's sale prices
const cmp = compare(P, p);
for (const [k, byCase] of Object.entries(X.summary)) {
  for (const c of CASES) eq(`summary.${k}.${c}`, cmp.cases[c][k], byCase[c]);
}

// by zip and by lot band: [parcels, viableNow, viableProp, lost, unitsLost, gsfLost] per case
const cols = (r) => [r.viableCur, r.viableProp, r.lost, r.unitsLost, r.gsfLost];
for (const c of CASES) {
  const ci = CASES.indexOf(c);
  const bz = breakdown(P, cmp, (i) => P.zip[i], c);
  for (const [z, row] of Object.entries(X.zip)) {
    const r = bz.get(z) || { parcels: 0, viableCur: 0, viableProp: 0, lost: 0, unitsLost: 0, gsfLost: 0 };
    eq(`zip ${z} parcels`, r.parcels, row[0]);
    cols(r).forEach((v, j) => eq(`zip ${z} ${c} col${j}`, v, row[1 + ci * 5 + j]));
  }
  const bl = breakdown(P, cmp, (i) => lotBand(P.area[i]), c);
  for (const [band, row] of Object.entries(X.lot)) {
    const r = bl.get(band);
    eq(`lot ${band} parcels`, r.parcels, row[0]);
    cols(r).forEach((v, j) => eq(`lot ${band} ${c} col${j}`, v, row[1 + ci * 5 + j]));
  }
}

// Sensitivity sweeps (each sweeps the current-zoning scenario)
for (const [name, key] of [["frSweep", "depthTotal"], ["sideSweep", "sideTotal"], ["covSweep", "cov"]]) {
  const rows = X.sens[name];
  const res = sweep(P, p, key, rows.map((r) => r.x), "current");
  rows.forEach((r, i) => {
    const a = res[i].agg;
    CASES.forEach((c, j) => {
      eq(`${name} x=${r.x} viable ${c}`, a[c].viable, r.viable[j]);
      eq(`${name} x=${r.x} units ${c}`, a[c].units, r.units[j]);
    });
    eq(`${name} x=${r.x} gsfC`, a.C.gsf, r.gsfC);
    eq(`${name} x=${r.x} sixC`, a.C.six, r.sixC);
    eq(`${name} x=${r.x} unbuildable`, a.unbuildable, r.unbuildable);
  });
}

// One change at a time vs current
const one = X.sens.oneAtATime;
const variants = {
  "Depth only: front+rear 15 -> 25 ft": (s) => { s.frSum = 25; },
  "Sides only: 10 -> 15 ft": (s) => { s.sideSum = 15; },
  "Coverage only: 85% -> 80%": (s) => { s.cov = 0.8; },
  "All proposed changes together (CDD)": (s) => Object.assign(s, D.scenarios.proposed),
  "Alternative: 7.5 ft on all four sides, coverage 85%": (s) => Object.assign(s, { frontMin: 7.5, rearMin: 7.5, frSum: 15, sideMin: 7.5, sideSum: 15, cov: 0.85 }),
  "Alternative: 7.5 ft on all four sides, coverage 80%": (s) => Object.assign(s, { frontMin: 7.5, rearMin: 7.5, frSum: 15, sideMin: 7.5, sideSum: 15, cov: 0.8 }),
};
for (const [label, fn] of Object.entries(variants)) {
  const b = clone(D.scenarios.current); fn(b);
  const r = compare(P, p, D.scenarios.current, b);
  CASES.forEach((c, j) => {
    const s = r.cases[c];
    eq(`${label} lost ${c}`, s.lost, one[label][j * 3]);
    eq(`${label} units ${c}`, s.unitsCur - s.unitsProp, one[label][j * 3 + 1]);
    eq(`${label} gsf ${c}`, s.gsfCur - s.gsfProp, one[label][j * 3 + 2]);
  });
}

console.log(`${checks - fails}/${checks} checks match the workbook`);
process.exit(fails ? 1 : 0);
