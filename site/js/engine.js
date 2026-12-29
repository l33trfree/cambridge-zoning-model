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

export const TENURES = ["size", "condo", "rental", "best"];
export const TENURE_LABEL = { size: "Rental over 20 units", condo: "Condos for sale", rental: "Rental", best: "Best of either" };

/**
 * Largest footprint the no-inclusionary option can use and stay under the inclusionary trigger
 * (fewer than smallUnits units and under smallGsf gross sf). The scenario's izBsmt says whether the
 * basement counts toward the gross sf (current zoning: no; CDD proposal: yes).
 */
export function underTriggerFp(fp, stories, unitNsf, g, s) {
  const b = s.izBsmt ?? g.bsmtInTest;
  const byGsf = (g.smallGsf - 1) / (stories + g.bsmt * b);
  const byUnits = (g.smallUnits * unitNsf) / ((stories + g.bsmt) * effFor(g, stories, true)) - 1e-6;
  return Math.max(0, Math.min(fp, byGsf, byUnits));
}

/**
 * Net-to-gross efficiency. With g.effByStories (default) it is set by height: g.eff4 at 4 stories and under,
 * g.eff5 at 5 and over. Otherwise the workbook's test: small buildings g.effSmall (g.effLo when held under the
 * inclusionary trigger), large ones g.effLarge.
 */
export function effFor(g, stories, small, large = 0) {
  if (g.effByStories) return stories <= 4 ? g.eff4 : g.eff5;
  return small ? (g.effLo ?? g.effSmall) : large ? g.effLarge : g.effSmall;
}

/**
 * Physical building for one height: gross sf, size test, efficiency, units at a given unit size.
 * com = {f1, fb}: that share of the ground floor and of the basement is commercial space (comGsf); the rest of the
 * basement holds bike parking and mechanical space, so a building with commercial space has no basement housing.
 */
function building(fp, stories, unitNsf, g, ok, forceSmall = false, com = null) {
  const large = !forceSmall && (fp * (stories + g.bsmt * g.bsmtInTest) >= g.smallGsf ||
    INT(fp * (stories + g.bsmt) * g.effSmall / unitNsf) >= g.smallUnits) ? 1 : 0;
  const eff = g.effByStories ? effFor(g, stories) : forceSmall ? (g.effLo ?? g.effSmall) : large ? g.effLarge : g.effSmall;
  const gsf = ok ? fp * (stories + g.bsmt) : 0;
  const comGsf = ok && com ? fp * (com.f1 + com.fb * g.bsmt) : 0;
  const resGsf = ok ? (com ? fp * (stories - com.f1) : gsf) : 0;
  return { fp: ok ? fp : 0, gsf, large, eff, units: INT(resGsf * eff / unitNsf),
    nsfA: ok ? fp * eff * (stories - (com ? com.f1 : 0)) : 0, nsfB: ok && !com ? fp * eff * g.bsmt : 0,
    comGsf, resGsf, comShare: gsf > 0 ? comGsf / gsf : 0 };
}

/** Itemized development (soft) cost per gross sf, excluding financing. */
export const SOFT_ITEMS = ["sDesign", "sCons", "sClose", "sCont"];
export function devSoft(g) { return SOFT_ITEMS.reduce((a, k) => a + (g[k] || 0), 0); }
/**
 * Share of the design / pre-construction (pre-development) cost per gsf a building of this size pays:
 * 100% up to g.preScaleLo gross sf, falling linearly to (1 - g.preScaleCut) at g.preScaleHi and above, then a further
 * g.preCut2 off, sliding in from g.preCut2Lo to g.preCut2Hi gross sf. Financing is not part of it.
 */
/** Hard cost $/gsf taken off for size: 0 up to g.hardScaleLo gross sf, rising linearly to g.hardCut at g.hardScaleHi and above. */
export function hardCutAt(g, gsf) {
  const lo = g.hardScaleLo ?? 10000, hi = g.hardScaleHi ?? 25000, cut = g.hardCut || 0;
  if (!cut || gsf <= lo) return 0;
  if (gsf >= hi || hi <= lo) return cut;
  return cut * (gsf - lo) / (hi - lo);
}
export function preScale(g, gsf) {
  const lo = g.preScaleLo ?? 10000, hi = g.preScaleHi ?? 25000;
  // g.sDesignBig: the design / pre-con $/gsf at hi and above (sets the cut); otherwise g.preScaleCut
  const cut = g.sDesignBig != null && g.sDesign > 0 ? Math.max(0, 1 - g.sDesignBig / g.sDesign) : g.preScaleCut ?? 0;
  const f1 = !cut || !(gsf > lo) ? 1 : gsf >= hi ? 1 - cut : 1 - cut * (gsf - lo) / (hi - lo);
  // second cut for the largest buildings: a further g.preCut2 off, from g.preCut2Lo gsf to the full cut at g.preCut2Hi
  const c2 = g.preCut2 || 0, lo2 = g.preCut2Lo ?? 25000, hi2 = g.preCut2Hi ?? 50000;
  const f2 = !c2 || !(gsf > lo2) ? 1 : gsf >= hi2 || hi2 <= lo2 ? 1 - c2 : 1 - c2 * (gsf - lo2) / (hi2 - lo2);
  return f1 * f2;
}

