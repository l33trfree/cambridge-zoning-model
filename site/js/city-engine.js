// Citywide zoning scenarios: every Cambridge parcel, every zoning district, overlays and PUDs.
// Reuses the C-1 pro forma (engine.js) parcel by parcel, with district-specific heights, envelopes,
// minimum lot size, inclusionary share and tax-abatement uplift. Pure functions, no DOM.
import * as E from "./engine.js";

// ------------------------------------------------------------------ district rules (baseline)
// lo = stories of the no-inclusionary option (held under the 10-unit / 10,000 sf trigger, as in the C-1 model)
// hi = stories of the inclusionary option; minLot = lot area needed for the hi option (sf)
// env = setback envelope: "res" = residence-district setbacks (C-1 current / CDD proposed), "com" = commercial envelope
// src = where the number comes from; anything marked GUESS needs checking against the ordinance.
export const FAMILIES = {
  res1: "Residence C-1 (incl. former A-1, A-2, B, C)",
  resHi: "Higher-density residence (C-1A to C-3B)",
  bus: "Business (BA, BB, BC)",
  mas: "Mass Ave corridor (MAS)",
  cam: "Cambridge St corridor (CAM)",
  off: "Office (O)",
  ind: "Industry (IA, IB)",
  sd: "Special districts (SD, MXD, NP, CRDD, ASD)",
  os: "Open space",
};
const R = (fam, lo, hi, minLot, env, src) => ({ fam, res: fam !== "os", lo, hi, minLot, env, src });
const G = "GUESS";
export const DEFAULT_RULES = {
  "C-1": R("res1", 4, 6, 5000, "res", "2025 multifamily zoning: 4 stories, 6 with inclusionary on lots ≥ 5,000 sf (C-1 workbook)"),
  "C-1A": R("resHi", 4, 6, 5000, "res", `${G}: treated like C-1`),
  "C-2B": R("resHi", 4, 6, 0, "res", `${G}: 45 ft district, 6 with inclusionary`),
  "C-2A": R("resHi", 6, 7, 0, "res", `${G}: ~60-70 ft`),
  "C-2": R("resHi", 6, 9, 0, "res", `${G}: ~85 ft`),
  "C-3": R("resHi", 6, 12, 0, "res", `${G}: ~120 ft`),
  "C-3A": R("resHi", 6, 12, 0, "res", `${G}: ~120 ft`),
  "C-3B": R("resHi", 6, 12, 0, "res", `${G}: ~120 ft`),
  BA: R("bus", 4, 6, 0, "com", `${G}: 6 with inclusionary citywide (2025)`),
  "BA-1": R("bus", 4, 6, 0, "com", G), "BA-2": R("bus", 4, 6, 0, "com", G), "BA-3": R("bus", 4, 6, 0, "com", G), "BA-4": R("bus", 4, 6, 0, "com", G),
  BB: R("bus", 4, 8, 0, "com", `${G}: ~80 ft (Central and Harvard Squares are BB)`),
  "BB-1": R("bus", 4, 8, 0, "com", G), "BB-2": R("bus", 4, 8, 0, "com", G),
  BC: R("bus", 4, 7, 0, "com", G),
  "MAS-6": R("mas", 4, 6, 0, "com", "Ord. 2025-16 (Mass Ave): 6 stories"),
  "MAS-12": R("mas", 4, 12, 0, "com", "Ord. 2025-16: 8 base, 12 with active ground floor (bonus assumed taken)"),
  "MAS-12A": R("mas", 4, 12, 0, "com", "Ord. 2025-16: as MAS-12"),
  "MAS-18": R("mas", 4, 12, 0, "com", "Ord. 2025-16: 12 as of right; 18 in Porter Sq by PUD special permit (not modeled)"),
  "CAM-6": R("cam", 4, 6, 0, "com", "Ord. 2025-17 (Cambridge St): 6 stories"),
  "CAM-10": R("cam", 4, 10, 0, "com", "Ord. 2025-17: 10 with active ground floor (Lechmere)"),
  "CAM-12": R("cam", 4, 12, 0, "com", "Ord. 2025-17: 12 with active ground floor (Webster)"),
  "O-1": R("off", 4, 6, 0, "com", G), "O-2": R("off", 4, 8, 0, "com", G), "O-2A": R("off", 4, 8, 0, "com", G),
  "O-3": R("off", 4, 8, 0, "com", G), "O-3A": R("off", 4, 8, 0, "com", G),
  IA: R("ind", 4, 6, 0, "com", G), "IA-1": R("ind", 4, 6, 0, "com", G), "IA-2": R("ind", 4, 6, 0, "com", G),
  IB: R("ind", 4, 6, 0, "com", G), "IB-1": R("ind", 4, 6, 0, "com", G), "IB-2": R("ind", 4, 6, 0, "com", G),
  OS: R("os", 0, 0, 0, "com", "Open space: no housing"),
};
for (const z of ["SD-1", "SD-2", "SD-3", "SD-4", "SD-4A", "SD-5", "SD-6", "SD-7", "SD-8", "SD-8A", "SD-9", "SD-10(F)", "SD-10(H)", "SD-11", "SD-12", "SD-13", "SD-14", "SD-15", "MXD", "ASD", "NP", "CRDD"])
  DEFAULT_RULES[z] = R("sd", 4, 8, 0, "com", `${G}: special district (Art. 14-17), height varies by subdistrict`);

