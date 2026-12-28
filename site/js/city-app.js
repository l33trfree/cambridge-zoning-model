import * as CE from "./city-engine.js";
import * as E from "./engine.js";
import { fmt, esc, lineChart } from "./charts.js";
import { ask, PRESETS } from "./city-ask.js";
import { askClaude, claudeAvailable, markdown } from "./city-claude.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clone = (o) => JSON.parse(JSON.stringify(o));
const LS = "c1city:v1";

let C, D, SH, run, st, DEF;
const ui = { page: 0, q: "", zone: "", status: "", sel: -1, mapShow: { 0: false, 1: true, 2: true, 3: true, 4: true }, zones: true, central: true, mapTen: "all", zoom: { z: 1, tx: 0, ty: 0 } };
const SK = CE.SCEN_KEYS;
const SCOL = { base: "var(--cur)", s1: "var(--prop)", s2: "var(--c3)" };
const STATUS_COLORS = { 0: "#8a8f98", 1: "var(--good)", 2: "var(--bad)", 3: "var(--gain)", 4: "var(--none)" };
const STATUS_LABEL = ["Excluded or no housing", "Viable in both", "Loses viability", "Gains viability", "Not viable either"];
const FAM_COL = { res1: "#cfe3c2", resHi: "#e9d58b", bus: "#f0a3a3", mas: "#e57373", cam: "#d98ad6", off: "#9ec5f0", ind: "#c6b3e6", sd: "#a7d8d0", os: "#8fcf8f" };

// ------------------------------------------------------------------ state
function defaults() {
  return {
    scen: clone(CE.DEFAULT_SCENARIOS), city: clone(CE.DEFAULT_CITY), rules: clone(CE.DEFAULT_RULES),
    include: CE.defaultInclude(C.classes), zips: clone(D.zips),
    g: { tenure: "size", hard: D.globals.hard, minProfit: D.globals.minProfit, prime: D.globals.prime, sofr: D.globals.sofr, eqSpread: D.globals.eqSpread, pbGsf: D.globals.pbGsf, pbMonths: D.globals.pbMonths },
    mapK: "s1",
  };
}
function load() {
  st = DEF = null;
  DEF = defaults();
  st = clone(DEF);
  try {
    const s = JSON.parse(localStorage.getItem(LS) || "null");
    if (s && s.v === 1 && s.city) { delete s.city.hiHardPrem; if (s.city.limits) delete s.city.limits.towerPrem; } // premiums changed in v2
    if (s && s.v < 3 && s.scen) { // v3: Central Square 18/8 in both packages, Scenario 2's Central Square certain
      if (s.scen.s1) { delete s.scen.s1.csq; delete s.scen.s1.name; }
      if (s.scen.s2) { delete s.scen.s2.centralOdds; delete s.scen.s2.name; }
    }
    if (s && s.scen) for (const k in s.scen) { delete s.scen[k].odds; delete s.scen[k].centralOdds; } // v4: no odds of passing
    if (s && s.v < 5 && s.scen?.s2) delete s.scen.s2.cdd; // v5: Scenario 2 leaves out the CDD amendments
    if (s && s.v < 7 && s.g) delete s.g.tenure; // v7: default tenure is condos, rental over 20 units
    if (s && s.v < 11 && s.city?.abatement) delete s.city.abatement.full; // v11: 10-year default
    if (s && s.v < 12 && s.city?.abatement) delete s.city.abatement.growth; // v12: tax bill grows 2% a year; Fresh Pond and Alewife are corridors
    if (s && s.v < 10 && s.city) { // v10: planning-board year replaces the extra-month guesses
      for (const u of Object.values(s.city.puds || {})) delete u.months;
      if (s.city.limits) { delete s.city.limits.hsqSPMonths; delete s.city.limits.csqSPMonths; }
    }
    if (s && s.v < 9 && s.city) delete s.city.abatement; // v9: abatement valued from its length (default 20 years)
    if (s && s.v < 17) for (const z in s.zips || {}) { delete s.zips[z].above; delete s.zips[z].below; } // v17: sale prices a further $75/sf lower
    if (s && s.v < 16) for (const z in s.zips || {}) { delete s.zips[z].above; delete s.zips[z].below; } // v16: sale prices $50/sf lower
    if (s && s.v < 15) { for (const z in s.zips || {}) delete s.zips[z].rent; if (s.city?.massCom) delete s.city.massCom.f1; } // v15: 700 sf rental units (rents scaled), 50% ground-floor commercial
    if (s && s.v < 14 && s.scen?.s1) delete s.scen.s1.name; // v14: Scenario 1's 10% inclusionary in corridors only
    if (s && s.v < 13) { if (s.city) { delete s.city.midHardPrem; delete s.city.hiHardPrem; } if (s.g) { delete s.g.hard; delete s.g.hardCut; } } // v13: $355 up to 4 stories, $385 at 5-6, $450 at 7+
    if (s && s.v < 6 && s.scen) for (const k of ["s1", "s2"]) if (s.scen[k]) delete s.scen[k].abateWho; // v6: abatement only for inclusionary projects
    if (s && s.v >= 1 && s.v <= 17) {
      for (const k of ["scen", "city", "rules", "include", "zips", "g"]) if (s[k]) st[k] = deepMerge(st[k], s[k]);
      if (s.mapK) st.mapK = s.mapK;
      if (Array.isArray(s.bigOff)) st.bigOff = s.bigOff;
    }
  } catch (e) {}
}
function deepMerge(a, b) {
  if (Array.isArray(b) || typeof b !== "object" || b === null) return b;
  const o = { ...a };
  for (const k of Object.keys(b)) o[k] = a && typeof a[k] === "object" && !Array.isArray(a[k]) ? deepMerge(a[k], b[k]) : b[k];
  return o;
}
function save() { try { localStorage.setItem(LS, JSON.stringify({ v: 17, ...st })); } catch (e) {} }

function params() {
  const p = clone(D);
  Object.assign(p.globals, st.g);
  p.zips = st.zips;
  return p;
}

// ------------------------------------------------------------------ compute
let tmr = 0;
function schedule() { clearTimeout(tmr); tmr = setTimeout(recompute, 120); }
function recompute() {
  run = CE.runAll(C, params(), st.city, st.rules, st.scen, st.include);
  // sites toggled off in the biggest-sites list count as not built everywhere except that list
  run.raw = run.ev; run.off = new Uint8Array(C.n); run.nOff = 0;
  const off = new Set(st.bigOff || []);
  if (off.size) {
    for (let i = 0; i < C.n; i++) if (off.has(C.id[i])) { run.off[i] = 1; run.nOff++; }
    run.ev = {};
    for (const k of SK) { const e = run.raw[k], v = Uint8Array.from(e.viable); for (let i = 0; i < C.n; i++) if (run.off[i]) v[i] = 0; run.ev[k] = { ...e, viable: v }; }
  }
  run.t = {}; for (const k of SK) run.t[k] = CE.totals(C, run.ev[k]);
  save();
  renderHeader();
  whatIfPermit();
  syncDerived();
  renderView();
}