/** Construction months for a building of n units: bmSmall up to projSmall units, bmLarge from projLarge units, linear between. */
export function buildMonthsFor(g, n) {
  if (n <= g.projSmall) return g.bmSmall;
  if (n >= g.projLarge) return g.bmLarge;
  return g.bmSmall + (g.bmLarge - g.bmSmall) * (n - g.projSmall) / (g.projLarge - g.projSmall);
}
/** Share of the large-building schedule (g.bmBig, g.sellBig) a building of this gross sf takes: 0 up to timeScaleLo, 1 from timeScaleHi. */
export function timeScale(g, gsf) {
  const lo = g.timeScaleLo ?? 10000, hi = g.timeScaleHi ?? 25000;
  if (g.bmBig == null && g.sellBig == null) return 0;
  if (!(gsf > lo)) return 0;
  return gsf >= hi || hi <= lo ? 1 : (gsf - lo) / (hi - lo);
}
/** Construction and sell-out months for a building of n units and this gross sf. */
export function scheduleFor(g, n, gsf = 0) {
  const t = timeScale(g, gsf), bmU = buildMonthsFor(g, n);
  const build = t && g.bmBig > bmU ? bmU + (g.bmBig - bmU) * t : bmU;
  const sell = t && g.sellBig > g.sellMonths ? g.sellMonths + (g.sellBig - g.sellMonths) * t : g.sellMonths;
  return { build, sell };
}
/** Annual cost of equity: SOFR + g.eqSpread when a spread is set, otherwise the flat g.equityRate. */
export function eqRate(g) { return g.eqSpread != null ? (g.sofr || 0) + g.eqSpread : g.equityRate; }

/**
 * Cost model. For a given building, total cost = kL * land + kB * gsf.
 * "flat" mode is the workbook: land + gsf * (hard + soft), whatever the size.
 * "itemized" mode: hard + itemized development soft cost, plus financing over a timeline of
 *   pre-development (site studies + permitting), construction (months by unit count), then sell-out / lease-up:
 *   land loan = landLtv * land, outstanding the whole timeline; land equity carried the whole timeline;
 *   construction loan = ltc * (hard + soft), drawn evenly during construction (average half), fully out while selling;
 *   equity funds the rest of hard + soft first: the design / pre-construction soft cost is spent during
 *   pre-development and carried the whole timeline, the remaining equity from the start of construction;
 *   interest at prime + spread (simple), a debtFee once on each loan; equity charged equityRate per year,
 *   compounded, if eqInCost = 1.
 * cp.at(units, gsf) returns the coefficients for a building of that many units and gross sf (cached);
 * the design / pre-construction cost per gsf scales down with size (preScale).
 */
export function costParams(g) {
  if (g.costMode !== "itemized") {
    const kB = g.hard + g.soft;
    const kB0 = kB - g.hard * (g.permitFee || 0) * (g.permitCut || 0); // building permit fee cut
    const c = { kL: 1, kB: kB0, months: null };
    const at = (u, gsf, share = 0) => (share ? { kL: 1, kB: kB0 - share * (g.hard - (g.comHard ?? g.hard)), months: null } : c);
    return { itemized: false, hard: g.hard, soft: g.soft, kB: kB0, at };
  }
  const soft = devSoft(g);
  const rate = g.prime + g.debtSpread;
  // planning-board projects (g.pbForce, or gross sf at least g.pbGsf) take g.pbMonths (+ g.pbExtra) of permitting after design
  const permitFor = (gsf) => (g.pbForce || (g.pbGsf > 0 && gsf >= g.pbGsf) ? (g.pbMonths ?? 12) + (g.pbExtra || 0) : g.permitMonths);
  const er = eqRate(g);
  const eqF = (mo) => (g.eqInCost ? Math.pow(1 + er, mo / 12) - 1 : 0);
  const cache = new Map();
  // share: part of the gross sf that is commercial space, built at g.comHard per gsf instead of the residential hard cost
  const at = (units, gsf = 0, share = 0) => {
    const { build: bm, sell } = scheduleFor(g, units, gsf), f = preScale(g, gsf), permit = permitFor(gsf), pre = g.siteMonths + permit;
    const hc = hardCutAt(g, gsf), key = `${bm}|${sell}|${f}|${permit}|${hc}|${share}`;
    if (cache.has(key)) return cache.get(key);
    const total = pre + bm + sell, fromBuild = bm + sell;
    const design = (g.sDesign || 0) * f;
    let softB = soft - (g.sDesign || 0) + design;
    const hard = share ? (g.hard - hc) * (1 - share) + (g.comHard ?? g.hard - hc) * share : g.hard - hc;
    // the building permit fee (g.permitFee of construction cost) sits in sCons; g.permitCut of it is waived
    softB -= hard * (g.permitFee || 0) * (g.permitCut || 0);
    const dev = hard + softB;
    const land = { int: g.landLtv * rate * total / 12, fee: g.landLtv * g.debtFee, eq: (1 - g.landLtv) * eqF(total) };
    const loan = g.ltc * dev, equity = dev - loan;
    const preSpend = Math.min(design, equity);
    const build = { // $ per gross sf
      int: loan * rate * (0.5 * bm + sell) / 12,
      fee: loan * g.debtFee,
      eq: preSpend * eqF(total) + (equity - preSpend) * eqF(fromBuild),
    };
    const c = {
      months: { pre, site: g.siteMonths, permit, build: bm, sell, total, pb: permit !== g.permitMonths }, soft: softB, hard, preScale: f,
      land, build,
      kL: 1 + land.int + land.fee + land.eq,
      kB: dev + build.int + build.fee + build.eq,
      // rentals (g.rentEqSoftOnly): the equity return is charged on soft costs only, per gsf
      eqSoft: design * eqF(total) + (softB - design) * eqF(fromBuild),
    };
    cache.set(key, c);
    return c;
  };
  return { itemized: true, hard: g.hard, soft, rate, eqRate: er, at };
}
/** Cost stack for one building (for display). */
/** Extra hard cost per gsf for a building of this many stories: g.midHardPrem at 5-6 stories, g.hiHardPrem above 6. */
export function heightPrem(g, stories) { return stories > 6 ? g.hiHardPrem || 0 : stories >= 5 ? g.midHardPrem || 0 : 0; }
/** Cost parameters for a building of this height (hard cost plus its height premium). */
export function costParamsAt(g, stories) { const x = heightPrem(g, stories); return x ? costParams({ ...g, hard: g.hard + x }) : costParams(g); }
/** Cost parameters for the lower and the taller option. */
export function heightCosts(g) {
  const cp = costParamsAt(g, g.storiesLo);
  return { cp, cpHi: heightPrem(g, g.storiesHi) === heightPrem(g, g.storiesLo) ? cp : costParamsAt(g, g.storiesHi) };
}

