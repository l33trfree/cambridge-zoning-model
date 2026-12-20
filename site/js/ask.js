// "Ask the model": turns a plain-English sensitivity question into model runs and a written answer.
// Everything runs locally against the engine; no AI service is called.
import { costParams, reqPoc, testLabel, rentPsfEcon, opexWords,
  VARIABLES, CASES, TENURES, quantile, TENURE_LABEL, evalScenario, STATUS, clone, sweep, compare, linearity, goalSeek, includedMask, aggregate, proForma, areaArchetypes,
} from "./engine.js";
import { fmt, fmtUnit, esc } from "./charts.js";

export const COLORS = { A: "#257de0", B: "#f47230", C: "#00b894", cur: "#257de0", prop: "#f47230" };

const RANGES = {
  sideTotal: [10, 25, 1], sideEach: [3, 12, 0.5], depthTotal: [15, 35, 1], front: [0, 20, 1], rear: [0, 20, 1],
  allAround: [3, 12, 0.5], cov: [0.5, 0.9, 0.01], minDim: [8, 25, 1], izA: [0, 0.3, 0.01], izB: [0, 0.3, 0.01],
  izAll: [0, 0.3, 0.01], izDisc: [0.3, 1, 0.05], lotThresh: [2500, 10000, 250], storiesHi: [5, 8, 1], storiesLo: [3, 5, 1],
  minProfit: [250000, 2500000, 250000], minProfitPct: [0, 0.15, 0.01], hard: [275, 475, 10], soft: [100, 200, 5], price: [0.8, 1.2, 0.02], hurdle: [0.05, 0.25, 0.01], unitNsf: [600, 1500, 50],
  landPrem: [-0.3, 0.3, 0.02], effLarge: [0.7, 0.9, 0.01], saleCost: [0, 0.08, 0.005], sideMinOnly: [3, 12, 0.5],
  rent: [0.8, 1.5, 0.02], capRate: [0.035, 0.07, 0.0025], opexUnit: [6000, 20000, 500], opexPct: [0.08, 0.3, 0.01], eff5: [0.7, 0.9, 0.01], eff4: [0.75, 0.95, 0.01], vacancy: [0.02, 0.1, 0.005],
  rentUnitNsf: [500, 1300, 25], izRentDisc: [0.2, 0.7, 0.05], rentHurdle: [0.05, 0.25, 0.01],
  devSoft: [40, 150, 5], prime: [0.04, 0.1, 0.0025], equityRate: [0.08, 0.25, 0.01], ltc: [0.4, 0.85, 0.05],
  landLtv: [0, 0.9, 0.05], bmLarge: [12, 36, 1], bmSmall: [9, 24, 1], permitMonths: [0, 18, 1],
};

const VAR_RULES = [
  [/cap ?rate/, "capRate"], [/opex|operating (cost|expense)/, "opexPct"], [/vacanc/, "vacancy"],
  [/rental unit size|apartment size/, "rentUnitNsf"], [/(inclusionary|affordable) rent/, "izRentDisc"],
  [/prime|interest|debt (cost|rate)|loan rate/, "prime"], [/(cost of )?equity|investor return/, "equityRate"],
  [/land (debt|loan|leverage|financ)/, "landLtv"], [/leverage|loan.to.cost|ltc/, "ltc"],
  [/permit(ting)? (period|time|months)|entitlement/, "permitMonths"],
  [/small(er)? project.*(month|construction)|construction.*small/, "bmSmall"],
  [/construction (period|time|months|schedule)|build time|months/, "bmLarge"], [/\brents?\b|rental income/, "rent"],
  [/all (four )?(sides|around)|uniform|every side/, "allAround"],
  [/front ?(\+|and|plus|&) ?rear|depth setback|front-rear|front\/rear/, "depthTotal"],
  [/side/, (t) => (/each|per side|one side/.test(t) ? "sideEach" : "sideTotal")],
  [/front/, "front"], [/rear|back yard|backyard/, "rear"],
  [/coverage|open space|permeable/, "cov"],
  [/minimum (buildable )?dimension|min dim/, "minDim"],
  [/discount/, "izDisc"],
  [/inclusionary|\biz\b|affordab/, "izAll"],
  [/minimum lot|lot minimum|lot threshold|lot size for|lot area for/, "lotThresh"],
  [/hard cost|construction cost|build cost|building cost/, "hard"],
  [/soft cost|development cost/, (t) => (/flat|workbook/.test(t) ? "soft" : "devSoft")],
  [/sales cost|brokerage/, "saleCost"],
  [/price|sale|market|revenue|\$\/sf/, "price"],
  [/minimum profit|min profit|developer (profit|fee|margin)|\$1m|million/, (t) => (/%|percent|share/.test(t) ? "minProfitPct" : "minProfit")],
  [/hurdle|margin|profit/, (t) => (/%|percent|share/.test(t) ? "minProfitPct" : "minProfit")],
  [/unit size|average unit|unit sf|smaller units|bigger units/, "unitNsf"],
  [/land|assessed|acquisition/, "landPrem"],
  [/efficien/, (t) => (/4.stor|four.stor|base|lower/.test(t) ? "eff4" : "eff5")],
  [/taller|6.stor|six.stor|stories|height/, "storiesHi"],
  [/cost/, "hard"],
];

function detectVar(t) {
  for (const [re, v] of VAR_RULES) if (re.test(t)) return typeof v === "function" ? v(t) : v;
  return null;
}

function detectCase(t, fallback) {
  const m = t.match(/case ?([abc])\b/);
  return m ? m[1].toUpperCase() : fallback;
}

