import * as E from "./engine.js";
import { fmt, fmtUnit, esc, lineChart } from "./charts.js";
import { ask, PRESETS, COLORS } from "./ask.js";
import * as AR from "./archetype.js";
import * as INS from "./insights.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LS = "c1zm:v1";
const store = {
  get() { try { return JSON.parse(localStorage.getItem(LS) || "null"); } catch { return null; } },
  set(v) { try { localStorage.setItem(LS, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

let P, D, p, cmp, committed;
let caseKey = "A";
const undoStack = [];
const ui = {
  arch: null, mixMode: "hold", force6: false, showCases: false, lotSweepVar: "sideEach",
  types: E.clone(E.DEFAULT_UNIT_TYPES),
  cols: [{ preset: "current", s: null }, { preset: "proposed", s: null }],
  mapShow: { 1: true, 2: true, 3: true, 4: true, 0: false },
  pPage: 0, pSort: "area", pDir: -1,
};

const STATUS_COLORS = { 0: "#8a8f98", 1: "var(--good)", 2: "var(--bad)", 3: "var(--gain)", 4: "var(--none)" };
const caseIZ = (k) => p.globals["iz" + k];

// ------------------------------------------------------------------ control specs
const SC = [
  ["frontMin", [0, 25, 0.5]], ["rearMin", [0, 30, 0.5]], ["frSum", [0, 50, 0.5]],
  ["sideMin", [0, 15, 0.5]], ["sideSum", [0, 30, 0.5]], ["cov", [0.3, 1, 0.01]], ["minDim", [5, 30, 1]], ["izBsmt", [0, 1, 1]],
];
const GG = [
  ["Inclusionary housing", [["izA", [0, 0.4, 0.01]], ["izB", [0, 0.4, 0.01]], ["izC", [0, 0.4, 0.01]], ["izDisc", [0, 1, 0.05]]]],
  ["Building program", [["lotThresh", [0, 15000, 250]], ["effByStories", [0, 1, 1]], ["eff4", [0.6, 1, 0.01]], ["eff5", [0.6, 1, 0.01]], ["effLo", [0.6, 1, 0.01]], ["bsmtInTest", [0, 1, 1]], ["effSmall", [0.6, 1, 0.01]], ["effLarge", [0.6, 1, 0.01]], ["unitNsf", [400, 2500, 25]]]],
  ["Additions to existing buildings", [["exStories", [1, 4, 0.5]], ["addHardPrem", [0, 0.6, 0.05]], ["addUp", [0, 1, 1]]]],
  ["Costs and returns", [["hard", [200, 700, 5]], ["midHardPrem", [0, 150, 5]], ["hiHardPrem", [0, 300, 5]], ["saleCost", [0, 0.1, 0.005]], ["landPrem", [-0.5, 1, 0.05]], ["minProfit", [0, 3000000, 50000]], ["minProfitPct", [0, 0.2, 0.005]]]],
];

const getPath = (o, path) => path.split("|").reduce((a, k) => a[k], o);
const setPath = (o, path, v) => { const ks = path.split("|"); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };
const isPct = (u) => u === "pct";
const disp = (v, u) => (isPct(u) ? Math.round(v * 10000) / 100 : v);
const undisp = (v, u) => (isPct(u) ? v / 100 : v);

function ctrl(path, label, unit, rng, note) {
  if (isPct(unit) && !/%/.test(label)) label += " (%)";
  const v = getPath(p, path), d = getPath(D, path);
  const [mn, mx, st] = rng;
  const nStep = isPct(unit) ? st * 100 : st;
  return `<div class="ctrl" data-path="${esc(path)}" data-unit="${unit}">
    <div class="lab"><span>${esc(label)}${note ? ` <button type="button" class="info" data-tip="${esc(note)}" aria-label="About: ${esc(note)}" aria-expanded="false">i</button>` : ""}</span><span class="def">was ${esc(fmtUnit(d, unit))}</span></div>
    <div class="row"><input type="range" min="${mn}" max="${mx}" step="${st}" value="${v}" aria-label="${esc(label)}">
      <input type="number" step="${nStep}" value="${disp(v, unit)}" aria-label="${esc(label)} value${isPct(unit) ? " in percent" : ""}">
      <button class="rs" type="button" title="Reset to ${esc(fmtUnit(d, unit))}" aria-label="Reset ${esc(label)}">↺</button></div>${DERIVED[path] ? `<p class="drv" data-drv="${esc(path)}"></p>` : ""}</div>`;
}
function ctrlSelect(path, label, options, note) {
  const v = getPath(p, path);
  return `<div class="ctrl" data-path="${esc(path)}" data-unit="choice" data-kind="select">
    <div class="lab"><span>${esc(label)}${note ? ` <button type="button" class="info" data-tip="${esc(note)}" aria-label="About: ${esc(note)}" aria-expanded="false">i</button>` : ""}</span></div>
    <div class="row sel"><select aria-label="${esc(label)}">${options.map(([val, l]) => `<option value="${val}" ${val === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
      <button class="rs" type="button" aria-label="Reset ${esc(label)}">↺</button></div>${DERIVED[path] ? `<p class="drv" data-drv="${esc(path)}"></p>` : ""}</div>`;
}
// Outputs shown beside an input, recomputed on every change
const DERIVED = {};
const perNsf = (v) => `$${v.toFixed(2)}/nsf/yr`;
function rentDerived(z) { return () => { const r = p.zips[z].rent, g = p.globals; return `= <b>${perNsf((r * 12) / g.rentUnitNsf)}</b> at ${fmt.int(g.rentUnitNsf)} sf · basement ${perNsf(((r * 12) / g.rentUnitNsf) * (1 - g.bsmtRentDisc))}`; }; }
DERIVED["globals|opexPct"] = () => { const g = p.globals, z = Object.keys(p.zips)[0], e = E.rentPsfEcon(g, p.zips[z].rent * 12 / g.rentUnitNsf); return `${z}: opex + reserves ${perNsf(e.opex)}, property tax ${perNsf(e.tax)} (excludes vacancy)`; };
DERIVED["globals|capRate"] = () => { const g = p.globals, z = Object.keys(p.zips)[0], e = E.rentPsfEcon(g, p.zips[z].rent * 12 / g.rentUnitNsf); return `${z}: NOI ≈ ${perNsf(e.noi)} → value ≈ <b>$${fmt.int(e.value)}/nsf</b> vs condo $${fmt.int(p.zips[z].above)}/nsf`; };
DERIVED["globals|hard"] = () => `Up to 4 stories: <b>$${fmt.int(p.globals.hard)}/gsf</b>`;
DERIVED["globals|midHardPrem"] = () => `5–6 stories: <b>$${fmt.int(p.globals.hard + p.globals.midHardPrem)}/gsf</b>`;
DERIVED["globals|hiHardPrem"] = () => `7+ stories: <b>$${fmt.int(p.globals.hard + p.globals.hiHardPrem)}/gsf</b>. Assumes non-union labor; union construction would be about <b>$550/gsf</b>.`;
DERIVED["globals|eff5"] = () => p.globals.effByStories ? `Base option (${p.globals.storiesLo} stories): <b>${fmt.pct(E.effFor(p.globals, p.globals.storiesLo))}</b>; taller option (${p.globals.storiesHi} stories): <b>${fmt.pct(E.effFor(p.globals, p.globals.storiesHi))}</b>` : "Off: the small / large building efficiencies below apply.";
DERIVED["globals|sDesignBig"] = () => { const g = p.globals, at = (x) => `$${(g.sDesign * E.preScale(g, x)).toFixed(2).replace(/\.00$/, "")}/gsf`, hi = g.preScaleHi ?? 25000, hi2 = g.preCut2Hi ?? 50000; return `Design & pre-con: $${fmt.int(g.sDesign)}/gsf up to ${fmt.int(g.preScaleLo ?? 10000)} gsf → <b>${at(hi)}</b> at ${fmt.int(hi)} gsf${g.preCut2 ? ` → <b>${at(Math.max(hi, hi2))}</b> at ${fmt.int(Math.max(hi, hi2))} gsf and above` : " and above"}`; };
DERIVED["globals|eqSpread"] = () => `Cost of equity: <b>${fmt.pct(E.eqRate(p.globals), 2)}</b> a year (SOFR + spread), condos and rentals`;
DERIVED["globals|yocSpread"] = () => `Required yield on cost: <b>${fmt.pct(p.globals.capRate + p.globals.yocSpread, 2)}</b>`;
function finDerived() {
  const g = p.globals, cp = E.costParams(g);
  if (!cp.itemized) return `Flat mode: building cost = <b>$${fmt.int(cp.kB)}/gsf</b> (hard + flat soft), land at assessed value, no financing line.`;
  const per = (x) => `$${fmt.int(x)}`;
  const line = (n, lab, gsf = 0) => { const c = cp.at(n, gsf), m = c.months; return `<b>${lab}</b>: ${m.site} + ${m.permit} + ${Math.round(m.build)} + ${m.sell} = <b>${Math.round(m.total)} months</b>; building <b>${per(c.kB)}/gsf</b> (interest ${per(c.build.int)}, fees ${per(c.build.fee)}, equity ${per(c.build.eq)}); land ×${c.kL.toFixed(3)}`; };
  return `Timeline = site studies + permitting + construction + sell-out.<br>${line(g.projSmall, `≤ ${g.projSmall} units`)}<br>${line(g.projLarge, `≥ ${g.projLarge} units`)}<br>${line(g.projLarge, `${fmt.int(g.timeScaleHi ?? 25000)}+ gsf`, g.timeScaleHi ?? 25000)}`;
}
DERIVED["globals|sCont"] = () => `Development soft cost total: <b>$${fmt.int(E.devSoft(p.globals))}/gsf</b> (sample budget ≈ $40/gsf before scaling)`;
DERIVED["globals|debtSpread"] = () => `Loan rate: <b>${fmt.pct(p.globals.prime + p.globals.debtSpread, 2)}</b>`;
DERIVED["globals|sellBig"] = finDerived;
DERIVED["globals|minProfitPct"] = () => { const g = p.globals; return g.minProfitPct > 0 ? `The $ floor binds below <b>${fmt.usd(g.minProfit / g.minProfitPct)}</b> of total cost.` : ""; };
function updateDerived() {
  for (const el of $$("[data-drv]")) el.innerHTML = DERIVED[el.dataset.drv]();
}

const SHORT_LABEL = {
  frontMin: "Front min (ft)", rearMin: "Rear min (ft)", frSum: "Front + rear ≥ (ft)", sideMin: "Side min, each (ft)", sideSum: "Sides total ≥ (ft)",
  cov: "Max coverage (%)", minDim: "Min buildable width / depth (ft)", izBsmt: "Bsmt counts toward IZ trigger (1 = yes)",
  izA: "Case A IZ share (%)", izB: "Case B IZ share (%)", izC: "Case C IZ share (%)", izDisc: "IZ price discount (%)",
  lotThresh: "Min lot for taller option (sf)", storiesHi: "Taller option (stories)", storiesLo: "Base option (stories)", bsmt: "Bsmt levels (#)",
  smallGsf: "Small bldg below (gsf)", smallUnits: "Small bldg below (units)", capLo: "Hold base option under IZ trigger (1 = yes)", effLo: "Efficiency, base option (%)",
  bsmtInTest: "Basement counts as GFA (1 = yes)", effByStories: "Efficiency set by height (1 = yes)", eff4: "Efficiency, ≤ 4 stories (%)", eff5: "Efficiency, 5+ stories (%)", effSmall: "Efficiency, small bldg (%)", effLarge: "Efficiency, large bldg (%)", unitNsf: "Avg unit size (nsf)",
  exStories: "Existing bldg height (stories)", addHardPrem: "Addition hard-cost premium (%)", addUp: "Can add a floor (1 = yes)",
  hard: "Hard cost ($/gsf)", midHardPrem: "5–6 story hard-cost premium ($/gsf)", hiHardPrem: "7+ story hard-cost premium ($/gsf)", soft: "Flat soft cost ($/gsf)", saleCost: "Broker fee (%)", landPrem: "Land premium over assessed (%)",
  minProfit: "Min profit ($)", minProfitPct: "Min profit (% of cost)",
  sDesign: "Design & pre-con ($/gsf)", hardCut: "Hard-cost cut for large buildings ($/gsf)", hardScaleLo: "Hard-cost cut starts at (gsf)", hardScaleHi: "Full hard-cost cut at (gsf)", preScaleCut: "Pre-con cut for large buildings (%)", sDesignBig: "Design & pre-con at full size ($/gsf)", preScaleLo: "Pre-con cut starts at (gsf)", preScaleHi: "Full cut at (gsf)", preCut2: "Further pre-con cut, largest buildings (%)", preCut2Lo: "Further cut starts at (gsf)", preCut2Hi: "Full further cut at (gsf)", sCons: "Permits, insur., taxes ($/gsf)", sClose: "Appraisal, title, closing ($/gsf)", sCont: "Contingency ($/gsf)",
  prime: "Prime rate (%)", debtSpread: "Spread over prime (%)", debtFee: "Debt fee (%)", ltc: "Constr. loan-to-cost (%)", landLtv: "Land loan-to-value (%)",
  equityRate: "Cost of equity (%/yr)", sofr: "SOFR (%)", eqSpread: "Equity spread over SOFR (%/yr)", bmBig: "Build time, 25,000+ gsf (mo)", sellBig: "Sell-out / lease-up, 25,000+ gsf (mo)", timeScaleLo: "Longer schedule starts above (gsf)", timeScaleHi: "Full longer schedule at (gsf)", rentEqSoftOnly: "Rentals: equity return on soft costs only (1 = yes)", siteMonths: "Site studies (mo)", permitMonths: "Permitting (mo)", pbMonths: "Planning board permitting (mo)", pbGsf: "Planning board at or above (gsf)",
  bmSmall: "Build time, small (mo)", projSmall: "Small project ≤ (units)", bmLarge: "Build time, large (mo)", projLarge: "Large project ≥ (units)", sellMonths: "Sell-out / lease-up (mo)",
  rentalOver: "Rental above (units)", rentUnitNsf: "Avg rental unit (nsf)", bsmtRentDisc: "Bsmt rent discount (%)", izRentDisc: "IZ rent discount (%)", vacancy: "Vacancy & credit loss (%)",
  opexUnit: "Opex ($/unit/yr)", opexPct: "Opex (% of revenue after vacancy)", rentTaxRate: "Property tax rate (% of value)", reserveUnit: "Reserves ($/unit/yr)", capRate: "Cap rate (%)", rentSaleCost: "Sale cost on value (%)",
  yocSpread: "Yield-on-cost spread over cap (%)",
};
const L = (k) => SHORT_LABEL[k] || D.meta[k].label;
const SHORT_NOTES = {
  frSum: "0 = no sum-to rule. CDD proposes 25 ft.", sideSum: "CDD proposes 15 ft (min 5 each).",
  cov: "1 − at-grade permeable share (guess).", minDim: "Below this the lot is unbuildable (guess).",
  izBsmt: "1 = basement counts toward the 10,000 sf inclusionary trigger (CDD proposal).", izA: "Applies to the taller option only.", izDisc: "Inclusionary sf sells this much below market.",
  lotThresh: "Taller option only on lots at least this big.", bsmtInTest: "Sets efficiency: a building with ≥ 10,000 gross sf or ≥ 10 units counts as large (lower efficiency). 1 = the basement counts toward that 10,000 sf; 0 = above-grade floors only.",
  unitNsf: "Drives unit counts and the 10-unit test.", hurdle: "Used when the test is profit on cost (workbook).", minProfit: "On top of interest, fees and the equity return.",
  landPrem: "Land cost = assessed value × (1 + premium).",
  exStories: "Existing footprint = living area ÷ this (guess).", addHardPrem: "On top of the hard cost per gsf (guess).", pbMonths: "Projects that go to the planning board take this long after design instead of the permitting months above.", pbGsf: "GUESS: Article 19 project review at 50,000 gross sf.", preScaleCut: "Design / pre-construction cost per gsf falls by this share for large buildings.", preScaleLo: "Full design / pre-con cost per gsf up to this building size.", preScaleHi: "Full cut at this building size and above; linear in between.", preCut2: "On top of the first cut: design / pre-con cost per gsf (not financing) falls by this much more for the largest buildings.", preCut2Lo: "The further cut starts above this building size.", preCut2Hi: "Full further cut at this size and above; linear in between.", midHardPrem: "Added to hard cost for 5- or 6-story buildings, such as the taller inclusionary option.", hiHardPrem: "Added to hard cost for buildings of 7 stories and above (non-union).", effByStories: "1 = efficiency by height (87% up to 4 stories, 82% at 5+); 0 = the small / large building test below.", effSmall: "Used only when efficiency is not set by height.", effLarge: "Used only when efficiency is not set by height.", effLo: "Used only when efficiency is not set by height.",
  addUp: "1 = out plus at most one more floor; 0 = outward only.",
  rentHurdle: "Used when the test is profit on cost.", izRentDisc: "Inclusionary units rent this much below market (45% off = 55% of market).", rentalOver: "With “Rental over 20 units”, a building with more units than this is a rental; otherwise condos.",
};
const RG = [["rentalOver", [0, 200, 1]], ["rentUnitNsf", [450, 1400, 25]], ["bsmtRentDisc", [0, 0.6, 0.01]], ["izRentDisc", [0, 0.9, 0.01]], ["vacancy", [0, 0.15, 0.005]],
  ["opexPct", [0.05, 0.4, 0.01]], ["rentTaxRate", [0, 0.02, 0.0001]], ["reserveUnit", [0, 1500, 50]], ["capRate", [0.03, 0.08, 0.0025]], ["rentSaleCost", [0, 0.06, 0.005]],
  ["yocSpread", [0, 0.03, 0.0025]]];

const SOFT = [["hardCut", [0, 100, 5]], ["hardScaleLo", [0, 50000, 1000]], ["hardScaleHi", [0, 100000, 1000]], ["sDesign", [0, 120, 1]], ["sDesignBig", [0, 120, 1]], ["preScaleLo", [0, 50000, 1000]], ["preScaleHi", [0, 100000, 1000]], ["preCut2", [0, 0.9, 0.05]], ["preCut2Lo", [0, 100000, 1000]], ["preCut2Hi", [0, 200000, 1000]], ["sCons", [0, 60, 1]], ["sClose", [0, 20, 1]], ["sCont", [0, 20, 1]]];
const FIN = [["prime", [0.03, 0.1, 0.0025]], ["debtSpread", [0, 0.03, 0.0025]], ["debtFee", [0, 0.02, 0.0025]], ["ltc", [0, 0.9, 0.05]],
  ["landLtv", [0, 0.9, 0.05]], ["sofr", [0, 0.08, 0.0005]], ["eqSpread", [0, 0.3, 0.005]], ["rentEqSoftOnly", [0, 1, 1]], ["siteMonths", [0, 18, 1]], ["permitMonths", [0, 24, 1]], ["pbMonths", [0, 36, 1]], ["pbGsf", [0, 200000, 5000]],
  ["bmSmall", [6, 36, 1]], ["projSmall", [1, 30, 1]], ["bmLarge", [6, 48, 1]], ["projLarge", [2, 60, 1]], ["sellMonths", [0, 24, 1]],
  ["timeScaleLo", [0, 50000, 1000]], ["timeScaleHi", [0, 100000, 1000]], ["bmBig", [6, 48, 1]], ["sellBig", [0, 36, 1]]];
function buildControls() {
  const groups = [];
  const scen = (which, title, open) => `<details class="grp" ${open ? "open" : ""} data-g="${which}"><summary>${title}<span class="chg"></span></summary>
    ${SC.map(([k, r]) => ctrl(`scenarios|${which}|${k}`, L(k), D.meta[k].unit, r, which === "proposed" ? SHORT_NOTES[k] : "")).join("")}</details>`;
  groups.push(scen("proposed", "Proposed zoning (CDD 6/25/26)", true));
  groups.push(scen("current", "Current zoning (baseline)", false));
  for (const [title, items] of GG) {
    groups.push(`<details class="grp" ${title.startsWith("Incl") ? "open" : ""}><summary>${title}<span class="chg"></span></summary>${title.startsWith("Incl") ? `<label class="chk"><input type="checkbox" id="showCases" ${ui.showCases ? "checked" : ""}> Show Case A / B / C switch</label>` : ""}${title.startsWith("Additions") ? ctrlSelect("globals|addOn", "Allow additions", [[0, "Off: teardowns only"], [1, "On: keep the building and add on where no teardown pencils"]], "Where no teardown pencils, keep the existing building and add on to it (no land cost, at most one added floor).") : ""}${items.map(([k, r]) => ctrl(`globals|${k}`, L(k), D.meta[k].unit, r, SHORT_NOTES[k])).join("")}</details>`);
  }
  groups.push(`<details class="grp" data-g="soft"><summary>Soft costs and financing<span class="chg"></span></summary>
    ${ctrlSelect("globals|costMode", "Soft cost method", [["itemized", "Itemized + financing"], ["flat", "Flat $/gsf (workbook)"]], `Itemized soft cost and financing are added on this site; the workbook used a flat $${fmt.int(D.globals.soft)}/gsf.`)}
    ${ctrl("globals|soft", L("soft"), "usd", [50, 300, 5], "Used only in flat mode.")}
    ${SOFT.map(([k, r]) => ctrl(`globals|${k}`, L(k), D.meta[k].unit, r)).join("")}
    ${FIN.map(([k, r]) => ctrl(`globals|${k}`, L(k), D.meta[k].unit, r)).join("")}
    ${ctrlSelect("globals|eqInCost", "Equity return", [[1, "Counted as a cost"], [0, "Debt costs only"]])}</details>`);
  for (const z of Object.keys(D.zips)) DERIVED[`zips|${z}|rent`] = rentDerived(z);
  groups.push(`<details class="grp" data-g="rental"><summary>Rental (vs condos for sale)<span class="chg"></span></summary>
    ${ctrlSelect("globals|rentTest", "Rental test", [[0, "Same as condos, at stabilized value"], [1, "Yield on cost ≥ cap + spread"]], "Rental inputs are placeholders added on this site, not from the workbook. Switch the header to Rental or Best of either to use them.")}
    ${Object.keys(D.zips).map((z) => ctrl(`zips|${z}|rent`, `${z} rent ($/unit/mo)`, "usd", [1500, 8000, 25])).join("")}
    ${RG.map(([k, r]) => ctrl(`globals|${k}`, L(k), D.meta[k].unit, r, SHORT_NOTES[k])).join("")}</details>`);
  groups.push(`<details class="grp"><summary>Sale prices by zip ($/net sf)<span class="chg"></span></summary>${Object.keys(D.zips).map((z) =>
    ctrl(`zips|${z}|above`, `${z} above grade ($/nsf)`, "usd", [500, 1600, 10]) + ctrl(`zips|${z}|below`, `${z} bsmt ($/nsf)`, "usd", [300, 1200, 10])).join("")}</details>`);
  const counts = {};
  for (let i = 0; i < P.n; i++) counts[P.cls[i]] = (counts[P.cls[i]] || 0) + 1;
  const cls = P.classes.map((c, i) => ({ c, n: counts[i] || 0 })).sort((a, b) => b.n - a.n);
  groups.push(`<details class="grp" data-g="classes"><summary>Property classes counted<span class="chg"></span></summary>
    <p class="note muted small">Off by default: condo buildings, tax-exempt, institutional, public, affordable.</p>
    <div class="classes">${cls.map(({ c, n }) => `<label><input type="checkbox" data-cls="${esc(c)}" ${p.include[c] ? "checked" : ""}> ${esc(c)}<em>${fmt.int(n)}</em></label>`).join("")}</div></details>`);
  $("#groups").innerHTML = groups.join("");

  $("#groups").addEventListener("input", (ev) => {
    const c = ev.target.closest(".ctrl");
    if (c) {
      const u = c.dataset.unit;
      let v = parseFloat(ev.target.value);
      if (isNaN(v)) return;
      if (ev.target.type === "number") v = undisp(v, u);
      const path = c.dataset.path, ks = path.split("|");
      if (ks[0] === "scenarios" && ["frontMin", "rearMin", "sideMin"].includes(ks[2])) {
        const sc = p.scenarios[ks[1]], before = { frSum: sc.frSum, sideSum: sc.sideSum };
        E.lowerMin(sc, ks[2], v);
        for (const k of ["frSum", "sideSum"]) if (sc[k] !== before[k]) { const o = $(`.ctrl[data-path="scenarios|${ks[1]}|${k}"]`); if (o) syncCtrl(o); }
      } else setPath(p, path, v);
      syncCtrl(c);
      schedule();
    } else if (ev.target.id === "showCases") {
      ui.showCases = ev.target.checked;
      if (!ui.showCases) caseKey = "A";
      recompute();
    } else if (ev.target.dataset.cls) {
      p.include[ev.target.dataset.cls] = ev.target.checked;
      schedule(); commit();
    }
  });
  $("#groups").addEventListener("change", (ev) => {
    const c = ev.target.closest(".ctrl");
    if (!c) return;
    if (c.dataset.kind === "select") { const sv = ev.target.value; setPath(p, c.dataset.path, sv !== "" && !isNaN(+sv) ? +sv : sv); syncCtrl(c); schedule(); }
    commit();
  });
  $("#groups").addEventListener("click", (ev) => {
    const b = ev.target.closest(".rs");
    if (!b) return;
    const c = b.closest(".ctrl");
    setPath(p, c.dataset.path, getPath(D, c.dataset.path));
    syncCtrl(c); schedule(); commit();
  });

  const presets = [
    ["CDD proposal", () => Object.assign(p.scenarios.proposed, E.clone(D.scenarios.proposed))],
    ["No change", () => Object.assign(p.scenarios.proposed, E.clone(p.scenarios.current))],
    ["5 ft all around", () => Object.assign(p.scenarios.proposed, { frontMin: 5, rearMin: 5, frSum: 10, sideMin: 5, sideSum: 10 })],
    ["7.5 ft all around", () => Object.assign(p.scenarios.proposed, { frontMin: 7.5, rearMin: 7.5, frSum: 15, sideMin: 7.5, sideSum: 15 })],
  ];
  $("#presets").innerHTML = `<span class="muted small" style="width:100%">Proposed-zoning presets</span>` + presets.map(([l], i) => `<button type="button" data-i="${i}">${l}</button>`).join("");
  $("#presets").addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    presets[+b.dataset.i][1](); syncControls(); schedule(); commit();
  });
  $("#resetAll").addEventListener("click", () => { p = E.clone(D); syncControls(); schedule(); commit(); });
  $("#undoBtn").addEventListener("click", () => {
    if (!undoStack.length) return;
    p = undoStack.pop(); committed = E.clone(p);
    syncControls(); schedule(); $("#undoBtn").disabled = !undoStack.length;
  });
}

function syncCtrl(c) {
  const v = getPath(p, c.dataset.path), u = c.dataset.unit;
  if (c.dataset.kind === "select") { $("select", c).value = v; c.classList.toggle("changed", v !== getPath(D, c.dataset.path)); return; }
  const [r, n] = $$("input", c);
  if (document.activeElement !== r) r.value = v;
  if (document.activeElement !== n) n.value = disp(v, u);
  c.classList.toggle("changed", Math.abs(v - getPath(D, c.dataset.path)) > 1e-9);
}
function syncControls() {
  $$(".ctrl").forEach(syncCtrl);
  $$("[data-cls]").forEach((cb) => { cb.checked = !!p.include[cb.dataset.cls]; });
  markGroups();
}
function markGroups() {
  for (const g of $$("details.grp")) {
    let n = $$(".ctrl.changed", g).length;
    if (g.dataset.g === "classes") n = $$("[data-cls]", g).filter((cb) => cb.checked !== !!D.include[cb.dataset.cls]).length;
    $(".chg", g).textContent = n ? `${n} changed` : "";
  }
}
function commit() {
  const s = JSON.stringify(p);
  if (committed && JSON.stringify(committed) !== s) { undoStack.push(committed); if (undoStack.length > 50) undoStack.shift(); }
  committed = E.clone(p);
  $("#undoBtn").disabled = !undoStack.length;
  save();
}
function save() { store.set({ source: D.source, sizeRule: 1, prem20: 1, preScale: 1, hardScale: 1, r1220: 1, mp3: 1, u700: 1, px50: 1, px75: 1, p, caseKey, mixMode: ui.mixMode, types: ui.types, force6: ui.force6, showCases: ui.showCases }); }

// ------------------------------------------------------------------ recompute
let pending = false;
function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; recompute(); });
}
function recompute() {
  cmp = E.compare(P, p);
  markGroups();
  updateDerived();
  renderHeader();
  renderView();
  save();
}

// ------------------------------------------------------------------ header
const TEN = () => p.globals.tenure || "condo";
const BK = () => (E.CASES.includes(p.globals.baseCase) ? p.globals.baseCase : caseKey); // case used for current zoning
function renderTenureSeg() {
  $("#tenSeg").innerHTML = E.TENURES.map((t) => `<button type="button" role="radio" aria-checked="${t === TEN()}" data-t="${t}">${E.TENURE_LABEL[t]}</button>`).join("");
}
function renderHeightSeg() {
  const lo = p.globals.storiesLo;
  const hi = p.globals.storiesHi;
  $("#htSeg").innerHTML = [4, 3].map((n) => `<button type="button" role="radio" aria-checked="${n === lo}" data-h="${n}" title="${n} stories without inclusionary, +${hi - n} more (${hi} total) with inclusionary">${n}+${hi - n}</button>`).join("");
}
function renderCaseSeg() {
  renderTenureSeg();
  renderHeightSeg();
  $("#caseSeg").hidden = !ui.showCases;
  $("#caseSeg").innerHTML = E.CASES.map((k) => `<button type="button" role="radio" aria-checked="${k === caseKey}" data-k="${k}">Case ${k} · IZ ${fmt.pct(caseIZ(k))}</button>`).join("");
}
function delta(a, b, f = fmt.int, pctToo = true) {
  const d = b - a, cls = d < 0 ? "dn" : d > 0 ? "up" : "";
  const pc = a ? ` (${d >= 0 ? "+" : "−"}${Math.abs((d / a) * 100).toFixed(0)}%)` : "";
  return `<span class="${cls}">${d >= 0 ? "+" : "−"}${f(Math.abs(d))}${pctToo ? pc : ""}</span>`;
}
function renderHeader() {
  renderCaseSeg();
  const s = cmp.cases[caseKey];
  const du = s.unitsProp - s.unitsCur;
  const dv = s.viableProp - s.viableCur;
  $("#finding").innerHTML = `With these inputs, the proposal leaves <b>${fmt.int(s.viableProp)}</b> of ${fmt.int(s.included)} included C-1 parcels viable for ${{ size: "condo or (over " + (p.globals.rentalOver ?? 20) + " units) rental", condo: "condo", rental: "rental", best: "condo or rental" }[TEN()]} redevelopment, ${dv < 0 ? "down" : dv > 0 ? "up" : "unchanged"} from <b>${fmt.int(s.viableCur)}</b> under current zoning — <b>${fmt.int(Math.abs(du))} ${du <= 0 ? "fewer" : "more"} units</b> on viable parcels (current zoning at ${fmt.pct(caseIZ(BK()))} inclusionary; proposal under Case ${caseKey}, ${fmt.pct(caseIZ(caseKey))} inclusionary on 6-story buildings).`;
  const figs = [
    ["Viable parcels, proposed", fmt.int(s.viableProp), `vs ${fmt.int(s.viableCur)} now · ${delta(s.viableCur, s.viableProp)}`],
    ["Units on viable parcels", fmt.int(s.unitsProp), `vs ${fmt.int(s.unitsCur)} · ${delta(s.unitsCur, s.unitsProp)}<br>${fmt.int(s.unitsProp - s.rentalUnitsProp)} condo · ${fmt.int(s.rentalUnitsProp)} rental (now ${fmt.int(s.unitsCur - s.rentalUnitsCur)} · ${fmt.int(s.rentalUnitsCur)})<br>Parcels: ${fmt.int(s.viableProp - s.rentalProp)} condo-viable · ${fmt.int(s.rentalProp)} rental-viable (now ${fmt.int(s.viableCur - s.rentalCur)} · ${fmt.int(s.rentalCur)})`],
    ["Developable gross sf", fmt.sf(s.gsfProp), `vs ${fmt.sf(s.gsfCur)} · ${delta(s.gsfCur, s.gsfProp, fmt.sf)}`],
    [TEN() === "condo" ? "Net saleable sf" : TEN() === "rental" ? "Net rentable sf" : "Net saleable + rentable sf", fmt.sf(s.nsfProp), `vs ${fmt.sf(s.nsfCur)} · ${delta(s.nsfCur, s.nsfProp, fmt.sf)}`],
    ["Parcels lost / gained", `${fmt.int(s.lost)} / ${fmt.int(s.gained)}`, `${fmt.int(s.unitsLost)} units on lost parcels`],
  ];
  if (TEN() === "best" || TEN() === "size") figs.push(["Viable as rental, proposed", `${fmt.int(s.rentalProp)}`, `of ${fmt.int(s.viableProp)} viable · ${fmt.int(s.rentalCur)} now`]);
  $("#figs").innerHTML = figs.map(([k, v, sub]) => `<div class="fig"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`).join("");
}

// ------------------------------------------------------------------ views
const VIEWS = ["overview", "ask", "insights", "address", "archetypes", "map", "parcels", "method", "feedback"];
function currentView() { const h = location.hash.slice(1).split("/")[0]; return VIEWS.includes(h) ? h : "insights"; }
// drag the inputs panel's right edge to resize it (saved per browser)
function initResizer() {
  const app = $(".app"), bar = $("#ctlResizer"), KEY = "c1-ctl-w2", MIN = 220, DEF = 390;
  const set = (w) => { w = Math.round(Math.max(MIN, Math.min(w, Math.min(720, innerWidth * 0.6)))); app.style.setProperty("--ctlw", w + "px"); bar.setAttribute("aria-valuenow", w); return w; };
  let w = +localStorage.getItem(KEY) || DEF; set(w);
  const keep = (v) => { w = v; try { localStorage.setItem(KEY, v); } catch (e) {} };
  bar.addEventListener("pointerdown", (ev) => {
    ev.preventDefault(); bar.setPointerCapture(ev.pointerId); document.body.classList.add("resizing");
    const x0 = ev.clientX, w0 = $("#ctl").getBoundingClientRect().width;
    const move = (e) => set(w0 + e.clientX - x0);
    const up = (e) => { bar.releasePointerCapture(e.pointerId); document.body.classList.remove("resizing"); keep(set(w0 + e.clientX - x0)); bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); };
    bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", up);
  });
  bar.addEventListener("dblclick", () => keep(set(DEF)));
  bar.addEventListener("keydown", (ev) => { const d = ev.key === "ArrowLeft" ? -20 : ev.key === "ArrowRight" ? 20 : 0; if (d) { ev.preventDefault(); keep(set(w + d)); } });
}
function renderView() {
  const v = currentView();
  for (const n of VIEWS) $(`#v-${n}`).hidden = n !== v;
  $$("#tabs a").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ overview: renderOverview, ask: () => {}, insights: renderInsightsView, address: renderAddress, archetypes: renderArchetypes, map: renderMap, parcels: renderParcels, method: () => {}, feedback: renderFeedback })[v]();
}

function hbars(rows, f) {
  const mx = Math.max(1, ...rows.map((r) => r.v));
  return rows.map((r) => `<div class="hb"><div class="tr"><i style="width:${(r.v / mx) * 100}%;background:${r.c}"></i></div><b>${f(r.v)}</b></div>`).join("");
}

function renderOverview() {
  const s = cmp.cases[caseKey];
  const rows = [
    ["Viable parcels", "", s.viableCur, s.viableProp, fmt.int],
    ["Units on viable parcels", `avg unit ${fmt.int(p.globals.unitNsf)} net sf`, s.unitsCur, s.unitsProp, fmt.int],
    ["Developable gross sf", "viable parcels, incl. basement", s.gsfCur, s.gsfProp, fmt.sf],
    ["Net saleable sf", "viable parcels", s.nsfCur, s.nsfProp, fmt.sf],
    ["Zoning capacity", "gross sf if every included parcel built", s.capCur, s.capProp, fmt.sf],
    ["Viable parcels building 6 stories", "", s.sixCur, s.sixProp, fmt.int],
    ["Viable only as an addition", "keep the building, add on; no teardown pencils", s.addCur, s.addProp, fmt.int],
    ["Units from additions", "new units only", s.unitsAddCur, s.unitsAddProp, fmt.int],
    ["Unbuildable parcels", "buildable width or depth under the minimum", s.unbuildableCur, s.unbuildableProp, fmt.int],
  ];
  $("#cmpBars").innerHTML = `<div class="legend"><span><i style="background:var(--cur)"></i>Current zoning · IZ ${fmt.pct(caseIZ(BK()))}</span><span><i style="background:var(--prop)"></i>Proposed zoning · Case ${caseKey} · IZ ${fmt.pct(caseIZ(caseKey))}</span></div>` +
    rows.map(([t, sub, a, b, f]) => `<div class="cb"><div class="t">${t}${sub ? `<small>${sub}</small>` : ""}</div><div class="bars">${hbars([{ v: a, c: "var(--cur)" }, { v: b, c: "var(--prop)" }], f)}</div></div>`).join("");

  const ct = E.CASES.map((k) => ({ k, s: cmp.cases[k] }));
  const METR = [["Viable parcels", "viable", fmt.int], ["Units (viable parcels)", "units", fmt.int], ["Gross sf (w/ bsmt)", "gsf", fmt.compact], ["Net saleable sf", "nsf", fmt.compact]];
  const pctChg = (a, b) => (a ? ((b - a) / a) : 0);
  const sgn = (d) => (d > 0 ? "+" : d < 0 ? "−" : "");
  const ac = (k) => (k === caseKey ? " act" : "");
  $("#chgTable").innerHTML = `<thead><tr><th rowspan="2">Metric</th><th rowspan="2" class="cg">Before<br><span class="sub">current, ${fmt.pct(caseIZ(BK()))} IZ</span></th>` +
      ct.map(({ k }) => `<th colspan="2" class="cg${ac(k)}">Case ${k}<br><span class="sub">CDD + ${fmt.pct(caseIZ(k))} IZ</span></th>`).join("") + `</tr><tr>` +
      ct.map(({ k }) => `<th class="cg${ac(k)}">With CDD</th><th class="${ac(k).trim()}">Change</th>`).join("") + `</tr></thead><tbody>` +
    METR.map(([l, m, f]) => `<tr><td>${l}</td><td class="cg">${f(ct[0].s[m + "Cur"])}</td>` + ct.map(({ k, s }) => {
      const a = s[m + "Cur"], b = s[m + "Prop"], d = b - a, cls = (d < 0 ? "neg" : d > 0 ? "pos" : "") + ac(k);
      return `<td class="cg${ac(k)}">${f(b)}</td><td class="${cls}">${sgn(d)}${f(Math.abs(d))}<span class="pc">${a ? sgn(d) + (Math.abs(pctChg(a, b)) * 100).toFixed(1) + "%" : "–"}</span></td>`;
    }).join("") + `</tr>`).join("") + `</tbody>`;
  $("#chgNote").textContent = `Included C-1 parcels: ${fmt.int(cmp.cases[caseKey].included)}. ${{ condo: "Condos for sale", rental: "Rental", best: "Best of condo or rental" }[TEN()]}; all other inputs as set in the sidebar. “Before” is always current zoning with today's ${fmt.pct(caseIZ(BK()))} inclusionary rule; each case changes only the proposal. The highlighted case is the one selected in the header.`;
  $("#caseTable").innerHTML = `<thead><tr><th>Case</th><th>IZ</th><th>Viable now</th><th>Viable proposed</th><th>Lost</th><th>Gained</th><th>Units now</th><th>Units proposed</th><th>Δ units</th><th>Δ gross sf</th><th>6-story now</th><th>6-story proposed</th></tr></thead><tbody>` +
    ct.map(({ k, s }) => `<tr class="${k === caseKey ? "act" : ""}"><td>Case ${k}</td><td>${fmt.pct(caseIZ(k))}</td><td>${fmt.int(s.viableCur)}</td><td>${fmt.int(s.viableProp)}</td><td>${fmt.int(s.lost)}</td><td>${fmt.int(s.gained)}</td><td>${fmt.int(s.unitsCur)}</td><td>${fmt.int(s.unitsProp)}</td><td class="${s.unitsProp < s.unitsCur ? "neg" : "pos"}">${fmt.signed(s.unitsProp - s.unitsCur)}</td><td>${fmt.sf(s.gsfProp - s.gsfCur)}</td><td>${fmt.int(s.sixCur)}</td><td>${fmt.int(s.sixProp)}</td></tr>`).join("") + "</tbody>";

  const tt = cmp.tenure[caseKey];
  $("#tenTable").innerHTML = `<thead><tr><th>Building type</th><th>Viable now</th><th>Viable proposed</th><th>Lost</th><th>Units now</th><th>Units proposed</th><th>Δ units</th><th>Built as rental (proposed)</th></tr></thead><tbody>` +
    E.TENURES.map((t) => { const r = tt[t]; return `<tr class="${t === TEN() ? "act" : ""}"><td>${E.TENURE_LABEL[t]}</td><td>${fmt.int(r.viableCur)}</td><td>${fmt.int(r.viableProp)}</td><td>${fmt.int(r.lost)}</td><td>${fmt.int(r.unitsCur)}</td><td>${fmt.int(r.unitsProp)}</td><td class="${r.unitsProp < r.unitsCur ? "neg" : "pos"}">${fmt.signed(r.unitsProp - r.unitsCur)}</td><td>${fmt.int(r.rentalProp)}</td></tr>`; }).join("") + "</tbody>";
  const g = p.globals;
  $("#tenNote").innerHTML = `Rental: ${fmt.int(g.rentUnitNsf)} sf units, ${fmt.pct(g.vacancy)} vacancy, ${E.opexWords(g)}, ${fmt.pct(g.capRate, 2)} cap rate, viable when ${g.rentTest === 1 ? `yield on cost ≥ ${fmt.pct(g.capRate + g.yocSpread, 2)}` : `${E.testLabel(g, g.rentHurdle).replace(/^P/, "p")}, at stabilized value`}. Condo units use ${fmt.int(g.unitNsf)} sf, so unit counts differ for the same building. Rental inputs are placeholders.`;
  const brk = (host, map, order) => {
    const entries = order ? order.map((k) => [k, map.get(k)]).filter((e) => e[1]) : [...map.entries()].sort((a, b) => b[1].parcels - a[1].parcels);
    const mx = Math.max(1, ...entries.map(([, r]) => r.viableCur), ...entries.map(([, r]) => r.viableProp));
    $(host).innerHTML = `<div class="brk">${entries.map(([k, r]) => `<div class="r"><div><b>${esc(k)}</b><div class="n">${fmt.int(r.parcels)} parcels</div></div><div class="bb">
      <div class="hb"><div class="tr"><i style="width:${(r.viableCur / mx) * 100}%;background:var(--cur)"></i></div><b>${fmt.int(r.viableCur)}</b></div>
      <div class="hb"><div class="tr"><i style="width:${(r.viableProp / mx) * 100}%;background:var(--prop)"></i></div><b>${fmt.int(r.viableProp)}</b></div>
      <div class="n">${fmt.int(r.lost)} lost · ${fmt.int(r.unitsLost)} units on them · ${fmt.int(r.gained)} gained</div></div></div>`).join("")}</div>`;
  };
  brk("#byLot", E.breakdown(P, cmp, (i) => E.lotBand(P.area[i]), caseKey), E.LOT_BANDS.map((b) => b[0]));
  brk("#byZip", E.breakdown(P, cmp, (i) => P.zip[i] || "none", caseKey));
  const bc = [...E.breakdown(P, cmp, (i) => P.classes[P.cls[i]], caseKey).entries()].sort((a, b) => b[1].parcels - a[1].parcels);
  $("#byClass").innerHTML = `<thead><tr><th>Class</th><th>Parcels</th><th>Viable now</th><th>Viable proposed</th><th>Lost</th><th>Units lost</th></tr></thead><tbody>` +
    bc.map(([k, r]) => `<tr><td>${esc(k)}</td><td>${fmt.int(r.parcels)}</td><td>${fmt.int(r.viableCur)}</td><td>${fmt.int(r.viableProp)}</td><td>${fmt.int(r.lost)}</td><td>${fmt.int(r.unitsLost)}</td></tr>`).join("") + "</tbody>";
}

// ------------------------------------------------------------------ parcel detail
function parcelDetail(i) {
  const z = p.zips[P.zip[i]];
  const lot = { w: P.w[i], d: P.d[i], area: P.area[i], liv: P.liv[i], land: P.av[i] * (1 + p.globals.landPrem), pa: z ? z.above : 0, pb: z ? z.below : 0, rent: z ? z.rent : 0 };
  const rc = E.proForma(lot, p.scenarios.current, p.globals), rp = E.proForma(lot, p.scenarios.proposed, p.globals);
  const st = cmp.status[caseKey][i];
  const row = (l, f) => `<tr><td>${l}</td><td>${f(rc)}</td><td>${f(rp)}</td></tr>`;
  const c = (r) => r.cases[r === rc ? BK() : caseKey];
  return `<div class="detail"><div class="hd"><h4>${esc(P.addr[i] || "(no address)")} · ${esc(P.zip[i])}</h4><span class="st" style="--c:${STATUS_COLORS[st]}">${E.STATUS_LABEL[st]} (Case ${caseKey})</span></div>
    <p class="small muted">GIS ${esc(P.id[i])} · ${esc(P.classes[P.cls[i]])} · ${fmt.int(P.area[i])} sf lot, about ${P.w[i]} × ${P.d[i]} ft${P.flags[P.flag[i]] ? ` · ${esc(P.flags[P.flag[i]])} shape (rectangularity ${P.rect[i]})` : ""} · assessed ${fmt.usd(P.av[i])} · ${fmt.int(P.units0[i])} existing units${P.yr[i] ? ` · built ${P.yr[i]}` : ""}</p>
    <div class="scroll"><table class="mini"><tr><th></th><th>Current zoning</th><th>Proposed zoning</th></tr>
    ${row("Floorplate", (r) => fmt.int(r.fp) + " sf")}
    ${row(`${p.globals.storiesLo} stories: units · profit on cost`, (r) => r.fp ? `${r.lo.units} · ${fmt.pct(r.lo.poc, 1)}` : "unbuildable")}
    ${row(`${p.globals.storiesHi} stories (IZ ${fmt.pct(caseIZ(BK()))} now / ${fmt.pct(caseIZ(caseKey))} proposed): units · POC`, (r) => r.hi.gsf ? `${r.hi.units} · ${fmt.pct(c(r).poc6, 1)}` : (r.fp ? `lot under ${fmt.int(p.globals.lotThresh)} sf` : "–"))}
    ${row("Addition (keep building): units · POC", (r) => r.add && r.add.units ? `${r.add.units} · ${fmt.pct(r.add.poc, 1)}` : "–")}
    ${row("Builds", (r) => !r.fp ? "–" : c(r).add ? "addition to existing" : `${c(r).stories} stories + bsmt`)}
    ${row("Gross sf", (r) => fmt.int(c(r).gsf))}
    ${row("Profit", (r) => fmt.usd(c(r).profit))}
    ${row(`Rental ${p.globals.storiesLo} st: units · POC · yield`, (r) => r.fp ? `${r.rlo.units} · ${fmt.pct(r.rlo.poc, 1)} · ${fmt.pct(r.rlo.yoc, 2)}` : "–")}
    ${row(`Rental ${p.globals.storiesHi} st: units · POC · yield`, (r) => { const rr = r.rental[r === rc ? BK() : caseKey].r6; return rr.cost && r.rhi.gsf ? `${r.rhi.units} · ${fmt.pct(rr.poc, 1)} · ${fmt.pct(rr.yoc, 2)}` : "–"; })}
    ${row("Builds as", (r) => (r.fp ? (c(r).tenure === "rental" ? "rental" : "condo") : "–"))}
    ${row("Viable?", (r) => c(r).viable ? '<span class="verdict y">✓ yes</span>' : '<span class="verdict n">✗ no</span>')}
    </table></div>
    <div class="acts" style="margin-top:8px"><button type="button" data-arch="${i}">Explore this lot in Lot archetypes</button></div></div>`;
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-arch]");
  if (!b) return;
  const i = +b.dataset.arch;
  ui.arch = { w: P.w[i], d: P.d[i], area: P.area[i], zip: P.zip[i], land: P.av[i], label: P.addr[i] || P.id[i], kind: "parcel", count: 1, idx: [i] };
  location.hash = "#archetypes";
});

// ------------------------------------------------------------------ feedback
const FB_API = "/api/feedback";
function inputDiff() {
  const out = {};
  const walk = (a, b, path) => {
    if (a && typeof a === "object") { for (const k of Object.keys(a)) walk(a[k], b ? b[k] : undefined, path ? `${path}.${k}` : k); return; }
    if (a !== b) out[path] = { value: a, default: b };
  };
  for (const k of ["scenarios", "globals", "zips", "include"]) walk(p[k], D[k], k);
  return out;
}
function renderFeedback() {
  const n = Object.keys(inputDiff()).length;
  $("#fbDiff").textContent = n ? `(${n} input${n > 1 ? "s" : ""} changed from defaults, plus Case ${caseKey})` : "(all inputs at defaults)";
  const f = $("#fbForm");
  if (f.dataset.bound) return;
  f.dataset.bound = 1;
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(f);
    const msg = String(fd.get("message") || "").trim();
    const st = $("#fbStatus");
    if (msg.length < 3) { st.textContent = "Please write a message first."; $("#fbMsg").focus(); return; }
    const body = { kind: fd.get("kind"), area: fd.get("area"), message: msg, name: fd.get("name"), email: fd.get("email"), website: fd.get("website"),
      page: location.hash, inputs: $("#fbAttach").checked ? { caseKey, tenure: p.globals.tenure, changed: inputDiff() } : null };
    $("#fbSend").disabled = true; st.textContent = "Sending…";
    try {
      const r = await fetch(FB_API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `error ${r.status}`);
      st.textContent = "Thanks — sent.";
      $("#fbMsg").value = "";
    } catch (e) {
      st.textContent = /Failed to fetch|NetworkError|404|405/.test(e.message) ? "Feedback can't be sent from this copy of the site. Please use the live site." : `Couldn't send: ${e.message}`;
    }
    $("#fbSend").disabled = false;
  });
  let pw = "";
  const load = async () => {
    const st = $("#fbOwnStatus");
    st.textContent = "Loading…";
    try {
      const r = await fetch(FB_API, { headers: { "x-feedback-password": pw } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `error ${r.status}`);
      const items = j.items || [];
      st.textContent = `${items.length} submission${items.length === 1 ? "" : "s"}.`;
      const kindL = { "model-change": "Model change", problem: "Problem", feedback: "Feedback" };
      $("#fbList").innerHTML = items.map((it) => {
        const ch = it.inputs && it.inputs.changed ? Object.entries(it.inputs.changed) : [];
        return `<article class="fbitem"><div class="hd"><span><b>${esc(kindL[it.kind] || it.kind)}</b> · ${esc(it.area || "")}</span><span class="muted small">${esc(new Date(it.at).toLocaleString())}</span></div>
          <p style="white-space:pre-wrap">${esc(it.message)}</p>
          <p class="small muted">${esc(it.name || "anonymous")}${it.email ? ` · <a href="mailto:${esc(it.email)}">${esc(it.email)}</a>` : ""}${it.page ? ` · from ${esc(it.page)}` : ""}${it.inputs ? ` · Case ${esc(it.inputs.caseKey || "")}, ${esc(it.inputs.tenure || "")}` : ""}</p>
          ${ch.length ? `<details><summary class="small">${ch.length} changed input${ch.length > 1 ? "s" : ""}</summary><table class="mini">${ch.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(String(v.default))} → <b>${esc(String(v.value))}</b></td></tr>`).join("")}</table></details>` : ""}
          <div class="acts"><button type="button" data-fbdel="${esc(it.id)}">Delete</button></div></article>`;
      }).join("");
      const fails = j.failedLogins || [];
      $("#fbFails").innerHTML = `<details><summary>Failed logins (${fails.length})</summary>${fails.length ? `<div style="overflow-x:auto"><table class="mini"><tr><th>When</th><th>Password tried</th><th>Action</th><th>From</th></tr>${fails.map((f) =>
        `<tr><td>${esc(new Date(f.at).toLocaleString())}</td><td>${f.tried ? `<details><summary>Show</summary><code>${esc(f.tried)}</code></details>` : "Not readable"}</td><td>${esc(f.action)}</td><td>${esc([f.ip, f.place].filter(Boolean).join(" · "))}<br><span class="muted small">${esc(f.device)}</span></td></tr>`).join("")}</table></div>` : "<p class=\"small\">None yet.</p>"}</details>`;
    } catch (e) { $("#fbFails").innerHTML = ""; st.textContent = /Failed to fetch|NetworkError/.test(e.message) ? "Can't reach the feedback service from this copy of the site." : e.message; $("#fbList").innerHTML = ""; }
  };
  $("#fbLogin").addEventListener("submit", (ev) => { ev.preventDefault(); pw = $("#fbPw").value; load(); });
  $("#fbList").addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-fbdel]");
    if (!b || !confirm("Delete this submission?")) return;
    await fetch(`${FB_API}?id=${encodeURIComponent(b.dataset.fbdel)}`, { method: "DELETE", headers: { "x-feedback-password": pw } });
    load();
  });
}

// ------------------------------------------------------------------ insights
let insKey = null, insRun = 0;
async function renderInsightsView() {
  const key = JSON.stringify([p, caseKey]);
  if (key === insKey) return;
  insKey = key;
  const run = ++insRun;
  $("#insOut").classList.add("busy");
  const status = (t) => { if (run === insRun) $("#insStatus").textContent = t; };
  try {
    const I = await INS.computeInsights(P, p, caseKey, cmp, status);
    if (run !== insRun) return;
    $("#insOut").innerHTML = INS.renderInsights(I, p);
    status("");
  } catch (e) { status("Could not compute insights: " + e.message); console.error(e); }
  $("#insOut").classList.remove("busy");
}

// ------------------------------------------------------------------ address lookup
const ABBR = { street: "st", avenue: "ave", av: "ave", road: "rd", place: "pl", terrace: "ter", court: "ct", lane: "ln", square: "sq", circle: "cir",
  parkway: "pkwy", drive: "dr", boulevard: "blvd", highway: "hwy", north: "n", south: "s", east: "e", west: "w", mount: "mt", saint: "st" };
const normAddr = (t) => String(t || "").toLowerCase().replace(/[.,#]/g, " ").split(/\s+/).filter(Boolean).filter((w) => !/^(cambridge|ma|massachusetts|0213\d|0214\d|usa)$/.test(w)).map((w) => ABBR[w] || w);
let addrIdx = null;
function addrIndex() {
  if (!addrIdx) addrIdx = Array.from({ length: P.n }, (_, i) => ({ i, toks: normAddr(P.addr[i]), id: P.id[i].toLowerCase() }));
  return addrIdx;
}
function numRange(t) { const m = /^(\d+)[a-z]?(?:-(\d+)[a-z]?)?$/.exec(t || ""); return m ? [+m[1], m[2] ? +m[2] : +m[1]] : null; }
function searchAddr(q, n = 8) {
  const qt = normAddr(q);
  if (!qt.length) return { hits: [], near: false };
  const qid = q.trim().toLowerCase();
  const qNum = /^\d/.test(qt[0]) ? qt[0] : null, qn = qNum ? parseInt(qNum) : null;
  const words = qNum ? qt.slice(1) : qt;
  const exact = [], street = [];
  for (const r of addrIndex()) {
    if (r.id === qid) { exact.push({ i: r.i, s: 1000 }); continue; }
    let s = 0, ok = true;
    for (const w of words) {
      const hit = r.toks.slice(1).some((t) => t === w) ? 2 : r.toks.some((t) => t.startsWith(w)) ? 1 : 0;
      if (!hit) { ok = false; break; }
      s += hit;
    }
    if (!ok) continue;
    const rg = numRange(r.toks[0]);
    if (qNum == null) { exact.push({ i: r.i, s, d: rg ? rg[0] : 1e9 }); continue; }
    if (r.toks[0] === qNum) exact.push({ i: r.i, s: s + 3, d: 0 });
    else if (rg && qn >= rg[0] && qn <= rg[1]) exact.push({ i: r.i, s: s + 2, d: 0 });
    else if (r.toks[0] && r.toks[0].startsWith(qNum)) exact.push({ i: r.i, s: s + 1, d: rg ? rg[0] : 1e9 });
    else street.push({ i: r.i, s, d: rg ? Math.abs(rg[0] - qn) : 1e9 });
  }
  const sorter = (a, b) => b.s - a.s || a.d - b.d;
  if (exact.length) return { hits: exact.sort(sorter).slice(0, n).map((o) => o.i), near: false };
  return { hits: street.sort(sorter).slice(0, n).map((o) => o.i), near: street.length > 0 };
}
let adSel = -1, adHits = [];
function adSuggest() {
  const q = $("#adQ").value;
  const res = q.trim().length >= 2 ? searchAddr(q) : { hits: [], near: false };
  adHits = res.hits;
  adSel = adHits.length ? 0 : -1;
  const ul = $("#adList");
  ul.hidden = !adHits.length && !q.trim();
  ul.innerHTML = (res.near ? `<li class="m">That number isn't on the C-1 list. Nearest on this street:</li>` : "") + (adHits.length ? adHits.map((i, k) => `<li role="option" data-adi="${i}" aria-selected="${k === adSel}"><span>${esc(P.addr[i] || P.id[i])}</span><span class="m">${esc(P.zip[i])} · ${esc(P.classes[P.cls[i]])} · ${fmt.int(P.area[i])} sf</span></li>`).join("")
    : (q.trim().length >= 2 ? `<li class="m">No C-1 parcel matches. Only parcels in the workbook's C-1 list are searchable.</li>` : ""));
}
function adPick(i) { $("#adList").hidden = true; location.hash = `#address/${encodeURIComponent(P.id[i])}`; }

function renderAddress() {
  const q = $("#adQ");
  if (!q.dataset.bound) {
    q.dataset.bound = 1;
    q.addEventListener("input", adSuggest);
    q.addEventListener("keydown", (ev) => {
      const ul = $("#adList");
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        if (!adHits.length) return;
        ev.preventDefault();
        adSel = (adSel + (ev.key === "ArrowDown" ? 1 : -1) + adHits.length) % adHits.length;
        $$("li[data-adi]", ul).forEach((li, k) => li.setAttribute("aria-selected", k === adSel));
      } else if (ev.key === "Enter") { if (adSel >= 0) adPick(adHits[adSel]); }
      else if (ev.key === "Escape") ul.hidden = true;
    });
    $("#adList").addEventListener("mousedown", (ev) => { const li = ev.target.closest("[data-adi]"); if (li) { ev.preventDefault(); adPick(+li.dataset.adi); } });
    q.addEventListener("blur", () => setTimeout(() => ($("#adList").hidden = true), 150));
  }
  const id = decodeURIComponent(location.hash.split("/")[1] || "");
  const i = id ? P.id.indexOf(id) : -1;
  if (i < 0) {
    $("#adOut").innerHTML = `<p class="muted">Try ${["Hancock St", "Fayerweather St", "Antrim St"].map((s) => `“${s}”`).join(", ")}, or a GIS ID like ${esc(P.id[1])}.</p>`;
    return;
  }
  if (document.activeElement !== q) q.value = P.addr[i] || P.id[i];
  $("#adOut").innerHTML = addressReport(i);
}

function addressReport(i) {
  const g = p.globals, z = p.zips[P.zip[i]];
  const lot = { w: P.w[i], d: P.d[i], area: P.area[i], liv: P.liv[i], land: P.av[i] * (1 + g.landPrem), pa: z ? z.above : 0, pb: z ? z.below : 0, rent: z ? z.rent : 0 };
  const included = cmp.status[caseKey][i] !== E.STATUS.EXCLUDED;
  const flag = P.flags[P.flag[i]];
  const iz = caseIZ(caseKey);
  const sc = [["Current zoning", p.scenarios.current, BK()], ["Proposed zoning", p.scenarios.proposed, caseKey]].map(([name, s, kk]) => {
    const iz = caseIZ(kk);
    const e = AR.evalLot(lot, s, p, kk, false);
    const opts = [
      { k: `Condo · ${g.storiesLo} st + bsmt`, o: e.opt4, h: 4, t: "condo" },
      { k: `Condo · ${g.storiesHi} st + bsmt · IZ ${fmt.pct(iz)}`, o: e.opt6, h: 6, t: "condo" },
      { k: `Rental · ${g.storiesLo} st + bsmt`, o: e.fp ? e.ropt4 : null, h: 4, t: "rental" },
      { k: `Rental · ${g.storiesHi} st + bsmt · IZ ${fmt.pct(iz)}`, o: e.ropt6, h: 6, t: "rental" },
      { k: "Condo · addition, keep building", o: e.optAdd, h: g.storiesLo, t: "condo", add: true },
    ].filter((x) => x.o && x.o.gsf > 0 && x.o.units > 0);
    const ten = TEN();
    const bigN = g.rentalOver ?? 20, big = (x) => ((x.h === 6 ? e.opt6 : e.opt4)?.units || 0) > bigN;
    const pool = opts.filter((x) => ten === "best" || (ten === "size" ? x.add || (x.t === "rental") === big(x) : x.t === ten));
    // a teardown that pencils comes first; an addition only where no teardown does (as in the engine)
    const best = pool.filter((x) => x.o.viable && !x.add).sort((a, b) => b.o.profit - a.o.profit)[0] || pool.filter((x) => x.o.viable).sort((a, b) => b.o.profit - a.o.profit)[0] || pool.filter((x) => !x.add).sort((a, b) => b.o.poc - a.o.poc)[0] || pool[0] || null;
    // the addition on its own, whether or not additions are switched on
    const addAlt = e.fp ? E.additionOption(lot, s, { ...g, addOn: 1 }, e.fp, e.r.cp) : null;
    return { name, s, e, opts, best, addAlt: addAlt && addAlt.units > 0 ? addAlt : null };
  });
  const cpUnits = (o) => o.stack || E.costStack(lot.land, o.gsf, o.units, o.cp || sc[0].e.r.cp);
  const addNote = (x) => {
    const a = x.addAlt, b = x.best;
    if (!a || !a.viable || (b && b.add)) return b && b.add ? `<p class="addnote"><b>Viable as an addition only</b>: no teardown pencils here.</p>` : "";
    const txt = `${a.units} new unit${a.units === 1 ? "" : "s"}, ${fmt.int(a.gsf)} gsf added, profit ${fmt.usd(a.profit)}`;
    if (b && b.o.viable) return `<p class="addnote">Also viable as an addition to the existing building (${txt}).</p>`;
    return `<p class="addnote"><b>Viable as an addition</b>: keeping the existing ${fmt.int(P.liv[i])} sf building and adding on pencils (${txt}, no land cost).${g.addOn ? "" : " Additions are switched off, so this parcel isn't counted as viable; turn on “Allow additions” in the inputs to count it."}</p>`;
  };
  const verdictCard = (x) => {
    const b = x.best;
    if (!x.e.fp) { const d = E.buildableDims(lot.w, lot.d, x.s); return `<div class="n"><div class="t">${x.name}</div><div class="b">Unbuildable</div><div class="small">Buildable ${d.bw < x.s.minDim ? `width ${d.bw.toFixed(1)} ft` : `depth ${d.bd.toFixed(1)} ft`} is under the ${x.s.minDim} ft minimum.</div></div>`; }
    if (!b) return `<div class="n"><div class="t">${x.name}</div><div class="b">No option</div></div>`;
    return `<div class="${b.o.viable ? "y" : "n"}"><div class="t">${x.name} · best option</div><div class="b">${b.o.viable ? "Pencils" : "Doesn't pencil"}: ${esc(b.k)}</div>
      <div class="small">${b.o.units} units · ${fmt.int(b.o.gsf)} gsf · profit ${fmt.usd(b.o.profit)} (${fmt.pct(b.o.poc, 1)} on cost) · needs ${fmt.usd(Math.max(g.minProfit, g.minProfitPct * b.o.cost))}</div>
      <div class="small">${b.add ? `Keeps the existing ${fmt.int(P.liv[i])} sf building and adds ${fmt.int(b.o.gsf)} gsf; no land cost.` : `Land that would just pencil: <b>${fmt.usd(b.o.rlv)}</b> vs assessed ${fmt.usd(lot.land)}`}</div>${addNote(x)}</div>`;
  };
  const col = (x, ci) => {
    const b = x.best;
    const plan = x.e.fp ? AR.sitePlan(lot, x.s, { fp: b ? (b.o.fpUsed ?? b.o.fp ?? x.e.fp) : x.e.fp, eff: b ? b.o.eff : 0.85 },
      b ? E.unitMix(b.o.nsf ?? b.o.gsf * b.o.eff, b.o.units, ui.types) : { n: 0, counts: {} }, ui.types, { id: "ad" + ci, levels: (b ? b.h : 4) + g.bsmt })
      : AR.sitePlan(lot, x.s, { fp: 0 }, { n: 0, counts: {} }, ui.types, { id: "ad" + ci, levels: 1 });
    const r = (l, f, cls = "") => `<tr class="${cls}"><td>${l}</td>${x.opts.map((o) => `<td>${f(o.o, o)}</td>`).join("")}</tr>`;
    const tbl = x.opts.length ? `<div class="scroll"><table class="opt"><tr><th></th>${x.opts.map((o) => `<th class="${o === b ? "best" : ""}">${esc(o.k)}</th>`).join("")}</tr>
      ${r("Units", (o, m) => `${o.units}${m.h === 6 && o.izUnits ? ` (${o.izUnits} IZ)` : ""}`, "hd")}
      ${r("Gross sf", (o) => fmt.int(o.gsf))}
      ${r("Revenue / net value", (o) => fmt.usd(o.rev))}
      ${r("Land", (o) => (o.stack ? "already owned" : fmt.usd(lot.land)))}
      ${r("Hard + soft", (o) => fmt.usd(cpUnits(o).hard + cpUnits(o).soft))}
      ${r("Interest, fees, equity", (o) => fmt.usd(cpUnits(o).interest + cpUnits(o).fees + cpUnits(o).equity))}
      ${r("Total cost", (o) => fmt.usd(o.cost), "hd")}
      ${r("Profit", (o) => fmt.usd(o.profit))}
      ${r("Profit on cost", (o) => fmt.pct(o.poc, 1), "hd")}
      ${r("Months", (o) => { const m = cpUnits(o).months; return m ? Math.round(m.total) : "–"; })}
      ${r("Verdict", (o) => (o.viable ? '<span class="verdict y">✓ pencils</span>' : '<span class="verdict n">✗ no</span>'))}
      ${r("Residual land value", (o) => (o.rlv == null ? "–" : fmt.usd(o.rlv)))}
    </table></div>` : "";
    const capNote = x.e.opt4 && x.e.opt4.capped ? `<p class="small muted">The ${g.storiesLo}-story option is held under the inclusionary trigger: footprint ${fmt.int(x.e.opt4.fpUsed)} of ${fmt.int(x.e.fp)} sf allowed.</p>` : "";
    const no6 = x.e.fp && !x.e.opt6 ? `<p class="small muted">${g.storiesHi} stories needs a ${fmt.int(g.lotThresh)} sf lot; this one is ${fmt.int(lot.area)} sf.</p>` : "";
    return `<div class="acol"><h4 style="margin:0 0 4px">${x.name}</h4>${plan}${capNote}${no6}${tbl}</div>`;
  };
  const [A0, B0] = sc;
  const change = A0.best && B0.best ? (A0.best.o.viable && !B0.best.o.viable ? "loses viability under the proposal" : !A0.best.o.viable && B0.best.o.viable ? "gains viability under the proposal" : A0.best.o.viable ? "pencils under both" : "doesn't pencil under either") : "";
  return `<div class="adhead"><h3>${esc(P.addr[i] || P.id[i])}</h3><span class="muted">${esc(P.zip[i])} · GIS ${esc(P.id[i])} · <a href="#address/${encodeURIComponent(P.id[i])}">link to this page</a></span></div>
    ${!included ? `<p class="warnnote">${esc(P.classes[P.cls[i]])} parcels are excluded from the citywide counts (see “Property classes counted”). The economics below are shown anyway.</p>` : ""}
    ${flag ? `<p class="warnnote">Irregular lot (rectangularity ${P.rect[i]}): the model treats it as a ${P.w[i]} × ${P.d[i]} ft rectangle, so treat the results as rough.</p>` : ""}
    <div class="adfacts">
      <div><div class="k">Lot</div><div class="v">${fmt.int(P.area[i])} sf · ≈ ${P.w[i]} × ${P.d[i]} ft</div></div>
      <div><div class="k">Use</div><div class="v">${esc(P.classes[P.cls[i]])}</div></div>
      <div><div class="k">Existing</div><div class="v">${fmt.int(P.units0[i])} units · ${fmt.int(P.liv[i])} sf${P.yr[i] ? ` · ${P.yr[i]}` : ""}</div></div>
      <div><div class="k">Assessed value = land cost</div><div class="v">${fmt.usd(P.av[i])}${g.landPrem ? ` → ${fmt.usd(lot.land)}` : ""} ($${fmt.int(P.av[i] / P.area[i])}/lot sf)</div></div>
      <div><div class="k">Sale price, ${esc(P.zip[i])}</div><div class="v">$${fmt.int(lot.pa)} / $${fmt.int(lot.pb)} nsf</div></div>
    </div>
    <p>${change ? `This parcel <b>${change}</b>` : ""} (current zoning at ${fmt.pct(caseIZ(BK()))} inclusionary, the proposal under Case ${caseKey}: ${fmt.pct(caseIZ(caseKey))}, on ${g.storiesHi}-story buildings; ${TENURE_TXT()}).</p>
    <div class="adverd">${sc.map(verdictCard).join("")}</div>
    <div class="archcols">${sc.map(col).join("")}</div>
    <div class="acts" style="margin-top:12px"><button type="button" data-arch="${i}">Open in Lot archetypes to try other setbacks</button></div>
    <p class="small muted">Viability test: ${esc(E.testLabel(g))}, after interest, fees and the equity return. Residual land value is the most the land could cost for the best option to just pass. Change any input in the sidebar and this page updates.</p>`;
}
const TENURE_TXT = () => ({ size: `condos, or rental above ${p.globals.rentalOver ?? 20} units`, condo: "condos for sale", rental: "rental", best: "the better of condo or rental" })[TEN()];

// ------------------------------------------------------------------ map
let mapPts = null, mapScale = null;
function renderMap() {
  const cv = $("#map");
  const legend = [[1, "Viable both"], [2, "Lost viability"], [3, "Gained viability"], [4, "Not viable either"], [0, "Excluded"]];
  const st = cmp.status[caseKey];
  const counts = [0, 0, 0, 0, 0];
  for (let i = 0; i < P.n; i++) counts[st[i]]++;
  $("#mapLegend").innerHTML = legend.map(([k, l]) => `<label><input type="checkbox" data-ms="${k}" ${ui.mapShow[k] ? "checked" : ""}><i style="background:${STATUS_COLORS[k]}"></i>${l} · ${fmt.int(counts[k])}</label>`).join("");
  const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!mapPts) {
    let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
    for (let i = 0; i < P.n; i++) if (P.lat[i]) { la0 = Math.min(la0, P.lat[i]); la1 = Math.max(la1, P.lat[i]); lo0 = Math.min(lo0, P.lon[i]); lo1 = Math.max(lo1, P.lon[i]); }
    mapScale = { la0, la1, lo0, lo1, k: Math.cos(((la0 + la1) / 2) * Math.PI / 180) };
  }
  const m = mapScale, pad = 14;
  const sx = (W - 2 * pad) / ((m.lo1 - m.lo0) * m.k), sy = (H - 2 * pad) / (m.la1 - m.la0), s = Math.min(sx, sy);
  const ox = (W - (m.lo1 - m.lo0) * m.k * s) / 2, oy = (H - (m.la1 - m.la0) * s) / 2;
  mapPts = new Float32Array(P.n * 2);
  const probe = document.createElement("i");
  document.body.append(probe);
  const col = {};
  for (const k of [0, 1, 2, 3, 4]) { probe.style.color = STATUS_COLORS[k]; col[k] = getComputedStyle(probe).color; }
  probe.remove();
  const order = [0, 4, 1, 3, 2];
  for (const k of order) {
    if (!ui.mapShow[k]) continue;
    ctx.fillStyle = col[k];
    for (let i = 0; i < P.n; i++) {
      if (st[i] !== k || !P.lat[i]) continue;
      const x = ox + (P.lon[i] - m.lo0) * m.k * s, y = H - oy - (P.lat[i] - m.la0) * s;
      ctx.beginPath(); ctx.arc(x, y, k === 2 || k === 3 ? 2.6 : 1.8, 0, 7); ctx.fill();
    }
  }
  for (let i = 0; i < P.n; i++) {
    mapPts[2 * i] = P.lat[i] ? ox + (P.lon[i] - m.lo0) * m.k * s : -999;
    mapPts[2 * i + 1] = P.lat[i] ? H - oy - (P.lat[i] - m.la0) * s : -999;
  }
}
function nearestParcel(x, y) {
  let best = -1, bd = 64;
  const st = cmp.status[caseKey];
  for (let i = 0; i < P.n; i++) {
    if (!ui.mapShow[st[i]]) continue;
    const dx = mapPts[2 * i] - x, dy = mapPts[2 * i + 1] - y, d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function bindMap() {
  const cv = $("#map"), tip = $("#mapTip");
  cv.addEventListener("pointermove", (ev) => {
    if (!mapPts) return;
    const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    const i = nearestParcel(x, y);
    if (i < 0) { tip.style.display = "none"; return; }
    const st = cmp.status[caseKey][i];
    tip.innerHTML = `<div class="th">${esc(P.addr[i] || P.id[i])}</div>${fmt.int(P.area[i])} sf · ${E.STATUS_LABEL[st]}`;
    tip.style.display = "block";
    tip.style.left = Math.min(x + 12, cv.clientWidth - tip.offsetWidth - 4) + "px"; tip.style.top = (y + 12) + "px";
  });
  cv.addEventListener("pointerleave", () => { tip.style.display = "none"; });
  cv.addEventListener("click", (ev) => {
    const r = cv.getBoundingClientRect();
    const i = nearestParcel(ev.clientX - r.left, ev.clientY - r.top);
    if (i >= 0) $("#mapDetail").innerHTML = parcelDetail(i);
  });
  $("#mapLegend").addEventListener("change", (ev) => { const k = ev.target.dataset.ms; if (k != null) { ui.mapShow[k] = ev.target.checked; renderMap(); } });
  const mapRO = new ResizeObserver(() => { if (currentView() === "map" && cmp) renderMap(); });
  mapRO.observe(cv);
}

// ------------------------------------------------------------------ parcels table
const PCOLS = [
  ["addr", "Address", (i) => esc(P.addr[i] || P.id[i]), (i) => P.addr[i]],
  ["zip", "Zip", (i) => esc(P.zip[i]), (i) => P.zip[i]],
  ["cls", "Class", (i) => esc(P.classes[P.cls[i]]), (i) => P.classes[P.cls[i]]],
  ["area", "Lot sf", (i) => fmt.int(P.area[i]), (i) => P.area[i]],
  ["wd", "W × D ft", (i) => `${Math.round(P.w[i])} × ${Math.round(P.d[i])}`, (i) => P.w[i]],
  ["av", "Assessed", (i) => fmt.usd(P.av[i]), (i) => P.av[i]],
  ["st", "Status", (i) => { const s = cmp.status[caseKey][i]; return `<span class="st" style="--c:${STATUS_COLORS[s]}">${E.STATUS_LABEL[s]}</span>`; }, (i) => cmp.status[caseKey][i]],
  ["cu", "Now: st · units · POC", (i) => { const c = cmp.cur.cases[BK()]; return cmp.cur.fp[i] ? `${c.add[i] ? "add" : c.stories[i]} · ${c.units[i]} · ${fmt.pct(c.poc[i])}` : "unbuildable"; }, (i) => cmp.cur.cases[BK()].poc[i]],
  ["pu", "Proposed: st · units · POC", (i) => { const c = cmp.prop.cases[caseKey]; return cmp.prop.fp[i] ? `${c.add[i] ? "add" : c.stories[i]} · ${c.units[i]} · ${fmt.pct(c.poc[i])}` : "unbuildable"; }, (i) => cmp.prop.cases[caseKey].poc[i]],
];
function filteredParcels() {
  const q = $("#pSearch").value.trim().toLowerCase(), sv = $("#pStatus").value, zv = $("#pZip").value;
  const st = cmp.status[caseKey];
  const out = [];
  for (let i = 0; i < P.n; i++) {
    if (sv !== "" && st[i] !== +sv) continue;
    if (sv === "" && st[i] === 0) continue;
    if (zv && P.zip[i] !== zv) continue;
    if (q && !(P.addr[i].toLowerCase().includes(q) || P.id[i].toLowerCase().includes(q))) continue;
    out.push(i);
  }
  const col = PCOLS.find((c) => c[0] === ui.pSort);
  out.sort((a, b) => { const x = col[3](a), y = col[3](b); return (x > y ? 1 : x < y ? -1 : 0) * ui.pDir; });
  return out;
}
function renderParcels() {
  const rows = filteredParcels();
  const per = 50, pages = Math.max(1, Math.ceil(rows.length / per));
  ui.pPage = Math.min(ui.pPage, pages - 1);
  $("#pCount").textContent = `${fmt.int(rows.length)} parcels · Case ${caseKey}. Tap a row for its pro forma.`;
  $("#pTable").innerHTML = `<thead><tr>${PCOLS.map(([k, l]) => `<th><button type="button" class="linkish" data-sort="${k}" style="all:unset;cursor:pointer">${l}${ui.pSort === k ? (ui.pDir > 0 ? " ▲" : " ▼") : ""}</button></th>`).join("")}</tr></thead><tbody>` +
    rows.slice(ui.pPage * per, ui.pPage * per + per).map((i) => `<tr data-i="${i}">${PCOLS.map((c) => `<td>${c[2](i)}</td>`).join("")}</tr>`).join("") + "</tbody>";
  $("#pPage").textContent = `Page ${ui.pPage + 1} of ${pages}`;
  $("#pPrev").disabled = ui.pPage === 0; $("#pNext").disabled = ui.pPage >= pages - 1;
}
function bindParcels() {
  $("#pStatus").innerHTML = `<option value="">All included</option>` + [1, 2, 3, 4, 0].map((k) => `<option value="${k}">${E.STATUS_LABEL[k]}</option>`).join("");
  $("#pZip").innerHTML = `<option value="">All zips</option>` + Object.keys(D.zips).map((z) => `<option>${z}</option>`).join("");
  for (const id of ["#pSearch", "#pStatus", "#pZip"]) $(id).addEventListener("input", () => { ui.pPage = 0; renderParcels(); });
  $("#pPrev").addEventListener("click", () => { ui.pPage--; renderParcels(); });
  $("#pNext").addEventListener("click", () => { ui.pPage++; renderParcels(); });
  $("#pTable").addEventListener("click", (ev) => {
    const s = ev.target.closest("[data-sort]");
    if (s) { if (ui.pSort === s.dataset.sort) ui.pDir *= -1; else { ui.pSort = s.dataset.sort; ui.pDir = -1; } renderParcels(); return; }
    const tr = ev.target.closest("tr[data-i]");
    if (tr) { $("#pDetail").innerHTML = parcelDetail(+tr.dataset.i); $("#pDetail").scrollIntoView({ block: "nearest" }); }
  });
  $("#pCopy").addEventListener("click", async () => {
    const rows = filteredParcels();
    const c = cmp.cur.cases[BK()], q = cmp.prop.cases[caseKey];
    const head = ["gis_id", "address", "zip", "class", "lot_sf", "width_ft", "depth_ft", "assessed", "status", "cur_stories", "cur_units", "cur_poc", "prop_stories", "prop_units", "prop_poc"];
    const csvq = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
    const lines = [head.join(",")].concat(rows.map((i) => [P.id[i], P.addr[i], P.zip[i], P.classes[P.cls[i]], P.area[i], P.w[i], P.d[i], P.av[i], E.STATUS_LABEL[cmp.status[caseKey][i]], c.stories[i], c.units[i], c.poc[i].toFixed(4), q.stories[i], q.units[i], q.poc[i].toFixed(4)].map(csvq).join(",")));
    try { await navigator.clipboard.writeText(lines.join("\n")); $("#pCopy").textContent = `Copied ${fmt.int(rows.length)} rows`; }
    catch { $("#pCopy").textContent = "Copy blocked by browser"; }
    setTimeout(() => { $("#pCopy").textContent = "Copy as CSV"; }, 2500);
  });
}

// ------------------------------------------------------------------ archetypes
let archCache = { key: "", shapes: [], areas: [] };
const ENV_PRESETS = {
  current: { label: "Current zoning", get: () => E.clone(p.scenarios.current) },
  proposed: { label: "Proposed zoning (as set)", get: () => E.clone(p.scenarios.proposed) },
  cdd: { label: "CDD proposal (6/25/26)", get: () => E.clone(D.scenarios.proposed) },
  a5: { label: "5 ft all around", get: () => allAround(5) },
  a75: { label: "7.5 ft all around", get: () => allAround(7.5) },
  a10: { label: "10 ft all around", get: () => allAround(10) },
  custom: { label: "Custom", get: null },
};
function allAround(v) { return { ...E.clone(p.scenarios.proposed), frontMin: v, rearMin: v, frSum: 2 * v, sideMin: v, sideSum: 2 * v }; }
const envOf = (col) => (col.preset === "custom" ? col.s : ENV_PRESETS[col.preset].get());

function archetypeLists() {
  const key = JSON.stringify(p.include);
  if (archCache.key !== key) archCache = { key, shapes: E.findArchetypes(P, p, { top: 12 }), areas: E.areaArchetypes(P, p) };
  return archCache;
}

function archLot() {
  const a = ui.arch;
  const z = p.zips[a.zip] || Object.values(p.zips)[0];
  const area = a.area ?? a.w * a.d;
  const landPsf = a.kind === "parcel" ? a.land / area : a.landPsf;
  return { w: a.w, d: a.d, area, land: landPsf * area * (1 + p.globals.landPrem), pa: z.above, pb: z.below, rent: z.rent, landPsf };
}

function mixLabel(m) {
  return ui.types.filter((t) => m.counts[t.key]).sort((a, b) => b.nsf - a.nsf).map((t) => `${m.counts[t.key]} × ${t.label}`).join(", ") || "–";
}
function mixBar(m) {
  if (!m.n) return "";
  return `<div class="mixbar">${ui.types.filter((t) => m.counts[t.key]).map((t) => `<span class="${t.key === "studio" ? "lt" : ""}" style="flex:${m.counts[t.key]};background:${AR.MIX_COLORS[t.key]}" title="${m.counts[t.key]} × ${esc(t.label)}">${m.counts[t.key]} ${esc(t.label)}</span>`).join("")}</div><div class="mixkey">avg ${fmt.int(m.avg)} net sf per unit</div>`;
}

function renderArchetypes() {
  const L = archetypeLists();
  if (!ui.arch) ui.arch = L.shapes[0];
  const sel = (a) => ui.arch && ui.arch.kind === a.kind && ui.arch.label === a.label;
  $("#archShapes").innerHTML = L.shapes.map((a, i) => `<button type="button" data-ai="s${i}" aria-pressed="${sel(a)}">${a.w} × ${a.d} ft · ${fmt.int(a.count)} lots</button>`).join("");
  $("#archAreas").innerHTML = L.areas.map((a, i) => `<button type="button" data-ai="a${i}" aria-pressed="${sel(a)}">${fmt.int(a.area)} sf · ${fmt.int(a.count)}</button>`).join("");

  const a = ui.arch, lot = archLot();
  let groupLine = "";
  if (a.idx && a.idx.length > 1) {
    const st = cmp.status[caseKey], cc = cmp.cur.cases[BK()], pc = cmp.prop.cases[caseKey];
    let vc = 0, vp = 0;
    for (const i of a.idx) { if (cc.viable[i]) vc++; if (pc.viable[i]) vp++; }
    const lost = a.idx.filter((i) => st[i] === E.STATUS.LOST).length;
    groupLine = `<p class="small" style="flex-basis:100%;margin:0">${esc(a.label)}: <b>${fmt.int(a.count)}</b> included lots (mostly ${esc(a.zip)}, ${esc(a.topClass || "")}). Viable now <b>${fmt.int(vc)}</b>, under the proposal <b>${fmt.int(vp)}</b>, ${fmt.int(lost)} lost (Case ${caseKey}). Assessed value: median <b>${fmt.usd(a.medianAv)}</b> (20th–80th percentile ${fmt.usd(a.avP20)} to ${fmt.usd(a.avP80)}). Land per lot sf: median ${fmt.usd(a.landPsf)} (20th–80th ${fmt.usd(a.landPsfP20)} to ${fmt.usd(a.landPsfP80)}).</p>`;
  } else if (a.kind === "parcel") groupLine = `<p class="small" style="flex-basis:100%;margin:0">Parcel: <b>${esc(a.label)}</b>, assessed ${fmt.usd(a.land)}.</p>`;
  $("#archLot").innerHTML = `${groupLine}
    <label class="field">Width / frontage (ft)<input type="number" id="aW" value="${a.w}" step="1" min="10"></label>
    <label class="field">Depth (ft)<input type="number" id="aD" value="${a.d}" step="1" min="10"></label>
    <label class="field">Zip (prices)<select id="aZ">${Object.keys(p.zips).map((z) => `<option ${z === a.zip ? "selected" : ""}>${z}</option>`).join("")}</select></label>
    <label class="field">Land $/lot sf${a.landPsfP20 ? ` <span class="small">p20 ${fmt.usd(a.landPsfP20)} · p80 ${fmt.usd(a.landPsfP80)}</span>` : ""}<input type="number" id="aL" value="${Math.round(lot.landPsf)}" step="5"></label>
    <div class="field">Lot<b style="color:var(--ink);font-size:15px">${fmt.int(lot.area)} sf · land ${fmt.usd(lot.land)}</b></div>`;

  const cols = ui.cols.map((col) => {
    const s = envOf(col);
    return { col, s, e: AR.evalLot(lot, s, p, caseKey, ui.force6) };
  });
  const iz = caseIZ(caseKey);
  const optCell = (o, f) => (o ? f(o) : "–");
  const html = cols.map(({ col, s, e }, ci) => {
    const left = cols[0].e;
    const mixFor = (o, h) => {
      if (!o) return null;
      const ref = h === 4 ? left.opt4 : left.opt6;
      const n = ui.mixMode === "hold" && ci === 1 && ref ? ref.units : o.units;
      return E.unitMix(o.nsf, n, ui.types);
    };
    const m4 = mixFor(e.opt4, 4), m6 = e.opt6 && (e.allowed6 || ui.force6) ? mixFor(e.opt6, 6) : null;
    const o6 = m6 ? e.opt6 : null;
    const bestH = o6 && o6.poc > e.opt4.poc ? 6 : 4;
    const bo = bestH === 6 ? o6 : e.opt4, bm = bestH === 6 ? m6 : m4;
    const be = AR.breakEvenIZ(lot, s, p.globals, true);
    const dims = E.buildableDims(lot.w, lot.d, s);
    const pc = (v) => (v == null ? "–" : v <= 0 ? "never" : v >= 1 ? "any share" : fmt.pct(v, 1));
    const verdict = (o) => (o.viable ? '<span class="verdict y">✓ viable</span>' : '<span class="verdict n">✗ not viable</span>');
    const ro6 = o6 ? e.ropt6 : null;
    const costRows = (rf, e, kind) => {
      const cp = e.r.cp, st = (o) => E.costStack(lot.land, o.gsf, o.units, o.cp || cp);
      const two = e.r.cpHi && e.r.cpHi !== cp, hp = two ? ` / $${fmt.int(e.r.cpHi.hard)}` : "", kp = two ? ` / $${fmt.int(e.r.cpHi.kB)}` : "";
      if (!cp.itemized) return rf(`Land + hard + soft ($${fmt.int(cp.kB)}${kp}/gsf)`, (o) => fmt.usd(o.cost));
      const sm = (f) => (o) => fmt.usd(f(st(o)));
      return [rf("Land", sm((x) => x.land)), rf(`Hard ($${fmt.int(cp.hard)}${hp}/gsf)`, sm((x) => x.hard)), rf(`Soft ($${fmt.int(cp.soft)}/gsf)`, sm((x) => x.soft)),
        rf(`Interest at ${fmt.pct(cp.rate, 2)}`, sm((x) => x.interest)), rf("Debt fees", sm((x) => x.fees)), rf(`Equity at ${fmt.pct(E.eqRate(p.globals), 1)}/yr`, sm((x) => x.equity)),
        rf("Total cost", (o) => fmt.usd(o.cost), "hd"),
        rf("Months: studies + permit + build + sell", (o) => { const m = st(o).months; return `${m.site}+${m.permit}+${Math.round(m.build)}+${m.sell} = ${Math.round(m.total)}`; })].join("");
    };
    const rrow = (l, f, cls = "") => `<tr class="${cls}"><td>${l}</td><td>${e.fp ? f(e.ropt4) : "–"}</td><td>${ro6 ? f(ro6) : "–"}</td></tr>`;
    const row = (l, f, cls = "") => `<tr class="${cls}"><td>${l}</td><td>${optCell(e.opt4, f)}</td><td>${optCell(o6, f)}</td></tr>`;
    return `<div class="acol" data-col="${ci}">
      <div class="env"><select data-env="${ci}" aria-label="Envelope ${ci + 1}">${Object.entries(ENV_PRESETS).map(([k, v]) => `<option value="${k}" ${k === col.preset ? "selected" : ""}>${v.label}</option>`).join("")}</select>
        ${envSlider(ci, "side", "Side setbacks, total", dims.sideTotal, [0, 30, 0.5])}
        ${envSlider(ci, "depth", "Front + rear, total", dims.depthTotal, [0, 50, 0.5])}
        ${envSlider(ci, "cov", "Max coverage", s.cov, [0.3, 1, 0.01], true)}</div>
      ${AR.sitePlan(lot, s, { fp: bestH === 4 ? e.opt4.fpUsed : e.fp, eff: bo.eff }, bm || { n: 0, counts: {} }, ui.types, { id: ci, levels: bo.stories + p.globals.bsmt })}
      <p class="small muted" style="text-align:center;margin:0">Sketch shows the ${bestH}-story condo option, the more profitable height here.</p>
      <table class="opt"><tr><th></th><th class="${bestH === 4 ? "best" : ""}">${p.globals.storiesLo} st + bsmt</th><th class="${bestH === 6 ? "best" : ""}">${p.globals.storiesHi} st + bsmt · IZ ${fmt.pct(iz)}</th></tr>
        <tr class="sec"><td colspan="3">Condo for sale (units at ${fmt.int(p.globals.unitNsf)} sf)</td></tr>
        ${!o6 ? `<tr><td colspan="3" class="small muted" style="text-align:left">${e.fp ? `6 stories needs a ${fmt.int(p.globals.lotThresh)} sf lot; tick “Show 6 stories even below the minimum lot” to compare.` : "Unbuildable under this envelope."}</td></tr>` : ""}
        ${e.opt4.capped ? `<tr><td colspan="3" class="small muted" style="text-align:left">${p.globals.storiesLo}-story option held under the inclusionary trigger (under ${fmt.int(p.globals.smallUnits)} units and ${fmt.int(p.globals.smallGsf)} gsf, basement ${(s.izBsmt ?? p.globals.bsmtInTest) ? "counted" : "not counted"}): footprint ${fmt.int(e.opt4.fpUsed)} of ${fmt.int(e.fp)} sf allowed.</td></tr>` : ""}
        ${row("Gross sf", (o) => fmt.int(o.gsf))}
        ${row("Efficiency", (o) => fmt.pct(o.eff))}
        ${row("Net saleable sf", (o) => fmt.int(o.nsf))}
        ${row("Units (inclusionary)", (o) => `${o.units}${o.izUnits ? ` (${o.izUnits})` : ""}`, "hd")}
        <tr><td>Unit mix</td><td>${m4 ? mixBar(m4) : "–"}</td><td>${m6 ? mixBar(m6) : "–"}</td></tr>
        ${row("Market sales", (o) => fmt.usd(o.mkt))}
        ${row("Inclusionary discount", (o) => (o.izLoss ? "−" + fmt.usd(o.izLoss) : "–"))}
        ${row("Net revenue", (o) => fmt.usd(o.rev))}
        ${costRows(row, e, "opt")}
        ${row("Profit", (o) => fmt.usd(o.profit))}
        ${row("Profit on cost", (o) => fmt.pct(o.poc, 1), "hd")}
        ${row(esc(E.testLabel(p.globals)), verdict)}
        ${row("Residual land value", (o) => fmt.usd(o.rlv))}
        <tr class="sec"><td colspan="3">Rental (units at ${fmt.int(p.globals.rentUnitNsf)} sf)</td></tr>
        ${rrow("Units (inclusionary)", (o) => `${o.units}${o.izUnits ? ` (${o.izUnits})` : ""}`, "hd")}
        ${rrow("Rent per nsf per year", (o) => `$${o.rentPsf.toFixed(2)}`)}
        ${rrow("Gross potential rent", (o) => fmt.usd(o.gprMkt))}
        ${rrow("Inclusionary rent loss", (o) => (o.izLoss ? "−" + fmt.usd(o.izLoss) : "–"))}
        ${rrow(`Vacancy ${fmt.pct(p.globals.vacancy)}`, (o) => "−" + fmt.usd(o.vac))}
        ${rrow("Opex + reserves", (o) => "−" + fmt.usd(o.opex))}
        ${rrow("NOI", (o) => fmt.usd(o.noi), "hd")}
        ${rrow(`Value at ${fmt.pct(p.globals.capRate, 2)} cap, net`, (o) => fmt.usd(o.rev))}
        ${costRows(rrow, e, "ropt")}
        ${rrow("Profit", (o) => fmt.usd(o.profit))}
        ${rrow("Profit on cost", (o) => fmt.pct(o.poc, 1), "hd")}
        ${rrow("Yield on cost", (o) => fmt.pct(o.yoc, 2))}
        ${rrow(p.globals.rentTest === 1 ? `YoC ≥ ${fmt.pct(p.globals.capRate + p.globals.yocSpread, 2)}` : esc(E.testLabel(p.globals, p.globals.rentHurdle)), verdict)}
        ${rrow("Residual land value", (o) => fmt.usd(o.rlv))}
      </table>
      <p class="small">6 stories ties 4 stories below <b>${pc(be.tie)}</b> inclusionary and passes the viability test below <b>${pc(be.hurdle)}</b>.</p>
    </div>`;
  }).join("");
  $("#archCols").innerHTML = html;

  // delta between envelopes
  const [A, B] = cols.map((c) => c.e);
  const lines = [];
  const name = (c) => (c.col.preset === "custom" ? "custom envelope" : ENV_PRESETS[c.col.preset].label.toLowerCase());
  if (A.fp && B.fp) lines.push(`Footprint ${fmt.int(A.fp)} → ${fmt.int(B.fp)} sf (${fmt.signed(B.fp - A.fp)} sf, ${((B.fp / A.fp - 1) * 100).toFixed(0)}%), so gross floor area changes by the same share on every level.`);
  else if (A.fp && !B.fp) lines.push(`The lot becomes <b>unbuildable</b> under the ${name(cols[1])}.`);
  if (A.fp && B.fp) lines.push(`Rental ${p.globals.storiesLo}-story: units ${A.ropt4.units} → ${B.ropt4.units}, profit on cost ${fmt.pct(A.ropt4.poc, 1)} → ${fmt.pct(B.ropt4.poc, 1)}, yield on cost ${fmt.pct(A.ropt4.yoc, 2)} → ${fmt.pct(B.ropt4.yoc, 2)}.`);
  lines.push(`${p.globals.storiesLo}-story units ${A.opt4.units} → ${B.opt4.units}; profit on cost ${fmt.pct(A.opt4.poc, 1)} → ${fmt.pct(B.opt4.poc, 1)}${A.opt4.viable !== B.opt4.viable ? ` — <b>${B.opt4.viable ? "becomes" : "stops being"} viable</b>` : ""}.`);
  if (A.opt6 && B.opt6 && (A.allowed6 || ui.force6)) lines.push(`${p.globals.storiesHi}-story units ${A.opt6.units} → ${B.opt6.units}; profit on cost ${fmt.pct(A.opt6.poc, 1)} → ${fmt.pct(B.opt6.poc, 1)}${A.opt6.viable !== B.opt6.viable ? ` — <b>${B.opt6.viable ? "becomes" : "stops being"} viable</b>` : ""}.`);
  if (ui.mixMode === "hold" && A.opt4.units && B.opt4.nsf) {
    const ma = E.unitMix(A.opt4.nsf, A.opt4.units, ui.types), mb = E.unitMix(B.opt4.nsf, A.opt4.units, ui.types);
    lines.push(`Holding ${A.opt4.units} units in the ${p.globals.storiesLo}-story building, the mix shifts from <b>${mixLabel(ma)}</b> to <b>${mixLabel(mb)}</b> (average ${fmt.int(ma.avg)} → ${fmt.int(mb.avg)} net sf).`);
  }
  $("#archDelta").innerHTML = `<b>Left → right</b><ul>${lines.map((l) => `<li>${l}</li>`).join("")}</ul>`;

  $("#unitTypes").innerHTML = `<span>Unit sizes (net sf)</span>` + ui.types.map((t, i) => `<label class="small">${esc(t.label)} <input type="number" data-ut="${i}" value="${t.nsf}" step="25" min="200"></label>`).join("");
  $("#mixMode").value = ui.mixMode;
  $("#force6").checked = ui.force6;
  AR.renderLotSweep($("#lotSweep"), lot, envOf(ui.cols[1]), p, caseKey, ui.lotSweepVar, ui.force6);
}
function envSlider(ci, k, label, v, [mn, mx, st], pct) {
  return `<label class="ctrl" style="padding:2px 0"><div class="lab"><span>${label}</span><b>${pct ? fmt.pct(v) : v + " ft"}</b></div><input type="range" data-envk="${k}" data-ci="${ci}" min="${mn}" max="${mx}" step="${st}" value="${v}"></label>`;
}
function bindArchetypes() {
  $("#v-archetypes").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-ai]");
    if (!b) return;
    const L = archetypeLists();
    const id = b.dataset.ai;
    ui.arch = (id[0] === "s" ? L.shapes : L.areas)[+id.slice(1)];
    renderArchetypes();
  });
  $("#v-archetypes").addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.env != null) {
      const col = ui.cols[+t.dataset.env];
      col.s = envOf(col); col.preset = t.value;
      if (t.value === "custom") col.s = col.s || E.clone(p.scenarios.proposed);
      renderArchetypes();
    } else if (["aW", "aD", "aZ", "aL"].includes(t.id)) {
      const a = { ...ui.arch, kind: "custom", idx: null, count: 0 };
      a.w = +$("#aW").value || a.w; a.d = +$("#aD").value || a.d; a.zip = $("#aZ").value;
      a.area = a.w * a.d; a.landPsf = +$("#aL").value || 0; a.land = a.landPsf * a.area;
      a.label = `${a.w} × ${a.d} ft (custom)`;
      ui.arch = a; renderArchetypes();
    } else if (t.id === "mixMode") { ui.mixMode = t.value; save(); renderArchetypes(); }
    else if (t.id === "force6") { ui.force6 = t.checked; save(); renderArchetypes(); }
    else if (t.dataset.ut != null) { ui.types[+t.dataset.ut].nsf = Math.max(100, +t.value || 0); save(); renderArchetypes(); }
    else if (t.id === "lotSweepVar") { ui.lotSweepVar = t.value; renderArchetypes(); }
  });
  $("#v-archetypes").addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.dataset.envk == null) return;
    const b = t.closest(".ctrl").querySelector("b");
    b.textContent = t.dataset.envk === "cov" ? fmt.pct(+t.value) : t.value + " ft";
  });
  $("#v-archetypes").addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.envk == null) return;
    const col = ui.cols[+t.dataset.ci];
    const s = envOf(col); col.preset = "custom";
    const v = +t.value;
    if (t.dataset.envk === "side") { s.sideSum = v; s.sideMin = Math.min(s.sideMin, v / 2); }
    if (t.dataset.envk === "depth") { s.frSum = v; const m = s.frontMin + s.rearMin; if (m > v) { s.frontMin *= m ? v / m : 0; s.rearMin *= m ? v / m : 0; } }
    if (t.dataset.envk === "cov") s.cov = v;
    col.s = s;
    renderArchetypes();
    const n = $(`[data-envk="${t.dataset.envk}"][data-ci="${t.dataset.ci}"]`);
    if (n) n.focus();
  });
  $("#lotSweepVar").innerHTML = Object.entries(AR.LOT_SWEEP_VARS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("");
}
// ------------------------------------------------------------------ ask
function bindAsk() {
  $("#askPresets").innerHTML = PRESETS.map((q, i) => `<button type="button" data-q="${i}">${esc(q)}</button>`).join("");
  const run = (q) => {
    if (!q.trim()) return;
    const card = document.createElement("div");
    card.className = "answer";
    card.innerHTML = `<p class="q">${esc(q)}</p><p class="muted">Running the model…</p>`;
    $("#answers").prepend(card);
    card.scrollIntoView({ block: "nearest" });
    setTimeout(() => {
      let r;
      try { r = ask(q, { P, p, caseKey }); }
      catch (err) { r = { title: "Something went wrong", html: `<p>${esc(err.message)}</p>` }; }
      card.innerHTML = `<p class="q">${esc(q)}</p><h4>${esc(r.title)}</h4>${r.html}<div class="ch"></div>
        ${r.table ? `<details><summary>Show the numbers</summary><div class="scroll"><table class="mini"><tr>${r.table.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${r.table.rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div></details>` : ""}
        <div class="acts">${r.apply ? `<button type="button" data-apply>Apply ${esc(E.VARIABLES[r.apply.varKey].label.toLowerCase())} = ${esc(fmtUnit(r.apply.value, E.VARIABLES[r.apply.varKey].unit))}</button>` : ""}<button type="button" data-close>Dismiss</button></div>`;
      if (r.chart) lineChart($(".ch", card), { ...r.chart, height: 200 });
      card.scrollIntoView({ block: "nearest", behavior: "smooth" });
      if (r.apply) $("[data-apply]", card).addEventListener("click", () => {
        E.VARIABLES[r.apply.varKey].set(p, p.scenarios[r.apply.which], r.apply.value, D);
        syncControls(); schedule(); commit();
      });
      $("[data-close]", card).addEventListener("click", () => card.remove());
    }, 20);
  };
  $("#askForm").addEventListener("submit", (ev) => { ev.preventDefault(); run($("#askInput").value); });
  $("#askInput").addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); run($("#askInput").value); } });
  $("#askPresets").addEventListener("click", (ev) => { const b = ev.target.closest("[data-q]"); if (b) { $("#askInput").value = PRESETS[+b.dataset.q]; run(PRESETS[+b.dataset.q]); } });
}