export function costStack(land, gsf, units, cp, share = 0) {
  if (!cp.itemized) { const soft = gsf * cp.soft, hard = gsf * (cp.at(units, gsf, share).kB - cp.soft); return { land, hard, soft, interest: 0, fees: 0, equity: 0, total: land + hard + soft, months: null }; }
  const c = cp.at(units, gsf, share), soft = gsf * c.soft, hardT = gsf * c.hard;
  const interest = land * c.land.int + gsf * c.build.int;
  const fees = land * c.land.fee + gsf * c.build.fee;
  const equity = land * c.land.eq + gsf * c.build.eq;
  return { land, hard: hardT, soft, interest, fees, equity, total: land + hardT + soft + interest + fees + equity, months: c.months };
}
const totalCost = (land, gsf, units, cp, share = 0) => { const c = cp.at(units, gsf, share); return c.kL * land + c.kB * gsf; };
/** Stabilized value of a building's commercial space: comGsf leased triple net at g.comRent per sf a year, capped at g.comCap. */
export function comValue(b, g) { return b.comGsf > 0 ? b.comGsf * g.comRent / g.comCap : 0; }

/**
 * Viability test. "poc" (workbook): profit on cost >= hurdle. "min" (default with itemized financing):
 * profit after all debt and equity costs >= max(minProfit, minProfitPct x total cost).
 * Returned as the profit on cost a building of this total cost must reach.
 */
export function reqPoc(cost, g, hurdle = g.hurdle) {
  if (g.profitTest !== "min") return hurdle;
  return cost > 0 ? Math.max(g.minProfit, g.minProfitPct * cost) / cost : Infinity;
}
export function testLabel(g, hurdle = g.hurdle) {
  return g.profitTest === "min" ? `Profit ≥ greater of $${g.minProfit < 1e6 ? `${Math.round(g.minProfit / 1e3)}k` : `${(g.minProfit / 1e6).toFixed(g.minProfit % 1e6 ? 2 : 0)}M`} or ${Math.round(g.minProfitPct * 1000) / 10}% of cost` : `Profit on cost ≥ ${Math.round(hurdle * 1000) / 10}%`;
}
/** Residual land value: the land price at which this building just passes the test. */
export function residualLand(rev, gsf, units, cp, g, hurdle = g.hurdle) {
  const c = cp.at(units, gsf);
  if (g.profitTest !== "min") return (rev / (1 + hurdle) - gsf * c.kB) / c.kL;
  return Math.min((rev / (1 + g.minProfitPct) - gsf * c.kB) / c.kL, (rev - g.minProfit - gsf * c.kB) / c.kL);
}

/**
 * Rental operating costs for a year of effective revenue egi (after vacancy) and n units. With g.opexPct (default)
 * opex is that share of egi, plus reserves per unit, plus property tax at g.rentTaxRate on the stabilized value;
 * value = (egi - opex - reserves) / (cap rate + tax rate). Without it, the older flat g.opexUnit per unit (tax included).
 */
export function rentOps(g, egi, n) {
  const res = n * (g.reserveUnit || 0);
  if (g.opexPct == null) { const opex = n * (g.opexUnit + (g.reserveUnit || 0)), noi = egi - opex; return { opex, tax: 0, noi, value: noi / g.capRate }; }
  const ox = egi * g.opexPct, tr = g.rentTaxRate || 0, value = (egi - ox - res) / (g.capRate + tr), tax = value * tr;
  return { opex: ox + res, tax, noi: egi - ox - res - tax, value };
}
/** Rental economics per net sf per year at a market rent of rentPsf ($/nsf/yr): egi, opex, tax, noi, value. */
export function rentPsfEcon(g, rentPsf) {
  const egi = rentPsf * (1 - g.vacancy), o = rentOps(g, egi, 1 / g.rentUnitNsf);
  return { egi, ...o };
}

/** Plain-English description of the rental operating costs, for answers and notes. */
export function opexWords(g) {
  if (g.opexPct == null) return `$${Math.round(g.opexUnit + (g.reserveUnit || 0)).toLocaleString("en-US")} per unit of operating cost and reserves`;
  return `${Math.round(g.opexPct * 1000) / 10}% of revenue for operating costs, $${Math.round(g.reserveUnit || 0).toLocaleString("en-US")} per unit of reserves and property tax at $${(g.rentTaxRate * 1000).toFixed(2)} per $1,000 of value`;
}

