// Residence C-1 development viability engine.
// A line-for-line port of the "Parcels" sheet of C-1_Development_Viability_Model_v8.xlsx.
// Pure functions, no DOM: runs in the browser and in Node (tests/verify.mjs).

export const CASES = ["A", "B", "C"];

// Excel INT() with a tolerance so 11.9999999999 (float noise) floors like Excel's 15-digit math.
const INT = (x) => Math.floor(x + 1e-9);

/** Turn the columnar parcels.json into typed arrays once. */
export function prepareParcels(raw) {
  const n = raw.n;
  const P = {
    n,
    id: raw.id, addr: raw.addr, zip: raw.zip, classes: raw.classes, flags: raw.flags,
    cls: Int16Array.from(raw.cls), flag: Int8Array.from(raw.flag),
    area: Float64Array.from(raw.area), w: Float64Array.from(raw.w), d: Float64Array.from(raw.d),
    rect: Float64Array.from(raw.rect), av: Float64Array.from(raw.av),
    units0: Float64Array.from(raw.units0), liv: Float64Array.from(raw.liv), yr: Int16Array.from(raw.yr),
    lat: Float64Array.from(raw.lat), lon: Float64Array.from(raw.lon),
  };
  return P;
}

export function clone(o) { return JSON.parse(JSON.stringify(o)); }

/** Setback/envelope floorplate for a lot of width w, depth d, area a under scenario s. */
export function floorplate(w, d, a, s) {
  const bw = w - Math.max(s.sideSum, 2 * s.sideMin);
  const bd = d - Math.max(s.frSum, s.frontMin + s.rearMin);
  if (bw < s.minDim || bd < s.minDim) return 0;
  return Math.min(bw * bd, s.cov * a);
}

export function buildableDims(w, d, s) {
  return {
    bw: w - Math.max(s.sideSum, 2 * s.sideMin),
    bd: d - Math.max(s.frSum, s.frontMin + s.rearMin),
    sideTotal: Math.max(s.sideSum, 2 * s.sideMin),
    depthTotal: Math.max(s.frSum, s.frontMin + s.rearMin),
  };
}

/**
 * Full pro forma for one lot under one scenario. Mirrors columns V..CM.
 * lot = {w, d, area, land, pa, pb}; returns both height options and the pick for each case.
 * opts.force6 = true lets the archetype explorer evaluate 6 stories below the lot minimum.
 */
export function proForma(lot, s, g, opts = {}) {
  const fp = floorplate(lot.w, lot.d, lot.area, s);
  const hs = g.hard + g.soft;
  const eff = (large) => (large ? g.effLarge : g.effSmall);

  // ---- base (4-story) option, no inclusionary
  const g4 = fp * (g.storiesLo + g.bsmt);
  const large4 = (fp * (g.storiesLo + g.bsmt * g.bsmtInTest) >= g.smallGsf ||
    INT(fp * (g.storiesLo + g.bsmt) * g.effSmall / g.unitNsf) >= g.smallUnits) ? 1 : 0;
  const e4 = eff(large4);
  const units4 = INT(g4 * e4 / g.unitNsf);
  const cost4 = lot.land + g4 * hs;
  const mkt4 = fp * e4 * (g.storiesLo * lot.pa + g.bsmt * lot.pb);
  const rev4 = mkt4 * (1 - g.saleCost);
  const poc4 = fp > 0 ? (rev4 - cost4) / cost4 : -1;

  // ---- taller (6-story) option, with inclusionary
  const ok6 = (opts.force6 || lot.area >= g.lotThresh) && fp > 0;
  const g6 = ok6 ? fp * (g.storiesHi + g.bsmt) : 0;
  const large6 = (fp * (g.storiesHi + g.bsmt * g.bsmtInTest) >= g.smallGsf ||
    INT(fp * (g.storiesHi + g.bsmt) * g.effSmall / g.unitNsf) >= g.smallUnits) ? 1 : 0;
  const e6 = eff(large6);
  const units6 = INT(g6 * e6 / g.unitNsf);
  const cost6 = lot.land + g6 * hs;
  const mkt6 = ok6 ? fp * e6 * (g.storiesHi * lot.pa + g.bsmt * lot.pb) : 0;

  const iz = { A: g.izA, B: g.izB, C: g.izC };
  const cases = {};
  for (const k of CASES) {
    const rev6 = mkt6 * (1 - iz[k] * g.izDisc) * (1 - g.saleCost);
    const poc6 = g6 > 0 ? (rev6 - cost6) / cost6 : -1;
    const tall = poc6 > poc4;
    const poc = Math.max(poc4, poc6);
    cases[k] = {
      rev6, poc6, tall,
      stories: tall ? g.storiesHi : g.storiesLo,
      units: tall ? units6 : units4,
      gsf: tall ? g6 : g4,
      nsf: (tall ? g6 : g4) * (tall ? e6 : e4),
      poc,
      viable: fp > 0 && poc >= g.hurdle ? 1 : 0,
      izShare: tall ? iz[k] : 0,
      profit: tall ? rev6 - cost6 : rev4 - cost4,
      cost: tall ? cost6 : cost4,
      rev: tall ? rev6 : rev4,
    };
  }
  return {
    fp, ok6,
    lo: { gsf: g4, large: large4, eff: e4, units: units4, cost: cost4, mkt: mkt4, rev: rev4, poc: poc4 },
    hi: { gsf: g6, large: large6, eff: e6, units: units6, cost: cost6, mkt: mkt6 },
    cases,
  };
}