// ------------------------------------------------------------------ boot
async function loadJSON(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  if (!res.body || !onProgress) return res.json();
  const reader = res.body.getReader();
  const chunks = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length; onProgress(got);
  }
  const buf = new Uint8Array(got); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}

async function boot() {
  try {
    D = await loadJSON("data/defaults.json");
    const raw = await loadJSON("data/parcels.json", (n) => { $("#finding").textContent = `Loading parcel data… ${(n / 1e6).toFixed(1)} MB`; });
    P = E.prepareParcels(raw);
  } catch (err) {
    $("#finding").textContent = `Could not load the parcel data (${err.message}). Serve the site folder over HTTP, e.g. "npx serve site".`;
    return;
  }
  const saved = store.get();
  p = E.clone(D);
  if (saved && saved.source === D.source && saved.p) {
    try {
      if (!saved.sizeRule && saved.p.globals) delete saved.p.globals.tenure; // new default: rental over 20 units
      if (!saved.preScale && saved.p.globals) for (const k of ["preScaleCut", "preScaleLo", "preScaleHi"]) delete saved.p.globals[k];
      if (!saved.hardScale && saved.p.globals) for (const k of ["hardCut", "hardScaleLo", "hardScaleHi"]) delete saved.p.globals[k];
      if (!saved.prem20 && saved.p.globals) { delete saved.p.globals.midHardPrem; delete saved.p.globals.hiHardPrem; } // new default: $20 at 5-6 stories, $100 at 7+
      if (!saved.r1220 && saved.p.globals) for (const k of ["hard", "midHardPrem", "hiHardPrem", "hardCut", "preScaleCut", "equityRate", "effLo", "effSmall", "effLarge"]) delete saved.p.globals[k]; // 12/20: per-height hard cost and efficiency, SOFR + 16% equity
      if (!saved.u700) { if (saved.p.globals) delete saved.p.globals.rentUnitNsf; for (const z in saved.p.zips || {}) delete saved.p.zips[z].rent; } // 700 sf rental units, rents scaled
      if (!saved.px75) for (const z in saved.p.zips || {}) { delete saved.p.zips[z].above; delete saved.p.zips[z].below; } // 12/28: sale prices a further $75/sf lower
      if (!saved.px50) for (const z in saved.p.zips || {}) { delete saved.p.zips[z].above; delete saved.p.zips[z].below; } // 12/20: sale prices $50/sf lower
      if (!saved.mp3 && saved.p.globals) delete saved.p.globals.minProfitPct; // 12/20: 3% of cost (was 5%)
      for (const k of ["globals", "include"]) if (saved.p[k]) p[k] = { ...p[k], ...saved.p[k] };
      p.globals.baseCase = D.globals.baseCase; p.globals.profitTest = D.globals.profitTest; p.globals.hurdle = D.globals.hurdle; p.globals.rentHurdle = D.globals.rentHurdle; // hurdle no longer user-set
      for (const z in p.zips) if (saved.p.zips?.[z]) p.zips[z] = { ...p.zips[z], ...saved.p.zips[z] };
      p.scenarios = { current: { ...D.scenarios.current, ...saved.p.scenarios?.current }, proposed: { ...D.scenarios.proposed, ...saved.p.scenarios?.proposed } };
      if (E.CASES.includes(saved.caseKey)) caseKey = saved.caseKey;
      if (saved.mixMode) ui.mixMode = saved.mixMode;
      if (Array.isArray(saved.types) && saved.types.length === ui.types.length) ui.types = saved.types;
      ui.force6 = !!saved.force6;
      ui.showCases = !!saved.showCases;
      if (!ui.showCases) caseKey = "A";
    } catch { p = E.clone(D); }
  }
  committed = E.clone(p);
  buildControls();
  syncControls();
  if (matchMedia("(max-width: 760px)").matches) $$("details.grp").forEach((d) => { d.open = false; });
  bindMap(); bindParcels(); bindArchetypes(); bindAsk();
  $("#caseSeg").addEventListener("click", (ev) => { const b = ev.target.closest("[data-k]"); if (b) { caseKey = b.dataset.k; recompute(); } });
  $("#htSeg").addEventListener("click", (ev) => { const b = ev.target.closest("[data-h]"); if (b) { p.globals.storiesLo = +b.dataset.h; syncControls(); schedule(); commit(); } });
  $("#tenSeg").addEventListener("click", (ev) => { const b = ev.target.closest("[data-t]"); if (b) { p.globals.tenure = b.dataset.t; schedule(); commit(); } });
  window.addEventListener("hashchange", () => { renderView(); });
  initResizer();
  const ts = $("#themeSel");
  ts.value = document.documentElement.dataset.theme || "auto";
  ts.addEventListener("change", () => {
    const t = ts.value;
    if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { localStorage.setItem("c1-theme", t); } catch (e) {}
    schedule();
  });
  // ⓘ notes: click (or tap / Enter) to open, click elsewhere or Escape to close
  const closeTips = (keep) => $$(".info[aria-expanded=true]").forEach((b) => { if (b !== keep) b.setAttribute("aria-expanded", "false"); });
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest(".info");
    if (b) { ev.preventDefault(); ev.stopPropagation(); closeTips(b); b.setAttribute("aria-expanded", b.getAttribute("aria-expanded") === "true" ? "false" : "true"); }
    else closeTips(null);
  }, true);
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeTips(null); });
  recompute();
}
boot();