// ------------------------------------------------------------------ controls
const get = (path) => path.split(".").reduce((a, k) => a?.[k], st);
const getD = (path) => path.split(".").reduce((a, k) => a?.[k], DEF);
function set(path, v) { const ks = path.split("."), last = ks.pop(); ks.reduce((a, k) => a[k], st)[last] = v; }
const pct = (u) => u === "pct";
function num(path, label, unit, [mn, mx, step], note = "") {
  const v = get(path), d = getD(path), show = pct(unit) ? +(v * 100).toFixed(2) : v;
  const dshow = pct(unit) ? fmt.pct(d) : unit === "usd" ? "$" + fmt.int(d) : fmt.int(d) + (unit === "sf" ? " sf" : "");
  return `<div class="ctrl${v !== d ? " changed" : ""}" data-path="${path}" data-unit="${unit}">
    <div class="lab"><span>${esc(label)}${pct(unit) ? " (%)" : ""}</span><span class="def">was ${esc(dshow)}</span></div>
    ${note ? `<p class="note">${note}</p>` : ""}
    <div class="row"><input type="range" min="${mn}" max="${mx}" step="${step}" value="${v}" aria-label="${esc(label)}">
    <input type="number" id="n-${path.replace(/\W/g, "-")}" step="${pct(unit) ? step * 100 : step}" value="${show}" aria-label="${esc(label)} value">
    <button class="rs" type="button" aria-label="Reset ${esc(label)}">↺</button></div></div>`;
}
function chk(path, label, note = "") {
  return `<label class="chk ctrlc" data-path="${path}"><input type="checkbox" id="c-${path.replace(/\W/g, "-")}" ${get(path) ? "checked" : ""}> <span>${label}${note ? `<br><span class="muted small">${note}</span>` : ""}</span></label>`;
}
function sel(path, label, opts) {
  const v = get(path);
  return `<div class="ctrl" data-path="${path}" data-unit="choice"><div class="lab"><span>${esc(label)}</span></div>
    <div class="row sel"><select id="s-${path.replace(/\W/g, "-")}" aria-label="${esc(label)}">${opts.map(([o, l]) => `<option value="${o}" ${o === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div></div>`;
}
const IZ_WHERE = [["all", "Everywhere"], ["corridors", "Corridors only (baseline share elsewhere)"]];
const ABATE_WHERE = [["none", "No abatement"], ["corridors", "Corridors only"], ["all", "Everywhere"]];
const ABATE_WHO = [["all", "All projects"], ["noniz", "Only projects without inclusionary units"], ["iz", "Only inclusionary projects"]];
/** Scenario title built from its settings, so the summary always says what the package contains. */
function scenTitle(k) {
  const s = st.scen[k];
  if (k === "base") return "Baseline: zoning today";
  const a = st.city.abatement, terms = a.phase ? `${a.full}+${a.phase}` : `${a.full} yrs`;
  const parts = [];
  if (s.iz !== DEF.scen.base.iz || k === "s1") parts.push(s.izWhere === "corridors" ? `${fmt.pct(s.iz)} IZ in corridors (${fmt.pct(st.scen.base.iz)} elsewhere)` : `${fmt.pct(s.iz)} IZ`);
  const forWho = s.abateWho === "iz" ? " for IZ projects" : s.abateWho === "noniz" ? " for projects without IZ" : "";
  if (s.abate === "corridors") parts.push(`corridor abatements${forWho} (${terms})`);
  else if (s.abate === "all") parts.push(`abatements everywhere${forWho} (${terms})`);
  if (s.cdd) parts.push(`CDD amendments${s.izExempt ? " (IZ projects exempt)" : ""}`);
  if (s.noMinLot) parts.push("no minimum lot size");
  if (s.side33) parts.push("3 + 3 ft side setbacks");
  if (s.central && s.csq && s.csq !== "none") {
    const o = CE.CSQ_OPTIONS[s.csq];
    parts.push(o.core ? `Central Sq ${s.csq === "custom" ? "custom" : `${o.core}/${o.edge}`}` : "Central Sq custom");
  }
  return `${s.short}: ${parts.join(", ") || "no change"}`;
}
/** Scenario title for the summary cards: the name, then each policy on its own line. */
function scenTitleHtml(k) {
  const t = scenTitle(k), j = t.indexOf(": ");
  if (j < 0) return esc(t);
  return `<b>${esc(t.slice(0, j))}</b><br>${t.slice(j + 2).split(/, (?![^(]*\))/).map(esc).join("<br>")}`;
}
function scenGroup(k, open) {
  const s = `scen.${k}`;
  return `<details class="grp" ${open ? "open" : ""}><summary>${esc(st.scen[k].short)}<span class="chg"></span></summary>
    ${num(`${s}.iz`, "Inclusionary share on the taller option", "pct", [0, 0.3, 0.01])}
    ${k === "base" ? "" : sel(`${s}.izWhere`, "Where that share applies", IZ_WHERE)}
    ${chk(`${s}.cdd`, "CDD setback amendments adopted", "Front + rear sum-to 25 ft, sides sum-to 15 ft, 80% coverage; basement counts toward the trigger (the C-1 model's proposal).")}
    ${chk(`${s}.izExempt`, "Inclusionary projects exempt from the CDD amendments", "The taller inclusionary option keeps today's setbacks.")}
    ${sel(`${s}.abate`, "Tax abatement applies", ABATE_WHERE)}
    ${sel(`${s}.abateWho`, "Abatement goes to", ABATE_WHO)}
    ${chk(`${s}.noMinLot`, "No minimum lot size for the taller option")}
    ${chk(`${s}.side33`, "Side setbacks 3 ft + 3 ft in residence districts", "One other reading of “3+3”.")}
    ${sel(`${s}.csq`, "Central Square upzoning", Object.entries(CE.CSQ_OPTIONS).map(([v, o]) => [v, o.label]))}
    ${k === "s2" ? chk(`${s}.central`, "Package includes Central Square") : ""}
  </details>`;
}
function buildControls() {
  const famChk = (path, fams) => `<div class="classes">${fams.map((f) => `<label><input type="checkbox" data-fam="${f}" data-list="${path}" ${get(path).includes(f) ? "checked" : ""}> ${esc(CE.FAMILIES[f])}</label>`).join("")}</div>`;
  $("#groups").innerHTML = `
    ${scenGroup("s1", true)}${scenGroup("s2", true)}${scenGroup("base", false)}
    <details class="grp"><summary>Tax abatement terms<span class="chg"></span></summary>
      ${chk("city.abatement.aboveExisting", "Abate only the value above today's assessment", "The existing assessed value (land and building) keeps paying tax; only the added value is abated. Off: the whole tax bill is abated.")}
      ${num("city.abatement.full", "Years fully abated", "n", [0, 40, 1])}
      ${num("city.abatement.phase", "Years phasing out after that", "n", [0, 20, 1], "Linear: e.g. 3 years at 75%, 50%, 25%.")}
      ${num("city.abatement.rate", "Tax rate ($ per $1,000 of value)", "n", [3, 15, 0.01], "FY2027 residential median $5.12.")}
      ${num("city.abatement.disc", "Discount rate", "pct", [0.03, 0.12, 0.005])}
      ${num("city.abatement.growth", "Tax bill growth per year", "pct", [0, 0.06, 0.005])}
      ${num("city.abatement.capture", "Share of the tax saving paid for in price or value", "pct", [0, 1, 0.05])}
      <p class="drv" id="abVal"></p>
    </details>
    <details class="grp"><summary>PUD bonuses and Harvard Square limit<span class="chg"></span></summary>
      ${chk("city.limits.pudOn", "Offer the PUD special-permit path", "Taller buildings on PUD and Alewife/MXR sites above a minimum size, with extra permitting time. Heights and site sizes are on the Overlays and PUDs tab.")}
      ${chk("city.limits.hsqOn", "Apply the Harvard Square overlay height limit")}
      ${num("city.limits.hsqCap", "Harvard Square limit, as of right (stories)", "n", [3, 10, 1], "60 ft; 5 stories is a GUESS at ~12 ft a floor.")}
      ${chk("city.limits.hsqSP", "Allow the special permit to 80 ft")}
      ${num("city.limits.hsqSPCap", "Harvard Square limit with special permit (stories)", "n", [3, 12, 1])}
      ${num("city.limits.hsqSPMonths", "Extra months beyond the planning-board year", "n", [0, 24, 1])}
    </details>
    <details class="grp"><summary>Central Square heights<span class="chg"></span></summary>
      <p class="muted small">Used where a scenario has no Central Square upzoning. Compare the proposals on the Overlays and PUDs tab.</p>
      ${chk("city.limits.csqOn", "Apply today's Central Square overlay height limit")}
      ${num("city.limits.csqCap", "Today's limit, as of right (stories)", "n", [3, 10, 1], "55 ft, about 5 stories.")}
      ${chk("city.limits.csqSP", "Allow the special permit to 80 ft")}
      ${num("city.limits.csqSPCap", "Limit with special permit (stories)", "n", [3, 12, 1])}
      ${num("city.limits.csqSPMonths", "Extra months beyond the planning-board year", "n", [0, 24, 1])}
      ${num("city.limits.csqCore", "Custom upzoning: core stories (commercial districts)", "n", [4, 30, 1])}
      ${num("city.limits.csqEdge", "Custom upzoning: edge stories (residence districts)", "n", [4, 15, 1])}
      ${num("city.limits.towerPrem", "Extra hard cost over 12 stories ($/gsf)", "usd", [0, 200, 5], "Optional, on top of the over-6-story premium. 0 = the over-6 premium covers towers.")}
    </details>
    <details class="grp"><summary>What counts as a “corridor”<span class="chg"></span></summary>
      <p class="muted small">Districts:</p>${famChk("city.corridors", ["mas", "cam", "bus", "off", "ind", "resHi", "sd"])}
      <p class="muted small">Areas (every parcel in the overlay, whatever its district):</p>
      <div class="classes">${Object.entries(CE.CORRIDOR_AREAS).map(([k, a]) => `<label><input type="checkbox" data-fam="${k}" data-list="city.corridorAreas" ${get("city.corridorAreas").includes(k) ? "checked" : ""}> ${esc(a.label)}</label>`).join("")}</div></details>
    <details class="grp"><summary>Ground-floor commercial: Mass Ave, Harvard Sq to Porter Sq<span class="chg"></span></summary>
      ${chk("city.massCom.on", "Commercial tenants on the ground floor", "Parcels with a Massachusetts Ave street number in the range below: part of the first floor and basement is leased to shops or offices instead of housing. The rest of the first floor is lobby, loading and trash; the rest of the basement is bike parking and mechanical space, with no apartments.")}
      ${num("city.massCom.lo", "Mass Ave street numbers from", "n", [1000, 2000, 10], "1400 ≈ Harvard Square.")}
      ${num("city.massCom.hi", "Mass Ave street numbers to", "n", [1000, 2500, 10], "1880 ≈ Porter Square.")}
      ${num("city.massCom.f1", "Share of the first floor that is commercial", "pct", [0, 1, 0.05])}
      ${num("city.massCom.fb", "Share of the basement that is commercial", "pct", [0, 1, 0.05])}
      ${num("city.massCom.hard", "Commercial hard cost ($/gsf)", "usd", [100, 500, 5], "Instead of the residential hard cost on that space.")}
      ${num("city.massCom.rent", "Commercial rent, triple net ($/sf/yr)", "usd", [20, 150, 1], "Tenants pay taxes, insurance and operating costs.")}
      ${num("city.massCom.cap", "Commercial cap rate", "pct", [0.04, 0.1, 0.0025], "GUESS: value = rent ÷ cap rate, added to the condo sale or the rental building's value.")}
    </details>
    <details class="grp"><summary>Where the CDD amendments apply<span class="chg"></span></summary>${famChk("city.cddFams", ["res1", "resHi"])}</details>
    <details class="grp"><summary>Prices and costs<span class="chg"></span></summary>
      ${["02138", "02139", "02140", "02141", "02142"].map((z) => num(`zips.${z}.above`, `Sale price above grade, ${z} ($/nsf)`, "usd", [700, 1600, 10])).join("")}
      ${num("g.hard", "Hard cost, up to 4 stories ($/gsf)", "usd", [250, 600, 5])}
      ${num("g.hardCut", "Hard-cost cut for large buildings ($/gsf)", "usd", [0, 100, 5], "Off by default. Slides in from 10,000 gsf to the full cut at 25,000 gsf and above.")}
      ${num("city.midHardPrem", "Extra hard cost for 5 or 6 stories ($/gsf)", "usd", [0, 150, 5], "Default +$30: $385/gsf at 5–6 stories.")}
      ${num("city.hiHardPrem", "Extra hard cost at 7 stories and above ($/gsf)", "usd", [0, 250, 5], "Default +$95: $450/gsf at 7+ stories, assuming non-union labor. Union construction would be about <b>$550/gsf</b>.")}
      ${num("g.sofr", "SOFR", "pct", [0, 0.08, 0.0005])}
      ${num("g.eqSpread", "Cost of equity spread over SOFR", "pct", [0, 0.3, 0.005], "Equity costs SOFR + this a year (3.9% + 16% = 19.9% at the defaults), condos and rentals.")}
      ${num("g.rentEqSoftOnly", "Rentals: equity return on soft costs only (1 = yes)", "n", [0, 1, 1], "0 charges it on the developer's whole equity share (land and hard cost too), as for condos.")}
      ${num("g.minProfit", "Minimum developer profit ($)", "usd", [0, 2000000, 50000])}
      ${num("g.prime", "Prime rate", "pct", [0.03, 0.1, 0.0025])}
      ${num("city.permitWhatIf", "What-if on the summary cards: building permit fee cut", "pct", [0, 1, 0.05], "Cambridge charges $20 per $1,000 of construction cost (2%). The cards show how many more units would pencil with this share waived; the main results keep today's fee.")}
      ${num("city.abateWhatIf", "What-if on the summary cards: tax abatement length (years)", "n", [0, 40, 1], "The scenario cards show how many more units would pencil if abatements lasted this many years; the main results keep the length set under Tax abatement terms.")}
      ${num("g.pbMonths", "Planning board: permitting months after design", "n", [0, 36, 1], "Applies to PUD and special-permit paths and to buildings at or above the size below; others take 6 months.")}
      ${num("g.pbGsf", "Planning board review at or above (gross sf)", "sf", [0, 200000, 5000], "GUESS: Article 19 project review at 50,000 sf.")}
      <p class="muted small">Other inputs (soft cost, financing, rents) use the C-1 model's defaults.</p>
    </details>`;
  markGroups();
}
function markGroups() {
  for (const d of $$("#groups details.grp")) {
    const n = $$(".ctrl.changed, .ctrlc.changed", d).length;
    $(".chg", d).textContent = n ? `${n} changed` : "";
  }
  for (const c of $$(".ctrlc")) c.classList.toggle("changed", get(c.dataset.path) !== getD(c.dataset.path));
}
function bindControls() {
  const g = $("#groups");
  g.addEventListener("input", (ev) => {
    const c = ev.target.closest(".ctrl, .ctrlc"); if (!c) return;
    const path = c.dataset.path, unit = c.dataset.unit;
    if (ev.target.type === "checkbox") set(path, ev.target.checked);
    else if (ev.target.tagName === "SELECT") set(path, ev.target.value);
    else {
      let v = +ev.target.value; if (isNaN(v)) return;
      if (ev.target.type === "number" && pct(unit)) v /= 100;
      set(path, v);
      const other = ev.target.type === "range" ? $("input[type=number]", c) : $("input[type=range]", c);
      other.value = ev.target.type === "range" && pct(unit) ? +(v * 100).toFixed(2) : v;
      c.classList.toggle("changed", v !== getD(path));
    }
    markGroups(); schedule();
  });
  g.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset.fam) {
      const list = get(t.dataset.list).filter((f) => f !== t.dataset.fam);
      if (t.checked) list.push(t.dataset.fam);
      set(t.dataset.list, list); schedule();
    }
  });
  g.addEventListener("click", (ev) => {
    const b = ev.target.closest(".rs"); if (!b) return;
    const c = b.closest(".ctrl"); set(c.dataset.path, getD(c.dataset.path));
    buildControls(); schedule();
  });
  $("#resetAll").addEventListener("click", () => { const mk = st.mapK; st = clone(DEF); st.mapK = mk; buildControls(); renderRules(); recompute(); });
}
/** Inclusionary share the abatement pays for, at the 02139 rent for the rental figure. */
const INS_YEARS = [5, 10, 15, 20, 25];
function renderInsights() {
  const g = { ...D.globals, ...st.g }, z = st.zips["02139"] || Object.values(st.zips)[0], rentPsf = (z.rent * 12) / g.rentUnitNsf;
  const a = st.city.abatement;
  const rows = INS_YEARS.map((y) => { const v = CE.abatementValue({ ...a, full: y, phase: 0 }); return { y, v, ...CE.izEquivalent(v, g, rentPsf) }; });
  const S = [
    { name: "Condos", color: "var(--cur)", pts: rows.map((r) => [r.y, r.condo]) },
    { name: "Rentals", color: "var(--prop)", pts: rows.map((r) => [r.y, r.rental]) },
  ];
  lineChart($("#insAbChart"), { series: S, height: 260, yFmt: (v) => fmt.pct(v, 1), xFmt: (v, t) => t ? `${v}-year abatement` : Number.isInteger(v) ? String(v) : "", xLabel: "years of full abatement", marks: [{ x: a.full, label: "current setting" }] });
  $("#insAbTable").innerHTML = `<thead><tr><th>Years</th><th>Abatement worth (% of value)</th><th>Condo IZ covered</th><th>Rental IZ covered</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.y}</td><td>${fmt.pct(r.v, 1)}</td><td>${fmt.pct(r.condo, 1)}</td><td>${fmt.pct(r.rental, 1)}</td></tr>`).join("")}</tbody>`;
  renderMechanisms(g, rentPsf, a);
  renderTall();
  $("#insAbNote").textContent = `The share of units that could be inclusionary before the project is worse off than with no abatement and no inclusionary units. Full abatement for each length, no phase-out, at ${a.rate.toFixed(2)} per $1,000 of value, a ${fmt.pct(a.disc, 0)} discount rate and ${fmt.pct(a.growth || 0, 0)} yearly tax growth. Condos lose ${fmt.pct(g.izDisc, 0)} of sale price on each inclusionary unit; rentals use 02139 rents. These are whole-bill figures: with the abatement limited to value above today's assessment, a typical redevelopment keeps about 95% of them.`;
}
// ------------------------------------------------------------------ taller buildings in Central Square and Alewife
const TALL_MIN = 7; // "taller" = 7+ stories, where the high-rise cost premium starts
const TALL_VIA = { upz: "Central Square upzoning", pud: "special permit", district: "district rules" };
function tallAreas() {
  const cen = C.overlays.indexOf(CE.CENTRAL), ali = new Set(CE.CORRIDOR_AREAS.alewife.overlays.map((n) => C.overlays.indexOf(n)).filter((j) => j >= 0));
  return [
    { name: "Central Square", test: (i) => C.ov[i].includes(cen) && !run.off[i] },
    { name: "Alewife", test: (i) => C.ov[i].some((j) => ali.has(j)) && !run.off[i] },
  ];
}
function renderTall() {
  if (!run) { $("#insTall").innerHTML = ""; return; }
  const pctUp = (m) => (isNaN(m) ? "–" : `+${fmt.pct(m - 1, 0)}`), pctDown = (m) => (isNaN(m) ? "–" : fmt.pct(1 - m, 0));
  const rows = [], sum = [];
  for (const A of tallAreas()) {
    const per = CE.SCEN_KEYS.map((k) => ({ k, groups: CE.tallStudy(C, run.ctx, st.scen[k], run.ev[k], A.test, TALL_MIN) }));
    for (const { k, groups } of per) for (const G of groups) rows.push({ A, k, G });
    // one-paragraph answer for the header scenario
    const H = per.find((x) => x.k === st.mapK).groups;
    if (!H.length) { sum.push(`<p><b>${A.name}</b>, ${esc(st.scen[st.mapK].short)}: no parcel is allowed ${TALL_MIN} stories or more.</p>`); continue; }
    sum.push(`<p><b>${A.name}</b>, ${esc(st.scen[st.mapK].short)}: ${H.map((G) => {
      const nv = G.fits - G.pencils;
      const needs = nv ? `The ${fmt.int(nv)} that don't would typically need ${[
        !isNaN(G.medPrice) && `prices and rents ${pctUp(G.medPrice)}`,
        !isNaN(G.medHard) && `construction ${pctDown(G.medHard)} cheaper`,
        G.land.length > nv / 2 && !isNaN(G.medLand) ? `land ${pctDown(G.medLand)} cheaper` : null,
      ].filter(Boolean).join(", or ")}${G.freeLandFails > nv / 2 ? `; ${fmt.int(G.freeLandFails)} wouldn't pencil even on free land, so land price isn't what holds them back` : ""}.` : "";
      return `<b>${fmt.int(G.pencils)} of ${fmt.int(G.fits)}</b> sites allowed ${G.H} stories (by ${TALL_VIA[G.via]}) pencil at that height${G.n > G.fits ? ` (another ${fmt.int(G.n - G.fits)} ${G.n - G.fits === 1 ? "is" : "are"} too small for it)` : ""}, at a typical ${fmt.pct(G.medPoc, 1)} profit on cost against ${fmt.pct(G.medReq, 1)} needed. ${G.insteadViable ? `${fmt.int(G.insteadViable)} pencil at a lower height instead (typically ${G.medInstead} stories). ` : ""}${needs}`;
    }).join(" ")}</p>`);
  }
  $("#insTallSum").innerHTML = sum.join("");
  $("#insTall").innerHTML = `<thead><tr><th>Area, height allowed</th><th>Scenario</th><th>Sites allowed it (lot big enough)</th><th>Pencil at that height</th><th>Profit on cost, typical (needed)</th><th>Pencil lower instead</th><th>Prices and rents needed (typical)</th><th>Pencil at +10% / +25%</th><th>Construction cost cut needed (typical)</th><th>Land cost cut needed (typical)</th></tr></thead><tbody>${rows.map(({ A, k, G }) => {
    const nv = G.fits - G.pencils;
    return `<tr${k === st.mapK ? ' class="hl"' : ""}><td>${A.name}, ${G.H} stories <small>(${TALL_VIA[G.via]})</small></td><td>${esc(st.scen[k].short)}</td><td>${fmt.int(G.n)} (${fmt.int(G.fits)})</td><td><b>${fmt.int(G.pencils)}</b>${G.pencils ? ` <small>${fmt.int(G.units)} units</small>` : ""}</td><td>${fmt.pct(G.medPoc, 1)} (${fmt.pct(G.medReq, 1)})</td><td>${fmt.int(G.insteadViable)}${G.insteadViable ? ` <small>typ. ${G.medInstead} st</small>` : ""}</td>
      <td>${nv ? pctUp(G.medPrice) : "–"}${G.neverPrice ? ` <small>${fmt.int(G.neverPrice)} not even at triple</small>` : ""}</td><td>${nv ? `${fmt.int(G.pencils + G.p10)} / ${fmt.int(G.pencils + G.p25)}` : "–"}</td>
      <td>${nv ? pctDown(G.medHard) : "–"}${G.hardFails ? ` <small>${fmt.int(G.hardFails)} not even at 60% off</small>` : ""}</td><td>${nv ? (G.land.length ? pctDown(G.medLand) : "–") : "–"}${G.freeLandFails ? ` <small>${fmt.int(G.freeLandFails)} not even on free land</small>` : ""}</td></tr>`;
  }).join("") || `<tr><td colspan="10">No parcel in these areas is allowed ${TALL_MIN} stories or more under any scenario.</td></tr>`}</tbody>`;
  $("#insTallNote").textContent = `Taller means ${TALL_MIN} stories or more, where the high-rise construction premium starts. Central Square is the Central Square overlay (its heights come from each scenario's Central Square option); Alewife is the AOD-5, AOD-6 and AOD-Q overlays (the special-permit height on sites of at least the minimum size, on the Overlays and PUDs tab). Each site is tested as the building at its full allowed height with no lower option to fall back on, as condos or a rental by the header's tenure rule (most are rentals: over ${fmt.int(run.ctx.p.globals.rentalOver ?? 20)} units). "Pencil lower instead" counts sites where the model builds a shorter building that does pencil. The last four columns cover the sites that don't pencil at full height, one change at a time, typical (median) of those a change within range rescues: sale prices and rents together (up to triple), the whole construction cost including the height premiums (down to 60% off), and the land cost (assessed value plus the land premium, down to free). Biggest sites switched off on the Scenarios tab are left out. The header scenario's rows are highlighted.`;
}