function lotOf(P, i, p) {
  const z = p.zips[P.zip[i]];
  return {
    w: P.w[i], d: P.d[i], area: P.area[i],
    land: P.av[i] * (1 + p.globals.landPrem),
    pa: z ? z.above : 0, pb: z ? z.below : 0,
  };
}

export function includedMask(P, p) {
  const m = new Uint8Array(P.n);
  const incByCls = P.classes.map((c) => (p.include[c] ? 1 : 0));
  for (let i = 0; i < P.n; i++) m[i] = incByCls[P.cls[i]];
  return m;
}

/**
 * Evaluate every parcel under one scenario. Returns per-parcel arrays per case.
 */
export function evalScenario(P, p, s) {
  const n = P.n;
  const fp = new Float64Array(n);
  const out = {};
  for (const k of CASES) {
    out[k] = {
      viable: new Uint8Array(n), units: new Int32Array(n), gsf: new Float64Array(n),
      nsf: new Float64Array(n), stories: new Int8Array(n), poc: new Float64Array(n),
    };
  }
  for (let i = 0; i < n; i++) {
    const r = proForma(lotOf(P, i, p), s, p.globals);
    fp[i] = r.fp;
    for (const k of CASES) {
      const c = r.cases[k], o = out[k];
      o.viable[i] = c.viable; o.units[i] = c.units; o.gsf[i] = c.gsf; o.nsf[i] = c.nsf;
      o.stories[i] = c.stories; o.poc[i] = c.poc;
    }
  }
  return { fp, cases: out };
}

export const STATUS = { EXCLUDED: 0, BOTH: 1, LOST: 2, GAINED: 3, NEITHER: 4 };
export const STATUS_LABEL = ["Excluded", "Viable both", "Lost viability", "Gained viability", "Not viable either"];

const LOT_BANDS = [
  ["Under 2,500 sf", 0, 2500], ["2,500 - 4,000 sf", 2500, 4000], ["4,000 - 5,000 sf", 4000, 5000],
  ["5,000 - 6,000 sf", 5000, 6000], ["6,000 - 8,000 sf", 6000, 8000], ["8,000 - 12,000 sf", 8000, 12000],
  ["12,000 sf and up", 12000, 1e9],
];
export { LOT_BANDS };

