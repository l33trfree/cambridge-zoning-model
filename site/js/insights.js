// Key findings about the CDD proposal, computed live from the model with the current inputs.
import {
  CASES, clone, compare, aggregate, includedMask, breakdown, lotBand, LOT_BANDS, buildableDims, quantile,
  VARIABLES, goalSeek, proForma, underTriggerFp, STATUS, lotOf, costParams, heightCosts,
} from "./engine.js";
import { fmt, esc } from "./charts.js";
import { breakEvenIZ } from "./ask.js";

const ft = (v) => `${Math.round(v * 10) / 10} ft`;
const pctOf = (a, b) => (b ? a / b : 0);
const yieldNow = () => new Promise((r) => setTimeout(r, 0));

/** The proposal split into its separate rule changes (current → proposed). */
export function proposalPieces(cur, prop) {
  const dTot = (s) => Math.max(s.frSum, s.frontMin + s.rearMin), sTot = (s) => Math.max(s.sideSum, 2 * s.sideMin);
  const pieces = [];
  if (sTot(cur) !== sTot(prop) || cur.sideMin !== prop.sideMin)
    pieces.push({ key: "side", setback: true, feet: sTot(prop) - sTot(cur), label: `Side setbacks ${sTot(cur)} → ${sTot(prop)} ft total`, keys: ["sideMin", "sideSum"] });
  if (dTot(cur) !== dTot(prop) || cur.frontMin !== prop.frontMin || cur.rearMin !== prop.rearMin)
    pieces.push({ key: "depth", setback: true, feet: dTot(prop) - dTot(cur), label: `Front + rear ${dTot(cur)} → ${dTot(prop)} ft total`, keys: ["frontMin", "rearMin", "frSum"] });
  if (cur.cov !== prop.cov) pieces.push({ key: "cov", label: `Coverage ${fmt.pct(cur.cov)} → ${fmt.pct(prop.cov)}`, keys: ["cov"] });
  if ((cur.izBsmt ?? 1) !== (prop.izBsmt ?? 1)) pieces.push({ key: "izBsmt", label: "Basement counts toward the 10,000 sf inclusionary trigger", keys: ["izBsmt"] });
  if (cur.minDim !== prop.minDim) pieces.push({ key: "minDim", setback: true, label: `Minimum buildable dimension ${cur.minDim} → ${prop.minDim} ft`, keys: ["minDim"] });
  return pieces;
}
const applyKeys = (s, from, keys) => { for (const k of keys) s[k] = from[k]; return s; };

/**
 * Compute every finding. Yields between heavy steps so the page stays responsive.
 * Returns plain data; renderInsights turns it into HTML.
 */