const LOAN_FUND_RATE = 0.05;
const PERMIT_CUT = 4, PB_CUT = 6; // faster permitting: 6 → 2 months without the Planning Board, 12 → 6 with it
function renderMechanisms(g, rentPsf, a) {
  if (!run) { $("#insMech").innerHTML = ""; return; }
  const er = E.eqRate(g), blend = 0.5 * er + 0.5 * LOAN_FUND_RATE;
  const mods = {
    permitFast: (x) => ({ ...x, permitMonths: Math.max(0, x.permitMonths - PERMIT_CUT), pbMonths: Math.max(0, (x.pbMonths ?? 12) - PB_CUT) }),
    fee75: (x) => ({ ...x, permitCut: 0.75 }),
    loan: (x) => (x.eqSpread != null ? { ...x, eqSpread: blend - (x.sofr || 0) } : { ...x, equityRate: blend }),
  };
  const mv = CE.mechanismValues(C, run.ctx, run.ev.base, mods);
  const iz = (v) => CE.izEquivalent(v, g, rentPsf);
  const rows = [
    ["Faster permitting", `Permitting ${g.permitMonths} → ${Math.max(0, g.permitMonths - PERMIT_CUT)} months without the Planning Board, ${g.pbMonths ?? 12} → ${Math.max(0, (g.pbMonths ?? 12) - PB_CUT)} months with it: less land carry, interest and equity return`, mv.permitFast],
    ["Loan fund for half of equity", `Half of the equity at ${fmt.pct(LOAN_FUND_RATE, 0)} instead of ${fmt.pct(er, 1)} (SOFR + ${fmt.pct(g.eqSpread ?? 0, 0)}), a blended ${fmt.pct(blend, 1)}`, mv.loan],
    ["Building permit fee cut 75%", `Fee of ${fmt.pct(g.permitFee || 0, 0)} of construction cost cut to ${fmt.pct((g.permitFee || 0) * 0.25, 1)}`, mv.fee75],
    ...INS_YEARS.map((y) => { const v = CE.abatementValue({ ...a, full: y, phase: 0 }); return [`Tax abatement, ${y} years`, `Full abatement for ${y} years, worth ${fmt.pct(v, 1)} of value`, { condo: v, rental: v, abate: 1 }]; }),
  ];
  $("#insMech").innerHTML = `<thead><tr><th>Mechanism</th><th>What changes</th><th>Worth (% of value): condo / rental</th><th>Condo IZ covered</th><th>Rental IZ covered</th></tr></thead><tbody>${rows.map(([n, w, v]) => {
    const c = iz(v.condo).condo, r = iz(v.rental).rental;
    return `<tr><td>${n}</td><td class="small">${w}</td><td>${v.abate ? fmt.pct(v.condo, 1) : `${fmt.pct(v.condo, 1)} / ${fmt.pct(v.rental, 1)}`}</td><td>${fmt.pct(c, 1)}</td><td>${fmt.pct(r, 1)}</td></tr>`;
  }).join("")}</tbody>`;
  $("#insMechNote").textContent = `The share of units that could be inclusionary and leave the project where it was without the mechanism. Cost-side mechanisms are measured on the ${fmt.int(mv.permitFast.n)} buildings that pencil in the baseline (median), with value taken as cost plus the ${fmt.pct(g.minProfitPct || 0, 0)} minimum profit, i.e. a project right at the viability line. Rentals carry an equity return on soft costs only, so the loan fund does less for them. Abatements are whole-bill figures, as in the chart above.`;
}
function abIZ() { const g = { ...D.globals, ...st.g }, z = st.zips["02139"] || Object.values(st.zips)[0]; return CE.izEquivalent(CE.abatementValue(st.city.abatement), g, (z.rent * 12) / g.rentUnitNsf); }
function syncDerived() {
  const v = CE.abatementValue(st.city.abatement), eq = abIZ();
  const net = (k) => `${st.scen[k].short} ${fmt.pct(st.scen[k].iz)} → net ${fmt.pct(st.scen[k].iz - eq.condo, 1)}`;
  $("#abVal").innerHTML = `= worth <b>${fmt.pct(v, 2)}</b> of value${st.city.abatement.aboveExisting === false ? "" : " if the whole bill were abated; less on each parcel, since only value above today's assessment is abated"}, paying for about <b>${fmt.pct(eq.condo, 1)}</b> inclusionary on condos (${fmt.pct(eq.rental, 1)} on rentals). Net inclusionary cost on abated condos: ${net("s1")}; ${net("s2")}.`;
}