/** Compare scenario "a" (baseline) to scenario "b" (changed). Mirrors the Summary sheet. */
export function compare(P, p, a = p.scenarios.current, b = p.scenarios.proposed, filter = null) {
  const inc = includedMask(P, p);
  if (filter) for (let i = 0; i < P.n; i++) if (inc[i] && !filter(i)) inc[i] = 0;
  const A = evalScenario(P, p, a), B = evalScenario(P, p, b);
  const hi = p.globals.storiesHi;
  const res = { cases: {}, cur: A, prop: B, inc, status: {} };
  for (const k of CASES) {
    const ca = A.cases[k], cb = B.cases[k];
    const st = new Uint8Array(P.n);
    const s = {
      included: 0, viableCur: 0, viableProp: 0, lost: 0, gained: 0,
      unitsLost: 0, unitsLostPropEnvelope: 0, unitsGained: 0, unitsCur: 0, unitsProp: 0,
      gsfCur: 0, gsfProp: 0, gsfLost: 0, nsfCur: 0, nsfProp: 0, capCur: 0, capProp: 0,
      unitsCapCur: 0, unitsCapProp: 0,
      sixCur: 0, sixProp: 0, excluded: 0, unbuildableCur: 0, unbuildableProp: 0,
    };
    for (let i = 0; i < P.n; i++) {
      if (!inc[i]) { st[i] = STATUS.EXCLUDED; s.excluded++; continue; }
      s.included++;
      const vA = ca.viable[i], vB = cb.viable[i];
      if (A.fp[i] <= 0) s.unbuildableCur++;
      if (B.fp[i] <= 0) s.unbuildableProp++;
      s.capCur += ca.gsf[i]; s.capProp += cb.gsf[i];
      s.unitsCapCur += ca.units[i]; s.unitsCapProp += cb.units[i];
      if (vA) {
        s.viableCur++; s.unitsCur += ca.units[i]; s.gsfCur += ca.gsf[i]; s.nsfCur += ca.nsf[i];
        if (ca.stories[i] === hi) s.sixCur++;
      }
      if (vB) {
        s.viableProp++; s.unitsProp += cb.units[i]; s.gsfProp += cb.gsf[i]; s.nsfProp += cb.nsf[i];
        if (cb.stories[i] === hi) s.sixProp++;
      }
      if (vA && vB) st[i] = STATUS.BOTH;
      else if (vA) {
        st[i] = STATUS.LOST; s.lost++;
        s.unitsLost += ca.units[i]; s.unitsLostPropEnvelope += cb.units[i]; s.gsfLost += ca.gsf[i];
      } else if (vB) {
        st[i] = STATUS.GAINED; s.gained++; s.unitsGained += cb.units[i];
      } else st[i] = STATUS.NEITHER;
    }
    s.excluded = P.n - s.included;
    res.cases[k] = s;
    res.status[k] = st;
  }
  return res;
}

/** Break a compare() result down by a grouping function i -> key. */
export function breakdown(P, cmp, keyFn, k) {
  const ca = cmp.cur.cases[k], cb = cmp.prop.cases[k], st = cmp.status[k];
  const g = new Map();
  for (let i = 0; i < P.n; i++) {
    if (!cmp.inc[i]) continue;
    const key = keyFn(i);
    if (key == null) continue;
    let r = g.get(key);
    if (!r) g.set(key, (r = { parcels: 0, viableCur: 0, viableProp: 0, lost: 0, gained: 0, unitsLost: 0, gsfLost: 0, unitsCur: 0, unitsProp: 0 }));
    r.parcels++;
    if (ca.viable[i]) { r.viableCur++; r.unitsCur += ca.units[i]; }
    if (cb.viable[i]) { r.viableProp++; r.unitsProp += cb.units[i]; }
    if (st[i] === STATUS.LOST) { r.lost++; r.unitsLost += ca.units[i]; r.gsfLost += ca.gsf[i]; }
    if (st[i] === STATUS.GAINED) r.gained++;
  }
  return g;
}

export function lotBand(area) {
  for (const [label, lo, hi] of LOT_BANDS) if (area >= lo && area < hi) return label;
  return null;
}