export async function computeInsights(P, p, k, cmp, onStep = () => {}) {
  const g = p.globals, cur = p.scenarios.current, prop = p.scenarios.proposed;
  const inc = includedMask(P, p);
  const out = { k, izShare: g["iz" + k] };
  const c = cmp.cases[k];
  out.head = { ...c, included: c.included ?? 0 };

  // 1. which rule change matters most: alone (added to current) and dropped (removed from the proposal)
  const pieces = proposalPieces(cur, prop);
  const pw = { ...p, globals: { ...g, baseCase: null } }; // rule effects measured within one inclusionary case
  const all = compare(P, pw).cases[k];
  out.pieces = [];
  for (const pc of pieces) {
    onStep(`Testing “${pc.label}”…`);
    await yieldNow();
    const alone = compare(P, pw, cur, applyKeys(clone(cur), prop, pc.keys)).cases[k];
    const without = compare(P, pw, cur, applyKeys(clone(prop), cur, pc.keys)).cases[k];
    out.pieces.push({
      ...pc,
      aloneUnits: alone.unitsProp - alone.unitsCur, aloneLost: alone.lost - alone.gained,
      winBackUnits: without.unitsProp - all.unitsProp, winBackParcels: without.viableProp - all.viableProp,
    });
  }
  out.allUnits = all.unitsProp - all.unitsCur;
  out.sumAlone = out.pieces.reduce((a, r) => a + r.aloneUnits, 0);

  // 2. geometry: why side feet cost more than front/rear feet
  onStep("Measuring lot shapes…");
  await yieldNow();
  const W = [], Dd = [];
  for (let i = 0; i < P.n; i++) if (inc[i]) { W.push(P.w[i]); Dd.push(P.d[i]); }
  const medW = quantile(W, 0.5), medD = quantile(Dd, 0.5);
  const dc = buildableDims(medW, medD, cur), dp = buildableDims(medW, medD, prop);
  out.geo = {
    medW, medD, p20W: quantile(W, 0.2), p80W: quantile(W, 0.8),
    bwCur: dc.bw, bwProp: dp.bw, bdCur: dc.bd, bdProp: dp.bd,
    sideTotCur: dc.sideTotal, sideTotProp: dp.sideTotal, depthTotCur: dc.depthTotal, depthTotProp: dp.depthTotal,
    perSideFt: dc.bd, perDepthFt: dc.bw, // sf per floor lost per extra foot
  };
  // unbuildable newly, by cause
  let newUnb = 0, newUnbW = 0;
  const A = cmp.cur, B = cmp.prop;
  for (let i = 0; i < P.n; i++) {
    if (!inc[i] || A.fp[i] <= 0 || B.fp[i] > 0) continue;
    newUnb++;
    if (P.w[i] - Math.max(prop.sideSum, 2 * prop.sideMin) < prop.minDim) newUnbW++;
  }
  out.geo.newUnb = newUnb; out.geo.newUnbW = newUnbW;

  // 3. who is hit: by frontage and by lot size
  const WB = [["Under 35 ft", 0, 35], ["35 - 45 ft", 35, 45], ["45 - 55 ft", 45, 55], ["55 - 70 ft", 55, 70], ["70 ft and up", 70, 1e9]];
  const byW = breakdown(P, cmp, (i) => { for (const [l, lo, hi] of WB) if (P.w[i] >= lo && P.w[i] < hi) return l; return null; }, k);
  out.byWidth = WB.map(([l]) => ({ label: l, ...(byW.get(l) || { parcels: 0, viableCur: 0, viableProp: 0, lost: 0, unitsLost: 0 }) }));
  const byA = breakdown(P, cmp, (i) => lotBand(P.area[i]), k);
  out.byArea = LOT_BANDS.map(([l]) => ({ label: l, ...(byA.get(l) || { parcels: 0, viableCur: 0, viableProp: 0, lost: 0, unitsLost: 0 }) }));
  const byZ = breakdown(P, cmp, (i) => P.zip[i], k);
  out.byZip = [...byZ.entries()].map(([z, r]) => ({ label: z, ...r })).sort((a, b) => b.lost - a.lost);

  // 4. inclusionary: does anyone build the 6-story inclusionary option?
  onStep("Checking inclusionary cases…");
  await yieldNow();
  const aggC = aggregate(P, p, cur, inc), aggP = aggregate(P, p, prop, inc);
  const bk = CASES.includes(g.baseCase) ? g.baseCase : null;
  out.baseIZ = bk ? g["iz" + bk] : null;
  out.iz = CASES.map((kk) => ({ k: kk, iz: g["iz" + kk], cur: aggC[bk || kk].viable, prop: aggP[kk].viable, unitsCur: aggC[bk || kk].units, unitsProp: aggP[kk].units, sixCur: aggC[bk || kk].six, sixProp: aggP[kk].six }));
  // typical 5,000 sf lot break-even
  const land = [];
  for (let i = 0; i < P.n; i++) if (inc[i] && P.area[i] >= 4500 && P.area[i] < 5500) land.push(P.av[i] / P.area[i]);
  const lpsf = quantile(land, 0.5);
  const zips = Object.keys(p.zips);
  const zc = {}; for (let i = 0; i < P.n; i++) if (inc[i]) zc[P.zip[i]] = (zc[P.zip[i]] || 0) + 1;
  const topZip = zips.sort((a, b) => (zc[b] || 0) - (zc[a] || 0))[0];
  const z = p.zips[topZip];
  const lot5k = { w: 50, d: 100, area: 5000, land: lpsf * 5000 * (1 + g.landPrem), pa: z.above, pb: z.below, rent: z.rent };
  out.lot5k = { zip: topZip, landPsf: lpsf, land: lot5k.land, cur: breakEvenIZ(lot5k, cur, g, true), prop: breakEvenIZ(lot5k, prop, g, true) };

  // 4b. height without inclusionary: 4 stories vs 3 stories, current zoning and the proposal
  onStep("Comparing 3- and 4-story no-inclusionary height…");
  await yieldNow();
  const atLo = (n) => {
    if (n === g.storiesLo) return { cur: aggC, prop: aggP };
    const q = { ...p, globals: { ...g, storiesLo: n } };
    return { cur: aggregate(P, q, cur, inc), prop: aggregate(P, q, prop, inc) };
  };
  const h4 = atLo(4); await yieldNow();
  const h3 = atLo(3);
  const pick = (a) => ({
    viableCur: a.cur[bk || k].viable, unitsCur: a.cur[bk || k].units, sixCur: a.cur[bk || k].six, gsfCur: a.cur[bk || k].gsf,
    viableProp: a.prop[k].viable, unitsProp: a.prop[k].units, sixProp: a.prop[k].six, gsfProp: a.prop[k].gsf,
  });
  out.height = { on: g.storiesLo, h4: pick(h4), h3: pick(h3) };

  // 4c. additions to existing buildings: what they add, and how the proposal changes them
  onStep("Measuring additions to existing buildings…");
  await yieldNow();
  const off = compare(P, { ...p, globals: { ...g, addOn: 0 } }).cases[k];
  const { cp, cpHi } = heightCosts(g);
  const addStats = (sc, kk) => {
    let better = 0, tear = 0; const sizes = [];
    for (let i = 0; i < P.n; i++) {
      if (!inc[i] || !(P.liv[i] > 0)) continue;
      const r = proForma(lotOf(P, i, p), sc, g, { cp, cpHi }), c = r.condo[kk];
      if (c.add) sizes.push(c.units);
      else if (c.viable) { tear++; if (r.add && r.add.viable && r.add.profit > c.profit) better++; }
    }
    return { better, tear, medUnits: sizes.length ? quantile(sizes, 0.5) : 0 };
  };
  const sCur = addStats(cur, bk || k); await yieldNow();
  const sProp = addStats(prop, k);
  out.adds = { off, on: c, sCur, sProp };

  // 5. the 4-story building held under the trigger
  const fpC = proForma(lot5k, cur, g), fpP = proForma(lot5k, prop, g);
  out.cap = {
    on: !!g.capLo,
    limCur: underTriggerFp(1e9, g.storiesLo, g.unitNsf, g, cur), limProp: underTriggerFp(1e9, g.storiesLo, g.unitNsf, g, prop),
    env5kCur: fpC.fp, env5kProp: fpP.fp, units5kCur: fpC.lo.units, units5kProp: fpP.lo.units, gsf5kCur: fpC.lo.gsf, gsf5kProp: fpP.lo.gsf,
    pocCur: fpC.lo.poc, pocProp: fpP.lo.poc,
  };

  // 6. what would offset the loss: price and hard cost
  onStep("Solving for offsets…");
  await yieldNow();
  const target = aggC[bk || k].viable;
  const via = (q) => aggregate(P, q, q.scenarios.proposed, inc)[k].viable;
  const withVar = (key, x) => { const q = clone(p); VARIABLES[key].set(q, q.scenarios.proposed, x, p); return q; };
  out.price = { down: via(withVar("price", 0.9)), up: via(withVar("price", 1.1)), base: aggP[k].viable };
  await yieldNow();
  const ps = goalSeek((x) => via(withVar("price", x)), 1, 1.4, target, 12);
  out.priceRestore = ps.found ? ps.x : null;
  await yieldNow();
  const hs = goalSeek((x) => via(withVar("hard", x)), 150, g.hard, target, 12);
  out.hardRestore = hs.found ? hs.x : null;

  // 7. financing: construction time
  if (g.costMode === "itemized") {
    onStep("Checking financing timeline…");
    await yieldNow();
    const q = clone(p); q.globals.bmLarge = Math.max(g.bmSmall, g.bmLarge - 6);
    const q2 = clone(p); q2.globals.permitMonths = Math.max(0, g.permitMonths - 3);
    out.fin = { faster: via(q), bm: q.globals.bmLarge, permitFaster: via(q2), pm: q2.globals.permitMonths, base: aggP[k].viable };
  }
  return out;
}