// What-ifs on the summary cards, run after the main results so the page stays responsive:
// building permit fees cut by city.permitWhatIf; tax abatements lasting city.abateWhatIf years instead of today's length
let wiTmr = 0;
function whatIfPermit() {
  clearTimeout(wiTmr);
  const r0 = run;
  run.wi = null; run.wiAb = null;
  for (const e of document.querySelectorAll("[data-wi], [data-wiab]")) e.innerHTML = "";
  wiTmr = setTimeout(() => {
    if (run !== r0) return;
    const tot = (ev) => {
      const o = {};
      for (const k of SK) {
        let e = ev[k];
        if (run.nOff) { const v = Uint8Array.from(e.viable); for (let i = 0; i < C.n; i++) if (run.off[i]) v[i] = 0; e = { ...e, viable: v }; }
        o[k] = CE.totals(C, e);
      }
      return o;
    };
    const cut = st.city.permitWhatIf ?? 0.75;
    if (cut) { const q = params(); q.globals.permitCut = cut; run.wi = tot(CE.runAll(C, q, st.city, st.rules, st.scen, st.include).ev); }
    const yrs = st.city.abateWhatIf ?? 20;
    if (yrs && yrs !== st.city.abatement.full && SK.some((k) => st.scen[k].abate !== "none")) {
      const city = clone(st.city); city.abatement.full = yrs;
      run.wiAb = tot(CE.runAll(C, params(), city, st.rules, st.scen, st.include).ev);
    }
    fillWhatIf();
  }, 200);
}
function fillWhatIf() {
  const line = (w, t) => `<b>${fmt.signed(w.units - t.units)} units</b> (${fmt.int(w.units)} total), ${fmt.signed(w.viable - t.viable)} viable parcels`;
  if (run.wi) {
    const cut = st.city.permitWhatIf ?? 0.75;
    for (const el of document.querySelectorAll("[data-wi]")) { const k = el.dataset.wi; el.innerHTML = `If building permit fees were cut ${fmt.pct(cut)}: ${line(run.wi[k], run.t[k])}`; }
  }
  if (run.wiAb) {
    const yrs = st.city.abateWhatIf ?? 20, a = st.city.abatement;
    for (const el of document.querySelectorAll("[data-wiab]")) {
      const k = el.dataset.wiab;
      el.innerHTML = st.scen[k].abate === "none" ? "" : `If tax abatements lasted ${yrs} years instead of ${a.full}${a.phase ? ` + ${a.phase}` : ""}: ${line(run.wiAb[k], run.t[k])}`;
    }
  }
}

// ------------------------------------------------------------------ header
function segs() {
  $("#tenSeg").innerHTML = [["size", "Rental over 20 units"], ["condo", "Condos"], ["rental", "Rental"], ["best", "Best of either"]].map(([v, l]) => `<button type="button" role="radio" aria-checked="${st.g.tenure === v}" data-ten="${v}">${l}</button>`).join("");
  $("#mapSeg").innerHTML = `<span class="seglab">Map and parcels:</span>` + SK.map((k) => `<button type="button" role="radio" aria-checked="${st.mapK === k}" data-mk="${k}">${esc(st.scen[k].short)}</button>`).join("");
}
function renderHeader() {
  segs();
  const b = run.t.base, s1 = run.t.s1, s2 = run.t.s2;
  const better = s1.units >= s2.units ? "s1" : "s2", other = better === "s1" ? "s2" : "s1";
  const pv = (t) => `${fmt.pct(t.viable / C.n, 0)} of all parcels, ${fmt.pct(t.viable / t.parcels, 0)} of eligible`;
  $("#finding").innerHTML = `Cambridge has <b>${fmt.int(C.n)}</b> parcels; <b>${fmt.int(b.parcels)}</b> are in a district that allows housing and an included property class. Today's zoning leaves <b>${fmt.int(b.viable)}</b> (${pv(b)}) viable for ${{ size: "condo (rental over 20 units)", condo: "condo", rental: "rental", best: "condo or rental" }[st.g.tenure]} redevelopment (<b>${fmt.int(b.units)} units</b>). <b>${esc(st.scen[better].short)}</b> yields more: <b>${fmt.signed(run.t[better].units - b.units)} units</b> against ${fmt.signed(run.t[other].units - b.units)} for ${esc(st.scen[other].short)}.`;
  if (run.nOff) $("#finding").innerHTML += ` <span class="small">(${fmt.int(run.nOff)} large site${run.nOff > 1 ? "s" : ""} turned off in the biggest-sites list at the bottom of the Scenarios tab ${run.nOff > 1 ? "are" : "is"} left out of every total.)</span>`;
  const card = (k) => {
    const t = run.t[k], sc = st.scen[k];
    const d = (x, y) => (k === "base" ? "" : `<span class="${y - x < 0 ? "dn" : "up"}">${fmt.signed(y - x)}</span>`);
    const pv = `${fmt.pct(t.viable / C.n, 1)} of all ${fmt.int(C.n)} parcels · ${fmt.pct(t.viable / t.parcels, 1)} of ${fmt.int(t.parcels)} eligible`;
    return `<div class="scard" style="--sc:${SCOL[k]}"><div class="k">${scenTitleHtml(k)}</div>
      <div class="v">${fmt.int(t.units)} <small>units</small></div>
      <div class="s">${d(b.units, t.units)} ${k !== "base" ? "vs baseline · " : ""}${fmt.int(t.viable)} viable parcels · ${fmt.int(t.izUnits)} inclusionary units</div>
      <div class="s">Viable: <b>${pv}</b></div>
      <div class="s"><b>${fmt.int(t.condoUnits)}</b> condo units · <b>${fmt.int(t.rentalUnits)}</b> rental units</div>
      <div class="s"><b>${fmt.int(t.viable - t.rental)}</b> condo-viable parcels · <b>${fmt.int(t.rental)}</b> rental-viable parcels</div>
      ${k !== "base" ? "" : `<div class="s">Inclusionary ${fmt.pct(sc.iz)} · no abatement · ${sc.cdd ? "CDD amendments" : "current setbacks"}</div>`}
      <div class="s wi" data-wi="${k}"></div><div class="s wi" data-wiab="${k}"></div></div>`;
  };
  $("#scards").innerHTML = SK.map(card).join("");
  if (run.wi || run.wiAb) fillWhatIf();
}

// ------------------------------------------------------------------ views
const VIEWS = ["scenarios", "query", "map", "districts", "overlays", "parcels", "insights", "rules", "method"];
const view = () => { const h = location.hash.slice(1); return VIEWS.includes(h) ? h : "scenarios"; };
function renderView() {
  const v = view();
  for (const n of VIEWS) $(`#v-${n}`).hidden = n !== v;
  $$("#tabs a").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ scenarios: renderScenarios, query: renderQuery, map: renderMap, districts: renderDistricts, overlays: renderOverlays, parcels: renderParcels, insights: renderInsights, rules: () => {}, method: () => {} })[v]();
}

const famOf = (i) => st.rules[C.zones[C.zone[i]]]?.fam;
function groupTotals(keyFn) {
  const m = new Map();
  for (let i = 0; i < C.n; i++) {
    const keys = keyFn(i); if (keys == null) continue;
    for (const key of [].concat(keys)) {
      let r = m.get(key);
      if (!r) m.set(key, (r = { parcels: 0, elig: 0, base: { v: 0, u: 0, iz: 0 }, s1: { v: 0, u: 0, iz: 0 }, s2: { v: 0, u: 0, iz: 0 }, gain1: 0, lost1: 0, gain2: 0, lost2: 0 }));
      r.parcels++;
      if (!run.ev.base.ok[i]) continue;
      r.elig++;
      for (const k of SK) { const e = run.ev[k]; if (e.viable[i]) { r[k].v++; r[k].u += e.units[i]; r[k].iz += e.izUnits[i]; } }
      const s1 = CE.status(run.ev.base, run.ev.s1, i), s2 = CE.status(run.ev.base, run.ev.s2, i);
      if (s1 === CE.ST.GAINED) r.gain1++; if (s1 === CE.ST.LOST) r.lost1++;
      if (s2 === CE.ST.GAINED) r.gain2++; if (s2 === CE.ST.LOST) r.lost2++;
    }
  }
  return m;
}
const sgn = (v) => `<span class="${v < 0 ? "neg" : ""}">${fmt.signed(v)}</span>`;

function renderScenarios() {
  renderBig();
  const t = run.t;
  $("#scNote").textContent = `${fmt.int(C.n)} parcels citywide; ${fmt.int(t.base.parcels)} are in a district that allows housing and in an included property class. Each scenario is shown as if it passes in full.`;
  const rows = [
    ["Viable parcels", "viable"], ["Units on viable parcels", "units"], ["of which condo units", "condoUnits"], ["of which rental units", "rentalUnits"], ["Condo-viable parcels", "condoParcels"], ["Rental-viable parcels", "rental"], ["Net new units (less existing units)", "netUnits"],
    ["Inclusionary (affordable) units", "izUnits"], ["Projects over 4 stories", "tall"], ["Viable parcels getting the abatement", "abated"], ["Parcels built through a PUD special permit", "pud"], ["Units on those PUD parcels", "pudUnits"], ["Eligible parcels held down by an overlay height limit", "capped"], ["Gross sf built", "gsf"],
  ];
  const f = (m, v) => (m === "gsf" ? fmt.sf(v) : fmt.int(v));
  $("#scTable").innerHTML = `<thead><tr><th></th>${SK.map((k) => `<th>${esc(st.scen[k].short)}</th>`).join("")}</tr></thead><tbody>
    ${rows.map(([l, m]) => `<tr><td>${l}</td>${SK.map((k) => `<td>${f(m, t[k][m])}${k !== "base" ? ` <small>${m === "gsf" ? fmt.sf(t[k][m] - t.base[m]).replace(/^(?!−)/, "+") : sgn(t[k][m] - t.base[m])}</small>` : ""}</td>`).join("")}</tr>`).join("")}</tbody>`;

  const fam = groupTotals(famOf);
  const famRows = Object.keys(CE.FAMILIES).filter((k) => fam.has(k) && k !== "os").map((k) => [k, fam.get(k)]);
  // the Central Square overlay, as a summary: its parcels are also counted in the district groups above
  const cen = C.overlays.indexOf(CE.CENTRAL);
  const csq = cen >= 0 ? groupTotals((i) => (C.ov[i].includes(cen) ? "csq" : null)).get("csq") : null;
  const sumRows = csq ? [["Central Square overlay", csq, "across districts, also counted above"]] : [];
  const max = Math.max(1, ...famRows.flatMap(([, r]) => SK.map((k) => r[k].u)), ...sumRows.flatMap(([, r]) => SK.map((k) => r[k].u)));
  const bar = (label, r, sub = "", cls = "") => `<div class="fbar${cls}"><div class="fl">${esc(label)}${sub ? `<br><small class="muted">${esc(sub)}</small>` : ""}</div><div class="fbs">${SK.map((s) => `<div class="fb"><i style="width:${(100 * r[s].u) / max}%;background:${SCOL[s]}"></i><b>${fmt.int(r[s].u)}</b></div>`).join("")}</div></div>`;
  $("#famBars").innerHTML = `<div class="legend">${SK.map((k) => `<span><i style="background:${SCOL[k]}"></i>${esc(st.scen[k].short)}</span>`).join("")}</div>` +
    famRows.map(([k, r]) => bar(CE.FAMILIES[k], r)).join("") + sumRows.map(([l, r, sub]) => bar(l, r, sub, " sum")).join("");
  $("#famTable").innerHTML = `<thead><tr><th>District group</th><th>Eligible parcels</th><th>Baseline units</th><th>Scenario 1 Δ units</th><th>gained / lost</th><th>Scenario 2 Δ units</th><th>gained / lost</th></tr></thead><tbody>
    ${[...famRows.map(([k, r]) => [CE.FAMILIES[k], r, "", ""]), ...sumRows.map(([l, r, sub]) => [l, r, sub, ' class="sum"'])].map(([l, r, sub, cls]) => `<tr${cls}><td>${esc(l)}${sub ? ` <small class="muted">(${esc(sub)})</small>` : ""}</td><td>${fmt.int(r.elig)}</td><td>${fmt.int(r.base.u)}</td><td>${sgn(r.s1.u - r.base.u)}</td><td>${fmt.int(r.gain1)} / ${fmt.int(r.lost1)}</td><td>${sgn(r.s2.u - r.base.u)}</td><td>${fmt.int(r.gain2)} / ${fmt.int(r.lost2)}</td></tr>`).join("")}</tbody>`;

  const desc = (k) => {
    const s = st.scen[k], w = ABATE_WHERE.find((x) => x[0] === s.abate)[1], who = ABATE_WHO.find((x) => x[0] === s.abateWho)[1];
    return [
      s.izWhere === "corridors" ? `Inclusionary ${fmt.pct(s.iz)} on the taller option in corridors, ${fmt.pct(st.scen.base.iz)} everywhere else (including C-1)` : `Inclusionary ${fmt.pct(s.iz)} on the taller option`,
      s.cdd ? `CDD setback amendments in ${st.city.cddFams.map((f) => CE.FAMILIES[f]).join(", ")}${s.izExempt ? ", with inclusionary projects exempt" : ""}` : "Today's setbacks",
      s.abate === "none" ? "No tax abatement" : `Tax abatement: ${w.toLowerCase()} (${who.toLowerCase()}), ${st.city.abatement.full} years full${st.city.abatement.phase ? ` + ${st.city.abatement.phase} phasing out` : ""}, ${st.city.abatement.aboveExisting === false ? "whole tax bill" : "on value above today's assessment"}, worth up to ${fmt.pct(CE.abatementValue(st.city.abatement), 1)} of value (about ${fmt.pct(abIZ().condo, 1)} inclusionary on condos)`,
      s.noMinLot ? "No minimum lot size for the taller option" : "5,000 sf minimum lot for 6 stories in C-1",
      s.side33 ? "Side setbacks 3 + 3 ft" : null,
      s.csq && s.csq !== "none" ? `Central Square upzoning: ${CE.CSQ_OPTIONS[s.csq].label}` : null,
      k === "s2" ? (s.central ? "Includes Central Square" : "Leaves Central Square at baseline") : null,
    ].filter(Boolean);
  };
  $("#pkgList").innerHTML = SK.map((k) => `<div class="pk" style="--sc:${SCOL[k]}"><h4>${esc(scenTitle(k))}</h4><ul>${desc(k).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`).join("") +
    `<p class="muted small">How your notes were read: “excluding IZ projects” is taken as inclusionary projects being exempt from the CDD amendments; to read it as the abatement skipping inclusionary projects instead, set Scenario 1's “Abatement goes to” to projects without inclusionary units. “3+3” is read as a 3-year abatement plus a 3-year phase-out; the side-setback reading is a checkbox. Scenario 2 leaves out the CDD amendments (today's setbacks); tick the box to add them.</p>`;
}