/** Aggregate a single scenario (for sweeps). */
export function aggregate(P, p, s, inc) {
  const E = evalScenario(P, p, s);
  const hi = p.globals.storiesHi;
  const out = { unbuildable: 0 };
  for (const k of CASES) out[k] = { viable: 0, units: 0, gsf: 0, nsf: 0, six: 0, capGsf: 0, capUnits: 0 };
  for (let i = 0; i < P.n; i++) {
    if (!inc[i]) continue;
    if (E.fp[i] <= 0) out.unbuildable++;
    for (const k of CASES) {
      const c = E.cases[k], o = out[k];
      o.capGsf += c.gsf[i]; o.capUnits += c.units[i];
      if (c.viable[i]) {
        o.viable++; o.units += c.units[i]; o.gsf += c.gsf[i]; o.nsf += c.nsf[i];
        if (c.stories[i] === hi) o.six++;
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ sweepable variables
// Each variable knows how to write a value into a params object.
// scope "scenario" applies to the scenario being swept; "global" to shared assumptions.
export const VARIABLES = {
  sideTotal: { label: "Side setbacks, total (both sides)", unit: "ft", scope: "scenario",
    set: (p, s, v) => { s.sideSum = v; s.sideMin = Math.min(s.sideMin, v / 2); }, get: (p, s) => Math.max(s.sideSum, 2 * s.sideMin) },
  sideEach: { label: "Side setback, each side", unit: "ft", scope: "scenario",
    set: (p, s, v) => { s.sideMin = v; s.sideSum = 2 * v; }, get: (p, s) => Math.max(s.sideSum, 2 * s.sideMin) / 2 },
  depthTotal: { label: "Front + rear setbacks, total", unit: "ft", scope: "scenario",
    set: (p, s, v) => { s.frSum = v; const m = s.frontMin + s.rearMin; if (m > v) { s.frontMin *= v / m; s.rearMin *= v / m; } },
    get: (p, s) => Math.max(s.frSum, s.frontMin + s.rearMin) },
  front: { label: "Front setback", unit: "ft", scope: "scenario",
    set: (p, s, v) => { s.frontMin = v; s.frSum = 0; }, get: (p, s) => s.frontMin },
  rear: { label: "Rear setback", unit: "ft", scope: "scenario",
    set: (p, s, v) => { s.rearMin = v; s.frSum = 0; }, get: (p, s) => s.rearMin },
  allAround: { label: "Uniform setback on all four sides", unit: "ft", scope: "scenario",
    set: (p, s, v) => { s.frontMin = v; s.rearMin = v; s.frSum = 2 * v; s.sideMin = v; s.sideSum = 2 * v; },
    get: (p, s) => s.sideMin },
  cov: { label: "Max building coverage", unit: "pct", scope: "scenario", set: (p, s, v) => { s.cov = v; }, get: (p, s) => s.cov },
  minDim: { label: "Minimum buildable dimension", unit: "ft", scope: "scenario", set: (p, s, v) => { s.minDim = v; }, get: (p, s) => s.minDim },
  izA: { label: "Inclusionary share, Case A", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.izA = v; }, get: (p) => p.globals.izA },
  izB: { label: "Inclusionary share, Case B", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.izB = v; }, get: (p) => p.globals.izB },
  izAll: { label: "Inclusionary share (all cases)", unit: "pct", scope: "global",
    set: (p, s, v) => { p.globals.izA = v; p.globals.izB = v; p.globals.izC = v; }, get: (p) => p.globals.izA },
  izDisc: { label: "Inclusionary discount vs market", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.izDisc = v; }, get: (p) => p.globals.izDisc },
  lotThresh: { label: "Minimum lot area for 6 stories", unit: "sf", scope: "global", set: (p, s, v) => { p.globals.lotThresh = v; }, get: (p) => p.globals.lotThresh },
  storiesHi: { label: "Stories, taller option", unit: "n", scope: "global", set: (p, s, v) => { p.globals.storiesHi = v; }, get: (p) => p.globals.storiesHi },
  storiesLo: { label: "Stories, base option", unit: "n", scope: "global", set: (p, s, v) => { p.globals.storiesLo = v; }, get: (p) => p.globals.storiesLo },
  hard: { label: "Hard cost", unit: "usd", scope: "global", set: (p, s, v) => { p.globals.hard = v; }, get: (p) => p.globals.hard },
  soft: { label: "Soft cost", unit: "usd", scope: "global", set: (p, s, v) => { p.globals.soft = v; }, get: (p) => p.globals.soft },
  price: { label: "Sale prices (all zips, % of input)", unit: "pctx", scope: "global",
    set: (p, s, v, base) => { for (const z in p.zips) { p.zips[z].above = base.zips[z].above * v; p.zips[z].below = base.zips[z].below * v; } },
    get: () => 1 },
  hurdle: { label: "Profit-on-cost hurdle", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.hurdle = v; }, get: (p) => p.globals.hurdle },
  unitNsf: { label: "Average unit size", unit: "sf", scope: "global", set: (p, s, v) => { p.globals.unitNsf = v; }, get: (p) => p.globals.unitNsf },
  saleCost: { label: "Sales cost", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.saleCost = v; }, get: (p) => p.globals.saleCost },
  landPrem: { label: "Land premium over assessed value", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.landPrem = v; }, get: (p) => p.globals.landPrem },
  effLarge: { label: "Efficiency, large building", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.effLarge = v; }, get: (p) => p.globals.effLarge },
};

