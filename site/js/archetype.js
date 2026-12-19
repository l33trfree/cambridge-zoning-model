// Archetype explorer: one representative lot, two setback envelopes side by side,
// basement + 4 stories (no inclusionary) vs basement + 6 stories (inclusionary).
import { lowerMin, proForma, buildableDims, unitMix, DEFAULT_UNIT_TYPES, clone, linearity, reqPoc, residualLand, testLabel, costStack } from "./engine.js";
import { fmt, esc, lineChart } from "./charts.js";
import { breakEvenIZ, COLORS, bindingNote } from "./ask.js";

export const MIX_COLORS = { studio: "#9dc8f7", br1: "#519ced", br2: "#2370cd", br3: "#0e3d7e" };

/** Lot drawing: street at the bottom, setbacks shaded, a typical floor split into units. */
export function sitePlan(lot, s, res, mix, types, opts = {}) {
  const W = 300, H = 330, pad = 30;
  const sc = Math.min((W - 2 * pad) / lot.w, (H - 2 * pad - 18) / lot.d);
  const lw = lot.w * sc, ld = lot.d * sc;
  const ox = (W - lw) / 2, oy = 14;
  const dims = buildableDims(lot.w, lot.d, s);
  const sideL = Math.max(s.sideMin, dims.sideTotal / 2), sideR = dims.sideTotal - sideL;
  const extra = dims.depthTotal - s.frontMin - s.rearMin; // sum-to rule slack, split evenly for the sketch
  const front = s.frontMin + extra / 2, rear = s.rearMin + extra / 2;
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="plan" role="img" aria-label="Site plan">
    <defs><pattern id="hatch${opts.id}" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="6" class="hatch"/></pattern></defs>
    <rect x="${ox}" y="${oy}" width="${lw}" height="${ld}" class="lot"/>
    <rect x="${ox}" y="${oy}" width="${lw}" height="${ld}" fill="url(#hatch${opts.id})"/>`;
  if (res.fp > 0) {
    const bw = dims.bw * sc;
    const fullD = dims.bd * sc;
    const bd = Math.min(fullD, (res.fp / dims.bw) * sc);
    const bx = ox + sideL * sc, by = oy + rear * sc + (fullD - bd);
    svg += `<rect x="${bx}" y="${by}" width="${bw}" height="${bd}" class="fp"/>`;
    // typical floor
    const levels = opts.levels;
    const perFloor = Math.max(1, Math.round(mix.n / levels));
    // every unit in the building, largest first; a typical floor samples it evenly
    const all = [...types].sort((a, b) => b.nsf - a.nsf).flatMap((t) => Array(mix.counts[t.key] || 0).fill(t));
    if (!all.length) all.push(types[0]);
    const seq = Array.from({ length: perFloor }, (_, i) => all[Math.min(all.length - 1, Math.floor(((i + 0.5) * all.length) / perFloor))]);
    const eff = res.eff;
    const coreD = Math.max(4 * sc, Math.min(bd * 0.3, (bd * (1 - eff))));
    const frontN = Math.ceil(perFloor / 2), backN = perFloor - frontN;
    const zones = backN > 0
      ? [{ y: by, h: (bd - coreD) / 2, units: seq.slice(frontN) }, { y: by + (bd - coreD) / 2 + coreD, h: (bd - coreD) / 2, units: seq.slice(0, frontN) }]
      : [{ y: by + coreD, h: bd - coreD, units: seq }];
    const coreY = backN > 0 ? by + (bd - coreD) / 2 : by;
    svg += `<rect x="${bx}" y="${coreY}" width="${bw}" height="${coreD}" class="core"/>`;
    if (bw > 60 && coreD > 9) svg += `<text x="${bx + bw / 2}" y="${coreY + coreD / 2 + 4}" class="pl small" text-anchor="middle">stair · hall</text>`;
    for (const z of zones) {
      const tot = z.units.reduce((a, u) => a + u.nsf, 0) || 1;
      let x = bx;
      for (const u of z.units) {
        const uw = (u.nsf / tot) * bw;
        svg += `<rect x="${x}" y="${z.y}" width="${uw}" height="${z.h}" class="unit" style="fill:${MIX_COLORS[u.key]}"/>`;
        if (uw > 34 && z.h > 22) svg += `<text x="${x + uw / 2}" y="${z.y + z.h / 2 + 4}" class="pl ${u.key === "studio" || u.key === "br1" ? "" : "inv"}" text-anchor="middle">${esc(u.label)}</text>`;
        x += uw;
      }
    }
    svg += `<text x="${W / 2}" y="${oy + ld + 30}" class="pl small" text-anchor="middle">Typical floor ≈ ${perFloor} unit${perFloor > 1 ? "s" : ""} · footprint ${fmt.int(res.fp)} sf (${Math.round(dims.bw * 10) / 10} × ${Math.round((res.fp / dims.bw) * 10) / 10} ft)</text>`;
  } else {
    svg += `<text x="${W / 2}" y="${oy + ld / 2}" class="pl warn" text-anchor="middle">Unbuildable: ${dims.bw < s.minDim ? `buildable width ${Math.round(dims.bw * 10) / 10} ft` : `buildable depth ${Math.round(dims.bd * 10) / 10} ft`}</text><text x="${W / 2}" y="${oy + ld / 2 + 16}" class="pl small" text-anchor="middle">is under the ${s.minDim} ft minimum</text>`;
  }
  // dimension labels
  svg += `<text x="${ox + lw / 2}" y="${oy + ld + 14}" class="pl small" text-anchor="middle">street · front ${Math.round(front * 10) / 10} ft</text>
    <text x="${ox + lw / 2}" y="${oy - 3}" class="pl small" text-anchor="middle">rear ${Math.round(rear * 10) / 10} ft</text>
    <text x="${ox - 4}" y="${oy + ld / 2}" class="pl small" text-anchor="end">${Math.round(sideL * 10) / 10}</text>
    <text x="${ox + lw + 4}" y="${oy + ld / 2}" class="pl small">${Math.round(sideR * 10) / 10}</text>
  </svg>`;
  return svg;
}

export function lotFromArchetype(a, p) {
  const z = p.zips[a.zip] || Object.values(p.zips)[0];
  return { w: a.w, d: a.d, area: a.area ?? a.w * a.d, land: a.land * (1 + p.globals.landPrem), pa: z.above, pb: z.below };
}

/** Evaluate both height options for a lot under one envelope, forcing 6 stories if asked. */
export function evalLot(lot, s, p, caseKey, force6) {
  const r = proForma(lot, s, p.globals, { force6 });
  const iz = p.globals["iz" + caseKey];
  const c = r.condo[caseKey];
  const rev6 = c.rev6;
  const opt4 = { stories: p.globals.storiesLo, fpUsed: r.lo.fp, capped: r.lo.capped, gsf: r.lo.gsf, eff: r.lo.eff, nsf: r.lo.gsf * r.lo.eff, units: r.lo.units, izUnits: 0, mkt: r.lo.mkt, rev: r.lo.rev, cost: r.lo.cost, profit: r.lo.rev - r.lo.cost, poc: r.lo.poc };
  const opt6 = r.hi.gsf > 0
    ? { stories: p.globals.storiesHi, gsf: r.hi.gsf, eff: r.hi.eff, nsf: r.hi.gsf * r.hi.eff, units: r.hi.units, izUnits: Math.round(r.hi.units * iz), mkt: r.hi.mkt, izLoss: r.hi.mkt * iz * p.globals.izDisc, rev: rev6, cost: r.hi.cost, profit: rev6 - r.hi.cost, poc: c.poc6 }
    : null;
  for (const o of [opt4, opt6]) if (o) {
    o.viable = r.fp > 0 && o.poc >= reqPoc(o.cost, p.globals);
    o.cp = o === opt6 ? r.cpHi : r.cp; // the taller option carries its height premium
    o.rlv = residualLand(o.rev, o.gsf, o.units, o.cp, p.globals); // residual land value
  }
  // rental options on the same envelope
  const g = p.globals, rr6 = r.rental[caseKey].r6;
  const ropt4 = { stories: g.storiesLo, ...r.rlo, izUnits: 0 };
  const ropt6 = r.rhi.gsf > 0 ? { stories: g.storiesHi, ...r.rhi, ...rr6, izUnits: Math.round(r.rhi.units * iz) } : null;
  for (const o of [ropt4, ropt6]) if (o) {
    o.viable = r.fp > 0 && o.pass;
    o.cp = o === ropt6 ? r.cpHi : r.cp;
    o.rlv = residualLand(o.rev, o.gsf, o.units, o.cp, g, g.rentHurdle);
  }
  // keep the existing building and add on (parcels only: archetype lots have no building)
  let optAdd = null;
  if (r.add && r.add.units > 0) {
    const st = costStack(0, r.add.gsf, r.add.units, r.cp), prem = r.add.gsf * g.hard * (g.addHardPrem || 0);
    optAdd = { ...r.add, stories: g.storiesLo, izUnits: 0, fpUsed: r.lo.fp, rlv: null, stack: { ...st, hard: st.hard + prem, total: st.total + prem } };
  }
  return { r, fp: r.fp, opt4, opt6, ropt4, ropt6, optAdd, best: opt6 && opt6.poc > opt4.poc ? 6 : 4, allowed6: lot.area >= p.globals.lotThresh };
}

/** Sweep a setback variable for one lot: floorplate, units and POC of both options. */
export function lotSweep(lot, baseS, p, caseKey, varKey, xs, force6) {
  const setters = {
    sideEach: (s, v) => { s.sideMin = v; s.sideSum = 2 * v; },
    allAround: (s, v) => { s.sideMin = v; s.sideSum = 2 * v; s.frontMin = v; s.rearMin = v; s.frSum = 2 * v; },
    depthTotal: (s, v) => { s.frSum = v; const m = s.frontMin + s.rearMin; if (m > v) { s.frontMin *= v / m; s.rearMin *= v / m; } },
    front: (s, v) => { lowerMin(s, "frontMin", v); },
    rear: (s, v) => { lowerMin(s, "rearMin", v); },
  };
  return xs.map((x) => {
    const s = clone(baseS); setters[varKey](s, x);
    const e = evalLot(lot, s, p, caseKey, force6);
    return { x, e4: e.opt4.eff, fp: e.fp, u4: e.opt4.units, u6: e.opt6 ? e.opt6.units : 0, p4: e.opt4.poc, p6: e.opt6 ? e.opt6.poc : null, h4: reqPoc(e.opt4.cost, p.globals), h6: e.opt6 ? reqPoc(e.opt6.cost, p.globals) : null, best: e.best };
  });
}

export const LOT_SWEEP_VARS = {
  sideEach: { label: "Side setback, each side (ft)", range: [0, 15, 0.5] },
  allAround: { label: "Uniform setback, all four sides (ft)", range: [0, 15, 0.5] },
  depthTotal: { label: "Front + rear total (ft)", range: [10, 40, 1] },
  front: { label: "Front setback (ft)", range: [0, 20, 0.5] },
  rear: { label: "Rear setback (ft)", range: [0, 25, 0.5] },
};

/** Render the sweep: three small multiples (no dual axis) + written takeaways. */
export function renderLotSweep(host, lot, baseS, p, caseKey, varKey, force6) {
  const V = LOT_SWEEP_VARS[varKey];
  const [a, b, st] = V.range;
  const xs = []; for (let x = a; x <= b + 1e-9; x += st) xs.push(Math.round(x * 100) / 100);
  const rows = lotSweep(lot, baseS, p, caseKey, varKey, xs, force6);
  const live = rows.filter((r) => r.fp > 0);
  const marks = [];
  const drops = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].u4 < rows[i - 1].u4) drops.push({ x: rows[i].x, from: rows[i - 1].u4, to: rows[i].u4, h: 4 });
    if (force6 || lot.area >= p.globals.lotThresh) if (rows[i].u6 < rows[i - 1].u6) drops.push({ x: rows[i].x, from: rows[i - 1].u6, to: rows[i].u6, h: 6 });
  }
  for (const d of drops.filter((d) => d.h === 4)) marks.push({ x: d.x });
  const cross = [];
  for (let i = 1; i < rows.length; i++) {
    const v0 = rows[i - 1].p4 >= rows[i - 1].h4, v1 = rows[i].p4 >= rows[i].h4;
    if (v0 && !v1) cross.push({ x: rows[i].x, h: 4 });
    if (rows[i - 1].p6 != null && rows[i].p6 != null && rows[i - 1].p6 >= rows[i - 1].h6 && rows[i].p6 < rows[i].h6) cross.push({ x: rows[i].x, h: 6 });
  }
  const unb = rows.find((r) => r.fp === 0 && rows[0].fp > 0);
  const fpL = live.length > 2 ? linearity(live.map((r) => r.x), live.map((r) => r.fp)) : null;
  const show6 = force6 || lot.area >= p.globals.lotThresh;
  const bullets = [];
  if (fpL) bullets.push(`Footprint falls about <b>${fmt.int(Math.abs(fpL.slope))} sf per ft</b> of setback (R² ${fpL.r2.toFixed(3)} — ${fpL.r2 > 0.99 ? "a straight line" : "nearly straight; it bends where coverage stops binding"}).`);
  const d4 = drops.filter((d) => d.h === 4);
  if (d4.length) bullets.push(`Units are a <b>step function</b>. The ${p.globals.storiesLo}-story building loses a unit at ${d4.slice(0, 8).map((d) => `${d.x} ft (${d.from}→${d.to})`).join(", ")}${d4.length > 8 ? "…" : ""}.`);
  const d6 = drops.filter((d) => d.h === 6);
  if (show6 && d6.length) bullets.push(`The ${p.globals.storiesHi}-story building loses a unit at ${d6.slice(0, 8).map((d) => `${d.x} ft (${d.from}→${d.to})`).join(", ")}${d6.length > 8 ? "…" : ""}.`);
  if (cross.length) bullets.push(`Viability threshold (${testLabel(p.globals).replace(/^P/, "p")}) is crossed at ${cross.map((c) => `${c.x} ft for ${c.h} stories`).join(" and ")}.`);
  else if (rows[0].p4 < rows[0].h4) bullets.push(`Even at ${rows[0].x} ft this lot does not pass the test (${testLabel(p.globals).replace(/^P/, "p")}) at ${p.globals.storiesLo} stories.`);
  const effJump = rows.find((r, i) => i > 0 && r.fp > 0 && r.e4 > rows[i - 1].e4);
  if (effJump) bullets.push(`At <b>${effJump.x} ft</b> the ${p.globals.storiesLo}-story building drops under ${fmt.int(p.globals.smallGsf)} gross sf / ${p.globals.smallUnits} units and is treated as a small building (${fmt.pct(p.globals.effSmall)} efficiency instead of ${fmt.pct(p.globals.effLarge)}), so profit on cost jumps back up — a threshold, not a smooth curve.`);
  const bn = bindingNote(varKey === "sideEach" ? "sideMinOnly" : varKey, baseS, "this envelope");
  if (bn && (varKey === "front" || varKey === "rear" || varKey === "depthTotal")) bullets.push(bn.text);
  if (unb) bullets.push(`At <b>${unb.x} ft</b> the buildable width or depth drops under ${baseS.minDim} ft and the lot becomes unbuildable.`);
  for (const c of cross) marks.push({ x: c.x, label: `${c.h}-st < hurdle` });

  host.innerHTML = `<ul class="take">${bullets.map((x) => `<li>${x}</li>`).join("")}</ul>
    <div class="sm3"><div><h5>Footprint (sf)</h5><div id="lsFp"></div></div><div><h5>Units</h5><div id="lsU"></div></div><div><h5>Profit on cost</h5><div id="lsP"></div></div></div>`;
  const xFmt = (v) => `${v} ft`;
  lineChart(host.querySelector("#lsFp"), { height: 170, series: [{ name: "Footprint", color: COLORS.cur, pts: rows.map((r) => [r.x, r.fp]) }], xFmt, yFmt: (v) => fmt.int(v), marks: marks.filter((m) => !m.label) });
  const us = [{ name: `${p.globals.storiesLo} stories + bsmt`, color: COLORS.cur, pts: rows.map((r) => [r.x, r.u4]), step: true }];
  if (show6) us.push({ name: `${p.globals.storiesHi} stories + bsmt`, color: COLORS.prop, pts: rows.map((r) => [r.x, r.u6]), step: true });
  lineChart(host.querySelector("#lsU"), { height: 170, series: us, xFmt, yFmt: (v) => fmt.int(v) });
  const ps = [{ name: `${p.globals.storiesLo} stories`, color: COLORS.cur, pts: live.map((r) => [r.x, r.p4]) }];
  if (show6) ps.push({ name: `${p.globals.storiesHi} stories, IZ ${fmt.pct(p.globals["iz" + caseKey])}`, color: COLORS.prop, pts: live.filter((r) => r.p6 != null).map((r) => [r.x, r.p6]) });
  const minT = p.globals.profitTest === "min";
  if (minT) ps.push({ name: "Required profit on cost (4 st)", color: "#8a8f98", dash: true, pts: live.map((r) => [r.x, r.h4]) });
  lineChart(host.querySelector("#lsP"), { height: 170, series: ps, xFmt, yFmt: (v, t) => fmt.pct(v, t ? 1 : 0), yZero: false, hline: minT ? null : { y: p.globals.hurdle, label: "hurdle" } });
}

export { breakEvenIZ, unitMix, DEFAULT_UNIT_TYPES };