// ------------------------------------------------------------------ PUD special-permit path and height limits
// Each PUD (or overlay listed in the zoning layer's PUD field) offers a special-permit route: the taller option can go
// to hi stories on a development site of at least min sf, as a planning-board project (a year of permitting after
// design, globals.pbMonths) plus any extra months set here. Combined names
// ("PUD-3/PUD-5") take the most generous component. All heights here are GUESSES from Article 13 unless noted.
const PU = (hi, min, months, src) => ({ on: true, hi, min, months, src });
export const DEFAULT_PUDS = {
  "PUD-1": PU(12, 40000, 0, "GUESS: Art. 13, ~120 ft"),
  "PUD-2": PU(8, 40000, 0, "GUESS: ~85 ft"),
  "PUD-3": PU(12, 40000, 0, "GUESS: ~120 ft"),
  "PUD-3A": PU(12, 40000, 0, "GUESS: ~120 ft"),
  "PUD-4": PU(8, 40000, 0, "GUESS: ~85 ft"), "PUD-4A": PU(8, 40000, 0, "GUESS: ~85 ft"),
  "PUD-4B": PU(8, 40000, 0, "GUESS: ~85 ft"), "PUD-4C": PU(8, 40000, 0, "GUESS: ~85 ft"),
  "PUD-5": PU(8, 40000, 0, "GUESS: ~85 ft"),
  "PUD-6": PU(18, 40000, 0, "GUESS: North Point, ~220 ft"),
  "PUD-7": PU(25, 40000, 0, "GUESS: Volpe site, residential towers"),
  "PUD-8": PU(8, 40000, 0, "GUESS"),
  "PUD-KS": PU(22, 40000, 0, "GUESS: Kendall Square, ~250 ft"),
  "PUD-CDK": PU(12, 40000, 0, "GUESS"),
  "PUD-POR": PU(18, 20000, 0, "Ord. 2025-16: up to 18 stories in Porter Square by PUD special permit; site size GUESS"),
  "AOD-5": PU(8, 40000, 0, "GUESS: Alewife overlay special permit, ~85 ft"),
  "AOD-6": PU(8, 40000, 0, "GUESS: Alewife overlay special permit, ~85 ft"),
  "AOD-Q": PU(8, 40000, 0, "GUESS: Alewife Quadrangle special permit, ~85 ft"),
  MXR: PU(8, 20000, 0, "GUESS: Mixed Use Residential overlay, ~85 ft"),
};
export const HARVARD = "Harvard Square";
// Central Square upzoning options from the city's 2024-26 rezoning study (no petition adopted as of Dec 2026).
// core = commercial-district parcels in the Central Square overlay (the Mass Ave / Main St business core);
// edge = residence-district parcels in the overlay.
export const CSQ_OPTIONS = {
  none: { label: "No upzoning (55 ft, 80 ft by special permit)", src: "Today's Central Square overlay" },
  cdd2024: { label: "CDD recommendation, Oct 2024: 18 core / 8 edge", core: 18, edge: 8, src: "CDD to City Council, Oct 2024 (Crimson, Cambridge Day)" },
  high2024: { label: "July 2024 high option: 22 core / 8 edge", core: 22, edge: 8, src: "CDD test option, July 2024 (Cambridge Day); edge height GUESS" },
  resident: { label: "Resident counterproposal: 12 core / 6 edge", core: 12, edge: 6, src: "Public comment, Oct 2024 (Cambridge Day): ~12 max, most ≤ 6" },
  custom: { label: "Custom heights", src: "Your inputs" },
};
export const DEFAULT_LIMITS = {
  pudOn: true,
  hsqOn: true, hsqCap: 5, // Harvard Square overlay: 60 ft as of right (GUESS: 5 stories at ~12 ft)
  hsqSP: false, hsqSPCap: 7, hsqSPMonths: 0, // special permit to 80 ft (GUESS: 7 stories), extra permitting months
  csqOn: true, csqCap: 5, // Central Square overlay today: 55 ft as of right (~5 stories)
  csqSP: false, csqSPCap: 7, csqSPMonths: 0, // 80 ft by special permit (~7 stories)
  csqCore: 18, csqEdge: 8, // custom option
  towerPrem: 0, // optional extra $/gsf hard cost over 12 stories, on top of the over-6-story premium
};

export const COM_ENV = { frontMin: 0, rearMin: 10, frSum: 0, sideMin: 0, sideSum: 0, cov: 0.9, minDim: 15, izBsmt: 0 };