/**
 * Sweep one variable over values, evaluating scenario `which` ("current" | "proposed").
 * Returns [{x, agg}] where agg is aggregate() output.
 */
export function sweep(P, p, varKey, values, which = "proposed", filter = null) {
  const V = VARIABLES[varKey];
  const inc = includedMask(P, p);
  if (filter) for (let i = 0; i < P.n; i++) if (inc[i] && !filter(i)) inc[i] = 0;
  return values.map((x) => {
    const q = clone(p);
    const s = q.scenarios[which];
    V.set(q, s, x, p);
    return { x, agg: aggregate(P, q, s, inc) };
  });
}

/** Linear fit + step analysis, used to answer "is it linear?" */
export function linearity(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  const slope = sxx ? sxy / sxx : 0;
  const r2 = sxx && syy ? (sxy * sxy) / (sxx * syy) : 1;
  const steps = [];
  for (let i = 1; i < n; i++) steps.push({ from: xs[i - 1], to: xs[i], dy: ys[i] - ys[i - 1] });
  const abs = steps.map((s) => Math.abs(s.dy)).sort((a, b) => a - b);
  const median = abs.length ? abs[Math.floor(abs.length / 2)] : 0;
  const cliffs = steps.filter((s) => median > 0 ? Math.abs(s.dy) >= 1.75 * median : Math.abs(s.dy) > 0);
  // curvature: compare first-half vs second-half average step
  const h = Math.floor(steps.length / 2);
  const avg = (arr) => arr.reduce((a, s) => a + s.dy, 0) / Math.max(1, arr.length);
  return { slope, r2, steps, median, cliffs, firstHalf: avg(steps.slice(0, h)), secondHalf: avg(steps.slice(h)) };
}