/** Rental operating statement and stabilized value for one building. */
export function rentalOption(b, lot, g, iz, cp, up = 1) {
  const rentPsf = (lot.rent || 0) * 12 / g.rentUnitNsf; // $ per net sf per year, above grade
  const gprMkt = (b.nsfA + b.nsfB * (1 - g.bsmtRentDisc)) * rentPsf;
  const izLoss = gprMkt * iz * g.izRentDisc;
  const gpr = gprMkt - izLoss;
  const vac = gpr * g.vacancy;
  const egi = gpr - vac;
  const ro = rentOps(g, egi, b.units), comNoi = (b.comGsf || 0) * (g.comRent || 0); // commercial rent is triple net
  const { opex, tax } = ro, noi = ro.noi + comNoi, value = ro.value + (comNoi ? comNoi / g.comCap : 0);
  const rev = value * (1 - g.rentSaleCost) * abUp(up, value, lot);
  let cost = totalCost(lot.land, b.gsf, b.units, cp, b.comShare || 0), eqCost = 0; // eqCost: the equity return inside cost
  if (cp.itemized && b.gsf > 0) {
    const c = cp.at(b.units, b.gsf, b.comShare || 0);
    eqCost = lot.land * c.land.eq + b.gsf * c.build.eq;
    if (g.rentEqSoftOnly) { cost += b.gsf * c.eqSoft - eqCost; eqCost = b.gsf * c.eqSoft; }
  }
  const poc = b.gsf > 0 ? (rev - cost) / cost : -1;
  // yield on cost leaves out the equity return: total cost still includes it (and so does profit on cost)
  const yoc = b.gsf > 0 ? noi / (cost - eqCost) : -1;
  const pass = b.gsf > 0 && (g.rentTest === 1 ? yoc >= g.capRate + g.yocSpread : poc >= reqPoc(cost, g, g.rentHurdle));
  return { rentPsf, gprMkt, izLoss, gpr, vac, egi, opex, tax, comNoi, noi, value, rev, cost, eqCost, profit: rev - cost, poc, yoc, pass };
}

/**
 * Keep the existing building and add on to it (lot.liv = existing living area, treated as above-grade gross sf).
 * The existing footprint is estimated as liv / g.exStories. The addition fills the no-inclusionary envelope
 * (the setback footprint, above grade only) outward, and, if g.addUp, one more floor on top: never more than
 * one floor above the existing height, nor above the lower option's stories. The land is already owned, so land cost is zero; hard cost carries g.addHardPrem.
 * With capLo, the addition stays under the inclusionary trigger (under smallUnits new units and smallGsf).
 * proForma uses it only on parcels where no teardown option is viable.
 */
export function additionOption(lot, s, g, fpLo, cp) {
  const liv = lot.liv || 0;
  if (!g.addOn || !(liv > 0) || !(fpLo > 0)) return null;
  const exSt = Math.max(1, g.exStories || 2.5), exFp = liv / exSt;
  // height after the addition: the existing height, plus at most one floor (if g.addUp), never above storiesLo
  const h = Math.min(g.storiesLo, exSt + (g.addUp ? 1 : 0));
  const out = Math.max(0, fpLo - exFp) * Math.min(exSt, g.storiesLo);
  let gsf = Math.max(0, fpLo * h - liv);
  const eff = effFor(g, h, true);
  if (g.capLo) gsf = Math.min(gsf, g.smallGsf - 1, (g.smallUnits * g.unitNsf) / eff - 1e-6);
  const units = INT(gsf * eff / g.unitNsf);
  if (units < 1) return { gsf, units: 0, eff, nsf: 0, rev: 0, cost: 0, profit: 0, poc: -1, viable: 0, exFp, out };
  const nsf = gsf * eff;
  const rev = nsf * lot.pa * (1 - g.saleCost) * (lot.upLo || 1);
  const cost = gsf * (cp.at(units, gsf).kB + g.hard * (g.addHardPrem || 0));
  const poc = (rev - cost) / cost;
  return { gsf, units, eff, nsf, rev, cost, profit: rev - cost, poc, viable: poc >= reqPoc(cost, g) ? 1 : 0, exFp, out };
}

/**
 * Tax-abatement uplift on a building's value (citywide view). u = 1 + the abatement's worth as a share of value if the
 * whole bill were abated. With lot.abAv set, only the tax on value above the existing assessed value is abated, so the
 * uplift shrinks to (u - 1) x (1 - abAv / value) and is nothing where the new building is worth no more than today's.
 */
export function abUp(u, value, lot) {
  if (!(u > 1) || lot.abAv == null) return u;
  return value > 0 ? 1 + (u - 1) * Math.max(0, 1 - lot.abAv / value) : 1;
}

/**
 * Full pro forma for one lot under one scenario. The condo part mirrors columns V..CM of the
 * workbook exactly; the rental part is an added income-approach pro forma.
 * lot = {w, d, area, land, pa, pb, rent}. g.tenure picks which result "cases" reports.
 * opts.force6 = true lets the archetype explorer evaluate 6 stories below the lot minimum.
 */