const bar = (v, mx, color) => `<div class="itr"><i style="width:${Math.max(0, Math.min(100, (Math.abs(v) / (mx || 1)) * 100))}%;background:${color}"></i></div>`;

export function renderInsights(I, p) {
  const g = p.globals, h = I.head;
  const cards = [];
  const card = (tag, title, body) => cards.push(`<article class="ins"><div class="tag">${tag}</div><h3>${title}</h3>${body}</article>`);

  // headline
  const dV = h.viableProp - h.viableCur, dU = h.unitsProp - h.unitsCur;
  card("Bottom line", dV <= 0 ? `The proposal cuts viable redevelopment sites by ${fmt.pct(-pctOf(dV, h.viableCur))}` : `The proposal adds ${fmt.pct(pctOf(dV, h.viableCur))} more viable redevelopment sites`,
    `<p>Under current zoning <b>${fmt.int(h.viableCur)}</b> C-1 parcels pencil for redevelopment; under the CDD proposal, <b>${fmt.int(h.viableProp)}</b>. That is <b>${fmt.int(Math.abs(dU))} ${dU <= 0 ? "fewer" : "more"} units</b> on viable sites (${dU <= 0 ? "−" : "+"}${fmt.pct(Math.abs(pctOf(dU, h.unitsCur)))}). ${fmt.int(h.lost)} parcels lose viability and ${fmt.int(h.gained)} gain it.</p>
     <p class="small muted">${I.baseIZ != null ? `Current zoning at today's ${fmt.pct(I.baseIZ)} inclusionary; the proposal under ` : ""}Case ${I.k}: ${fmt.pct(I.izShare)} inclusionary on 6-story buildings. All figures update with the sidebar inputs.</p>`);

  // drivers
  const ps = [...I.pieces].sort((a, b) => a.aloneUnits - b.aloneUnits);
  if (ps.length) {
    const mx = Math.max(...ps.map((r) => Math.abs(r.aloneUnits)), ...ps.map((r) => Math.abs(r.winBackUnits)));
    const sb = ps.filter((r) => r.setback);
    const side = I.pieces.find((r) => r.key === "side"), depth = I.pieces.find((r) => r.key === "depth");
    const lead = ps[0];
    let setbackLine = "", title = `${lead.label} does the most damage`;
    if (side && depth && side.feet > 0 && depth.feet > 0) {
      const sPer = -side.aloneUnits / side.feet, dPer = -depth.aloneUnits / depth.feet;
      if (sPer > dPer) title = `Foot for foot, side setbacks do the most damage`;
      setbackLine = `<p><b>Per foot of setback, ${sPer > dPer ? "side setbacks matter most" : "front + rear setbacks matter most"}</b>: each added foot of total side setback costs about <b>${fmt.int(sPer)} units</b> citywide, against ${fmt.int(dPer)} per foot of front + rear. The proposal adds ${ft(side.feet)} to the sides and ${ft(depth.feet)} to front + rear, so in total ${-side.aloneUnits > -depth.aloneUnits ? "the side change also costs more" : `the two are close (${fmt.int(-side.aloneUnits)} vs ${fmt.int(-depth.aloneUnits)} units)`}.</p>`;
    }
    card("What drives the loss", esc(title),
      `${setbackLine}
       <div class="itbl"><div class="ith"><span></span><span>Alone (added to current zoning)</span><span>Won back if dropped from the proposal</span></div>
       ${ps.map((r) => `<div class="itrow"><span>${esc(r.label)}</span><span>${bar(r.aloneUnits, mx, "var(--bad)")}<b>${fmt.signed(r.aloneUnits)}</b></span><span>${bar(r.winBackUnits, mx, "var(--good)")}<b>${fmt.signed(r.winBackUnits)}</b></span></div>`).join("")}</div>
       <p class="small">Units on viable parcels. The changes are not additive: alone they sum to ${fmt.signed(I.sumAlone)} units, together ${fmt.signed(I.allUnits)}. ${I.allUnits < I.sumAlone ? "They compound: each change pushes marginal lots closer to the line, so the next one tips more of them." : "They overlap: many lots are tipped by any one of them, so removing one rule wins back less than its solo cost."}</p>`);
    void sb;
  }

  // geometry
  const G = I.geo;
  card("Why side setbacks bite", `Lots are narrow: every side foot costs about ${fmt.pct(G.perSideFt / G.perDepthFt - 1)} more floor area than a front or rear foot`,
    `<p>The median included lot is about <b>${Math.round(G.medW)} × ${Math.round(G.medD)} ft</b> (20th–80th percentile frontage ${Math.round(G.p20W)}–${Math.round(G.p80W)} ft). A foot of side setback comes off the full buildable depth (${Math.round(G.perSideFt)} sf per floor); a foot of front or rear setback comes off the much shorter buildable width (${Math.round(G.perDepthFt)} sf per floor).</p>
     <p>On that lot the proposal takes buildable width from <b>${ft(G.bwCur)} to ${ft(G.bwProp)}</b> (${fmt.pct(G.bwProp / G.bwCur - 1)}) and buildable depth from ${ft(G.bdCur)} to ${ft(G.bdProp)} (${fmt.pct(G.bdProp / G.bdCur - 1)}). Width is also where lots become unbuildable: of the <b>${fmt.int(G.newUnb)}</b> parcels the proposal makes unbuildable, <b>${fmt.int(G.newUnbW)}</b> fail on width (under ${ft(p.scenarios.proposed.minDim)} between side setbacks).</p>`);

  // who is hit
  const mxW = Math.max(...I.byWidth.map((r) => r.viableCur));
  card("Who is hit", "Narrow lots lose the most",
    `<div class="itbl it2"><div class="ith"><span>Frontage</span><span>Viable parcels: <i class="dot" style="background:var(--cur)"></i> current zoning → <i class="dot" style="background:var(--prop)"></i> proposed</span></div>
     ${I.byWidth.filter((r) => r.parcels).map((r) => `<div class="itrow"><span>${r.label}<br><small class="muted">${fmt.int(r.parcels)} parcels</small></span><span>${bar(r.viableCur, mxW, "var(--cur)")}${bar(r.viableProp, mxW, "var(--prop)")}<b>${fmt.int(r.viableCur)} → ${fmt.int(r.viableProp)}</b> <small class="muted">(${r.viableCur ? fmt.pct(-r.lost / r.viableCur) : "–"} lost)</small></span></div>`).join("")}</div>
     <p class="small">By zip, the most viable sites are lost in ${I.byZip.slice(0, 2).map((r) => `<b>${r.label}</b> (${fmt.int(r.lost)})`).join(" and ")}.</p>`);

  // 4-story under trigger
  const C = I.cap;
  if (C.on) card("The 9-unit ceiling", `Counting the basement shrinks the largest no-inclusionary building by ${fmt.pct(1 - C.limProp / C.limCur)}`,
    `<p>A building with no inclusionary units must stay under ${fmt.int(g.smallUnits)} units and ${fmt.int(g.smallGsf)} gross sf. Today the basement is excluded from that gross sf, so a ${g.storiesLo}-story + basement building can have a footprint up to <b>${fmt.int(C.limCur)} sf</b>. The proposal counts the basement, cutting that to <b>${fmt.int(C.limProp)} sf</b>.</p>
     <p>On a typical 50 × 100 ft lot that means <b>${C.units5kCur} → ${C.units5kProp} units</b> (${fmt.int(C.gsf5kCur)} → ${fmt.int(C.gsf5kProp)} gsf), and profit on cost ${fmt.pct(C.pocCur, 1)} → ${fmt.pct(C.pocProp, 1)}, while the land costs the same. Going bigger means jumping to ${g.storiesHi} stories with inclusionary units.</p>`);

  // no-inclusionary height: 4 vs 3 stories
  if (I.height) {
    const H = I.height, a = H.h4, b = H.h3;
    const chg = (x, y) => `${fmt.int(x)} → ${fmt.int(y)} <small class="muted">(${y - x <= 0 ? "−" : "+"}${fmt.pct(Math.abs(pctOf(y - x, x)))})</small>`;
    const dCur = b.viableCur - a.viableCur, dProp = b.viableProp - a.viableProp;
    const effA = a.unitsProp - a.unitsCur, effB = b.unitsProp - b.unitsCur;
    const rows = [
      ["Viable parcels", a.viableCur, b.viableCur, a.viableProp, b.viableProp],
      ["Units on viable parcels", a.unitsCur, b.unitsCur, a.unitsProp, b.unitsProp],
      [`Viable parcels building ${g.storiesHi} stories (with IZ)`, a.sixCur, b.sixCur, a.sixProp, b.sixProp],
    ];
    card("Height without inclusionary", dProp < 0 || dCur < 0
      ? `Capping no-inclusionary buildings at 3 stories cuts viable sites by ${fmt.pct(-pctOf(dProp, a.viableProp))} under the proposal`
      : "Capping no-inclusionary buildings at 3 stories barely moves viable sites",
      `<p>The header toggle sets how tall a building with no inclusionary units can go (now <b>${H.on} stories</b>${H.on !== 3 && H.on !== 4 ? ", set in the sidebar" : ""}). Projects that take on inclusionary can still go to ${g.storiesHi} stories on lots of ${fmt.int(g.lotThresh)} sf or more. Same inputs otherwise:</p>
       <div class="scroll"><table class="mini"><tr><th></th><th>Current zoning: 4 → 3 stories</th><th>Proposal: 4 → 3 stories</th></tr>
       ${rows.map(([l, c4, c3, p4, p3]) => `<tr><td style="text-align:left">${l}</td><td>${chg(c4, c3)}</td><td>${chg(p4, p3)}</td></tr>`).join("")}</table></div>
       <p>Dropping from 4 to 3 stories takes ${fmt.pct(1 / (4 + g.bsmt))} of the floor area off a basement + 4-story building while the land costs the same, so many sites that pencil at 4 stories no longer do at 3. ${b.sixProp > a.sixProp ? `Some switch to the ${g.storiesHi}-story inclusionary option instead (${fmt.int(a.sixProp)} → ${fmt.int(b.sixProp)} sites under the proposal), ${b.unitsProp < a.unitsProp ? `but that does not make up for the sites lost: units still fall by ${fmt.int(a.unitsProp - b.unitsProp)}` : "enough to offset the units lost"}.` : `Hardly any switch to the ${g.storiesHi}-story inclusionary option at ${fmt.pct(I.izShare)} inclusionary, so the lower cap does not push projects into providing affordable units.`}</p>
       <p class="small">Effect of the CDD proposal on units: <b>${fmt.signed(effA)}</b> with a 4-story no-inclusionary limit, <b>${fmt.signed(effB)}</b> with 3 stories. ${H.on === 3 ? "The header figures and every other card use 3 stories now." : "Switch the header toggle to 3 stories to see every other figure at that height."}</p>`);
  }

  // additions to existing buildings
  if (I.adds && g.addOn) {
    const { off, on, sCur, sProp } = I.adds;
    const chg = (x, y) => `${fmt.int(x)} → ${fmt.int(y)}`;
    card("Adding on instead of tearing down", `Keeping the building and adding on makes ${fmt.int(on.addProp)} more sites viable under the proposal`,
      `<p>Where no teardown pencils, an owner can keep the existing building and add to it, with no land to buy. The model assumes existing buildings are ${g.exStories} stories (footprint = living area ÷ ${g.exStories}), adds floor area ${g.addUp ? `outward and at most one floor up (to ${Math.min(g.storiesLo, g.exStories + 1)} stories)` : "outward only, at the existing height"} within the setbacks, keeps it under the inclusionary trigger, and adds ${fmt.pct(g.addHardPrem)} to hard cost.</p>
       <div class="scroll"><table class="mini"><tr><th></th><th>Current zoning</th><th>Proposal</th></tr>
       <tr><td style="text-align:left">Viable parcels, teardowns only</td><td>${fmt.int(off.viableCur)}</td><td>${fmt.int(off.viableProp)}</td></tr>
       <tr><td style="text-align:left">… plus additions</td><td>${chg(off.viableCur, on.viableCur)}</td><td>${chg(off.viableProp, on.viableProp)}</td></tr>
       <tr><td style="text-align:left">Units, teardowns only → plus additions</td><td>${chg(off.unitsCur, on.unitsCur)}</td><td>${chg(off.unitsProp, on.unitsProp)}</td></tr>
       <tr><td style="text-align:left">Sites built as additions · new units</td><td>${fmt.int(on.addCur)} · ${fmt.int(on.unitsAddCur)}</td><td>${fmt.int(on.addProp)} · ${fmt.int(on.unitsAddProp)}</td></tr>
       <tr><td style="text-align:left">Typical addition</td><td>${fmt.int(sCur.medUnits)} units</td><td>${fmt.int(sProp.medUnits)} units</td></tr></table></div>
       <p>${on.unitsAddProp < on.unitsAddCur ? `The proposal shrinks this route too: the setback and coverage changes leave less room to add on, so additions yield ${fmt.int(on.unitsAddCur - on.unitsAddProp)} fewer new units than under current zoning${on.addProp > on.addCur ? `, even though more sites (${fmt.int(on.addProp - on.addCur)}) fall back to an addition once their teardown stops penciling` : ""}.` : `Under the proposal additions yield ${fmt.int(on.unitsAddProp - on.unitsAddCur)} more new units, mostly on sites whose teardown stops penciling.`} With additions, the proposal's effect on units is <b>${fmt.signed(on.unitsProp - on.unitsCur)}</b>, against ${fmt.signed(off.unitsProp - off.unitsCur)} with teardowns only.</p>
       <p class="small">Additions are counted only where no teardown pencils, so they add to the total and never replace a teardown. Yet on <b>${fmt.int(sProp.better)}</b> of the ${fmt.int(sProp.tear)} viable teardown sites with an existing building under the proposal (${fmt.int(sCur.better)} of ${fmt.int(sCur.tear)} today), an addition would earn the owner more, with fewer units. Addition units are new units; teardown units are all units in the new building, before subtracting what is torn down. Additions are modeled for condos only.</p>`);
  }

  // inclusionary
  const iz = I.iz;
  const L5 = I.lot5k;
  const pc = (v) => (v == null ? "–" : v <= 0 ? "never" : v >= 1 ? "any share" : fmt.pct(v, 1));
  const izr = iz.find((r) => r.k === I.k) || iz[0];
  card("Inclusionary and height", izr.sixProp === 0 ? `At ${fmt.pct(izr.iz)} inclusionary, no viable site builds ${g.storiesHi} stories` : `At ${fmt.pct(izr.iz)} inclusionary, ${fmt.pct(izr.sixProp / Math.max(1, izr.prop))} of viable sites build ${g.storiesHi} stories`,
    `<p>Viable parcels, current zoning${I.baseIZ != null ? ` at ${fmt.pct(I.baseIZ)}` : ""} → proposal at each inclusionary share: ${iz.map((r) => `<b>${fmt.pct(r.iz)}</b>: ${fmt.int(r.cur)} → ${fmt.int(r.prop)} (${fmt.int(r.sixProp)} build ${g.storiesHi} stories)`).join(" · ")}.</p>
     <p>On a 50 × 100 ft lot in ${L5.zip} at the median land price for lots that size ($${fmt.int(L5.landPsf)}/sf, ${fmt.usd(L5.land)}), ${g.storiesHi} stories beats ${g.storiesLo} stories only below <b>${pc(L5.prop.tie)}</b> inclusionary under the proposal (${pc(L5.cur.tie)} today), and passes the viability test below <b>${pc(L5.prop.hurdle)}</b>. ${I.izShare > (L5.prop.hurdle ?? 0) ? `At ${fmt.pct(I.izShare)} that typical lot stays at ${g.storiesLo} stories, so the taller option the rule is meant to unlock does not get built there.` : `At ${fmt.pct(I.izShare)} the taller option can work on that lot.`} Lowering the share adds ${fmt.int(iz[iz.length - 1].prop - izr.prop)} viable sites at ${fmt.pct(iz[iz.length - 1].iz)}.</p>`);

  // offsets
  const pr = I.price;
  card("What would offset it", "The proposal is a large hit relative to market swings",
    `<p>A <b>10% change in sale prices</b> moves proposed-zoning viable parcels from ${fmt.int(pr.base)} to ${fmt.int(pr.down)} at −10% or ${fmt.int(pr.up)} at +10%. To get back to today's ${fmt.int(h.viableCur)} viable parcels under the proposal, ${I.priceRestore ? `sale prices would have to rise about <b>${fmt.pct(I.priceRestore - 1)}</b>` : "no price rise up to 40% is enough"}${I.hardRestore ? `, or hard costs fall from $${fmt.int(g.hard)} to about <b>$${fmt.int(I.hardRestore)}/gsf</b>` : ""}.</p>
     ${I.fin ? `<p>Time is money here: cutting construction on larger projects to ${I.fin.bm} months gives ${fmt.int(I.fin.faster)} viable parcels (${fmt.signed(I.fin.faster - I.fin.base)}); cutting permitting to ${I.fin.pm} months gives ${fmt.int(I.fin.permitFaster)} (${fmt.signed(I.fin.permitFaster - I.fin.base)}).</p>` : ""}`);

  // linear vs stepwise
  card("Shape of the response", "Floor area falls in a straight line; units and viability fall in steps",
    `<p>Each extra foot of setback removes the same strip of floor area on every level, so developable square feet fall linearly. Units only drop when a building loses enough net area for a whole unit, and parcels drop out when profit crosses the viability line, so those curves have cliffs. Use the setback sweep in <a href="#archetypes">Lot archetypes</a> to see where a given lot loses each unit, or ask the sidebar “Is the loss linear as side setbacks go from 10 to 25 ft?”.</p>`);

  card("Caveats", "What this model does not capture",
    `<ul class="small"><li>Lots are approximated as rectangles from the assessor's area and an estimated width and depth; irregular lots are flagged.</li>
     <li>Land cost is the FY2027 assessed value; real acquisition prices can differ widely.</li>
     <li>Additions assume the existing building sits inside the setbacks and can take one more floor; the assessor data has no footprint, height or position on the lot.</li>
     <li>Rents, cap rates, financing terms and the soft-cost breakdown are site assumptions, editable in the sidebar.</li>
     <li>Other zoning limits (FAR, height in feet, parking, open space details, historic districts) are not modeled.</li></ul>`);

  return cards.join("");
}