/** Pull numbers out of the question, converting % and k where they appear. */
function numbers(t, unit) {
  const out = [];
  const re = /([+-]|±)?\$?(\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|k\b|ft|feet|'|sf)?/g;
  let m;
  while ((m = re.exec(t))) {
    let v = parseFloat(m[2].replace(/,/g, ""));
    const suf = m[3];
    if (suf === "k") v *= 1000;
    if (suf === "%") {
      if (unit === "pctx") v = 1 + (m[1] === "-" ? -v : v) / 100;
      else v /= 100;
    } else if ((unit === "pct") && v > 1 && v <= 100 && !suf) v /= 100;
    if (m[1] === "±") out.push(unit === "pctx" ? 2 - v : -v);
    out.push(v);
  }
  return out;
}

function rangeFor(varKey, nums) {
  const [lo, hi, st] = RANGES[varKey] || [0, 1, 0.1];
  if (nums.length >= 2) {
    let [a, b] = nums.slice(-2);
    if (a > b) [a, b] = [b, a];
    let step = st;
    while ((b - a) / step > 40) step *= 2;
    if ((b - a) / step < 4) step = (b - a) / 10;
    return { a, b, step };
  }
  return { a: lo, b: hi, step: st };
}

function seq(a, b, step) {
  const out = [];
  for (let v = a; v <= b + step * 1e-6; v += step) out.push(Math.round(v * 10000) / 10000);
  return out;
}

const METRICS = {
  viable: { label: "Viable parcels", get: (a, k) => a[k].viable, f: fmt.int },
  units: { label: "Units on viable parcels", get: (a, k) => a[k].units, f: fmt.int },
  gsf: { label: "Developable gross sf (viable parcels)", get: (a, k) => a[k].gsf, f: fmt.sf },
  six: { label: "Viable parcels building 6 stories", get: (a, k) => a[k].six, f: fmt.int },
};

function detectMetric(t) {
  if (/\bunits?\b|homes|housing/.test(t.replace(/unit size|average unit/g, ""))) return "units";
  if (/square f|gross|floor area|developable sf/.test(t)) return "gsf";
  if (/6.stor|six.stor|taller/.test(t) && !/lot/.test(t)) return "six";
  return "viable";
}

const xf = (unit) => (v) => fmtUnit(v, unit);

// ---------------------------------------------------------------- intents

function decompose(ctx, k) {
  const { P } = ctx;
  const p = { ...ctx.p, globals: { ...ctx.p.globals, baseCase: null } }; // rule effects within one case
  const cur = p.scenarios.current, prop = p.scenarios.proposed;
  const dTot = (s) => Math.max(s.frSum, s.frontMin + s.rearMin), sTot = (s) => Math.max(s.sideSum, 2 * s.sideMin);
  const pieces = [];
  if (dTot(cur) !== dTot(prop) || cur.frontMin !== prop.frontMin || cur.rearMin !== prop.rearMin)
    pieces.push({ label: `Front + rear ${dTot(cur)} → ${dTot(prop)} ft`, f: (s) => { s.frontMin = prop.frontMin; s.rearMin = prop.rearMin; s.frSum = prop.frSum; } });
  if (sTot(cur) !== sTot(prop) || cur.sideMin !== prop.sideMin)
    pieces.push({ label: `Sides ${sTot(cur)} → ${sTot(prop)} ft`, f: (s) => { s.sideMin = prop.sideMin; s.sideSum = prop.sideSum; } });
  if (cur.cov !== prop.cov) pieces.push({ label: `Coverage ${fmt.pct(cur.cov)} → ${fmt.pct(prop.cov)}`, f: (s) => { s.cov = prop.cov; } });
  if ((cur.izBsmt ?? 1) !== (prop.izBsmt ?? 1)) pieces.push({ label: "Basement counts toward the 10,000 sf trigger", f: (s) => { s.izBsmt = prop.izBsmt; } });
  if (cur.minDim !== prop.minDim) pieces.push({ label: `Min. dimension ${cur.minDim} → ${prop.minDim} ft`, f: (s) => { s.minDim = prop.minDim; } });
  if (!pieces.length) return { title: "No zoning differences", html: "<p>The current and proposed scenarios have the same envelope inputs, so there is nothing to decompose. Move a proposed-zoning slider first.</p>" };
  const rows = pieces.map((pc) => {
    const b = clone(cur); pc.f(b);
    const r = compare(P, p, cur, b).cases[k];
    return { label: pc.label, lost: r.lost, gained: r.gained, units: r.unitsProp - r.unitsCur, gsf: r.gsfProp - r.gsfCur };
  });
  const all = compare(P, p, cur, prop).cases[k];
  const tot = { lost: all.lost, units: all.unitsProp - all.unitsCur, gsf: all.gsfProp - all.gsfCur };
  const sum = rows.reduce((a, r) => ({ lost: a.lost + r.lost, units: a.units + r.units }), { lost: 0, units: 0 });
  rows.sort((a, b) => a.units - b.units);
  const top = rows[0];
  const mx = Math.max(...rows.map((r) => Math.abs(r.units)), Math.abs(tot.units), 1);
  const overlap = sum.units - tot.units;
  return {
    title: `${top.label} does the most damage`,
    html: `<p>Each change applied on its own to current zoning (Case ${k}). <b>${esc(top.label)}</b> alone removes ${fmt.int(-top.units)} units on viable parcels and ${fmt.int(top.lost)} viable parcels.</p>
      <div class="tor">${rows.map((r) => `<div class="trow"><span>${esc(r.label)}</span><div class="tbar"><i style="width:${(Math.abs(r.units) / mx) * 100}%"></i></div><b>${fmt.signed(r.units)} units</b><em>${fmt.int(r.lost)} parcels lost</em></div>`).join("")}
      <div class="trow tot"><span>All together</span><div class="tbar"><i style="width:${(Math.abs(tot.units) / mx) * 100}%"></i></div><b>${fmt.signed(tot.units)} units</b><em>${fmt.int(tot.lost)} parcels lost</em></div></div>
      <p class="muted">The pieces sum to ${fmt.signed(sum.units)} units but together cost ${fmt.signed(tot.units)}: ${overlap < 0 ? `the changes overlap — ${fmt.int(-overlap)} units are hit by more than one rule` : `they compound — together they cost ${fmt.int(overlap)} more units than the sum`}. The changes are not additive, because a lot already pushed under the hurdle by one rule can only be lost once.</p>`,
  };
}

function runSweep(ctx, varKey, range, which, metric, k) {
  const { P, p } = ctx;
  const V = VARIABLES[varKey];
  const xs = seq(range.a, range.b, range.step);
  const global = V.scope === "global";
  const M = METRICS[metric];
  const series = [];
  let res, resCur;
  if (global) {
    res = sweep(P, p, varKey, xs, "proposed");
    resCur = sweep(P, p, varKey, xs, "current");
    if (varKey === "izAll") {
      series.push({ name: "Current zoning", color: COLORS.cur, pts: resCur.map((r) => [r.x, M.get(r.agg, "A")]) });
      series.push({ name: "Proposed zoning", color: COLORS.prop, pts: res.map((r) => [r.x, M.get(r.agg, "A")]) });
    } else {
      for (const c of CASES) series.push({ name: `Proposed, Case ${c} (IZ ${fmt.pct(p.globals["iz" + c])})`, color: COLORS[c], pts: res.map((r) => [r.x, M.get(r.agg, c)]) });
      series.push({ name: `Current zoning, Case ${k}`, color: "#8a8f98", dash: true, pts: resCur.map((r) => [r.x, M.get(r.agg, k)]) });
    }
  } else {
    res = sweep(P, p, varKey, xs, which);
    for (const c of CASES) series.push({ name: `Case ${c} (IZ ${fmt.pct(p.globals["iz" + c])})`, color: COLORS[c], pts: res.map((r) => [r.x, M.get(r.agg, c)]) });
  }
  const focus = global && varKey === "izAll" ? series[1] : series[CASES.indexOf(k)];
  const ys = focus.pts.map((q) => q[1]);
  const L = linearity(xs, ys);
  const u = V.unit;
  const bullets = [];
  const total = ys[ys.length - 1] - ys[0];
  bullets.push(`Across ${fmtUnit(xs[0], u)} → ${fmtUnit(xs[xs.length - 1], u)}, ${M.label.toLowerCase()} go from <b>${M.f(ys[0])}</b> to <b>${M.f(ys[ys.length - 1])}</b> (${total >= 0 ? "+" : ""}${M.f(total)}), about ${M.f(L.slope * range.step)} per ${fmtUnit(range.step, u)} step.`);
  const flat = ys.every((y) => y === ys[0]);
  if (!global) {
    const bn = bindingNote(varKey, p.scenarios[which], which === "current" ? "current zoning" : "proposed zoning");
    if (bn && bn.th != null && xs[0] < bn.th) bullets.push(`<b>Why it's flat below ${ft(bn.th)}:</b> ${bn.text}`);
  }
  if (flat) {
    const moving = series.filter((se) => se.pts.some((q) => q[1] !== se.pts[0][1])).map((se) => se.name);
    bullets.push(`<b>No effect</b> on Case ${k} over this range${varKey === "lotThresh" || varKey === "storiesHi" ? ` — at ${fmt.pct(p.globals["iz" + k])} inclusionary the 6-story option never beats 4 stories, so its rules don't matter` : ""}.${moving.length ? ` It does move: ${moving.map(esc).join("; ")}.` : ""}`);
  }
  const linWord = L.r2 > 0.98 ? "close to linear" : L.r2 > 0.9 ? "roughly linear, with lumps" : "clearly non-linear";
  if (!flat) bullets.push(`The response is <b>${linWord}</b> (R² ${L.r2.toFixed(3)} for a straight line).`);
  if (L.steps.length >= 4 && Math.abs(L.firstHalf) > 0) {
    const ratio = L.secondHalf / L.firstHalf;
    if (ratio > 1.25) bullets.push(`The effect <b>accelerates</b>: the second half of the range moves ${M.f(Math.abs(L.secondHalf))} per step vs ${M.f(Math.abs(L.firstHalf))} in the first half.`);
    else if (ratio < 0.8 && ratio > 0) bullets.push(`The effect <b>tapers</b>: ${M.f(Math.abs(L.firstHalf))} per step early, ${M.f(Math.abs(L.secondHalf))} per step late — the lots most exposed drop out first.`);
  }
  const cliffs = [...L.cliffs].sort((a, b) => Math.abs(b.dy) - Math.abs(a.dy)).slice(0, 3);
  if (cliffs.length && L.median > 0) bullets.push(`Biggest jumps (thresholds where many lots cross at once): ${cliffs.map((c) => `${fmtUnit(c.from, u)}→${fmtUnit(c.to, u)} (${c.dy > 0 ? "+" : ""}${M.f(c.dy)})`).join(", ")}; a typical step is ${M.f(L.median)}.`);
  if (!global) {
    const unb = res.map((r) => r.agg.unbuildable);
    if (unb[unb.length - 1] !== unb[0]) bullets.push(`Lots made unbuildable outright (buildable width or depth under the minimum) rise from ${fmt.int(unb[0])} to ${fmt.int(unb[unb.length - 1])}; the rest of the loss is lots that still fit a building but no longer clear the ${fmt.pct(p.globals.hurdle)} hurdle.`);
    const six = res.map((r) => r.agg[k].six);
    if (metric !== "six" && six[0] !== six[six.length - 1]) bullets.push(`Viable parcels choosing 6 stories (Case ${k}) go from ${fmt.int(six[0])} to ${fmt.int(six[six.length - 1])}.`);
  } else if (varKey === "izAll") {
    const six = res.map((r) => r.agg.A.six);
    const zero = res.find((r) => r.agg.A.six === 0);
    bullets.push(`Viable parcels choosing 6 stories under proposed zoning: ${fmt.int(six[0])} at ${fmt.pct(xs[0])} inclusionary${zero ? `, none from ${fmt.pct(zero.x)} up — past that the 6-story option never beats 4 stories` : `, ${fmt.int(six[six.length - 1])} at ${fmt.pct(xs[xs.length - 1])}`}.`);
  }
  const scopeNote = global
    ? `Applies to both zoning scenarios${varKey === "izAll" ? "" : `; the written figures are for proposed zoning, Case ${k}`}. All other inputs as set in the panel.`
    : `Sweeps the <b>${which === "current" ? "current" : "proposed"} zoning</b> scenario; its other envelope inputs stay as set in the panel.`;
  return {
    title: `${M.label} vs ${V.label.toLowerCase()}`,
    html: `<ul>${bullets.map((b) => `<li>${b}</li>`).join("")}</ul><p class="muted">${scopeNote}</p>`,
    chart: { series, xFmt: xf(u), yFmt: (v) => (metric === "gsf" ? fmt.sf(v) : fmt.compact(v)), xLabel: V.label, step: false },
    table: { head: [V.label, ...series.map((s) => s.name)], rows: xs.map((x, i) => [fmtUnit(x, u), ...series.map((s) => M.f(s.pts[i][1]))]) },
  };
}

function whatIf(ctx, varKey, value, k) {
  const { P, p } = ctx;
  const V = VARIABLES[varKey];
  const q = clone(p);
  if (V.scope === "global") {
    V.set(q, q.scenarios.proposed, value, p);
    const base = compare(P, p).cases[k], alt = compare(P, q).cases[k];
    return {
      title: `${V.label} at ${fmtUnit(value, V.unit)}`,
      html: `<p>Changing ${esc(V.label.toLowerCase())} from ${fmtUnit(V.get(p, p.scenarios.proposed), V.unit)} to <b>${fmtUnit(value, V.unit)}</b> (Case ${k}):</p>
      <table class="mini"><tr><th></th><th>As set</th><th>What if</th></tr>
      <tr><td>Viable, current zoning</td><td>${fmt.int(base.viableCur)}</td><td>${fmt.int(alt.viableCur)}</td></tr>
      <tr><td>Viable, proposed zoning</td><td>${fmt.int(base.viableProp)}</td><td>${fmt.int(alt.viableProp)}</td></tr>
      <tr><td>Units, proposed zoning</td><td>${fmt.int(base.unitsProp)}</td><td>${fmt.int(alt.unitsProp)}</td></tr>
      <tr><td>Gross sf, proposed zoning</td><td>${fmt.sf(base.gsfProp)}</td><td>${fmt.sf(alt.gsfProp)}</td></tr></table>`,
      apply: { varKey, value, which: "proposed" },
    };
  }
  V.set(q, q.scenarios.proposed, value, p);
  const base = compare(P, p).cases[k], alt = compare(P, p, p.scenarios.current, q.scenarios.proposed).cases[k];
  const bn = bindingNote(varKey, q.scenarios.proposed);
  const why = bn && alt.viableProp === base.viableProp && alt.unitsProp === base.unitsProp ? `<p><b>Why nothing changes:</b> ${bn.text}</p>` : bn ? `<p class="muted">${bn.text}</p>` : "";
  return {
    title: `Proposed zoning with ${V.label.toLowerCase()} = ${fmtUnit(value, V.unit)}`,
    html: `<p>Compared with current zoning (Case ${k}):</p>
      <table class="mini"><tr><th></th><th>Proposal as set</th><th>What if</th></tr>
      <tr><td>Viable parcels</td><td>${fmt.int(base.viableProp)}</td><td>${fmt.int(alt.viableProp)}</td></tr>
      <tr><td>Parcels lost vs current</td><td>${fmt.int(base.lost)}</td><td>${fmt.int(alt.lost)}</td></tr>
      <tr><td>Units on viable parcels</td><td>${fmt.int(base.unitsProp)}</td><td>${fmt.int(alt.unitsProp)}</td></tr>
      <tr><td>Change in units vs current</td><td>${fmt.signed(base.unitsProp - base.unitsCur)}</td><td>${fmt.signed(alt.unitsProp - alt.unitsCur)}</td></tr>
      <tr><td>Developable gross sf</td><td>${fmt.sf(base.gsfProp)}</td><td>${fmt.sf(alt.gsfProp)}</td></tr></table>
      <p class="muted">Current zoning has ${fmt.int(base.viableCur)} viable parcels and ${fmt.int(base.unitsCur)} units.</p>${why}`,
    apply: { varKey, value, which: "proposed" },
  };
}

function seekRestore(ctx, varKey, k, metric) {
  const { P, p } = ctx;
  const V = VARIABLES[varKey];
  const M = METRICS[metric === "six" ? "viable" : metric];
  const inc = includedMask(P, p);
  const target = M.get(aggregate(P, p, p.scenarios.current, inc), k);
  const [lo, hi] = RANGES[varKey];
  const f = (x) => { const q = clone(p); V.set(q, q.scenarios.proposed, x, p); return M.get(aggregate(P, q, q.scenarios.proposed, inc), k); };
  const r = goalSeek(f, lo, hi, target, 18);
  if (!r.found) {
    return { title: "No value in range restores it", html: `<p>Searching ${esc(V.label.toLowerCase())} from ${fmtUnit(lo, V.unit)} to ${fmtUnit(hi, V.unit)}, proposed-zoning ${M.label.toLowerCase()} (Case ${k}) range from ${M.f(r.flo)} to ${M.f(r.fhi)}; the current-zoning level is ${M.f(target)}.</p>` };
  }
  const x = r.x;
  const now = V.get(p, p.scenarios.proposed);
  return {
    title: `${V.label}: ${fmtUnit(x, V.unit)} restores today's level`,
    html: `<p>Under the proposed envelope, ${esc(V.label.toLowerCase())} would need to be about <b>${fmtUnit(x, V.unit)}</b> (now ${fmtUnit(now, V.unit)}) for ${M.label.toLowerCase()} in Case ${k} to get back to the current-zoning level of <b>${M.f(target)}</b>.</p>
      <p class="muted">Solved by bisection over ${fmtUnit(lo, V.unit)}–${fmtUnit(hi, V.unit)}. ${V.scope === "global" ? "Applied to the proposed scenario only, so the target stays fixed." : ""}</p>`,
    apply: V.scope === "global" ? null : { varKey, value: Math.round(x * 100) / 100, which: "proposed" },
  };
}

/** Break-even inclusionary share for one lot: where 6 stories ties 4 stories, and where it clears the hurdle. */
export function breakEvenIZ(lot, s, g, force6 = true) {
  const r = proForma(lot, s, { ...g, izA: 0, izB: 0, izC: 0 }, { force6 });
  if (!(r.hi.gsf > 0)) return { r, tie: null, hurdle: null };
  const sc = 1 - g.saleCost;
  const solve = (targetPoc) => (1 - ((1 + targetPoc) * r.hi.cost) / (r.hi.mkt * sc)) / g.izDisc;
  return { r, tie: solve(Math.max(r.lo.poc, -1)), hurdle: solve(reqPoc(r.hi.cost, g)) };
}

function izBreakEven(ctx, t, k) {
  const { P, p } = ctx;
  const nums = numbers(t, "sf").filter((v) => v >= 1000);
  const areas = nums.length ? nums : [4000, 5000, 6000, 7500, 10000];
  const arch = areaArchetypes(P, p, areas, 250);
  if (!arch.length) return { title: "No lots that size", html: "<p>No included parcels within 250 sf of that lot size.</p>" };
  const rows = [];
  for (const sc of ["current", "proposed"]) {
    for (const a of arch) {
      const z = p.zips[a.zip];
      const lot = { w: a.w, d: a.d, area: a.area, land: a.land * (1 + p.globals.landPrem), pa: z.above, pb: z.below };
      const be = breakEvenIZ(lot, p.scenarios[sc], p.globals);
      rows.push({ sc, a, be });
    }
  }
  const pc = (v) => (v == null ? "–" : v <= 0 ? "never (even at 0%)" : v >= 1 ? "any share" : fmt.pct(v, 1));
  const fmtRow = (r) => `<tr><td>${esc(r.a.label)}<br><span class="muted">${fmt.int(r.a.count)} lots · ${esc(r.a.zip)}</span></td><td>${fmt.pct(r.be.r.lo.poc, 1)}</td><td>${pc(r.be.tie)}</td><td>${pc(r.be.hurdle)}</td></tr>`;
  const prop5 = rows.find((r) => r.sc === "proposed" && Math.abs(r.a.area - 5000) < 1) || rows.find((r) => r.sc === "proposed");
  return {
    title: "Inclusionary share at which 6 stories pays",
    html: `<p>For a median-shaped lot of each size (median land value per sf of lots that size), the inclusionary share at which basement + ${p.globals.storiesHi} stories <i>ties</i> basement + ${p.globals.storiesLo} stories on profit on cost, and the share at which 6 stories still passes the viability test (${testLabel(p.globals).replace(/^P/, "p")}). Inclusionary units sell at ${fmt.pct(1 - p.globals.izDisc)} of market.</p>
      ${prop5 ? `<p>On the ${esc(prop5.a.label)} under proposed zoning, 6 stories beats 4 stories only below <b>${pc(prop5.be.tie)}</b> inclusionary.</p>` : ""}
      ${["current", "proposed"].map((sc) => `<h4>${sc === "current" ? "Current zoning" : "Proposed zoning"}</h4><div class="scroll"><table class="mini"><tr><th>Lot</th><th>4-story POC</th><th>6 ties 4 below</th><th>6 passes test below</th></tr>${rows.filter((r) => r.sc === sc).map(fmtRow).join("")}</table></div>`).join("")}
      <p class="muted">Ignores the ${fmt.int(p.globals.lotThresh)} sf minimum lot for 6 stories so smaller lots can be compared. Today's cases: A ${fmt.pct(p.globals.izA)}, B ${fmt.pct(p.globals.izB)}, C ${fmt.pct(p.globals.izC)}.</p>`,
  };
}

// ---------------------------------------------------------------- why: binding rules and mechanisms

const ft = (v) => `${Math.round(v * 10) / 10} ft`;

/**
 * Which rule actually sets the setback the floorplate formula uses, and the value above which
 * the asked-about input starts to matter. Floorplate uses MAX(sum-to, min + min) on each axis.
 */
export function bindingNote(varKey, s, label = "proposed zoning") {
  const fr = s.frontMin + s.rearMin, sd = 2 * s.sideMin;
  if ((varKey === "front" || varKey === "rear") && s.frSum > fr) {
    const other = varKey === "front" ? s.rearMin : s.frontMin, me = varKey === "front" ? s.frontMin : s.rearMin;
    return { th: s.frSum - other, dir: "above", text: `Under ${label} the depth setback comes from the <b>front + rear sum-to rule (${ft(s.frSum)})</b>, not the ${varKey} minimum. The model uses MAX(sum-to, front + rear) = MAX(${ft(s.frSum)}, ${ft(s.frontMin)} + ${ft(s.rearMin)}) = ${ft(s.frSum)}. So the ${varKey} minimum (${ft(me)}) has <b>no effect until it exceeds ${ft(s.frSum - other)}</b> (${ft(s.frSum)} − ${ft(other)} ${varKey === "front" ? "rear" : "front"}). Between ${ft(me)} and ${ft(s.frSum - other)} the building just shifts within the same ${ft(s.frSum)} of required depth. (Lowering the ${varKey} minimum on this site also lowers the sum-to to front + rear, so going <i>down</i> from ${ft(me)} does add depth.)` };
  }
  if ((varKey === "front" || varKey === "rear") && s.frSum <= fr) {
    return { th: null, text: `Under ${label} the front and rear minimums (${ft(s.frontMin)} + ${ft(s.rearMin)} = ${ft(fr)}) ${s.frSum ? `exceed the ${ft(s.frSum)} sum-to rule, so they bind` : "bind directly (no sum-to rule)"}: each foot of ${varKey} setback takes a foot off the buildable depth.` };
  }
  if (varKey === "depthTotal" && fr > s.frSum) return { th: fr, dir: "above", text: `Under ${label} the front + rear minimums (${ft(fr)}) are larger than the sum-to rule (${ft(s.frSum)}), so lowering the sum-to below ${ft(fr)} has no effect.` };
  if (varKey === "sideMinOnly" && s.sideSum > sd) return { th: s.sideSum / 2, dir: "above", text: `Under ${label} the side setbacks come from the <b>side sum-to rule (${ft(s.sideSum)})</b>: MAX(${ft(s.sideSum)}, 2 × ${ft(s.sideMin)}) = ${ft(s.sideSum)}. Raising the per-side minimum only matters above ${ft(s.sideSum / 2)}; lowering it also lowers the sum-to to 2 × the minimum.` };
  if (varKey === "sideTotal" && sd > s.sideSum) return { th: sd, dir: "above", text: `Under ${label} the two side minimums (2 × ${ft(s.sideMin)}) exceed the sum-to (${ft(s.sideSum)}), so the sum-to has no effect below ${ft(sd)}.` };
  return null;
}

function median(a) { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; }
/** "median (p20 to p80)" for context next to a median. */
function mr(a, f) { return `${f(median(a))} <span class="muted">(p20–p80: ${f(quantile(a, 0.2))} to ${f(quantile(a, 0.8))})</span>`; }

/** Why parcels are lost: unbuildable vs squeezed under the hurdle, and what drives the squeeze. */
function whyLost(ctx, k) {
  const { P, p } = ctx;
  const c = compare(P, p);
  const st = c.status[k], A = c.cur, B = c.prop, g = p.globals;
  let unb = 0, squeezed = 0, unbW = 0;
  const cpq = costParams(g);
  const fpChg = [], pocA = [], pocB = [], landShareA = [], landShareB = [], unitsDrop = [];
  const sP = p.scenarios.proposed;
  for (let i = 0; i < P.n; i++) {
    if (st[i] !== STATUS.LOST) continue;
    if (B.fp[i] <= 0) {
      unb++;
      if (P.w[i] - Math.max(sP.sideSum, 2 * sP.sideMin) < sP.minDim) unbW++;
      continue;
    }
    squeezed++;
    fpChg.push(B.fp[i] / A.fp[i] - 1);
    pocA.push(A.cases[k].poc[i]); pocB.push(B.cases[k].poc[i]);
    const land = P.av[i] * (1 + g.landPrem);
    { const c = cpq.at(A.cases[k].units[i], A.cases[k].gsf[i]); landShareA.push(land * c.kL / (land * c.kL + A.cases[k].gsf[i] * c.kB)); }
    { const c = cpq.at(B.cases[k].units[i], B.cases[k].gsf[i]); landShareB.push(land * c.kL / (land * c.kL + B.cases[k].gsf[i] * c.kB)); }
    unitsDrop.push(A.cases[k].units[i] - B.cases[k].units[i]);
  }
  const s = c.cases[k];
  const mFp = median(fpChg), mA = median(pocA), mB = median(pocB);
  const ten = g.tenure || "condo";
  return {
    title: `Why ${s.lost.toLocaleString("en-US")} parcels lose viability`,
    html: `<p>A parcel is viable when it passes the test: ${testLabel(g, ten === "rental" ? g.rentHurdle : g.hurdle).replace(/^P/, "p")}${g.costMode === "itemized" ? ", after interest, fees and the equity return" : ""}. Profit on cost = revenue ÷ total cost − 1. Smaller setbacks-allowed footprints shrink revenue and building cost together, but <b>land cost (the assessed value) stays fixed</b>, so every lost square foot raises land cost per buildable foot.</p>
    <ul>
      <li><b>${fmt.int(unb)}</b> of the ${fmt.int(s.lost)} lost parcels become <b>unbuildable</b>: after setbacks, the buildable width or depth falls under the ${ft(sP.minDim)} minimum${unbW ? ` (${fmt.int(unbW)} of them on width, from the wider ${ft(Math.max(sP.sideSum, 2 * sP.sideMin))} side setbacks)` : ""}.</li>
      <li><b>${fmt.int(squeezed)}</b> can still fit a building but are <b>squeezed under the hurdle</b>. Footprint change: median ${mr(fpChg, (v) => fmt.pct(v))}. Profit on cost falls from a median ${mr(pocA, (v) => fmt.pct(v, 1))} to ${mr(pocB, (v) => fmt.pct(v, 1))}. Land as a share of total cost rises from ${mr(landShareA, (v) => fmt.pct(v))} to ${mr(landShareB, (v) => fmt.pct(v))}. Units lost per parcel: median ${mr(unitsDrop, fmt.int)}.</li>
      <li>These were marginal lots: under current zoning their median profit on cost was ${fmt.pct(mA, 1)}, only ${fmt.pct(mA - (g.profitTest === "min" ? g.minProfitPct : g.hurdle), 1)} above ${g.profitTest === "min" ? "the % of cost floor" : "the hurdle"}, so a ${fmt.pct(-mFp)} cut in floor area is enough to tip them.</li>
    </ul>
    <p class="muted">Ask "which proposed change does the most damage?" to split this by rule.</p>`,
  };
}

/** Why an input appears to have no (or a stepped) effect. */
function whyVar(ctx, varKey, k, t) {
  const { P, p } = ctx;
  const which = /current zoning|under current/.test(t) ? "current" : "proposed";
  const s = p.scenarios[which];
  const label = which === "current" ? "current zoning" : "proposed zoning";
  const V = VARIABLES[varKey];
  const bn = bindingNote(varKey, s, label);
  const parts = [];
  if (bn) parts.push(`<p>${bn.text}</p>`);
  let chart = null;
  if (V.scope === "scenario") {
    const cur = V.get(p, s);
    const hi = Math.max(cur + 10, bn && bn.th ? bn.th + 10 : 0, 20);
    const xs = seq(0, hi, hi > 30 ? 2 : 1);
    const res = sweep(P, p, varKey, xs, which);
    const ys = res.map((r) => r.agg[k].viable);
    // the flat stretch that contains the current value
    let ci = 0;
    xs.forEach((x, i) => { if (Math.abs(x - cur) < Math.abs(xs[ci] - cur)) ci = i; });
    let a = ci, b = ci;
    while (a > 0 && ys[a - 1] === ys[ci]) a--;
    while (b < ys.length - 1 && ys[b + 1] === ys[ci]) b++;
    const bits = [];
    if (b > a) bits.push(`viable parcels (Case ${k}) stay at <b>${fmt.int(ys[ci])}</b> from ${ft(xs[a])} to ${ft(xs[b])}`);
    else bits.push(`viable parcels (Case ${k}) are ${fmt.int(ys[ci])} at ${ft(cur)}`);
    if (a > 0) bits.push(`${ys[0] > ys[ci] ? "rise" : "change"} to ${fmt.int(ys[0])} at ${ft(xs[0])}`);
    if (b < ys.length - 1) bits.push(`fall to ${fmt.int(ys[ys.length - 1])} by ${ft(xs[xs.length - 1])}`);
    parts.push(`<p>Sweeping ${esc(V.label.toLowerCase())} under ${label} (now ${ft(cur)}): ${bits.join("; ")}.</p>`);
    chart = { series: [{ name: `Viable parcels, Case ${k}`, color: COLORS[k], pts: xs.map((x, i) => [x, ys[i]]) }], xFmt: (v) => ft(v), yFmt: (v) => fmt.compact(v), xLabel: V.label, marks: bn && bn.th != null ? [{ x: bn.th, label: "starts to bind" }] : [] };
    if (!bn) parts.push(`<p>Floorplate = (width − side setbacks) × (depth − front/rear setbacks), capped at coverage × lot area. Each foot of setback removes a strip of floor area on every level, so revenue falls in step. Land cost doesn't fall, so profit on cost drops faster than floor area. Lots near the ${fmt.pct(p.globals.hurdle)} hurdle tip first, and narrow lots hit the ${ft(s.minDim)} minimum buildable dimension and drop out entirely.</p>`);
  } else if (["izAll", "izA", "izB", "izDisc", "lotThresh", "storiesHi"].includes(varKey)) {
    const c = compare(P, p).cases;
    parts.push(`<p>The ${p.globals.storiesHi}-story option is the only one that carries inclusionary, and a parcel builds it only when its profit on cost beats the ${p.globals.storiesLo}-story option (lots of at least ${fmt.int(p.globals.lotThresh)} sf). Inclusionary units sell at ${fmt.pct(1 - p.globals.izDisc)} of market, so each point of inclusionary cuts 6-story revenue by ${fmt.pct(p.globals.izDisc / 100, 2)}. Once 6 stories stops beating 4, more inclusionary — or a different lot minimum or height — changes nothing: viable parcels building 6 stories under proposed zoning are ${CASES.map((kk) => `Case ${kk} (${fmt.pct(p.globals["iz" + kk])}): ${fmt.int(c[kk].sixProp)}`).join(", ")}.</p>`);
  } else {
    parts.push(`<p>${esc(V.label)} moves every parcel's profit on cost the same direction, so its effect is smooth: the count of viable parcels changes as lots cross the hurdle, and lumps appear where many similar lots (same zip, similar size) cross together.</p>`);
  }
  return { title: `Why: ${V.label.toLowerCase()}`, html: parts.join(""), chart };
}

// ---------------------------------------------------------------- rental vs condo

function withTenure(p, t) { const q = clone(p); q.globals.tenure = t; return q; }

function tenureCompare(ctx, k) {
  const { P, p } = ctx;
  const c = compare(P, p).tenure[k];
  const inc = includedMask(P, p);
  const target = c.condo.viableProp;
  const f = (x) => { const q = withTenure(p, "rental"); q.globals.capRate = x; return aggregate(P, q, q.scenarios.proposed, inc)[k].viable; };
  const cap = goalSeek(f, 0.02, 0.09, target, 16);
  const fr = (m) => { const q = withTenure(p, "rental"); VARIABLES.rent.set(q, null, m, p); return aggregate(P, q, q.scenarios.proposed, inc)[k].viable; };
  const rentX = goalSeek(fr, 0.8, 2.5, target, 16);
  const g = p.globals, z = Object.keys(p.zips)[0];
  const rpsf = p.zips[z].rent * 12 / g.rentUnitNsf;
  const ec = rentPsfEcon(g, rpsf), noiPsf = ec.noi;
  const valPsf = ec.value * (1 - g.rentSaleCost);
  const condoPsf = p.zips[z].above * (1 - g.saleCost);
  return {
    title: `Rentals pencil on ${fmt.int(c.rental.viableProp)} parcels vs ${fmt.int(c.condo.viableProp)} as condos`,
    html: `<table class="mini"><tr><th></th><th>Viable now</th><th>Viable proposed</th><th>Units proposed</th></tr>
      ${TENURES.map((t) => `<tr><td>${TENURE_LABEL[t]}</td><td>${fmt.int(c[t].viableCur)}</td><td>${fmt.int(c[t].viableProp)}</td><td>${fmt.int(c[t].unitsProp)}</td></tr>`).join("")}</table>
      <p><b>Why:</b> both tenures pay the same land, hard and soft cost, so the difference is what a net square foot is worth. In ${z}, a market condo nets about <b>$${fmt.int(condoPsf)}/nsf</b> after sales cost. A rental at $${fmt.int(p.zips[z].rent)}/month for ${fmt.int(g.rentUnitNsf)} sf earns $${rpsf.toFixed(2)}/nsf/yr, about $${noiPsf.toFixed(2)} after ${fmt.pct(g.vacancy)} vacancy, ${opexWords(g)}. At a ${fmt.pct(g.capRate, 2)} cap rate that is worth about <b>$${fmt.int(valPsf)}/nsf</b>, or ${fmt.pct(valPsf / condoPsf)} of the condo value.</p>
      <ul><li>${cap.found ? `Rentals would match the condo count (${fmt.int(target)} under proposed zoning, Case ${k}) at a cap rate of about <b>${fmt.pct(cap.x, 2)}</b>.` : `No cap rate between 2% and 9% makes rentals match the condo count.`}</li>
      <li>${rentX.found ? `Or with rents about <b>${fmt.pct(rentX.x - 1)} higher</b> at today's cap rate.` : "Rents alone (up to +150%) don't close the gap."}</li>
      <li>Best of either builds ${fmt.int(c.best.rentalProp)} parcels as rental under the proposal.</li></ul>
      <p class="muted">Rental inputs are placeholders. Set rents, opex and cap rate in the Rental group of the inputs.</p>`,
  };
}

// ---------------------------------------------------------------- entry

export const PRESETS = [
  "Why does the impact seem to stop below 20 ft front setback?",
  "Why do parcels lose viability under the proposal?",
  "How do rentals compare with condos?",
  "Sweep cap rate from 4% to 6.5%",
  "How sensitive is viability to the prime rate from 5% to 9%?",
  "What if equity cost 12% instead of 16%?",
  "Is the loss linear as side setbacks go from 10 to 25 ft?",
  "Which proposed change does the most damage?",
  "Sweep front + rear setbacks from 15 to 35 ft",
  "What if setbacks were 7.5 ft on all four sides?",
  "What inclusionary share makes 6 stories pay on a 5,000 sf lot?",
  "How does inclusionary share from 0% to 30% change units?",
  "What hard cost would restore today's viable parcel count under the proposal?",
  "How sensitive is viability to sale prices ±20%?",
  "What minimum lot size for 6 stories adds the most units? Sweep 3,000 to 8,000 sf",
  "What if the minimum developer profit were $500k?",
];

export function ask(question, ctx) {
  const t = question.toLowerCase().replace(/[–—]/g, "-");
  const k = detectCase(t, ctx.caseKey);
  const isWhy = /\bwhy\b|explain|how come|what (causes|drives|explains)|reason/.test(t);
  if (/rental|apartment|for rent/.test(t) && /condo|for.sale|compare|vs|versus|pencil|instead/.test(t) && !/sweep|from \d/.test(t)) return tenureCompare(ctx, k);
  if (isWhy && (/lose|lost|losing|drop|fewer|decline|viab/.test(t)) && !detectVar(t)) return whyLost(ctx, k);
  if (isWhy && detectVar(t)) return whyVar(ctx, detectVar(t), k, t);
  if (/most damage|biggest (impact|effect)|which (change|rule)|decompos|driv|break ?down the (loss|change)/.test(t)) return decompose(ctx, k);
  if (/(inclusionary|\biz\b).*(break.?even|pay|beat|worth|tie|work)|(break.?even|pay|beat).*(6|six).?stor/.test(t) && !/sweep|from \d/.test(t)) return izBreakEven(ctx, t, k);
  const varKey = detectVar(t);
  if (!varKey) {
    return {
      title: "Try asking about a specific input",
      html: `<p>I can sweep, goal-seek or what-if any model input: setbacks (side, front, rear, front + rear, all around), coverage, inclusionary share or discount, hard or soft cost, sale prices, hurdle, unit size, minimum lot for 6 stories, stories, efficiency, land premium. Examples:</p><ul>${PRESETS.slice(0, 5).map((q) => `<li>${esc(q)}</li>`).join("")}</ul>`,
    };
  }
  const V = VARIABLES[varKey];
  if (V.rental && (ctx.p.globals.tenure || "condo") === "condo") {
    const r = ask(question, { ...ctx, p: withTenure(ctx.p, "rental"), forced: true });
    r.html += `<p class="muted">Run with the building type set to Rental, since this input only affects rentals.</p>`;
    return r;
  }
  const nums = numbers(t, V.unit);
  const metric = detectMetric(t);
  if (/restore|get back|match|keep .*(same|current|today)|offset|make up|compensat|need to (be|fall|drop|rise)/.test(t)) return seekRestore(ctx, varKey, k, metric);
  const which = /current zoning|under current|today's zoning/.test(t) ? "current" : "proposed";
  if (nums.length === 1 && /what if|were|was|at |set|if .* (is|are|to)/.test(t) && !/sweep|from|range|between/.test(t)) return whatIf(ctx, varKey, nums[0], k);
  return runSweep(ctx, varKey, rangeFor(varKey, nums), which, metric, k);
}