export function proForma(lot, s, g, opts = {}) {
  const fp = floorplate(lot.w, lot.d, lot.area, s);
  // citywide view: the taller (inclusionary) option may use a different setback envelope (opts.sHi)
  const fpH = opts.sHi ? floorplate(lot.w, lot.d, lot.area, opts.sHi) : fp;
  const upLo = lot.upLo || 1, upHi = lot.upHi || 1; // tax-abatement value uplift on revenue (citywide view)
  const cp = opts.cp || costParamsAt(g, g.storiesLo);
  const ok6 = (opts.force6 || lot.area >= g.lotThresh) && fpH > 0;

  // ---- condo for sale (workbook logic)
  // Lower option has no inclusionary units, so (capLo) it is held under the inclusionary trigger.
  const cap = !!g.capLo;
  // lot.com: ground-floor commercial space (g.comF1 of the first floor, g.comFb of the basement), leased triple net
  const com = lot.com ? { f1: g.comF1 ?? 0.8, fb: g.comFb ?? 0.5 } : null;
  const fp4 = cap ? underTriggerFp(fp, g.storiesLo, g.unitNsf, g, s) : fp;
  const b4 = building(fp4, g.storiesLo, g.unitNsf, g, true, cap, com);
  const g4 = b4.gsf, e4 = b4.eff, units4 = b4.units;
  const cost4 = totalCost(lot.land, g4, units4, cp, b4.comShare);
  const mkt4r = com ? b4.nsfA * lot.pa + b4.nsfB * lot.pb : fp4 * e4 * (g.storiesLo * lot.pa + g.bsmt * lot.pb), com4r = comValue(b4, g);
  const u4 = abUp(upLo, mkt4r + com4r, lot);
  const mkt4 = mkt4r * u4, com4 = com4r * u4;
  const rev4 = (mkt4 + com4) * (1 - g.saleCost);
  const poc4 = fp > 0 ? (rev4 - cost4) / cost4 : -1;
  const b6 = building(fpH, g.storiesHi, g.unitNsf, g, ok6, false, com);
  const g6 = b6.gsf, e6 = b6.eff, units6 = b6.units;
  // the taller option carries its own height premium (5-6 stories: g.midHardPrem; above 6: g.hiHardPrem)
  const cpH = opts.cpHi || (heightPrem(g, g.storiesHi) === heightPrem(g, g.storiesLo) ? cp : costParamsAt(g, g.storiesHi));
  const cost6 = totalCost(lot.land, g6, units6, cpH, b6.comShare);
  const mkt6r = ok6 ? (com ? b6.nsfA * lot.pa + b6.nsfB * lot.pb : fpH * e6 * (g.storiesHi * lot.pa + g.bsmt * lot.pb)) : 0;
  const com6r = ok6 ? comValue(b6, g) : 0; // commercial value: no inclusionary discount
  // abatement uplift for the taller option depends on its value after the inclusionary discount, so per case
  const u6 = (izk) => abUp(upHi, mkt6r * (1 - izk * g.izDisc) + com6r, lot);
  const mkt6 = mkt6r * u6(g.izA), com6 = com6r * u6(g.izA);

  // ---- rental (same envelope, rental unit size)
  const rb4 = building(cap ? underTriggerFp(fp, g.storiesLo, g.rentUnitNsf, g, s) : fp, g.storiesLo, g.rentUnitNsf, g, true, cap, com);
  const rb6 = building(fpH, g.storiesHi, g.rentUnitNsf, g, ok6, false, com);
  const r4 = rentalOption(rb4, lot, g, 0, cp, lot.upLoR || upLo);
  if (!(fp > 0)) { r4.poc = -1; r4.yoc = -1; r4.pass = false; }

  const add = additionOption(lot, s, g, fp, cp); // full setback envelope; the new floor area itself is held under the trigger

  const iz = { A: g.izA, B: g.izB, C: g.izC };
  const condo = {}, rental = {}, best = {}, size = {};
  const bigN = g.rentalOver ?? 20; // "size" tenure: a building with more than this many units is a rental, otherwise condos
  for (const k of CASES) {
    const rev6 = (mkt6r * (1 - iz[k] * g.izDisc) + com6r) * u6(iz[k]) * (1 - g.saleCost);
    const poc6 = g6 > 0 ? (rev6 - cost6) / cost6 : -1;
    const tall = poc6 > poc4;
    const poc = Math.max(poc4, poc6);
    condo[k] = {
      tenure: "condo", rev6, poc6, tall,
      stories: tall ? g.storiesHi : g.storiesLo,
      units: tall ? units6 : units4,
      gsf: tall ? g6 : g4,
      nsf: (tall ? b6.resGsf : b4.resGsf) * (tall ? e6 : e4),
      comGsf: tall ? b6.comGsf : b4.comGsf,
      poc,
      viable: (tall ? fpH > 0 : fp > 0) && poc >= reqPoc(tall ? cost6 : cost4, g) ? 1 : 0,
      izShare: tall ? iz[k] : 0,
      profit: tall ? rev6 - cost6 : rev4 - cost4,
      cost: tall ? cost6 : cost4,
      rev: tall ? rev6 : rev4,
      add: 0,
    };
    // where no teardown pencils, keep the building and add on to it (extra potential, never replacing a teardown)
    if (add && add.viable && !condo[k].viable) {
      condo[k] = { ...condo[k], tall: false, stories: g.storiesLo, units: add.units, gsf: add.gsf, nsf: add.nsf, poc: add.poc,
        viable: 1, izShare: 0, profit: add.profit, cost: add.cost, rev: add.rev, add: 1 };
    }
    const r6 = rentalOption(rb6, lot, g, iz[k], cpH, lot.upHiR || upHi);
    const rtall = r6.poc > r4.poc;
    const rr = rtall ? r6 : r4, rbb = rtall ? rb6 : rb4;
    rental[k] = {
      tenure: "rental", r6, poc6: r6.poc, tall: rtall,
      stories: rtall ? g.storiesHi : g.storiesLo,
      units: rbb.units, gsf: rbb.gsf, nsf: rbb.resGsf * rbb.eff, comGsf: rbb.comGsf,
      poc: rr.poc, yoc: rr.yoc, noi: rr.noi, value: rr.value,
      viable: (rtall ? fpH > 0 : fp > 0) && rr.pass ? 1 : 0,
      izShare: rtall ? iz[k] : 0,
      profit: rr.profit, cost: rr.cost, rev: rr.rev,
    };
    const c = condo[k], r = rental[k];
    best[k] = (r.viable && !c.viable) || (r.viable === c.viable && r.poc > c.poc) ? r : c;

    // size rule: each height is a rental if its condo version has more than bigN units, condos otherwise;
    // then the better of the two heights, as in "best"
    const rev6k = c.rev6 ?? (mkt6r * (1 - iz[k] * g.izDisc) + com6r) * u6(iz[k]) * (1 - g.saleCost), poc6k = g6 > 0 ? (rev6k - cost6) / cost6 : -1;
    const cLo = { tenure: "condo", tall: false, stories: g.storiesLo, units: units4, gsf: g4, nsf: b4.resGsf * e4, comGsf: b4.comGsf, poc: poc4,
      viable: fp > 0 && poc4 >= reqPoc(cost4, g) ? 1 : 0, izShare: 0, profit: rev4 - cost4, cost: cost4, rev: rev4, add: 0 };
    const cHi = { tenure: "condo", tall: true, stories: g.storiesHi, units: units6, gsf: g6, nsf: b6.resGsf * e6, comGsf: b6.comGsf, poc: poc6k,
      viable: fpH > 0 && g6 > 0 && poc6k >= reqPoc(cost6, g) ? 1 : 0, izShare: iz[k], profit: rev6k - cost6, cost: cost6, rev: rev6k, add: 0 };
    const rOpt = (rb, ro, tall) => ({ tenure: "rental", tall, stories: tall ? g.storiesHi : g.storiesLo, units: rb.units, gsf: rb.gsf, nsf: rb.resGsf * rb.eff, comGsf: rb.comGsf,
      poc: ro.poc, yoc: ro.yoc, noi: ro.noi, value: ro.value, viable: (tall ? fpH > 0 : fp > 0) && rb.gsf > 0 && ro.pass ? 1 : 0,
      izShare: tall ? iz[k] : 0, profit: ro.profit, cost: ro.cost, rev: ro.rev });
    const lo = units4 > bigN ? rOpt(rb4, r4, false) : cLo;
    const hi = g6 > 0 ? (units6 > bigN ? rOpt(rb6, r6, true) : cHi) : null;
    let sz = !hi || !((hi.viable && !lo.viable) || (hi.viable === lo.viable && hi.poc > lo.poc)) ? lo : hi;
    if (add && add.viable && !sz.viable) sz = { ...cLo, units: add.units, gsf: add.gsf, nsf: add.nsf, poc: add.poc, viable: 1, profit: add.profit, cost: add.cost, rev: add.rev, add: 1 };
    size[k] = { ...sz, rev6: rev6k, poc6: hi ? hi.poc : -1, r6 };
  }
  const t = g.tenure === "rental" ? rental : g.tenure === "best" ? best : g.tenure === "size" ? size : condo;
  return {
    fp, ok6, cp, cpHi: cpH,
    lo: { fp: fp4, capped: cap && fp4 < fp - 1e-6, gsf: g4, large: b4.large, eff: e4, units: units4, cost: cost4, mkt: mkt4, com: com4, comGsf: b4.comGsf, rev: rev4, poc: poc4 },
    hi: { gsf: g6, large: b6.large, eff: e6, units: units6, cost: cost6, mkt: mkt6, com: com6, comGsf: b6.comGsf },
    rlo: { ...rb4, ...r4 }, rhi: { ...rb6 }, add,
    cases: t, condo, rental, best, size,
  };
}