/** The parcels with the largest potential in any scenario: where most of the units come from. */
function renderBig() {
  const rows = [];
  for (let i = 0; i < C.n; i++) {
    let m = 0; for (const k of SK) if (run.raw[k].viable[i]) m = Math.max(m, run.raw[k].units[i]);
    if (m >= 100) rows.push([i, m]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  const top = rows, sum = (k) => top.reduce((a, [i]) => a + (run.raw[k].viable[i] ? run.raw[k].units[i] : 0), 0);
  const offU = (k) => top.reduce((a, [i]) => a + (run.off[i] && run.raw[k].viable[i] ? run.raw[k].units[i] : 0), 0);
  const cell = (k, i) => { const e = run.raw[k]; return e.viable[i] ? `<b>${fmt.int(e.units[i])}</b> <small>${e.rental[i] ? "rental" : "condo"} · ${e.stories[i]} st</small>` : `<span class="muted">–</span>`; };
  const nice = (c) => (c || "").toLowerCase().replace(/-/g, " ");
  $("#bigNote").innerHTML = `${fmt.int(rows.length)} parcels could take 100 or more units in at least one scenario. Together they hold <b>${fmt.int(sum("s1"))}</b> of Scenario 1's ${fmt.int(run.t.s1.units + offU("s1"))} units and <b>${fmt.int(sum("s2"))}</b> of Scenario 2's ${fmt.int(run.t.s2.units + offU("s2"))}. Untick a site to leave it out of every total on the page (it counts as not built).${run.nOff ? ` <b>${fmt.int(run.nOff)} turned off</b>, removing ${fmt.int(offU("base"))} baseline, ${fmt.int(offU("s1"))} Scenario 1 and ${fmt.int(offU("s2"))} Scenario 2 units.` : ""} Most are warehouses, shopping centers and offices in business, office and industrial districts. Caution: the model does not apply floor-area (FAR) limits, so these counts are upper bounds; zoning would likely cap them well below.`;
  $("#bigTable").innerHTML = `<thead><tr><th><input type="checkbox" id="bigAll" title="Count all of these sites" ${top.every(([i]) => !run.off[i]) ? "checked" : ""}></th><th>#</th><th>Address</th><th>District</th><th>Lot sf</th><th>Today</th><th>Baseline</th><th>Scenario 1</th><th>Scenario 2</th></tr></thead><tbody>
    ${top.map(([i], n) => `<tr${run.off[i] ? ' class="off"' : ""}><td><input type="checkbox" class="bigOn" data-id="${esc(C.id[i])}" ${run.off[i] ? "" : "checked"} title="Count this site in the totals"></td><td>${n + 1}</td><td>${esc(C.addr[i] || C.id[i])}</td><td>${esc(C.zones[C.zone[i]])}</td><td>${fmt.int(C.area[i])}</td><td class="small">${esc(nice(C.classes[C.cls[i]]))}</td><td>${cell("base", i)}</td><td>${cell("s1", i)}</td><td>${cell("s2", i)}</td></tr>`).join("")}</tbody>`;
  const setOff = (ids, on) => { const o = new Set(st.bigOff || []); for (const id of ids) on ? o.delete(id) : o.add(id); st.bigOff = [...o]; recompute(); };
  for (const b of document.querySelectorAll("#bigTable .bigOn")) b.addEventListener("change", () => setOff([b.dataset.id], b.checked));
  $("#bigAll").addEventListener("change", (e) => setOff(top.map(([i]) => C.id[i]), e.target.checked));
}
function renderDistricts() {
  const m = groupTotals((i) => C.zones[C.zone[i]]);
  const rows = [...m.entries()].sort((a, b) => b[1].base.u - a[1].base.u || b[1].parcels - a[1].parcels);
  $("#zTable").innerHTML = `<thead><tr><th>District</th><th>Group</th><th>Parcels</th><th>Eligible</th><th>Stories (no IZ / IZ)</th><th>Baseline units</th><th>Scenario 1</th><th>Scenario 2</th><th>S1 IZ units</th></tr></thead><tbody>
    ${rows.map(([z, r]) => { const R = st.rules[z] || {}; return `<tr><td>${esc(z)}</td><td>${esc((CE.FAMILIES[R.fam] || "").replace(/ \(.*\)/, ""))}</td><td>${fmt.int(r.parcels)}</td><td>${fmt.int(r.elig)}</td><td>${R.res ? `${R.lo} / ${R.hi}` : "no housing"}</td><td>${fmt.int(r.base.u)}</td><td>${fmt.int(r.s1.u)} <small>${sgn(r.s1.u - r.base.u)}</small></td><td>${fmt.int(r.s2.u)} <small>${sgn(r.s2.u - r.base.u)}</small></td><td>${fmt.int(r.s1.iz)}</td></tr>`; }).join("")}</tbody>`;
}
function renderOverlays() {
  const tbl = (m) => {
    const rows = [...m.entries()].sort((a, b) => b[1].parcels - a[1].parcels);
    return `<thead><tr><th>Name</th><th>Parcels</th><th>Eligible</th><th>Baseline units</th><th>Scenario 1</th><th>Scenario 2</th></tr></thead><tbody>
      ${rows.map(([z, r]) => `<tr><td>${esc(z)}</td><td>${fmt.int(r.parcels)}</td><td>${fmt.int(r.elig)}</td><td>${fmt.int(r.base.u)}</td><td>${fmt.int(r.s1.u)} <small>${sgn(r.s1.u - r.base.u)}</small></td><td>${fmt.int(r.s2.u)} <small>${sgn(r.s2.u - r.base.u)}</small></td></tr>`).join("")}</tbody>`;
  };
  $("#oTable").innerHTML = tbl(groupTotals((i) => (C.ov[i].length ? C.ov[i].map((j) => C.overlays[j]) : null)));
  $("#pTable2").innerHTML = tbl(groupTotals((i) => (C.pud[i] && C.puds[C.pud[i]] ? C.puds[C.pud[i]] : null)));
  renderPudRules();
  renderCentral();
  const L = st.city.limits, hs = C.overlays.indexOf(CE.HARVARD);
  let n = 0, cap = 0, v = {};
  for (const k of SK) v[k] = 0;
  for (let i = 0; i < C.n; i++) if (C.ov[i].includes(hs)) { n++; if (run.ev.base.capped[i]) cap++; for (const k of SK) if (run.ev[k].viable[i]) v[k] += run.ev[k].units[i]; }
  $("#hsqNote").innerHTML = L.hsqOn ? `The limit is <b>${L.hsqSP ? L.hsqSPCap : L.hsqCap} stories</b>${L.hsqSP ? ` (special permit, +${L.hsqSPMonths} months)` : " (as of right)"} on ${fmt.int(n)} parcels in the overlay; it holds down ${fmt.int(cap)} eligible parcels whose district would allow more. Units in the overlay: ${SK.map((k) => `${esc(st.scen[k].short)} ${fmt.int(v[k])}`).join(" · ")}.` : `The Harvard Square limit is off: parcels in the overlay (${fmt.int(n)}) follow their district heights.`;
}
function renderCentral() {
  const ci = C.overlays.indexOf(CE.CENTRAL), only = new Uint8Array(C.n);
  let n = 0;
  for (let i = 0; i < C.n; i++) if (C.ov[i].includes(ci)) { only[i] = 1; n++; }
  const k0 = st.scen.s2;
  const city0 = clone(st.city); city0.limits.towerPrem = (st.city.limits.towerPrem || 0) + 50;
  const ctx0 = CE.makeCtx(C, params(), city0, st.rules, st.scen, st.include);
  const tp = st.city.limits.towerPrem;
  const rows = Object.entries(CE.CSQ_OPTIONS).map(([key, o]) => {
    const ev = CE.evalCity(C, run.ctx, { ...k0, central: true, csq: key }, only);
    const t = CE.totals(C, ev, (i) => only[i]);
    const t0 = CE.totals(C, CE.evalCity(C, ctx0, { ...k0, central: true, csq: key }, only), (i) => only[i]);
    let tallest = 0; for (let i = 0; i < C.n; i++) if (only[i] && ev.viable[i]) tallest = Math.max(tallest, ev.stories[i]);
    const core = key === "custom" ? st.city.limits.csqCore : o.core, edge = key === "custom" ? st.city.limits.csqEdge : o.edge;
    return { key, o, t, t0, tallest, h: key === "none" ? `${st.city.limits.csqSP ? st.city.limits.csqSPCap : st.city.limits.csqCap} (today)` : `${core} / ${edge}` };
  });
  const b = rows[0].t;
  $("#csqNote").innerHTML = `${fmt.int(n)} parcels lie in the Central Square overlay. Each row runs them under Scenario 2's other settings (${fmt.pct(k0.iz)} inclusionary, ${k0.abate === "none" ? "no abatement" : "abatement " + k0.abate}). Scenario 2 now uses <b>${esc(CE.CSQ_OPTIONS[k0.csq || "none"].label)}</b>. Each parcel builds at whatever height up to the limit pays best. Hard cost carries +$${st.city.midHardPrem}/gsf at 5–6 stories and +$${st.city.hiHardPrem}/gsf above 6${tp ? `, plus $${tp} above 12` : ""}; the last column shows how much rides on tower costs.`;
  const b0 = rows[0].t0;
  $("#csqTable").innerHTML = `<thead><tr><th>Option</th><th>Stories allowed, core / edge</th><th>Viable parcels</th><th>Units</th><th>vs today</th><th>Inclusionary units</th><th>Tallest that pencils</th><th>Units if 13+ story towers cost $50/gsf more</th><th>Source</th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="${r.key === (k0.csq || "none") ? "act" : ""}"><td>${esc(r.o.label)}</td><td>${r.h}</td><td>${fmt.int(r.t.viable)}</td><td>${fmt.int(r.t.units)}</td><td>${r.key === "none" ? "–" : sgn(r.t.units - b.units)}</td><td>${fmt.int(r.t.izUnits)}</td><td>${r.tallest || "–"}</td><td>${fmt.int(r.t0.units)} ${r.key === "none" ? "" : `<small>${sgn(r.t0.units - b0.units)}</small>`}</td><td class="small ${/GUESS/.test(r.o.src) ? "guess" : ""}">${esc(r.o.src)}</td></tr>`).join("")}</tbody>`;
}
function renderPudRules() {
  const used = new Map();
  for (let i = 0; i < C.n; i++) if (C.pud[i]) for (const nm of C.puds[C.pud[i]].split("/")) {
    const u = used.get(nm) || { n: 0, big: 0, via: [0, 0, 0] }; u.n++;
    if (st.city.puds[nm] && C.area[i] >= st.city.puds[nm].min) u.big++;
    SK.forEach((k, j) => { if (run.ev[k].pud[i]) u.via[j]++; });
    used.set(nm, u);
  }
  const names = Object.keys(st.city.puds).filter((k) => used.has(k)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const n = (k, f, step = 1) => `<input type="number" id="u-${k}-${f}" data-u="${k}" data-f="${f}" step="${step}" value="${st.city.puds[k][f]}" aria-label="${esc(k)} ${f}">`;
  $("#uTable").innerHTML = `<thead><tr><th>PUD</th><th>On</th><th>Parcels</th><th>Parcels at least the site size</th><th>Stories by special permit</th><th>Minimum site (sf)</th><th>Months beyond the planning-board year</th><th>Built via PUD (base / S1 / S2)</th><th>Source</th></tr></thead><tbody>
    ${names.map((k) => { const u = used.get(k), r = st.city.puds[k]; return `<tr><td>${esc(k)}</td><td><input type="checkbox" id="u-${k}-on" data-u="${k}" data-f="on" ${r.on ? "checked" : ""} aria-label="${esc(k)} on"></td><td>${fmt.int(u.n)}</td><td>${fmt.int(u.big)}</td><td>${n(k, "hi")}</td><td>${n(k, "min", 5000)}</td><td>${n(k, "months")}</td><td>${u.via.join(" / ")}</td><td class="small ${/GUESS/.test(r.src) ? "guess" : ""}">${esc(r.src)}</td></tr>`; }).join("")}</tbody>`;
}

// ------------------------------------------------------------------ query
let qStamp = "";
function renderQuery() {
  // earlier answers were worked out with the inputs as they were then
  const stamp = JSON.stringify([st.scen, st.city, st.rules, st.include, st.zips, st.g, st.bigOff || []]);
  if (qStamp && stamp !== qStamp) $$("#qOut .answer:not(.stale)").forEach((a) => { a.classList.add("stale"); a.insertAdjacentHTML("afterbegin", `<p class="stalenote">Inputs have changed since this answer. <button type="button" data-reask="${esc(a.dataset.q)}">Ask again</button></p>`); });
  qStamp = stamp;
}
function localAnswer(q) {
  let a;
  try { a = ask(q, { C, run, st }); } catch (e) { console.error(e); a = { title: "Something went wrong", html: `<p>${esc(e.message)}</p>`, follow: [], understood: "" }; }
  return a;
}
const followHtml = (f) => (f.length ? `<div class="acts">${f.map((x) => `<button type="button" data-ask="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : "");
function runQuery(q) {
  q = q.trim();
  if (!q) return;
  const card = document.createElement("div");
  card.className = "answer"; card.dataset.q = q;
  card.innerHTML = `<p class="q">${esc(q)}</p><p class="muted small">Working it out…</p>`;
  $("#qOut").prepend(card);
  const local = (pre = "") => {
    const a = localAnswer(q);
    card.innerHTML = `<p class="q">${esc(q)}${a.understood ? ` <span class="rd">· read as ${esc(a.understood)}</span>` : ""}</p>${pre}<h4>${a.title}</h4>${a.html}` + followHtml(a.follow);
  };
  if (!$("#qClaude").checked) { setTimeout(() => local(), 20); return; }
  claudeAvailable().then((ok) => {
    if (!ok) { local(`<p class="muted small">Claude isn't set up on this site, so the built-in parser answered.</p>`); return; }
    const steps = [];
    const paint = () => { card.innerHTML = `<p class="q">${esc(q)} <span class="rd">· Claude</span></p><p class="muted small">Thinking…</p>${steps.length ? `<div class="steps"><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></div>` : ""}`; };
    paint();
    askClaude(q, () => ({ C, run, st }), { onStep: (s) => { steps.push(s); paint(); } }).then((r) => {
      card.innerHTML = `<p class="q">${esc(q)} <span class="rd">· answered by Claude from the model's numbers</span></p>${markdown(r.text)}` +
        (r.steps.length ? `<details class="steps"><summary>How Claude worked it out (${r.steps.length} model ${r.steps.length === 1 ? "run" : "runs"})</summary><ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></details>` : "");
    }).catch((e) => {
      console.error(e);
      local(`<p class="muted small">Claude couldn't answer (${esc(e.message)}), so the built-in parser answered.</p>`);
    });
  });
}
function bindQuery() {
  claudeAvailable().then((ok) => { if (!ok) { $("#qClaude").checked = false; $("#qClaude").disabled = true; $("#qClaudeNote").textContent = "(not set up on this site)"; } });
  $("#qPresets").innerHTML = PRESETS.map((p) => `<button type="button" data-ask="${esc(p)}">${esc(p)}</button>`).join("");
  $("#qForm").addEventListener("submit", (e) => { e.preventDefault(); runQuery($("#qInput").value); });
  $("#qInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); runQuery($("#qInput").value); } });
  $("#v-query").addEventListener("click", (e) => {
    const b = e.target.closest("[data-ask],[data-reask]");
    if (!b) return;
    const q = b.dataset.ask || b.dataset.reask;
    $("#qInput").value = q; runQuery(q);
  });
}

// ------------------------------------------------------------------ map
let mapPts = null, mapScale = null;
const colOf = (() => { const cache = {}; return (c) => { if (cache[c]) return cache[c]; const p = document.createElement("i"); p.style.color = c; document.body.append(p); const v = getComputedStyle(p).color; p.remove(); return (cache[c] = v); }; })();
function stat(i) {
  if (st.mapK === "base") return run.ev.base.ok[i] ? (run.ev.base.viable[i] ? 1 : 4) : 0;
  return CE.status(run.ev.base, run.ev[st.mapK], i);
}
/** Map tenure filter: viable parcels show only if built as the chosen tenure (in the scenario shown, or in the baseline for parcels that lose viability). Non-viable and excluded parcels are not filtered. */
function tenOk(i, k) {
  if (ui.mapTen === "all" || k === 0 || k === 4) return true;
  const rental = run.ev[k === 2 ? "base" : st.mapK].rental[i];
  return ui.mapTen === "rental" ? !!rental : !rental;
}
const shown = (i) => { const k = stat(i); return ui.mapShow[k] && tenOk(i, k); };
function renderMap(drawOnly) {
  if (!drawOnly) renderMapLegend();
  drawMap();
}
function renderMapLegend() {
  $("#mapTitle").textContent = st.mapK === "base" ? "Where redevelopment pencils today" : `Where ${st.scen[st.mapK].short} wins and loses parcels against the baseline`;
  const counts = [0, 0, 0, 0, 0];
  for (let i = 0; i < C.n; i++) { const k = stat(i); if (tenOk(i, k)) counts[k]++; }
  $("#mapTen").innerHTML = `<span class="seglab">Show:</span>` + [["all", "Condos and rentals"], ["condo", "Condos only"], ["rental", "Rentals only"]].map(([v, l]) => `<button type="button" role="radio" aria-checked="${ui.mapTen === v}" data-mt="${v}">${l}</button>`).join("");
  const legend = st.mapK === "base" ? [[1, "Viable"], [4, "Not viable"], [0, "Excluded or no housing"]] : [[1, STATUS_LABEL[1]], [2, STATUS_LABEL[2]], [3, STATUS_LABEL[3]], [4, STATUS_LABEL[4]], [0, STATUS_LABEL[0]]];
  $("#mapLegend").innerHTML = legend.map(([k, l]) => `<label><input type="checkbox" data-ms="${k}" ${ui.mapShow[k] ? "checked" : ""}><i style="background:${STATUS_COLORS[k]}"></i>${l} · ${fmt.int(counts[k])}</label>`).join("") +
    (ui.zones ? `<span class="zkey">${Object.entries(CE.FAMILIES).map(([f, l]) => `<span><i style="background:${FAM_COL[f]}"></i>${esc(l.replace(/ \(.*\)/, ""))}</span>`).join("")}</span>` : "");
}
function drawMap() {
  const cv = $("#map"), W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  if (!mapScale) {
    let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
    for (let i = 0; i < C.n; i++) if (C.lat[i]) { la0 = Math.min(la0, C.lat[i]); la1 = Math.max(la1, C.lat[i]); lo0 = Math.min(lo0, C.lon[i]); lo1 = Math.max(lo1, C.lon[i]); }
    mapScale = { la0, la1, lo0, lo1, k: Math.cos(((la0 + la1) / 2) * Math.PI / 180) };
  }
  const m = mapScale, pad = 14;
  const s = Math.min((W - 2 * pad) / ((m.lo1 - m.lo0) * m.k), (H - 2 * pad) / (m.la1 - m.la0));
  const ox = (W - (m.lo1 - m.lo0) * m.k * s) / 2, oy = (H - (m.la1 - m.la0) * s) / 2;
  const Z = ui.zoom, X = (lon) => (ox + (lon - m.lo0) * m.k * s) * Z.z + Z.tx, Y = (lat) => (H - oy - (lat - m.la0) * s) * Z.z + Z.ty;
  const rs = Math.sqrt(Math.min(Z.z, 9));
  const poly = (rings) => { ctx.beginPath(); for (const r of rings) r.forEach(([x, y], j) => (j ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)))); };
  if (ui.zones) {
    ctx.globalAlpha = 0.45;
    for (const z of SH.zones) { const f = st.rules[z.z]?.fam; ctx.fillStyle = FAM_COL[f] || "#ccc"; poly(z.r); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  const order = [0, 4, 1, 3, 2];
  for (const k of order) {
    if (!ui.mapShow[k]) continue;
    ctx.fillStyle = colOf(STATUS_COLORS[k]);
    for (let i = 0; i < C.n; i++) {
      if (stat(i) !== k || !C.lat[i] || !tenOk(i, k)) continue;
      ctx.beginPath(); ctx.arc(X(C.lon[i]), Y(C.lat[i]), (k === 2 || k === 3 ? 2.6 : 1.7) * rs, 0, 7); ctx.fill();
    }
  }
  if (ui.central) {
    ctx.strokeStyle = colOf("var(--ink)"); ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
    for (const o of SH.overlays) if (o.n === CE.CENTRAL) { poly(o.r); ctx.stroke(); }
    ctx.setLineDash([]);
  }
  mapPts = new Float32Array(C.n * 2);
  for (let i = 0; i < C.n; i++) { mapPts[2 * i] = C.lat[i] ? X(C.lon[i]) : -999; mapPts[2 * i + 1] = C.lat[i] ? Y(C.lat[i]) : -999; }
}
function nearest(x, y) {
  let best = -1, bd = 64;
  for (let i = 0; i < C.n; i++) {
    if (!shown(i)) continue;
    const dx = mapPts[2 * i] - x, dy = mapPts[2 * i + 1] - y, d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
/** Zoom by factor f about canvas point (x, y); clamps to 1×–40× and keeps the city on screen. */
function zoomAt(f, x, y) {
  const Z = ui.zoom, cv = $("#map"), W = cv.clientWidth, H = cv.clientHeight;
  const z = Math.max(1, Math.min(40, Z.z * f)), r = z / Z.z;
  Z.tx = x - (x - Z.tx) * r; Z.ty = y - (y - Z.ty) * r; Z.z = z;
  clampPan(W, H);
}
function clampPan(W, H) {
  const Z = ui.zoom;
  Z.tx = Math.min(0, Math.max(W - W * Z.z, Z.tx)); Z.ty = Math.min(0, Math.max(H - H * Z.z, Z.ty));
  const cv = $("#map"); cv.style.touchAction = Z.z > 1 ? "none" : "pan-y";
  cv.style.cursor = Z.z > 1 ? "grab" : "crosshair";
  $("#mapZoomOut").disabled = $("#mapReset").disabled = Z.z <= 1;
}
let drawPending = false;
const redraw = () => { if (drawPending) return; drawPending = true; requestAnimationFrame(() => { drawPending = false; drawMap(); }); };
function bindMap() {
  const cv = $("#map"), tip = $("#mapTip");
  // ---- zoom and pan: wheel, drag, pinch, double-click, buttons
  const ptrs = new Map(); let moved = 0, pinch = null;
  const pos = (ev) => { const r = cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  cv.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const [x, y] = pos(ev); zoomAt(Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0025)), x, y); tip.style.display = "none"; redraw();
  }, { passive: false });
  cv.addEventListener("dblclick", (ev) => { const [x, y] = pos(ev); zoomAt(ev.shiftKey ? 0.5 : 2, x, y); redraw(); });
  cv.addEventListener("pointerdown", (ev) => {
    ptrs.set(ev.pointerId, pos(ev)); moved = 0;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: ui.zoom.z }; }
    if (ui.zoom.z > 1 || ptrs.size === 2) { cv.setPointerCapture(ev.pointerId); if (ptrs.size === 1) cv.style.cursor = "grabbing"; }
  });
  const up = (ev) => { ptrs.delete(ev.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) cv.style.cursor = ui.zoom.z > 1 ? "grab" : "crosshair"; };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("pointermove", (ev) => {
    if (!ptrs.has(ev.pointerId)) return;
    const p = pos(ev), q = ptrs.get(ev.pointerId); ptrs.set(ev.pointerId, p);
    if (pinch && ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAt((pinch.z * d) / pinch.d / ui.zoom.z, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      ui.zoom.tx += (p[0] - q[0]) / 2; ui.zoom.ty += (p[1] - q[1]) / 2; clampPan(cv.clientWidth, cv.clientHeight);
      moved = 99; redraw(); return;
    }
    if (ui.zoom.z <= 1) return;
    moved += Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]);
    ui.zoom.tx += p[0] - q[0]; ui.zoom.ty += p[1] - q[1]; clampPan(cv.clientWidth, cv.clientHeight);
    tip.style.display = "none"; redraw();
  });
  const btn = (f) => { zoomAt(f, cv.clientWidth / 2, cv.clientHeight / 2); redraw(); };
  $("#mapZoomIn").addEventListener("click", () => btn(2));
  $("#mapZoomOut").addEventListener("click", () => btn(0.5));
  $("#mapReset").addEventListener("click", () => { ui.zoom = { z: 1, tx: 0, ty: 0 }; clampPan(cv.clientWidth, cv.clientHeight); redraw(); });
  clampPan(cv.clientWidth, cv.clientHeight);
  cv.addEventListener("pointermove", (ev) => {
    if (!mapPts || ptrs.size) return;
    const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top, i = nearest(x, y);
    if (i < 0) { tip.style.display = "none"; return; }
    tip.innerHTML = `<div class="th">${esc(C.addr[i] || C.id[i])}</div>${esc(C.zones[C.zone[i]])} · ${fmt.int(C.area[i])} sf · ${STATUS_LABEL[stat(i)]}${(() => { const k = stat(i); if (k < 1 || k > 3) return ""; return ` · ${run.ev[k === 2 ? "base" : st.mapK].rental[i] ? "rental" : "condo"}`; })()}`;
    tip.style.display = "block";
    tip.style.left = Math.min(x + 12, cv.clientWidth - tip.offsetWidth - 4) + "px"; tip.style.top = y + 12 + "px";
  });
  cv.addEventListener("pointerleave", () => { tip.style.display = "none"; });
  cv.addEventListener("click", (ev) => { if (moved > 5) return; const r = cv.getBoundingClientRect(), i = nearest(ev.clientX - r.left, ev.clientY - r.top); if (i >= 0) $("#mapDetail").innerHTML = detail(i); });
  $("#mapLegend").addEventListener("change", (ev) => { const k = ev.target.dataset.ms; if (k != null) { ui.mapShow[k] = ev.target.checked; renderMap(); } });
  $("#mapTen").addEventListener("click", (ev) => { const b = ev.target.closest("[data-mt]"); if (b) { ui.mapTen = b.dataset.mt; renderMap(); } });
  $("#mapZones").addEventListener("change", (ev) => { ui.zones = ev.target.checked; renderMap(); });
  $("#mapCentral").addEventListener("change", (ev) => { ui.central = ev.target.checked; renderMap(); });
  const mapRO = new ResizeObserver(() => { if (view() === "map" && run) renderMap(); });
  mapRO.observe(cv);
}