// Overlay / PUD names that matter to the scenarios
export const CENTRAL = "Central Square";
export const INSTITUTIONAL = ["Harvard, Radcliffe, Lesley", "Massachusetts Institute of Technology", "Episcopal Divinity School", "Matignon School",
  "Cambridge Street Health Center", "Shady Hill School and BB&N School", "Observatory Hill", "Mount Auburn Hospital"];

// Property classes included citywide: private, taxable residential and commercial land. Excluded: condominiums,
// tax-exempt, institutional, public, utility and deed-restricted affordable.
const EXCLUDE = /^(CONDO|AFFORDABLE|Housing Authority|Housing, Other|Private |Church|Charitable|Other|Vacant|Improved|Imprvd|US Gov|DCR|Rectory|PUB UTIL|Utility|Vacnt|Transportation|121 Corp|Cemeter|Hospital|Fraternity|FRAT|DORM|CHILD-CARE|ASSISTED|NURSING|RES-PDV|RES-LAND-IMP|RES LND-IMP PT|RES-UDV-PARK|ELEC|TELE-EXCH|\(no assessor)/i;
export function defaultInclude(classes) { const o = {}; for (const c of classes) o[c] = !EXCLUDE.test(c); return o; }

// ------------------------------------------------------------------ tax abatement
/**
 * Value of a property-tax abatement as a share of the building's value if the whole tax bill (land, existing
 * and new value) at a.rate per $1,000, abated in full for a.full years then phasing out linearly over a.phase
 * years, growing a.growth a year, discounted at a.disc, times the share buyers or investors pay for (a.capture).
 * Where a parcel gets the abatement, its condo sale revenue or stabilized rental value rises by this share.
 */
export function abatementValue(a) {
  let pv = 0;
  const r = a.disc, n = (a.full || 0) + (a.phase || 0);
  for (let t = 1; t <= n; t++) {
    const share = t <= a.full ? 1 : 1 - (t - a.full) / (a.phase + 1);
    pv += share * Math.pow(1 + (a.growth || 0), t - 1) / Math.pow(1 + r, t);
  }
  return (a.rate / 1000) * pv * (a.capture ?? 1);
}
/** Revenue multipliers per option and tenure for an abated parcel. */
export function abatementUps(a) {
  const u = 1 + abatementValue(a);
  return { lo: u, hi: u, loR: u, hiR: u };
}
/** Inclusionary share an abatement of value v pays for: condos (sale discount) and rentals (rent discount, levered by opex). */
export function izEquivalent(v, g, rentPsf) {
  const { egi, noi } = E.rentPsfEcon(g, rentPsf);
  return { condo: v / g.izDisc, rental: noi > 0 ? v / (g.izRentDisc * egi / noi) : 0 };
}

// ------------------------------------------------------------------ parcels
export function prepareCity(raw) {
  const n = raw.n;
  return {
    n, id: raw.id, addr: raw.addr, zip: raw.zip, classes: raw.classes, zones: raw.zones, puds: raw.puds, overlays: raw.overlays,
    cls: Int16Array.from(raw.cls), zone: Int16Array.from(raw.zone), pud: Int16Array.from(raw.pud), ov: raw.ov,
    nhoods: raw.nhoods || [], nh: Int8Array.from(raw.nh || []),
    area: Float64Array.from(raw.area), w: Float64Array.from(raw.w), d: Float64Array.from(raw.d), rect: Float64Array.from(raw.rect),
    av: Float64Array.from(raw.av), units0: Float64Array.from(raw.units0), liv: Float64Array.from(raw.liv), yr: Int16Array.from(raw.yr),
    lat: Float64Array.from(raw.lat), lon: Float64Array.from(raw.lon), zshare: Float64Array.from(raw.zshare),
  };
}

// ------------------------------------------------------------------ scenarios
export const SCEN_KEYS = ["base", "s1", "s2"];
export const DEFAULT_SCENARIOS = {
  base: { name: "Baseline: zoning today", short: "Baseline", cdd: false, iz: 0.2, abate: "none", abateWho: "all", izExempt: false, noMinLot: false, side33: false, central: true, csq: "none" },
  s1: { name: "Scenario 1: 10% IZ in corridors + corridor abatements, CDD amendments, Central Sq 18/8", short: "Scenario 1", cdd: true, iz: 0.1, izWhere: "corridors", abate: "corridors", abateWho: "iz", izExempt: true, noMinLot: false, side33: false, central: true, csq: "cdd2024" },
  s2: { name: "Scenario 2: abatements everywhere (3+3), no minimum lot size, Central Sq 18/8", short: "Scenario 2", cdd: false, iz: 0.2, abate: "all", abateWho: "iz", izExempt: false, noMinLot: true, side33: false, central: true, csq: "cdd2024" },
};
// Corridors defined by overlay districts rather than district families: a parcel in any of an area's overlays counts
// as a corridor parcel for "corridor" abatements, whatever its base district.
export const CORRIDOR_AREAS = {
  freshPond: { label: "Fresh Pond / Alewife Brook Parkway (Parkway overlay)", overlays: ["Parkway", "Concord Avenue Parkway Subdistrict"] },
  alewife: { label: "Alewife (overlay districts AOD-5, AOD-6, AOD-Q)", overlays: ["AOD-5", "AOD-6", "AOD-Q"] },
  memorial: { label: "Memorial Drive (Memorial Drive overlay)", overlays: ["Memorial Drive"] },
};
// Ground-floor commercial on Mass Ave between Harvard Square and Porter Square: on parcels with a Massachusetts Ave
// street number from lo to hi, f1 of the first floor and fb of the basement are leased to commercial tenants triple net
// at rent $/sf a year, valued at cap, built at hard $/gsf (instead of the residential hard cost).
export const MASS_COM = { on: true, lo: 1400, hi: 1880, f1: 0.5, fb: 0.5, hard: 250, rent: 65, cap: 0.065 };
/** Massachusetts Ave street number of an address ("1637-1653 Massachusetts Ave" -> 1637), or null. */
export function massAveNo(addr) {
  const m = /^(\d+)[A-Z]?(?:-\d+[A-Z]?)?\s+Mass(?:achusetts)?\.?\s+Ave/i.exec(addr || "");
  return m ? +m[1] : null;
}
export function comMaskOf(C, mc) {
  const m = new Uint8Array(C.n);
  if (!mc || !mc.on) return m;
  for (let i = 0; i < C.n; i++) { const no = massAveNo(C.addr[i]); if (no != null && no >= mc.lo && no <= mc.hi) m[i] = 1; }
  return m;
}

export const DEFAULT_CITY = {
  abatement: { full: 10, phase: 0, rate: 5.12, disc: 0.07, growth: 0.02, capture: 1, aboveExisting: true },
  midHardPrem: 30, // $/gsf added to hard cost for a 5- or 6-story building ($355 + $30 = $385)
  hiHardPrem: 95, // $/gsf added to hard cost for a building over 6 stories ($450, non-union; union about $550)
  corridors: ["mas", "cam", "bus"],
  massCom: MASS_COM,
  permitWhatIf: 0.75, // summary-card what-if: share of the building permit fee waived
  abateWhatIf: 20, // summary-card what-if: abatement length in years
  corridorAreas: ["freshPond", "alewife"], // Memorial Drive is optional
  puds: DEFAULT_PUDS,
  limits: DEFAULT_LIMITS,
  cddFams: ["res1"],
};

/** Resolve one parcel's inputs under a scenario. */
export function parcelSetup(C, i, ctx, sc) {
  const zn = C.zones[C.zone[i]], r = ctx.rules[zn];
  if (!r || !r.res || !ctx.inc[i]) return null;
  const inCentral = ctx.centralMask[i] === 1;
  const applies = !(inCentral && !sc.central); // Central Square left at baseline unless the scenario includes it
  const S = applies ? sc : ctx.scen.base;
  const cddHere = S.cdd && r.env === "res" && ctx.city.cddFams.includes(r.fam);
  let env = r.env === "res" ? (cddHere ? ctx.p.scenarios.proposed : ctx.p.scenarios.current) : COM_ENV;
  if (S.side33 && r.env === "res") env = { ...env, sideMin: 3, sideSum: 6 };
  const sHi = cddHere && S.izExempt ? (S.side33 ? { ...ctx.p.scenarios.current, sideMin: 3, sideSum: 6 } : ctx.p.scenarios.current) : null;
  const corridor = ctx.city.corridors.includes(r.fam) || ctx.areaMask[i] === 1;
  const abate = S.abate === "all" || (S.abate === "corridors" && corridor);
  const lotThresh = S.noMinLot ? 0 : r.minLot;
  // heights: district rule, held down by the Harvard Square limit; PUD special-permit path offered separately
  const L = ctx.city.limits || DEFAULT_LIMITS;
  let lo = r.lo, hi = r.hi, months = 0, cap = Infinity, pb = 0;
  if (L.hsqOn && ctx.hsqMask[i]) { cap = L.hsqSP ? L.hsqSPCap : L.hsqCap; if (L.hsqSP) { months = L.hsqSPMonths; pb = 1; } }
  let upzoned = 0;
  if (inCentral) {
    const o = CSQ_OPTIONS[S.csq || "none"] || CSQ_OPTIONS.none;
    if (S.csq && S.csq !== "none") {
      const core = S.csq === "custom" ? L.csqCore : o.core, edge = S.csq === "custom" ? L.csqEdge : o.edge;
      const h = r.env === "com" ? core : edge;
      if (h > hi) upzoned = h; // offered as an "up to" path below, alongside today's rules
    }
    if (L.csqOn) { cap = Math.min(cap, L.csqSP ? L.csqSPCap : L.csqCap); if (L.csqSP) { months = L.csqSPMonths; pb = 1; } }
  }
  const capped = hi > cap && !upzoned;
  lo = Math.min(lo, cap); hi = Math.min(hi, cap);
  let pud = null;
  if (L.pudOn && C.pud[i]) {
    let best = null;
    for (const name of C.puds[C.pud[i]].split("/")) {
      const u = ctx.city.puds[name];
      if (u && u.on && C.area[i] >= u.min && (!best || u.hi > best.hi)) best = u;
    }
    if (best && Math.min(best.hi, cap) > hi) pud = { hi: Math.min(best.hi, cap), months: months + best.months, pb: 1 };
  }
  if (upzoned && (!pud || upzoned > pud.hi)) pud = { hi: upzoned, months, upz: 1, pb };
  // izWhere "corridors": the scenario's inclusionary share applies on corridor parcels only; elsewhere the baseline's
  const iz = S.izWhere === "corridors" && !corridor ? ctx.scen.base.iz : S.iz;
  return { zn, r, env, sHi, abate, lotThresh, iz, who: S.abateWho, lo, hi, months, pb, capped, pud, upzoned: upzoned ? 1 : 0 };
}

const gCache = new Map();
function districtG(ctx, lo, hi, lotThresh, iz, months = 0, pb = 0) {
  const mc = ctx.city.massCom || MASS_COM;
  const key = `${ctx.gKey}|${mc.f1}|${mc.fb}|${mc.hard}|${mc.rent}|${mc.cap}|${ctx.city.midHardPrem}|${ctx.city.hiHardPrem}|${ctx.city.limits?.towerPrem}|${lo}|${hi}|${lotThresh}|${iz}|${months}|${pb}|${ctx.hardMul ?? 1}`;
  let o = gCache.get(key);
  if (!o) {
    const g = { ...ctx.p.globals, storiesLo: lo, storiesHi: hi, lotThresh, izA: iz, izB: iz, izC: iz };
    g.pbForce = pb; g.pbExtra = months;
    Object.assign(g, { comF1: mc.f1, comFb: mc.fb, comHard: mc.hard, comRent: mc.rent, comCap: mc.cap }); // planning-board path: a year after design (pbMonths) plus any extra months
    // each option pays the hard-cost premium for its own height
    const prem = (h) => (h > 6 ? ctx.city.hiHardPrem + (h > 12 ? (ctx.city.limits?.towerPrem ?? 0) : 0) : h >= 5 ? (ctx.city.midHardPrem ?? 30) : 0);
    // ctx.hardMul (Insights "what would it take"): scale the whole hard cost, height premiums included
    const hm = ctx.hardMul ?? 1;
    g.hard = (ctx.p.globals.hard + prem(lo)) * hm;
    const gHi = { ...g, hard: (ctx.p.globals.hard + prem(hi)) * hm };
    o = { g, cp: E.costParams(g), cpHi: E.costParams(gHi) };
    if (gCache.size > 500) gCache.clear();
    gCache.set(key, o);
  }
  return o;
}

export function makeCtx(C, p, city, rules, scen, include) {
  const inc = new Uint8Array(C.n);
  const incCls = C.classes.map((c) => (include[c] ? 1 : 0));
  const ci = C.overlays.indexOf(CENTRAL), hi_ = C.overlays.indexOf(HARVARD);
  const centralMask = new Uint8Array(C.n), hsqMask = new Uint8Array(C.n), areaMask = new Uint8Array(C.n);
  const areaOv = new Set((city.corridorAreas || []).flatMap((a) => CORRIDOR_AREAS[a]?.overlays || []).map((n) => C.overlays.indexOf(n)).filter((j) => j >= 0));
  for (let i = 0; i < C.n; i++) {
    inc[i] = incCls[C.cls[i]];
    if (C.ov[i].includes(ci)) centralMask[i] = 1;
    if (C.ov[i].includes(hi_)) hsqMask[i] = 1;
    if (areaOv.size && C.ov[i].some((j) => areaOv.has(j))) areaMask[i] = 1;
  }
  gCache.clear();
  return { p, city, rules, scen, inc, comMask: comMaskOf(C, city.massCom), centralMask, hsqMask, areaMask, gKey: JSON.stringify(p.globals), up: 1 + abatementValue(city.abatement), ups: abatementUps(city.abatement) };
}

/**
 * One parcel under one scenario: its setup, lot, and the pro forma at each height tried (today's rules first, then any
 * PUD or Central Square heights). c is the option the scenario's tenure rule picks; tries keeps every pro forma so the
 * Query tab can look at condo and rental separately. opts.rentMul / opts.priceMul scale rents / sale prices,
 * opts.landMul the land cost. Returns null where the parcel is excluded or its district allows no housing.
 */
/** The lot inputs to the pro forma for parcel i: shape, land cost, prices and rents (scaled by opts), abatement uplifts. */
function lotFor(C, ctx, su, g, i, opts = {}) {
  const z = ctx.p.zips[C.zip[i]] || ctx.p.zips["02139"];
  const up = su.abate ? ctx.ups : null;
  return {
    w: C.w[i], d: C.d[i], area: C.area[i], liv: C.liv[i], land: C.av[i] * (1 + g.landPrem) * (opts.landMul ?? 1),
    pa: z.above * (opts.priceMul ?? 1), pb: z.below * (opts.priceMul ?? 1), rent: z.rent * (opts.rentMul ?? 1),
    upLo: up && su.who !== "iz" ? up.lo : 1, upHi: up && su.who !== "noniz" ? up.hi : 1,
    upLoR: up && su.who !== "iz" ? up.loR : 1, upHiR: up && su.who !== "noniz" ? up.hiR : 1,
    com: ctx.comMask[i] === 1,
    // abatement covers only the tax on value above today's assessment (E.abUp); null = the whole bill
    abAv: ctx.city.abatement.aboveExisting === false ? null : C.av[i] * (opts.landMul ?? 1),
  };
}

export function evalParcel(C, ctx, sc, i, opts = {}) {
  const su = parcelSetup(C, i, ctx, sc);
  if (!su) return null;
  const { g, cp, cpHi } = districtG(ctx, su.lo, su.hi, su.lotThresh, su.iz, su.months, su.pb);
  const lot = lotFor(C, ctx, su, g, i, opts);
  const pf0 = E.proForma(lot, su.env, g, { cp, cpHi, sHi: su.sHi });
  const tries = [{ h: su.hi, g, cp, cpHi, pf: pf0 }];
  let c = pf0.cases.A, viaPud = 0;
  // every height between the base and the district maximum: a developer builds whichever pays best
  // (e.g. 6 stories, under the high-rise cost jump, where 12 are allowed)
  for (let h = su.lo + 1; h < su.hi; h++) {
    const d2 = districtG(ctx, su.lo, h, su.lotThresh, su.iz, su.months, su.pb);
    const pf2 = E.proForma(lot, su.env, d2.g, { cp: d2.cp, cpHi: d2.cpHi, sHi: su.sHi });
    tries.push({ h, g: d2.g, cp: d2.cp, cpHi: d2.cpHi, pf: pf2 });
    const c2 = pf2.cases.A;
    if (c2.tall && ((c2.viable && !c.viable) || (c2.viable === c.viable && c2.profit > c.profit))) c = c2;
  }
  if (su.pud) {
    // PUD special permit or Central Square upzoning: the taller inclusionary option may go UP TO the new height,
    // so try today's height, the new maximum and common steps between, and keep the best.
    const hs = new Set([su.pud.hi]);
    for (let h = su.hi + 1; h < su.pud.hi; h++) hs.add(h);
    for (const h of hs) {
      const d2 = districtG(ctx, su.lo, h, su.pud.upz ? su.lotThresh : 0, su.iz, su.pud.months, su.pud.pb);
      const pf2 = E.proForma(lot, su.env, d2.g, { cp: d2.cp, cpHi: d2.cpHi, sHi: su.sHi });
      tries.push({ h, g: d2.g, cp: d2.cp, cpHi: d2.cpHi, pf: pf2 });
      const c2 = pf2.cases.A;
      if (c2.tall && ((c2.viable && !c.viable) || (c2.viable === c.viable && c2.profit > c.profit))) { c = c2; viaPud = su.pud.upz ? 2 : 1; }
    }
  }
  return { su, lot, g, c, viaPud, tries };
}

/**
 * The taller building on parcel i under scenario sc: the option built to the full height its rules allow (district,
 * PUD special permit or Central Square upzoning), with no lower option to fall back on. Returns null for excluded
 * parcels. condo / rental are that building as condos and as a rental; pick is the one the tenure rule takes.
 * fits = 0 where the lot is below the minimum for the taller option or has no footprint for it.
 * opts as for evalParcel (priceMul, rentMul, landMul); construction cost scales with ctx.hardMul.
 */
export function tallOption(C, ctx, sc, i, opts = {}) {
  const su = parcelSetup(C, i, ctx, sc);
  if (!su) return null;
  const special = su.pud && su.pud.hi > su.hi;
  const H = special ? su.pud.hi : su.hi;
  const d = special ? districtG(ctx, su.lo, H, su.pud.upz ? su.lotThresh : 0, su.iz, su.pud.months, su.pud.pb) : districtG(ctx, su.lo, H, su.lotThresh, su.iz, su.months, su.pb);
  const g = d.g, lot = lotFor(C, ctx, su, g, i, opts);
  const pf = E.proForma(lot, su.env, g, { cp: d.cp, cpHi: d.cpHi, sHi: su.sHi });
  const fits = pf.hi.gsf > 0 ? 1 : 0;
  const cReq = E.reqPoc(pf.hi.cost, g), r6 = pf.rental.A.r6;
  const condo = { tenure: "condo", units: pf.hi.units, poc: pf.condo.A.poc6, req: cReq, cost: pf.hi.cost, viable: fits && pf.condo.A.poc6 >= cReq ? 1 : 0 };
  const rental = { tenure: "rental", units: pf.rhi.units, poc: r6.poc, req: g.rentTest === 1 ? null : E.reqPoc(r6.cost, g, g.rentHurdle), cost: r6.cost, viable: fits && pf.rhi.gsf > 0 && r6.pass ? 1 : 0 };
  const t = g.tenure;
  const pick = t === "rental" ? rental : t === "condo" ? condo : t === "best" ? ((rental.viable && !condo.viable) || (rental.viable === condo.viable && rental.poc > condo.poc) ? rental : condo)
    : pf.hi.units > (g.rentalOver ?? 20) ? rental : condo;
  return { H, via: special ? (su.pud.upz ? "upz" : "pud") : "district", base: su.hi, fits, condo, rental, pick, lotThresh: special && !su.pud.upz ? 0 : su.lotThresh };
}

const medianOf = (a) => { if (!a.length) return NaN; const v = Float64Array.from(a).sort(), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
/** Bisect for the edge where ok(m) turns true; up = true searches for the smallest m in (lo, hi], else the largest in [lo, hi). */
function edge(ok, lo, hi, up) {
  if (!ok(up ? hi : lo)) return null;
  for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (ok(m) === up) hi = m; else lo = m; }
  return up ? hi : lo;
}
/**
 * What the taller building on parcel i needs to pencil: price = the multiplier on sale prices and rents together (up to 3),
 * land = the largest share of today's land cost it can carry (0 = even free land isn't enough -> null),
 * hard = the largest share of today's construction cost (down to 40%). null where no such change in range works.
 */
export function tallNeeds(C, ctx, sc, i) {
  const ok = (opts, c = ctx) => !!tallOption(C, c, sc, i, opts)?.pick.viable;
  const hctx = new Map();
  const withHard = (m) => { if (!hctx.has(m)) hctx.set(m, { ...ctx, hardMul: m }); return hctx.get(m); };
  return {
    price: edge((m) => ok({ priceMul: m, rentMul: m }), 1, 3, true),
    land: edge((m) => ok({ landMul: m }), 0, 1, false),
    hard: edge((m) => ok({}, withHard(m)), 0.4, 1, false),
  };
}
/**
 * The taller buildings in an area (test(i) picks its parcels) under scenario sc: parcels whose rules allow at least
 * minStories, grouped by that height, with how many pencil at full height and what the rest would need.
 * ev (evalCity output for sc) says what the model builds instead.
 */
export function tallStudy(C, ctx, sc, ev, test, minStories = 7) {
  const groups = new Map();
  for (let i = 0; i < C.n; i++) {
    if (!test(i) || !ctx.inc[i]) continue;
    const o = tallOption(C, ctx, sc, i);
    if (!o || o.H < minStories) continue;
    if (!groups.has(o.H)) groups.set(o.H, { H: o.H, via: o.via, n: 0, fits: 0, pencils: 0, units: 0, insteadViable: 0, insteadStories: [], poc: [], req: [], rental: 0, price: [], land: [], hard: [], neverPrice: 0, freeLandFails: 0, hardFails: 0, p10: 0, p25: 0, rows: [] });
    const G = groups.get(o.H);
    G.n++;
    if (!o.fits) continue;
    G.fits++;
    if (o.pick.tenure === "rental") G.rental++;
    G.poc.push(o.pick.poc); if (o.pick.req != null) G.req.push(o.pick.req);
    const row = { i, units: o.pick.units, tenure: o.pick.tenure, poc: o.pick.poc, req: o.pick.req, viable: o.pick.viable, built: ev.viable[i] ? ev.stories[i] : 0 };
    if (ev.viable[i] && ev.stories[i] < o.H) { G.insteadViable++; G.insteadStories.push(ev.stories[i]); }
    if (o.pick.viable) { G.pencils++; G.units += o.pick.units; G.rows.push(row); continue; }
    const nd = tallNeeds(C, ctx, sc, i);
    Object.assign(row, nd);
    if (nd.price == null) G.neverPrice++; else { G.price.push(nd.price); if (nd.price <= 1.1) G.p10++; if (nd.price <= 1.25) G.p25++; }
    if (nd.land == null) G.freeLandFails++; else G.land.push(nd.land);
    if (nd.hard == null) G.hardFails++; else G.hard.push(nd.hard);
    G.rows.push(row);
  }
  return [...groups.values()].sort((a, b) => b.H - a.H).map((G) => ({
    ...G, medPoc: medianOf(G.poc), medReq: medianOf(G.req), medPrice: medianOf(G.price), medLand: medianOf(G.land), medHard: medianOf(G.hard), medInstead: medianOf(G.insteadStories),
  }));
}

/** Evaluate every parcel under one scenario. */
export function evalCity(C, ctx, sc, only = null) {
  const n = C.n;
  const o = {
    ok: new Uint8Array(n), viable: new Uint8Array(n), units: new Int32Array(n), izUnits: new Float32Array(n),
    stories: new Int8Array(n), gsf: new Float64Array(n), poc: new Float32Array(n), profit: new Float64Array(n), abated: new Uint8Array(n), rental: new Uint8Array(n),
    pud: new Uint8Array(n), capped: new Uint8Array(n), upz: new Uint8Array(n),
  };
  for (let i = 0; i < n; i++) {
    if (only && !only[i]) continue;
    const P = evalParcel(C, ctx, sc, i);
    if (!P) continue;
    const { su, c, viaPud, lot } = P;
    o.ok[i] = 1;
    o.capped[i] = su.capped ? 1 : 0; o.upz[i] = su.upzoned;
    o.poc[i] = c.poc; o.profit[i] = c.profit;
    if (c.viable) {
      o.viable[i] = 1; o.units[i] = c.units; o.stories[i] = c.stories; o.gsf[i] = c.gsf;
      o.izUnits[i] = c.units * (c.izShare || 0);
      o.abated[i] = (c.tall ? lot.upHi : lot.upLo) > 1 ? 1 : 0;
      o.pud[i] = viaPud === 1 ? 1 : 0;
      o.rental[i] = c.tenure === "rental" ? 1 : 0;
    }
  }
  return o;
}

export function totals(C, ev, mask = null) {
  const t = { parcels: 0, viable: 0, units: 0, netUnits: 0, izUnits: 0, tall: 0, gsf: 0, abated: 0, pud: 0, pudUnits: 0, capped: 0, rentalUnits: 0, condoUnits: 0, rental: 0 };
  for (let i = 0; i < C.n; i++) {
    if (!ev.ok[i] || (mask && !mask(i))) continue;
    t.parcels++;
    if (ev.capped[i]) t.capped++;
    if (!ev.viable[i]) continue;
    if (ev.pud[i]) { t.pud++; t.pudUnits += ev.units[i]; }
    t.viable++; t.units += ev.units[i]; t.netUnits += ev.units[i] - C.units0[i]; t.izUnits += ev.izUnits[i]; t.gsf += ev.gsf[i];
    if (ev.stories[i] > 4) t.tall++;
    if (ev.abated[i]) t.abated++;
    if (ev.rental[i]) { t.rental++; t.rentalUnits += ev.units[i]; } else t.condoUnits += ev.units[i];
  }
  t.izUnits = Math.round(t.izUnits);
  t.condoParcels = t.viable - t.rental;
  return t;
}

/** Status of a parcel in scenario b relative to baseline a. */
export const ST = { EXCL: 0, BOTH: 1, LOST: 2, GAINED: 3, NEITHER: 4 };
export function status(a, b, i) {
  if (!a.ok[i]) return ST.EXCL;
  if (a.viable[i] && b.viable[i]) return ST.BOTH;
  if (a.viable[i]) return ST.LOST;
  if (b.viable[i]) return ST.GAINED;
  return ST.NEITHER;
}

/**
 * Policy mechanisms that cut development cost, each as a share of value it is worth (v), measured on the
 * buildings that pencil in run ev (median over parcels). Value is taken as cost x (1 + minimum profit), i.e. a
 * project right at the viability line. Condos carry equity on every dollar; rentals on soft costs only (g.rentEqSoftOnly).
 * mods: { key: (g) => g' } — each returns the globals with that mechanism applied.
 */
export function mechanismValues(C, ctx, ev, mods) {
  const base = ctx.p.globals, cache = new Map();
  const prem = (h) => (h > 6 ? ctx.city.hiHardPrem + (h > 12 ? (ctx.city.limits?.towerPrem ?? 0) : 0) : h >= 5 ? (ctx.city.midHardPrem ?? 30) : 0);
  const cpOf = (k, h) => {
    const key = k + "|" + h;
    if (!cache.has(key)) { const g0 = { ...base, hard: base.hard + prem(h) }; cache.set(key, E.costParams(k ? mods[k](g0) : g0)); }
    return cache.get(key);
  };
  const costs = (cp, land, gsf, units) => {
    const s = E.costStack(land, gsf, units, cp), c = cp.at(units, gsf);
    const rental = cp.itemized && base.rentEqSoftOnly ? s.total - land * c.land.eq - gsf * c.build.eq + gsf * c.eqSoft : s.total;
    return { condo: s.total, rental };
  };
  const out = {};
  for (const k of Object.keys(mods)) {
    const vc = [], vr = [];
    for (let i = 0; i < C.n; i++) {
      if (!ev.viable[i] || !(ev.gsf[i] > 0)) continue;
      const land = C.av[i] * (1 + (base.landPrem || 0)), h = ev.stories[i];
      const a = costs(cpOf("", h), land, ev.gsf[i], ev.units[i]), b = costs(cpOf(k, h), land, ev.gsf[i], ev.units[i]);
      const m = 1 + (base.minProfitPct || 0);
      vc.push((a.condo - b.condo) / (a.condo * m)); vr.push((a.rental - b.rental) / (a.rental * m));
    }
    const med = (x) => { if (!x.length) return 0; x.sort((p, q) => p - q); return x[x.length >> 1]; };
    out[k] = { condo: med(vc), rental: med(vr), n: vc.length };
  }
  return out;
}

/** Run the baseline and both scenarios. */
export function runAll(C, p, city, rules, scen, include) {
  const ctx = makeCtx(C, p, city, rules, scen, include);
  const ev = {};
  for (const k of SCEN_KEYS) ev[k] = evalCity(C, ctx, scen[k]);
  return { ctx, ev };
}