export function lotOf(P, i, p) {
  const z = p.zips[P.zip[i]];
  return {
    w: P.w[i], d: P.d[i], area: P.area[i], liv: P.liv[i],
    land: P.av[i] * (1 + p.globals.landPrem),
    pa: z ? z.above : 0, pb: z ? z.below : 0, rent: z ? z.rent : 0,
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
      nsf: new Float64Array(n), stories: new Int8Array(n), poc: new Float64Array(n), rental: new Uint8Array(n),
      add: new Uint8Array(n),
    };
  }
  const byT = {};
  for (const t of TENURES) {
    byT[t] = {};
    for (const k of CASES) byT[t][k] = { viable: new Uint8Array(n), units: new Int32Array(n), gsf: new Float64Array(n), rental: new Uint8Array(n) };
  }
  const { cp, cpHi } = heightCosts(p.globals);
  for (let i = 0; i < n; i++) {
    const r = proForma(lotOf(P, i, p), s, p.globals, { cp, cpHi });
    fp[i] = r.fp;
    for (const k of CASES) {
      const c = r.cases[k], o = out[k];
      o.viable[i] = c.viable; o.units[i] = c.units; o.gsf[i] = c.gsf; o.nsf[i] = c.nsf;
      o.stories[i] = c.stories; o.poc[i] = c.poc; o.rental[i] = c.tenure === "rental" ? 1 : 0; o.add[i] = c.add ? 1 : 0;
      for (const t of TENURES) {
        const ct = r[t][k], bt = byT[t][k];
        bt.viable[i] = ct.viable; bt.units[i] = ct.units; bt.gsf[i] = ct.gsf; bt.rental[i] = ct.tenure === "rental" ? 1 : 0;
      }
    }
  }
  return { fp, cases: out, byT };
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
  // Baseline: current zoning is compared at today's inclusionary rule (globals.baseCase, Case A = 20%)
  // whatever case the proposal is shown under. baseCase null = same case on both sides (the workbook).
  const baseK = CASES.includes(p.globals.baseCase) ? p.globals.baseCase : null;
  const res = { cases: {}, cur: A, prop: B, inc, status: {}, baseK };
  for (const k of CASES) {
    const ca = A.cases[baseK || k], cb = B.cases[k];
    const st = new Uint8Array(P.n);
    const s = {
      included: 0, viableCur: 0, viableProp: 0, lost: 0, gained: 0,
      unitsLost: 0, unitsLostPropEnvelope: 0, unitsGained: 0, unitsCur: 0, unitsProp: 0,
      gsfCur: 0, gsfProp: 0, gsfLost: 0, nsfCur: 0, nsfProp: 0, capCur: 0, capProp: 0,
      unitsCapCur: 0, unitsCapProp: 0,
      sixCur: 0, sixProp: 0, addCur: 0, addProp: 0, unitsAddCur: 0, unitsAddProp: 0, excluded: 0, unbuildableCur: 0, unbuildableProp: 0, rentalCur: 0, rentalProp: 0, rentalUnitsCur: 0, rentalUnitsProp: 0,
    };
    for (let i = 0; i < P.n; i++) {
      if (!inc[i]) { st[i] = STATUS.EXCLUDED; s.excluded++; continue; }
      s.included++;
      const vA = ca.viable[i], vB = cb.viable[i];
      if (A.fp[i] <= 0) s.unbuildableCur++;
      if (B.fp[i] <= 0) s.unbuildableProp++;
      s.capCur += ca.gsf[i]; s.capProp += cb.gsf[i];
      s.unitsCapCur += ca.units[i]; s.unitsCapProp += cb.units[i];
      if (vA && ca.rental[i]) { s.rentalCur++; s.rentalUnitsCur += ca.units[i]; }
      if (vB && cb.rental[i]) { s.rentalProp++; s.rentalUnitsProp += cb.units[i]; }
      if (vA) {
        s.viableCur++; s.unitsCur += ca.units[i]; s.gsfCur += ca.gsf[i]; s.nsfCur += ca.nsf[i];
        if (ca.add[i]) { s.addCur++; s.unitsAddCur += ca.units[i]; } else if (ca.stories[i] === hi) s.sixCur++;
      }
      if (vB) {
        s.viableProp++; s.unitsProp += cb.units[i]; s.gsfProp += cb.gsf[i]; s.nsfProp += cb.nsf[i];
        if (cb.add[i]) { s.addProp++; s.unitsAddProp += cb.units[i]; } else if (cb.stories[i] === hi) s.sixProp++;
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
  // condo vs rental vs best, same envelopes
  res.tenure = {};
  for (const k of CASES) {
    res.tenure[k] = {};
    for (const t of TENURES) {
      const a2 = A.byT[t][baseK || k], b2 = B.byT[t][k];
      const o = { viableCur: 0, viableProp: 0, unitsCur: 0, unitsProp: 0, gsfCur: 0, gsfProp: 0, lost: 0, rentalCur: 0, rentalProp: 0 };
      for (let i = 0; i < P.n; i++) {
        if (!inc[i]) continue;
        if (a2.viable[i]) { o.viableCur++; o.unitsCur += a2.units[i]; o.gsfCur += a2.gsf[i]; if (a2.rental[i]) o.rentalCur++; }
        if (b2.viable[i]) { o.viableProp++; o.unitsProp += b2.units[i]; o.gsfProp += b2.gsf[i]; if (b2.rental[i]) o.rentalProp++; }
        if (a2.viable[i] && !b2.viable[i]) o.lost++;
      }
      res.tenure[k][t] = o;
    }
  }
  return res;
}

/** Break a compare() result down by a grouping function i -> key. */
export function breakdown(P, cmp, keyFn, k) {
  const ca = cmp.cur.cases[cmp.baseK || k], cb = cmp.prop.cases[k], st = cmp.status[k];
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
  for (const k of CASES) out[k] = { viable: 0, units: 0, gsf: 0, nsf: 0, six: 0, add: 0, addUnits: 0, capGsf: 0, capUnits: 0 };
  for (let i = 0; i < P.n; i++) {
    if (!inc[i]) continue;
    if (E.fp[i] <= 0) out.unbuildable++;
    for (const k of CASES) {
      const c = E.cases[k], o = out[k];
      o.capGsf += c.gsf[i]; o.capUnits += c.units[i];
      if (c.viable[i]) {
        o.viable++; o.units += c.units[i]; o.gsf += c.gsf[i]; o.nsf += c.nsf[i];
        if (c.add[i]) { o.add++; o.addUnits += c.units[i]; } else if (c.stories[i] === hi) o.six++;
      }
    }
  }
  return out;
}

/**
 * Set a setback minimum. When it goes DOWN and the minimums now add to less than the sum-to rule,
 * the sum-to comes down to match (front + rear, or 2 x side). Raising a minimum leaves the sum-to alone.
 * This is how the input sliders behave, so sweeps match them.
 */
export function lowerMin(s, key, v) {
  const old = s[key];
  s[key] = v;
  if (v >= old) return;
  if (key === "frontMin" || key === "rearMin") {
    const sum = s.frontMin + s.rearMin;
    if (sum < s.frSum) s.frSum = sum;
  } else if (key === "sideMin") {
    if (2 * v < s.sideSum) s.sideSum = 2 * v;
  }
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
  // front/rear minimums keep the scenario's front+rear sum-to rule, as the workbook does
  front: { label: "Front setback minimum", unit: "ft", scope: "scenario",
    set: (p, s, v) => { lowerMin(s, "frontMin", v); }, get: (p, s) => s.frontMin },
  rear: { label: "Rear setback minimum", unit: "ft", scope: "scenario",
    set: (p, s, v) => { lowerMin(s, "rearMin", v); }, get: (p, s) => s.rearMin },
  sideMinOnly: { label: "Side setback minimum (each side)", unit: "ft", scope: "scenario",
    set: (p, s, v) => { lowerMin(s, "sideMin", v); }, get: (p, s) => s.sideMin },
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
  soft: { label: "Soft cost (flat, workbook mode)", unit: "usd", scope: "global", set: (p, s, v) => { p.globals.soft = v; }, get: (p) => p.globals.soft },
  devSoft: { label: "Development soft cost", unit: "usd", scope: "global",
    set: (p, s, v) => { const g = p.globals, t = devSoft(g); for (const k of SOFT_ITEMS) g[k] = t > 0 ? g[k] * v / t : v / SOFT_ITEMS.length; }, get: (p) => devSoft(p.globals) },
  prime: { label: "Prime rate", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.prime = v; }, get: (p) => p.globals.prime },
  equityRate: { label: "Cost of equity spread over SOFR", unit: "pct", scope: "global", set: (p, s, v) => { if (p.globals.eqSpread != null) p.globals.eqSpread = v; else p.globals.equityRate = v; }, get: (p) => p.globals.eqSpread ?? p.globals.equityRate },
  ltc: { label: "Construction leverage (loan to cost)", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.ltc = v; }, get: (p) => p.globals.ltc },
  landLtv: { label: "Land debt share", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.landLtv = v; }, get: (p) => p.globals.landLtv },
  bmLarge: { label: "Construction months, larger projects", unit: "mo", scope: "global", set: (p, s, v) => { p.globals.bmLarge = v; }, get: (p) => p.globals.bmLarge },
  bmSmall: { label: "Construction months, small projects", unit: "mo", scope: "global", set: (p, s, v) => { p.globals.bmSmall = v; }, get: (p) => p.globals.bmSmall },
  permitMonths: { label: "Permitting period", unit: "mo", scope: "global", set: (p, s, v) => { p.globals.permitMonths = v; }, get: (p) => p.globals.permitMonths },
  price: { label: "Sale prices (all zips, % of input)", unit: "pctx", scope: "global",
    set: (p, s, v, base) => { for (const z in p.zips) { p.zips[z].above = base.zips[z].above * v; p.zips[z].below = base.zips[z].below * v; } },
    get: () => 1 },
  minProfit: { label: "Minimum developer profit ($)", unit: "usd", scope: "global", set: (p, s, v) => { p.globals.minProfit = v; }, get: (p) => p.globals.minProfit },
  minProfitPct: { label: "Minimum developer profit (% of cost)", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.minProfitPct = v; }, get: (p) => p.globals.minProfitPct },
  hurdle: { label: "Profit-on-cost hurdle", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.hurdle = v; }, get: (p) => p.globals.hurdle },
  unitNsf: { label: "Average unit size", unit: "sf", scope: "global", set: (p, s, v) => { p.globals.unitNsf = v; }, get: (p) => p.globals.unitNsf },
  saleCost: { label: "Sales cost", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.saleCost = v; }, get: (p) => p.globals.saleCost },
  landPrem: { label: "Land premium over assessed value", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.landPrem = v; }, get: (p) => p.globals.landPrem },
  rent: { label: "Rents (all zips, % of input)", unit: "pctx", scope: "global", rental: true,
    set: (p, s, v, base) => { for (const z in p.zips) p.zips[z].rent = base.zips[z].rent * v; }, get: () => 1 },
  capRate: { label: "Cap rate", unit: "pct", scope: "global", rental: true, set: (p, s, v) => { p.globals.capRate = v; }, get: (p) => p.globals.capRate },
  opexUnit: { label: "Operating expenses per unit", unit: "usd", scope: "global", rental: true, set: (p, s, v) => { p.globals.opexUnit = v; }, get: (p) => p.globals.opexUnit },
  opexPct: { label: "Operating expenses (% of revenue after vacancy)", unit: "pct", scope: "global", rental: true, set: (p, s, v) => { p.globals.opexPct = v; }, get: (p) => p.globals.opexPct },
  vacancy: { label: "Vacancy and credit loss", unit: "pct", scope: "global", rental: true, set: (p, s, v) => { p.globals.vacancy = v; }, get: (p) => p.globals.vacancy },
  rentUnitNsf: { label: "Rental average unit size", unit: "sf", scope: "global", rental: true, set: (p, s, v) => { p.globals.rentUnitNsf = v; }, get: (p) => p.globals.rentUnitNsf },
  izRentDisc: { label: "Inclusionary rent discount", unit: "pct", scope: "global", rental: true, set: (p, s, v) => { p.globals.izRentDisc = v; }, get: (p) => p.globals.izRentDisc },
  rentHurdle: { label: "Rental profit-on-cost hurdle", unit: "pct", scope: "global", rental: true, set: (p, s, v) => { p.globals.rentHurdle = v; }, get: (p) => p.globals.rentHurdle },
  effLarge: { label: "Efficiency, large building", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.effLarge = v; }, get: (p) => p.globals.effLarge },
  eff5: { label: "Efficiency, 5 stories and over", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.eff5 = v; }, get: (p) => p.globals.eff5 },
  eff4: { label: "Efficiency, 4 stories and under", unit: "pct", scope: "global", set: (p, s, v) => { p.globals.eff4 = v; }, get: (p) => p.globals.eff4 },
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
/** Percentile (0-1) with linear interpolation. */
export function quantile(arr, q) {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y), pos = (a.length - 1) * q, lo = Math.floor(pos);
  return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (pos - lo);
}

function summarizeGroup(P, idx, base) {
  const zc = {};
  for (const i of idx) zc[P.zip[i]] = (zc[P.zip[i]] || 0) + 1;
  const zip = Object.entries(zc).sort((a, b) => b[1] - a[1])[0][0];
  const cc = {};
  for (const i of idx) { const c = P.classes[P.cls[i]]; cc[c] = (cc[c] || 0) + 1; }
  const area = base.area || base.w * base.d;
  const psf = idx.map((i) => P.av[i] / Math.max(1, P.area[i])), avs = idx.map((i) => P.av[i]);
  const landPsf = median(psf);
  return {
    ...base, area, count: idx.length, zip, zips: zc,
    topClass: Object.entries(cc).sort((a, b) => b[1] - a[1])[0][0],
    landPsf, land: landPsf * area,
    medianAv: median(avs), avP20: quantile(avs, 0.2), avP80: quantile(avs, 0.8),
    landPsfP20: quantile(psf, 0.2), landPsfP80: quantile(psf, 0.8),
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