// ------------------------------------------------------------------ parcels
function detail(i) {
  const z = C.zones[C.zone[i]], R = st.rules[z] || {};
  const ov = C.ov[i].map((j) => C.overlays[j]), pud = C.puds[C.pud[i]];
  const cell = (k) => { const e = run.ev[k]; if (!e.ok[i]) return "<td>–</td><td>–</td><td>–</td>"; return `<td>${e.viable[i] ? `<b>Viable</b>: ${fmt.int(e.units[i])} units, ${e.stories[i]} stories${e.izUnits[i] ? `, ${fmt.int(e.izUnits[i])} IZ` : ""}${e.pud[i] ? ", via PUD special permit" : ""}` : "Not viable"}${e.capped[i] ? " · held to an overlay height limit" : ""}${e.upz[i] ? " · Central Square upzoning" : ""}</td><td>${fmt.usd(e.profit[i])}</td><td>${fmt.pct(e.poc[i], 1)}</td>`; };
  return `<div class="detail"><div class="hd"><h3>${esc(C.addr[i] || "(no address)")}</h3><span class="muted small">GIS ID ${esc(C.id[i])}</span></div>
    <p class="small">${esc(z)} (${esc(CE.FAMILIES[R.fam] || "")}${C.zshare[i] < 0.95 ? `, ${fmt.pct(C.zshare[i])} of the lot; split-zoned` : ""})${ov.length ? ` · overlays: ${ov.map(esc).join(", ")}` : ""}${pud ? ` · ${esc(pud)}` : ""}<br>
    ${esc(C.classes[C.cls[i]])} · lot ${fmt.int(C.area[i])} sf (${C.w[i]} × ${C.d[i]} ft) · assessed ${fmt.usd(C.av[i])} · ${fmt.int(C.units0[i])} existing units${C.yr[i] ? ` · built ${C.yr[i]}` : ""}</p>
    <div class="scroll"><table class="data mini"><thead><tr><th>Scenario</th><th>Result</th><th>Profit</th><th>Profit on cost</th></tr></thead><tbody>${SK.map((k) => `<tr><td>${esc(st.scen[k].short)}</td>${cell(k)}</tr>`).join("")}</tbody></table></div>
    ${proFormaTable(i)}</div>`;
}
/**
 * Development cost, revenue and viability for one parcel under each scenario: the building each scenario picks
 * (its best height and tenure, viable or not), re-run through the engine so every line matches the result above.
 */