/** Find x in [lo,hi] where f(x) crosses target, assuming monotone f. */
export function goalSeek(f, lo, hi, target, iters = 30) {
  let flo = f(lo), fhi = f(hi);
  if ((flo - target) * (fhi - target) > 0) return { found: false, flo, fhi };
  for (let it = 0; it < iters; it++) {
    const mid = (lo + hi) / 2, fm = f(mid);
    if ((flo - target) * (fm - target) <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return { found: true, x: (lo + hi) / 2, flo, fhi };
}

// ------------------------------------------------------------------ archetypes

/** Most common lot shapes among included parcels, binned to `step` ft. */
export function findArchetypes(P, p, { step = 5, top = 12 } = {}) {
  const inc = includedMask(P, p);
  const m = new Map();
  for (let i = 0; i < P.n; i++) {
    if (!inc[i]) continue;
    const w = Math.round(P.w[i] / step) * step, d = Math.round(P.d[i] / step) * step;
    const key = `${w}x${d}`;
    let r = m.get(key);
    if (!r) m.set(key, (r = { w, d, idx: [] }));
    r.idx.push(i);
  }
  const list = [...m.values()].sort((a, b) => b.idx.length - a.idx.length).slice(0, top);
  return list.map((r) => summarizeGroup(P, r.idx, { w: r.w, d: r.d, label: `${r.w} × ${r.d} ft`, kind: "shape" }));
}

/** Archetypes by lot area band (e.g. 4,000 sf vs 5,000 sf lots). */
export function areaArchetypes(P, p, centers = [2500, 3000, 3500, 4000, 4500, 5000, 6000, 7500, 10000], tol = 250) {
  const inc = includedMask(P, p);
  return centers.map((c) => {
    const idx = [];
    for (let i = 0; i < P.n; i++) if (inc[i] && Math.abs(P.area[i] - c) <= tol) idx.push(i);
    if (!idx.length) return null;
    const ws = idx.map((i) => P.w[i]).sort((a, b) => a - b);
    const med = ws[Math.floor(ws.length / 2)];
    const w = Math.round(med), d = Math.round(c / w);
    return summarizeGroup(P, idx, { w, d, label: `${c.toLocaleString()} sf lot (≈${w} × ${d})`, kind: "area", area: c });
  }).filter(Boolean);
}

function median(arr) { if (!arr.length) return 0; const a = [...arr].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; }

function summarizeGroup(P, idx, base) {
  const zc = {};
  for (const i of idx) zc[P.zip[i]] = (zc[P.zip[i]] || 0) + 1;
  const zip = Object.entries(zc).sort((a, b) => b[1] - a[1])[0][0];
  const cc = {};
  for (const i of idx) { const c = P.classes[P.cls[i]]; cc[c] = (cc[c] || 0) + 1; }
  const area = base.area || base.w * base.d;
  const landPsf = median(idx.map((i) => P.av[i] / Math.max(1, P.area[i])));
  return {
    ...base, area, count: idx.length, zip, zips: zc,
    topClass: Object.entries(cc).sort((a, b) => b[1] - a[1])[0][0],
    landPsf, land: landPsf * area,
    medianAv: median(idx.map((i) => P.av[i])),
    medianUnits0: median(idx.map((i) => P.units0[i])),
    idx,
  };
}

// ------------------------------------------------------------------ unit mix

export const DEFAULT_UNIT_TYPES = [
  { key: "studio", label: "Studio", nsf: 450 },
  { key: "br1", label: "1 BR", nsf: 650 },
  { key: "br2", label: "2 BR", nsf: 950 },
  { key: "br3", label: "3 BR", nsf: 1250 },
];

/**
 * Split `net` sf into `n` units using the two unit types that bracket the average size.
 * Returns counts per type (sums to n) and the leftover/shortfall sf.
 */
export function unitMix(net, n, types = DEFAULT_UNIT_TYPES) {
  const counts = Object.fromEntries(types.map((t) => [t.key, 0]));
  if (n <= 0 || net <= 0) return { counts, avg: 0, fits: false, n: 0 };
  const avg = net / n;
  const t = [...types].sort((a, b) => a.nsf - b.nsf);
  if (avg <= t[0].nsf) { counts[t[0].key] = n; return { counts, avg, fits: avg >= t[0].nsf * 0.98, n }; }
  if (avg >= t[t.length - 1].nsf) { counts[t[t.length - 1].key] = n; return { counts, avg, fits: true, n }; }
  let j = 0;
  while (j < t.length - 1 && !(avg >= t[j].nsf && avg <= t[j + 1].nsf)) j++;
  const lo = t[j], hi = t[j + 1];
  // k large units, n-k small: k*hi + (n-k)*lo <= net
  const k = Math.max(0, Math.min(n, Math.floor((net - n * lo.nsf) / (hi.nsf - lo.nsf))));
  counts[hi.key] = k; counts[lo.key] = n - k;
  return { counts, avg, fits: true, n };
}

/** Most units that fit if every unit is at least the smallest type. */
export function maxUnits(net, types = DEFAULT_UNIT_TYPES) {
  const s = Math.min(...types.map((t) => t.nsf));
  return Math.floor(net / s);
}