function proFormaTable(i) {
  const cols = SK.map((k) => {
    const P = CE.evalParcel(C, run.ctx, st.scen[k], i);
    if (!P) return null;
    const t = P.tries.find((x) => x.pf.cases.A === P.c) || P.tries[0], pf = t.pf, c = P.c, g = t.g;
    const cp = c.tall ? t.cpHi : t.cp, share = c.gsf > 0 ? (c.comGsf || 0) / c.gsf : 0;
    const stk = c.gsf > 0 ? E.costStack(P.lot.land, c.gsf, c.units, cp, share) : null;
    const rental = c.tenure === "rental";
    const ro = rental ? (c.tall ? c.r6 || pf.rental.A.r6 : pf.rlo) : null;
    const mkt = c.tall ? pf.hi.mkt : pf.lo.mkt, com = c.tall ? pf.hi.com : pf.lo.com;
    return { k, P, pf, c, g, cp, stk, rental, ro, mkt, com, izLoss: !rental && c.tall ? mkt * (c.izShare || 0) * g.izDisc : 0,
      abated: (c.tall ? (rental ? P.lot.upHiR : P.lot.upHi) : rental ? P.lot.upLoR : P.lot.upLo) > 1 };
  });
  if (!cols.some(Boolean)) return "";
  const u = fmt.usd, neg = (v) => (v ? "−" + u(v) : "–");
  const row = (label, f, cls = "") => {
    const cells = cols.map((o) => (o && o.c.gsf > 0 && !o.c.add ? f(o) ?? "–" : "–"));
    return cells.every((v) => v === "–") ? "" : `<tr class="${cls}"><td>${label}</td>${cells.map((v) => `<td>${v}</td>`).join("")}</tr>`;
  };
  const sec = (label) => `<tr class="sec"><td colspan="${cols.length + 1}">${label}</td></tr>`;
  const cOnly = (f) => (o) => (o.rental ? "–" : f(o)), rOnly = (f) => (o) => (o.rental ? f(o) : "–");
  const testOf = (o) => (o.rental ? (o.g.rentTest === 1 ? `yield on cost ≥ ${fmt.pct(o.g.capRate + o.g.yocSpread, 2)}` : E.testLabel(o.g, o.g.rentHurdle)) : E.testLabel(o.g));
  const eqLeft = (o) => o.c.cost - o.stk.land - o.stk.hard - o.stk.soft - o.stk.interest - o.stk.fees; // matches the soft-cost-only rental equity rule
  const note = cols.some((o) => o && o.c.add) ? `<p class="small muted">An addition to the existing building is shown as its totals only.</p>` : "";
  return `<h4 style="margin:14px 0 6px">Development cost and viability</h4>
    <div class="scroll"><table class="data mini pf"><thead><tr><th></th>${cols.map((o, j) => `<th>${esc(st.scen[SK[j]].short)}</th>`).join("")}</tr></thead><tbody>
    ${sec("Building")}
    ${row("Type", (o) => `${o.rental ? "Rental" : "Condo"}${o.c.tall ? " · taller option" : ""}`)}
    ${row("Stories (+ basement)", (o) => `${o.c.stories} + ${o.g.bsmt}`)}
    ${row("Gross sf", (o) => fmt.int(o.c.gsf))}
    ${row("Commercial sf (ground floor + basement)", (o) => (o.c.comGsf ? fmt.int(o.c.comGsf) : "–"))}
    ${row("Efficiency", (o) => fmt.pct(E.effFor(o.g, o.c.stories, !o.c.tall)))}
    ${row("Net residential sf", (o) => fmt.int(o.c.nsf))}
    ${row("Units (inclusionary)", (o) => `${fmt.int(o.c.units)}${o.c.izShare ? ` (${fmt.int(o.c.units * o.c.izShare)})` : ""}`, "tot")}
    ${sec("Revenue")}
    ${row("Condo sales at market", cOnly((o) => u(o.mkt)))}
    ${row("Inclusionary discount", cOnly((o) => neg(o.izLoss)))}
    ${row("Commercial space value", (o) => (o.rental ? (o.ro.comNoi ? u(o.ro.comNoi / o.g.comCap) : "–") : o.com ? u(o.com) : "–"))}
    ${row("Sales cost", cOnly((o) => neg((o.mkt - o.izLoss + o.com) * o.g.saleCost)))}
    ${row("Gross potential rent", rOnly((o) => u(o.ro.gprMkt)))}
    ${row("Inclusionary rent loss", rOnly((o) => neg(o.ro.izLoss)))}
    ${row("Vacancy", rOnly((o) => neg(o.ro.vac)))}
    ${row("Opex + reserves", rOnly((o) => neg(o.ro.opex)))}
    ${row("Property tax", rOnly((o) => neg(o.ro.tax)))}
    ${row("Commercial rent (triple net)", rOnly((o) => (o.ro.comNoi ? u(o.ro.comNoi) : "–")))}
    ${row("NOI", rOnly((o) => u(o.ro.noi)))}
    ${row("Net revenue / value after sale cost", (o) => `${u(o.c.rev)}${o.abated ? " (with abatement)" : ""}`, "tot")}
    ${sec("Development cost")}
    ${row("Land (assessed value)", (o) => u(o.stk.land))}
    ${row("Hard cost", (o) => `${u(o.stk.hard)} <small>($${fmt.int(o.stk.hard / o.c.gsf)}/gsf)</small>`)}
    ${row("Soft cost", (o) => `${u(o.stk.soft)} <small>($${fmt.int(o.stk.soft / o.c.gsf)}/gsf)</small>`)}
    ${row("Interest", (o) => u(o.stk.interest))}
    ${row("Debt fees", (o) => u(o.stk.fees))}
    ${row(`Equity return (SOFR + spread, ${fmt.pct(E.eqRate(run.ctx.p.globals), 1)}/yr)`, (o) => `${u(eqLeft(o))}${o.rental && o.g.rentEqSoftOnly ? " <small>(soft costs only)</small>" : ""}`)}
    ${row("Total cost", (o) => u(o.c.cost), "tot")}
    ${row("Months: studies + permit + build + sell", (o) => { const m = o.stk.months; return m ? `${m.site}+${m.permit}+${Math.round(m.build)}+${Math.round(m.sell)} = ${Math.round(m.total)}` : "–"; })}
    ${sec("Result")}
    ${row("Profit", (o) => u(o.c.profit))}
    ${row("Profit on cost", (o) => fmt.pct(o.c.poc, 1), "tot")}
    ${row("Yield on cost", rOnly((o) => fmt.pct(o.ro.yoc, 2)))}
    ${row("Passes the test", (o) => (o.c.viable ? "<b>Yes</b>" : "No"), "tot")}
    </tbody></table></div>
    <p class="small muted">Test: ${[...new Set(cols.filter(Boolean).map((o) => `${o.rental ? "rentals" : "condos"}, ${testOf(o).replace(/^P/, "p")}`))].map(esc).join("; ")}. Profit is after interest, fees and the equity return.</p>${note}`;
}
const PER = 50;
function filtered() {
  const q = ui.q.trim().toLowerCase(), zi = ui.zone === "" ? -1 : +ui.zone, s = ui.status === "" ? -1 : +ui.status;
  const out = [];
  for (let i = 0; i < C.n; i++) {
    if (zi >= 0 && C.zone[i] !== zi) continue;
    if (s >= 0 && stat(i) !== s) continue;
    if (q && !(C.addr[i].toLowerCase().includes(q) || C.id[i].toLowerCase().includes(q))) continue;
    out.push(i);
  }
  return out;
}
function renderParcels() {
  if (!$("#pZone").options.length) {
    $("#pZone").innerHTML = `<option value="">All districts</option>` + C.zones.map((z, j) => `<option value="${j}">${esc(z)}</option>`).join("");
  }
  $("#pStatus").innerHTML = `<option value="">Any status (${esc(st.scen[st.mapK].short)})</option>` + STATUS_LABEL.map((l, j) => `<option value="${j}" ${ui.status === String(j) ? "selected" : ""}>${l}</option>`).join("");
  const rows = filtered(), pages = Math.max(1, Math.ceil(rows.length / PER));
  ui.page = Math.min(ui.page, pages - 1);
  $("#pCount").textContent = `${fmt.int(rows.length)} parcels`;
  const u = (k, i) => (run.ev[k].ok[i] ? (run.ev[k].viable[i] ? fmt.int(run.ev[k].units[i]) : "no") : "–");
  $("#pTable").innerHTML = `<thead><tr><th>Address</th><th>GIS ID</th><th>District</th><th>Lot sf</th><th>Class</th><th>Baseline units</th><th>S1 units</th><th>S2 units</th></tr></thead><tbody>
    ${rows.slice(ui.page * PER, ui.page * PER + PER).map((i) => `<tr data-i="${i}" class="${i === ui.sel ? "act" : ""}"><td>${esc(C.addr[i] || "–")}</td><td>${esc(C.id[i])}</td><td>${esc(C.zones[C.zone[i]])}</td><td>${fmt.int(C.area[i])}</td><td>${esc(C.classes[C.cls[i]])}</td><td>${u("base", i)}</td><td>${u("s1", i)}</td><td>${u("s2", i)}</td></tr>`).join("")}</tbody>`;
  $("#pPage").textContent = `Page ${ui.page + 1} of ${pages}`;
  $("#pPrev").disabled = ui.page === 0; $("#pNext").disabled = ui.page >= pages - 1;
}
function bindParcels() {
  $("#pSearch").addEventListener("input", (e) => { ui.q = e.target.value; ui.page = 0; renderParcels(); });
  $("#pZone").addEventListener("change", (e) => { ui.zone = e.target.value; ui.page = 0; renderParcels(); });
  $("#pStatus").addEventListener("change", (e) => { ui.status = e.target.value; ui.page = 0; renderParcels(); });
  $("#pPrev").addEventListener("click", () => { ui.page--; renderParcels(); });
  $("#pNext").addEventListener("click", () => { ui.page++; renderParcels(); });
  $("#pTable").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-i]"); if (tr) { ui.sel = +tr.dataset.i; $("#pDetail").innerHTML = detail(ui.sel); renderParcels(); } });
  $("#pCopy").addEventListener("click", async () => {
    const rows = filtered(), q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const lines = ["gisid,address,district,lot_sf,class,assessed,existing_units," + SK.map((k) => `${k}_viable,${k}_units,${k}_iz_units`).join(",")];
    for (const i of rows) lines.push([q(C.id[i]), q(C.addr[i]), q(C.zones[C.zone[i]]), C.area[i], q(C.classes[C.cls[i]]), C.av[i], C.units0[i], ...SK.flatMap((k) => [run.ev[k].viable[i], run.ev[k].units[i], Math.round(run.ev[k].izUnits[i] * 10) / 10])].join(","));
    try { await navigator.clipboard.writeText(lines.join("\n")); $("#pCopy").textContent = `Copied ${fmt.int(rows.length)} rows`; } catch (e) { $("#pCopy").textContent = "Copy blocked by the browser"; }
    setTimeout(() => ($("#pCopy").textContent = "Copy as CSV"), 2500);
  });
  addEventListener("claude:export", (e) => e.detail?.setRows?.("#pTable", filtered().map((i) => ({ Address: C.addr[i], "GIS ID": C.id[i], District: C.zones[C.zone[i]], "Lot sf": C.area[i], Class: C.classes[C.cls[i]], "Baseline units": run.ev.base.units[i], "S1 units": run.ev.s1.units[i], "S2 units": run.ev.s2.units[i] }))));
}

// ------------------------------------------------------------------ rules editor
function renderRules() {
  const zs = Object.keys(st.rules).filter((z) => C.zones.includes(z)).sort((a, b) => Object.keys(CE.FAMILIES).indexOf(st.rules[a].fam) - Object.keys(CE.FAMILIES).indexOf(st.rules[b].fam) || a.localeCompare(b, "en", { numeric: true }));
  const n = (z, k, step = 1) => `<input type="number" id="r-${z}-${k}" data-z="${z}" data-k="${k}" step="${step}" value="${st.rules[z][k]}" aria-label="${esc(z)} ${k}">`;
  $("#rTable").innerHTML = `<thead><tr><th>District</th><th>Group</th><th>Housing allowed</th><th>Stories, no IZ</th><th>Stories, with IZ</th><th>Min lot for IZ option (sf)</th><th>Envelope</th><th>Source</th></tr></thead><tbody>
    ${zs.map((z) => { const r = st.rules[z]; return `<tr><td>${esc(z)}</td><td>${esc(CE.FAMILIES[r.fam].replace(/ \(.*\)/, ""))}</td><td><input type="checkbox" id="r-${z}-res" data-z="${z}" data-k="res" ${r.res ? "checked" : ""} aria-label="${esc(z)} housing allowed"></td><td>${n(z, "lo")}</td><td>${n(z, "hi")}</td><td>${n(z, "minLot", 500)}</td>
      <td><select id="r-${z}-env" data-z="${z}" data-k="env" aria-label="${esc(z)} envelope"><option value="res" ${r.env === "res" ? "selected" : ""}>Residence setbacks</option><option value="com" ${r.env === "com" ? "selected" : ""}>Commercial</option></select></td>
      <td class="small ${/GUESS/.test(r.src) ? "guess" : ""}">${esc(r.src)}</td></tr>`; }).join("")}</tbody>`;
  $("#clsList").innerHTML = C.classes.map((c, j) => `<label><input type="checkbox" data-cls="${esc(c)}" ${st.include[c] ? "checked" : ""}> ${esc(c)}</label>`).join("");
}
function bindRules() {
  $("#rTable").addEventListener("change", (e) => {
    const t = e.target, z = t.dataset.z, k = t.dataset.k; if (!z) return;
    st.rules[z][k] = t.type === "checkbox" ? t.checked : t.tagName === "SELECT" ? t.value : +t.value;
    schedule();
  });
  $("#uTable").addEventListener("change", (e) => {
    const t = e.target, k = t.dataset.u, f = t.dataset.f; if (!k) return;
    st.city.puds[k][f] = t.type === "checkbox" ? t.checked : +t.value; schedule();
  });
  $("#clsList").addEventListener("change", (e) => { const c = e.target.dataset.cls; if (c != null) { st.include[c] = e.target.checked; schedule(); } });
}

// ------------------------------------------------------------------ boot
function initResizer() {
  const app = $(".app"), bar = $("#ctlResizer"), KEY = "c1-ctl-w2", MIN = 220, DEFW = 390;
  const setW = (w) => { w = Math.round(Math.max(MIN, Math.min(w, Math.min(720, innerWidth * 0.6)))); app.style.setProperty("--ctlw", w + "px"); return w; };
  let w = +localStorage.getItem(KEY) || DEFW; setW(w);
  bar.addEventListener("pointerdown", (ev) => {
    ev.preventDefault(); bar.setPointerCapture(ev.pointerId); document.body.classList.add("resizing");
    const x0 = ev.clientX, w0 = $("#ctl").getBoundingClientRect().width;
    const move = (e) => setW(w0 + e.clientX - x0);
    const up = (e) => { bar.releasePointerCapture(e.pointerId); document.body.classList.remove("resizing"); w = setW(w0 + e.clientX - x0); try { localStorage.setItem(KEY, w); } catch (er) {} bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); };
    bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", up);
  });
  bar.addEventListener("dblclick", () => setW(DEFW));
}
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + " " + r.status); return r.json(); }
async function boot() {
  try {
    const [raw, d, sh] = await Promise.all([getJSON("data/city.json"), getJSON("data/defaults.json"), getJSON("data/shapes.json")]);
    C = CE.prepareCity(raw); D = d; SH = sh;
  } catch (e) { $("#finding").textContent = "Could not load the parcel data: " + e.message; return; }
  load();
  buildControls(); bindControls(); renderRules(); bindRules(); bindMap(); bindParcels(); bindQuery(); initResizer();
  $("#tenSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-ten]"); if (b) { st.g.tenure = b.dataset.ten; recompute(); } });
  $("#mapSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-mk]"); if (b) { st.mapK = b.dataset.mk; save(); segs(); renderView(); } });
  addEventListener("hashchange", renderView);
  const ts = $("#themeSel");
  try { ts.value = localStorage.getItem("c1-theme") || "auto"; } catch (e) {}
  ts.addEventListener("change", () => { const v = ts.value; if (v === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; try { localStorage.setItem("c1-theme", v); } catch (e) {} mapScale = mapScale; if (view() === "map") renderMap(); });
  recompute();
}
boot();
