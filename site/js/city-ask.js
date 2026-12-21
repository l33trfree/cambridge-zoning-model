// "Query" tab of the citywide view: plain-English questions answered from the model's own numbers.
// Everything runs locally against city-engine.js with the inputs set in the sidebar; no AI service is called.
// Understands a place (neighborhood, zoning district, district family, zip code, address or the whole city),
// a scenario (Baseline, Scenario 1, Scenario 2) and a tenure (condos, rentals), and four kinds of question:
// why parcels are or are not viable, how much a place yields, a comparison of places, and a ranking.
import * as CE from "./city-engine.js";
import * as E from "./engine.js";
import { fmt, esc } from "./charts.js";

const NH_ALIASES = {
  "The Port": ["the port", "port"],
  "Area 2/MIT": ["area 2/mit", "area 2", "area two", "mit area"],
  "Neighborhood Nine": ["neighborhood nine", "neighborhood 9", "neighbourhood nine", "nbhd 9"],
  "Wellington-Harrington": ["wellington-harrington", "wellington harrington", "wellington", "harrington"],
  "Mid-Cambridge": ["mid-cambridge", "mid cambridge", "midcambridge"],
  "Cambridge Highlands": ["cambridge highlands", "highlands"],
  "Strawberry Hill": ["strawberry hill", "strawberry"],
};
const FAM_ALIASES = [
  [/mass(achusetts)?\.? ave(nue)?( corridor)?|\bmas\b districts?/, "mas"], [/cambridge st(reet)?( corridor)?|\bcam\b districts?/, "cam"],
  [/business district|business zon|commercial district/, "bus"], [/office district|office zon/, "off"], [/industr/, "ind"],
  [/special district/, "sd"], [/higher.density|denser residence/, "resHi"], [/residence c-1 family|former a-1/, "res1"],
];
const AREA_ALIASES = [[/fresh pond|alewife brook (pkwy|parkway)|parkway overlay/, "freshPond"], [/alewife/, "alewife"], [/memorial (dr|drive)\b/, "memorial"]];
const OV_ALIASES = [[/central (sq(uare)?|square overlay)\b/, CE.CENTRAL], [/harvard (sq(uare)?|square overlay)\b/, CE.HARVARD]];
const AREA_LABEL = { freshPond: "the Fresh Pond / Alewife Brook Parkway area", alewife: "the Alewife area", memorial: "the Memorial Drive area" };
const SUFFIX = { street: "st", avenue: "ave", road: "rd", place: "pl", terrace: "ter", court: "ct", square: "sq", drive: "dr", lane: "ln", parkway: "pkwy", circle: "cir", boulevard: "blvd" };
const SCEN_NAME = (st, k) => st.scen[k].short;

const median = (a) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const usd0 = (v) => (isNaN(v) ? "–" : (v < 0 ? "−$" : "$") + fmt.int(Math.abs(v)));
const pp = (v) => fmt.pct(v, 1);
const need = (v) => (v < 0.01 ? "under 1%" : fmt.pct(v)); // a needed change in price, rent or land cost

// ------------------------------------------------------------------ parsing
function findPlaces(text, raw, C) {
  // lower-case and original-case copies, padded and blanked together so indices stay aligned
  let t = " " + text + " ", r = " " + raw + " ";
  const out = [];
  const blank = (m) => { const f = (s) => s.slice(0, m.index) + " ".repeat(m[0].length) + s.slice(m.index + m[0].length); t = f(t); r = f(r); };
  const take = (re, mk, src = () => t) => { let m; while ((m = src().match(re))) { out.push({ ...mk(m), at: m.index }); blank(m); } };
  // address first: "12 Foo St", "85-95 Prescott Street"
  let am = t.match(/\b(\d+[a-z]?)(?:-(\d+[a-z]?))?\s+([a-z][a-z.' -]*?)\s+(street|st|avenue|ave|road|rd|place|pl|terrace|ter|court|ct|park|square|sq|drive|dr|lane|ln|parkway|pkwy|way|row|circle|cir|boulevard|blvd)\b\.?/);
  // "18 story buildings in central square" is a height, not an address
  if (am && /\b(stor(e?y|ies)|floors?|units?|buildings?|ft|feet|percent|parcels?|lots?|sites?|towers?|in|of|on)\b/.test(am[3])) am = null;
  if (am) {
    const i = findAddress(C, am);
    out.push(i >= 0 ? { kind: "addr", i, label: C.addr[i] || C.id[i], at: am.index } : { kind: "noaddr", label: am[0].trim(), at: am.index });
    blank(am);
  }
  // neighborhoods, longest alias first
  const nh = [];
  C.nhoods.forEach((n, j) => { for (const a of [n.toLowerCase(), ...(NH_ALIASES[n] || [])]) nh.push([a, j]); });
  nh.sort((a, b) => b[0].length - a[0].length);
  for (const [a, j] of nh) take(new RegExp(`(?<![a-z0-9])${reEsc(a)}(?![a-z0-9])`), () => ({ kind: "nh", j, label: C.nhoods[j] }));
  // zoning districts: codes with a hyphen or digit in any case; bare letter codes (BA, OS, MXD...) only in capitals
  const zs = C.zones.map((z, j) => [z, j]).sort((a, b) => b[0].length - a[0].length);
  for (const [z, j] of zs) {
    const loose = /[-0-9]/.test(z);
    take(new RegExp(`(?<![A-Za-z0-9-])${reEsc(loose ? z.toLowerCase() : z)}(?![A-Za-z0-9-])`), () => ({ kind: "zone", j, label: z }), loose ? () => t : () => r);
  }
  for (const [re, name] of OV_ALIASES) if (C.overlays.includes(name)) take(re, () => ({ kind: "ov", name, label: name }));
  for (const [re, a] of AREA_ALIASES) take(new RegExp(re.source), () => ({ kind: "area", a, label: AREA_LABEL[a] }));
  for (const [re, f] of FAM_ALIASES) take(new RegExp(re.source), () => ({ kind: "fam", f, label: CE.FAMILIES[f].replace(/ \(.*\)/, "") + " districts" }));
  take(/\b02(?:138|139|140|141|142)\b/, (m) => ({ kind: "zip", z: m[0], label: "zip " + m[0] }));
  return out.sort((a, b) => a.at - b.at);
}

let addrIdx = null;
function findAddress(C, m) {
  if (!addrIdx) {
    addrIdx = [];
    for (let i = 0; i < C.n; i++) {
      const a = (C.addr[i] || "").toLowerCase().match(/^([\d.]+[a-z]?)(?:-([\d.]+[a-z]?))?\s+(.+)$/);
      if (a) addrIdx.push([i, parseFloat(a[1]), a[2] ? parseFloat(a[2]) : parseFloat(a[1]), a[3].replace(/\./g, "").trim()]);
    }
  }
  const n = parseFloat(m[1]), suf = SUFFIX[m[4]] || m[4], street = `${m[3].replace(/\./g, "").trim()} ${suf}`;
  let best = -1, bd = Infinity;
  for (const [i, lo, hi, s] of addrIdx) {
    if (s !== street) continue;
    const d = n >= lo && n <= hi ? 0 : Math.min(Math.abs(n - lo), Math.abs(n - hi));
    if (d < bd || (d === bd && C.area[i] > C.area[best])) { bd = d; best = i; }
  }
  return bd <= 4 ? best : -1;
}

function parse(q, C, st) {
  const raw = q.trim(), t = raw.toLowerCase().replace(/[’‘]/g, "'");
  const places = findPlaces(t, raw.replace(/[’‘]/g, "'"), C);
  let scen = null;
  if (/scenario ?(1|one)\b|\bs1\b|first scenario|first package/.test(t)) scen = "s1";
  else if (/scenario ?(2|two)\b|\bs2\b|second scenario|second package/.test(t)) scen = "s2";
  else if (/baseline|today|current zoning|existing zoning|right now|as of now|zoning now/.test(t)) scen = "base";
  const wantsR = /\brent(al|als|ed|ing|s)?\b|apartment|multifamily rental|landlord/.test(t), wantsC = /condo|for.sale|ownership|homeowner|sell\b|sale price/.test(t);
  const tenure = wantsR && wantsC ? "both" : wantsR ? "rental" : wantsC ? "condo" : null;
  const why = /\bwhy\b|reason|what.?s (stopping|holding|keeping|preventing)|holds? (it|them|back)|stopping|prevent|not viable|isn.?t viable|aren.?t viable|unviable|don.?t pencil|doesn.?t pencil|not pencil|what would it take|what would make|explain|how come/.test(t);
  const rank = /\bwhich\b|\bwhere\b|\brank|\bmost\b|\bleast\b|\btop\b|\bbest\b|\bworst\b|highest|lowest|biggest|smallest/.test(t);
  const compare = /compare|comparison|versus|\bvs\.?\b|difference between/.test(t);
  let group = /zip/.test(t) ? "zip" : /district|zone|zoning/.test(t) && !/neighbo/.test(t) ? "zone" : "nh";
  let metric = "units";
  if (/afford|inclusionary|\biz\b/.test(t)) metric = "izUnits";
  else if (/parcel|lots?\b|sites?\b|viable/.test(t) && !/unit/.test(t)) metric = "viable";
  else if (tenure === "rental") metric = "rentalUnits";
  else if (tenure === "condo") metric = "condoUnits";
  const delta = /gain|add|increase|more units|change|lose|loss|fewer|drop|decrease/.test(t) && (scen === "s1" || scen === "s2" || /scenario/.test(t));
  const kind = places.some((p) => p.kind === "addr" || p.kind === "noaddr") ? "parcel"
    : why || (places.length === 1 && /^(is|are|can|could|does|do|will|would)\b/.test(t) && /viable|pencil|work|feasible/.test(t)) || (places.length === 1 && tenure === "both") ? "why"
    : compare || places.length >= 2 ? "compare"
    : rank && !places.length ? "rank"
    : places.length || /how many|how much|units|parcels|viable|summar|overview|citywide|whole city|cambridge/.test(t) ? "summary" : "help";
  return { raw, t, places, scen, tenure, kind, group, metric, delta };
}

// ------------------------------------------------------------------ masks and evaluation
function maskOf(p, C, st) {
  if (!p) return { label: "Cambridge (citywide)", test: () => true, citywide: true };
  if (p.kind === "nh") return { label: p.label, test: (i) => C.nh[i] === p.j };
  if (p.kind === "zone") return { label: `the ${p.label} district`, short: p.label, test: (i) => C.zone[i] === p.j };
  if (p.kind === "fam") return { label: p.label, test: (i) => st.rules[C.zones[C.zone[i]]]?.fam === p.f };
  if (p.kind === "zip") return { label: p.label, test: (i) => C.zip[i] === p.z };
  if (p.kind === "area") {
    const js = new Set(CE.CORRIDOR_AREAS[p.a].overlays.map((n) => C.overlays.indexOf(n)));
    return { label: p.label, short: p.label.replace(/^the | area$/g, ""), test: (i) => C.ov[i].some((j) => js.has(j)) };
  }
  if (p.kind === "ov") { const j = C.overlays.indexOf(p.name); return { label: `the ${p.name} overlay`, short: p.name, test: (i) => C.ov[i].includes(j) }; }
  if (p.kind === "addr") return { label: p.label, test: (i) => i === p.i, one: p.i };
  return null;
}

/** The option a parcel would build for tenure T ("rental", "condo", or "rule" for the header's tenure rule), across every height tried. */
function pick(P, T) {
  if (T === "rule") return P.c;
  let best = null;
  for (const tr of P.tries) {
    const o = tr.pf[T === "rental" ? "rental" : "condo"].A;
    if (!best || (o.viable && !best.viable) || (o.viable === best.viable && o.poc > best.poc)) best = o;
  }
  return best;
}
function required(opt, g, T) {
  if (T === "rental" || (T === "rule" && opt.tenure === "rental")) return g.rentTest === 1 ? null : E.reqPoc(opt.cost, g, g.rentHurdle);
  return E.reqPoc(opt.cost, g);
}

/** Smallest multiplier m in (lo, hi] on opts[key] that makes the parcel viable for tenure T; Infinity if none. */
function solve(C, ctx, sc, i, T, key, lo, hi, up = true) {
  const ok = (m) => { const P = CE.evalParcel(C, ctx, sc, i, { [key]: m, ...(key === "rentMul" && T === "rule" ? { priceMul: m } : {}) }); return !!(P && pick(P, T).viable); };
  if (!ok(up ? hi : lo)) return up ? Infinity : -Infinity;
  for (let k = 0; k < 9; k++) { const m = (lo + hi) / 2; if (ok(m) === up) hi = m; else lo = m; }
  return up ? hi : lo;
}

/** Diagnose every eligible parcel in a mask for one scenario and tenure. */
function diagnose(env, mask, k, T) {
  const { C, run, st } = env, ctx = run.ctx, sc = st.scen[k];
  const D = { elig: 0, excl: 0, exClass: 0, exNoHousing: 0, off: 0, viable: 0, units: 0, nofp: 0, build: 0, land: 0, sampled: 0, nonViable: [], viableRows: [], zips: new Map(), big: 0, ruleRental: 0, lotTooSmall: 0, rentMul: [], landMul: [], nofpArea: [] };
  const elig = [];
  for (let i = 0; i < C.n; i++) {
    if (!mask.test(i)) continue;
    if (run.off[i]) { D.off++; continue; }
    if (!run.ev[k].ok[i]) {
      D.excl++;
      const r = st.rules[C.zones[C.zone[i]]];
      if (!r || !r.res) D.exNoHousing++; else D.exClass++;
      continue;
    }
    elig.push(i);
  }
  D.elig = elig.length;
  const stride = Math.max(1, Math.ceil(elig.length / 1500)); // cap the solver work on big areas
  for (let n = 0; n < elig.length; n++) {
    const i = elig[n];
    const P = CE.evalParcel(C, ctx, sc, i);
    const o = pick(P, T), tr = P.tries[0];
    D.zips.set(C.zip[i], (D.zips.get(C.zip[i]) || 0) + 1);
    if (P.c.tenure === "rental" && P.c.viable) D.ruleRental++;
    const rUnits = Math.max(...P.tries.map((x) => Math.max(x.pf.rlo.units || 0, x.pf.rental.A.units || 0)));
    if (rUnits > (P.g.rentalOver ?? 20)) D.big++;
    const row = { i, o, P, land: P.lot.land, gsf: o.gsf, rev: o.rev, cost: o.cost, poc: o.poc, req: required(o, P.g, T) };
    if (o.viable) { D.viable++; D.units += o.units; D.viableRows.push(row); continue; }
    if (!(o.gsf > 0) || !(tr.pf.fp > 0)) {
      D.nofp++; D.nofpArea.push(C.area[i]);
      continue;
    }
    D.nonViable.push(row);
    if (n % stride) continue;
    D.sampled++;
    const lm = solve(C, ctx, sc, i, T, "landMul", 0, 1, false); // largest land multiplier that still works
    if (lm === -Infinity) D.build++; else { D.land++; D.landMul.push(lm); }
    D.rentMul.push(solve(C, ctx, sc, i, T, T === "condo" ? "priceMul" : "rentMul", 1, 3));
  }
  // scale the sampled categories to every non-viable parcel with a footprint
  const scale = D.sampled ? D.nonViable.length / D.sampled : 0;
  D.buildN = Math.round(D.build * scale); D.landN = D.nonViable.length - D.buildN;
  D.plus10 = Math.round(D.rentMul.filter((m) => m <= 1.1).length * scale);
  D.plus25 = Math.round(D.rentMul.filter((m) => m <= 1.25).length * scale);
  D.medRent = median(D.rentMul.filter(isFinite));
  D.never = Math.round(D.rentMul.filter((m) => !isFinite(m)).length * scale);
  D.medLand = median(D.landMul);
  D.stride = stride;
  return D;
}

// ------------------------------------------------------------------ market inputs
function market(env, zip) {
  const g = env.run.ctx.p.globals, z = env.run.ctx.p.zips[zip] || env.run.ctx.p.zips["02139"];
  const rentPsf = (z.rent * 12) / g.rentUnitNsf;
  const ec = E.rentPsfEcon(g, rentPsf), noiPsf = ec.noi;
  return { rent: z.rent, rentPsf, noiPsf, rentVal: ec.value * (1 - g.rentSaleCost), condoVal: z.above * (1 - g.saleCost), above: z.above, g };
}
const topZip = (D) => [...D.zips.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

// ------------------------------------------------------------------ answers
const TLAB = { rental: "rentals", condo: "condos", rule: "the header's tenure rule" };
const tenWord = (T, st) => (T === "rule" ? { size: "condo (rental over 20 units)", condo: "condo", rental: "rental", best: "condo or rental" }[st.g.tenure] : T === "rental" ? "rental" : "condo");

function answerWhy(env, Q) {
  const { st } = env;
  const k = Q.scen || st.mapK;
  const place = Q.places.find((p) => p.kind !== "noaddr");
  const M = maskOf(place, env.C, st);
  const Ts = Q.tenure === "both" ? ["rental", "condo"] : [Q.tenure || "rule"];
  const parts = Ts.map((T) => whyBlock(env, M, k, T, Q));
  const other = Ts.length === 1 && Ts[0] !== "rule" ? (Ts[0] === "rental" ? "condos" : "rentals") : null;
  const what = Ts[0] === "rule" ? "redevelopment" : TLAB[Ts[0]];
  const follow = [
    other && `Why don't ${other} pencil in ${placeText(M)}${scenText(Q, st)}?`,
    `Why ${what === "redevelopment" ? "doesn't redevelopment" : `don't ${what}`} pencil in ${placeText(M)} under ${k !== "base" ? "the baseline" : "Scenario 1"}?`,
    !M.citywide && `How many units does ${placeText(M)} yield?`,
  ].filter(Boolean);
  const tl = Ts[0] === "rule" ? "redevelopment pencils and where it doesn't" : `${Ts.map((T) => TLAB[T]).join(" and ")} pencil and where they don't`;
  return { title: `${M.citywide ? "Cambridge" : esc(cap(M.label))}: where ${tl} · ${esc(SCEN_NAME(st, k))}`, html: parts.join(""), follow };
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const placeText = (M) => (M.citywide ? "Cambridge" : M.short || M.label);
const scenText = (Q, st) => (Q.scen ? ` under ${st.scen[Q.scen].short}` : "");

function whyBlock(env, M, k, T, Q) {
  const { st, C } = env;
  const D = diagnose(env, M, k, T);
  const g = env.run.ctx.p.globals, zip = topZip(D), mk = zip ? market(env, zip) : null;
  const total = D.elig + D.excl + D.off;
  if (!total) return `<p>No parcels found in ${esc(M.label)}.</p>`;
  const tw = tenWord(T, st);
  const lines = [];
  if (M.one != null) return oneParcel(env, M, k, T, D, mk, zip);
  let head = `In <b>${esc(M.label)}</b>, under <b>${esc(SCEN_NAME(st, k))}</b>, <b>${fmt.int(D.viable)}</b> of ${fmt.int(D.elig)} eligible parcels (${fmt.pct(D.elig ? D.viable / D.elig : 0)}) are viable as ${tw} redevelopment${D.viable ? `, for ${fmt.int(D.units)} units` : ""}.`;
  if (D.excl) head += ` Another ${fmt.int(D.excl)} parcels aren't counted: ${[D.exClass && `${fmt.int(D.exClass)} are in excluded property classes (condominiums, tax-exempt, institutional, public, affordable)`, D.exNoHousing && `${fmt.int(D.exNoHousing)} are in districts with no housing`].filter(Boolean).join("; ")}.`;
  const nv = D.nofp + D.nonViable.length;
  if (nv) {
    const share = (n) => (n && n / nv < 0.005 ? "<1%" : fmt.pct(n / nv));
    const reasons = [];
    if (D.buildN) reasons.push([D.buildN, `<b>${share(D.buildN)} (${fmt.int(D.buildN)}) wouldn't pencil even if the land were free.</b> The new building alone is worth less than it costs to build with the required profit, so ${T === "condo" ? "sale prices" : T === "rental" ? "rents" : "prices and rents"} are too low for construction cost at this size and height.`]);
    if (D.landN) reasons.push([D.landN, `<b>${share(D.landN)} (${fmt.int(D.landN)}) would pencil on cheaper land.</b> The building pays for itself, but not for the assessed value of the lot and the building already on it${isFinite(D.medLand) ? `. The typical parcel works only if land cost ${need(1 - D.medLand)} less` : ""}.`]);
    if (D.nofp) reasons.push([D.nofp, `<b>${share(D.nofp)} (${fmt.int(D.nofp)}) have no buildable footprint</b> once the setbacks and the 15 ft minimum dimension are applied: small or narrow lots, typically ${fmt.int(median(D.nofpArea))} sf.`]);
    reasons.sort((a, b) => b[0] - a[0]);
    lines.push(`<p>Of the ${fmt.int(nv)} that aren't viable:</p><ul>${reasons.map((r) => `<li>${r[1]}</li>`).join("")}</ul>`);
  }
  // typical economics of non-viable parcels with a footprint
  const rows = D.nonViable;
  if (rows.length) {
    const m = (f) => median(rows.map(f));
    const vr = D.viableRows.length ? (f) => median(D.viableRows.map(f)) : null;
    const tr = (l, f, fm) => `<tr><td>${l}</td><td>${fm(m(f))}</td>${vr ? `<td>${fm(vr(f))}</td>` : ""}</tr>`;
    const psf = (v) => (isNaN(v) ? "–" : "$" + fmt.int(v));
    lines.push(`<div class="scroll"><table class="data mini"><thead><tr><th>Typical parcel (median)</th><th>Not viable</th>${vr ? "<th>Viable</th>" : ""}</tr></thead><tbody>
      ${tr(`${T === "condo" ? "Sale revenue" : T === "rental" ? "Stabilized value" : "Revenue or value"} per gross sf`, (r) => r.rev / r.gsf, psf)}
      ${tr("Total cost per gross sf", (r) => r.cost / r.gsf, psf)}
      ${tr("of which land (assessed value) per gross sf", (r) => r.land / r.gsf, psf)}
      ${tr("Profit on cost", (r) => r.poc, pp)}
      ${T === "rental" && g.rentTest === 1 ? "" : tr("Profit on cost needed", (r) => r.req, pp)}
      ${tr("Lot size (sf)", (r) => C.area[r.i], fmt.int)}
      ${tr("Units in the option tested", (r) => r.o.units, fmt.int)}
    </tbody></table></div>`);
  }
  // what would change it
  if (D.sampled) {
    const lever = T === "condo" ? "sale prices" : T === "rental" ? "rents" : "prices and rents";
    lines.push(`<p><b>What would change it:</b> ${lever} 10% higher would make about <b>${fmt.int(D.plus10)}</b> more parcels viable, 25% higher about <b>${fmt.int(D.plus25)}</b>.${isFinite(D.medRent) ? ` Among those that would work below triple, the typical parcel needs ${lever} up ${need(D.medRent - 1)}.` : ""}${D.never ? ` About ${fmt.int(D.never)} wouldn't pencil even at triple today's ${lever}.` : ""}</p>`);
  }
  // rentals vs condos context
  if (mk && T !== "condo") {
    const rv = mk.rentVal, cv = mk.condoVal;
    lines.push(`<p><b>Rents against condo prices${zip ? ` (zip ${zip}, where most of these parcels are)` : ""}:</b> $${fmt.int(mk.rent)}/month for an ${fmt.int(g.rentUnitNsf)} sf unit is $${fmt.int(mk.rentPsf)} per net sf a year. After ${fmt.pct(g.vacancy)} vacancy, ${E.opexWords(g)}, that leaves $${fmt.int(mk.noiPsf)}. At a ${fmt.pct(g.capRate, 2)} cap rate, a finished rental building is worth about <b>$${fmt.int(rv)}/nsf</b>, against <b>$${fmt.int(cv)}/nsf</b> net for condos ($${fmt.int(mk.above)} less ${fmt.pct(g.saleCost)} sales cost). ${rv < cv ? `Rentals are worth ${fmt.pct(1 - rv / cv)} less per sf than condos, so they clear the same costs on fewer parcels.` : "Rentals are worth as much or more per sf than condos here."} Rental units are also smaller (${fmt.int(g.rentUnitNsf)} sf against ${fmt.int(g.unitNsf)} sf), so the same building yields more, smaller units.</p>`);
  }
  if (T === "rental" && st.g.tenure === "size") lines.push(`<p class="small muted">The header's tenure rule builds rentals only where a building has more than ${fmt.int(g.rentalOver ?? 20)} units; ${fmt.int(D.big)} of the eligible parcels here have room for that, and ${fmt.int(D.ruleRental)} end up as viable rentals under the rule. This answer tests every parcel as a rental.</p>`);
  if (T === "condo" && st.g.tenure === "size") lines.push(`<p class="small muted">The header's tenure rule makes buildings over ${fmt.int(g.rentalOver ?? 20)} units rentals; this answer tests every parcel as condos, including additions to existing buildings where no teardown pencils.</p>`);
  lines.push(`<details><summary>How this was worked out</summary><p class="small">Each eligible parcel is run through the citywide pro forma under ${esc(SCEN_NAME(st, k))} with the sidebar inputs, at every height the scenario allows, and the best ${tw} option is kept. A non-viable parcel "pencils on cheaper land" if it passes with its land cost cut, and "wouldn't pencil on free land" if it fails even at zero. ${T === "condo" ? "Price" : "Rent"} thresholds are found by raising ${T === "condo" ? "sale prices" : "rents"} until each parcel passes (up to triple).${D.stride > 1 ? ` For speed, those two tests ran on every ${D.stride}th non-viable parcel and are scaled up.` : ""} Biggest sites switched off in the Scenarios tab are left out.</p></details>`);
  // one-line short answer
  const gist = [];
  const nvs = D.nofp + D.nonViable.length;
  if (D.elig && nvs) {
    const top = [[D.landN, "land"], [D.buildN, "build"], [D.nofp, "nofp"]].sort((a, b) => b[0] - a[0])[0];
    const lever = T === "condo" ? "sale prices" : T === "rental" ? "rents" : "prices and rents";
    if (mk && T === "rental" && mk.rentVal < mk.condoVal) gist.push(`a rental building here is worth about $${fmt.int(mk.rentVal)} per net sf once its rents are capitalized, against $${fmt.int(mk.condoVal)} for condos`);
    if (top[1] === "land") gist.push(`${fmt.pct(top[0] / nvs)} of the parcels that fail can't pay for the land and the building already on it${isFinite(D.medLand) ? ` (the typical one needs land ${need(1 - D.medLand)} cheaper)` : ""}`);
    else if (top[1] === "build") gist.push(`${fmt.pct(top[0] / nvs)} of the parcels that fail wouldn't pencil even on free land: ${lever} don't cover construction`);
    else gist.push(`${fmt.pct(top[0] / nvs)} of the parcels that fail are too small or narrow to build on once setbacks apply`);
    if (D.sampled && D.plus25) gist.push(`${lever} 25% higher would add about ${fmt.int(D.plus25)} viable parcels`);
  }
  const short = gist.length ? `<p class="gist"><b>Short answer:</b> ${cap(gist.join("; "))}.</p>` : "";
  return `${short}<p>${head}</p>${lines.join("")}`;
}

/** The why-answer for a single parcel. */
function oneParcel(env, M, k, T, D, mk, zip) {
  const { st, C } = env, i = M.one, tw = tenWord(T, st);
  const P = CE.evalParcel(C, env.run.ctx, st.scen[k], i), o = pick(P, T);
  const lever = T === "condo" ? "sale prices" : T === "rental" ? "rents" : "prices and rents";
  const sn = `Under <b>${esc(SCEN_NAME(st, k))}</b> it is`;
  const out = [];
  if (o.viable) out.push(`${sn} <b>viable</b> as ${tw}: ${fmt.int(o.units)} units, ${o.stories} stories, ${pp(o.poc)} profit on cost.`);
  else if (!(o.gsf > 0)) out.push(`${sn} <b>not viable</b> as ${tw}: once the setbacks and the 15 ft minimum dimension are applied, this ${fmt.int(C.area[i])} sf lot has no buildable footprint.`);
  else {
    const req = required(o, P.g, T);
    out.push(`${sn} <b>not viable</b> as ${tw}. Its best option (${fmt.int(o.units)} units, ${o.stories} stories) is worth $${fmt.int(o.rev / o.gsf)} per gross sf and costs $${fmt.int(o.cost / o.gsf)}, of which land is $${fmt.int(P.lot.land / o.gsf)}: ${pp(o.poc)} profit on cost${req != null ? ` against ${pp(req)} needed` : ""}.`);
    const lm = D.landMul[0], rm = D.rentMul[0];
    const fixes = [];
    if (D.build) fixes.push("it wouldn't pencil even if the land were free");
    else if (lm != null) fixes.push(`it would pencil if the land and existing building cost ${need(1 - lm)} less than assessed`);
    if (rm != null) fixes.push(isFinite(rm) ? `${fixes.length ? "or " : "it would pencil "}with ${lever} ${need(rm - 1)} higher` : `${fixes.length ? "and " : ""}not even at triple today's ${lever}`);
    if (fixes.length) out.push(cap(fixes.join(", ")) + ".");
  }
  if (T === "rule" && st.g.tenure === "size" && !o.viable) {
    const c = pick(P, "condo");
    if (c.viable && c.units > (P.g.rentalOver ?? 20)) out.push(`As condos it would pencil (${pp(c.poc)} on cost), but the header's tenure rule makes buildings over ${fmt.int(P.g.rentalOver ?? 20)} units rentals, and as a rental it doesn't.`);
  }
  if (mk && T !== "condo") out.push(`In zip ${zip}, a rental building is worth about $${fmt.int(mk.rentVal)} per net sf once its rents are capitalized, against $${fmt.int(mk.condoVal)} for condos.`);
  return `<p>${out.join(" ")}</p>`;
}

function placeTotals(env, M) {
  const { C, run } = env, o = {};
  for (const k of CE.SCEN_KEYS) o[k] = CE.totals(C, run.ev[k], M.test);
  return o;
}
function totalsTable(env, Ms) {
  const { st } = env, SK = CE.SCEN_KEYS;
  const T = Ms.map((M) => placeTotals(env, M));
  const rows = [["Eligible parcels", "parcels"], ["Viable parcels", "viable"], ["Units on viable parcels", "units"], ["of which condo units", "condoUnits"], ["of which rental units", "rentalUnits"], ["Affordable (inclusionary) units", "izUnits"], ["Net new units", "netUnits"]];
  const head = Ms.length === 1 ? SK.map((k) => `<th>${esc(st.scen[k].short)}</th>`).join("") : Ms.map((M) => SK.map((k) => `<th>${esc(placeText(M))}<br><small>${esc(st.scen[k].short)}</small></th>`).join("")).join("");
  return `<div class="scroll"><table class="data mini"><thead><tr><th></th>${head}</tr></thead><tbody>${rows.map(([l, m]) => `<tr><td>${l}</td>${T.map((t) => SK.map((k) => `<td>${fmt.int(t[k][m])}${k !== "base" && m !== "parcels" ? ` <small>${fmt.signed(t[k][m] - t.base[m])}</small>` : ""}</td>`).join("")).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function answerSummary(env, Q) {
  const { st } = env;
  const M = maskOf(Q.places[0], env.C, st);
  const t = placeTotals(env, M), k = Q.scen || st.mapK;
  const s = t[k], b = t.base;
  const ten = Q.tenure === "rental" ? `${fmt.int(s.rentalUnits)} rental units on ${fmt.int(s.rental)} parcels` : Q.tenure === "condo" ? `${fmt.int(s.condoUnits)} condo units on ${fmt.int(s.condoParcels)} parcels` : `${fmt.int(s.units)} units on ${fmt.int(s.viable)} viable parcels (${fmt.int(s.condoUnits)} condo, ${fmt.int(s.rentalUnits)} rental)`;
  const html = `<p><b>${esc(cap(M.label))}</b> under <b>${esc(SCEN_NAME(st, k))}</b>: ${ten}, of ${fmt.int(s.parcels)} eligible parcels.${k !== "base" ? ` That is ${fmt.signed(s.units - b.units)} units against the baseline.` : ""}</p>${totalsTable(env, [M])}`;
  return { title: `${esc(cap(placeText(M)))}: what the model yields`, html, follow: [`Why is ${placeText(M)} not viable for rentals?`, `Why is ${placeText(M)} not viable for condos?`, M.citywide ? "Which neighborhoods gain the most units under Scenario 1?" : `Compare ${placeText(M)} and North Cambridge`].filter((x, j, a) => a.indexOf(x) === j) };
}

function answerCompare(env, Q) {
  const Ms = Q.places.filter((p) => p.kind !== "noaddr").map((p) => maskOf(p, env.C, env.st));
  if (Ms.length < 2) Ms.push(maskOf(null, env.C, env.st));
  return { title: `Compare ${Ms.map((M) => esc(placeText(M))).join(" and ")}`, html: totalsTable(env, Ms.slice(0, 3)), follow: Ms.slice(0, 2).map((M) => `Why is ${placeText(M)} not viable for rentals?`) };
}

function answerRank(env, Q) {
  const { C, run, st } = env;
  const k = Q.scen || (Q.delta ? "s1" : st.mapK);
  const keyOf = Q.group === "zip" ? (i) => C.zip[i] : Q.group === "zone" ? (i) => C.zones[C.zone[i]] : (i) => C.nhoods[C.nh[i]];
  const groups = new Map();
  for (let i = 0; i < C.n; i++) { const g = keyOf(i); if (g != null) groups.set(g, 1); }
  const rows = [...groups.keys()].map((g) => {
    const test = (i) => keyOf(i) === g;
    return { g, t: CE.totals(C, run.ev[k], test), b: CE.totals(C, run.ev.base, test) };
  }).filter((r) => r.t.parcels > 0);
  const val = (r) => (Q.delta ? r.t[Q.metric] - r.b[Q.metric] : r.t[Q.metric]);
  const low = /\bleast\b|\bworst\b|lowest|smallest|fewest|lose|loss|drop|decrease/.test(Q.t);
  rows.sort((a, b) => (low ? val(a) - val(b) : val(b) - val(a)));
  const ML = { units: "units", izUnits: "affordable units", viable: "viable parcels", rentalUnits: "rental units", condoUnits: "condo units" }[Q.metric];
  const GL = { nh: "Neighborhood", zone: "District", zip: "Zip" }[Q.group];
  const top = rows[0];
  const html = `<p>${top ? `<b>${esc(top.g)}</b> has the ${low ? "fewest" : "most"} ${Q.delta ? `${ML} gained` : ML} under ${esc(SCEN_NAME(st, k))}${Q.delta ? " against the baseline" : ""}: ${Q.delta ? fmt.signed(val(top)) : fmt.int(val(top))}.` : "Nothing to rank."}</p>
    <div class="scroll"><table class="data mini"><thead><tr><th>${GL}</th><th>Eligible parcels</th><th>Viable (${esc(SCEN_NAME(st, k))})</th><th>Units</th><th>Rental units</th><th>Affordable units</th>${k !== "base" ? "<th>Units vs baseline</th>" : ""}</tr></thead><tbody>
    ${rows.slice(0, Q.group === "zone" ? 15 : 13).map((r) => `<tr><td>${esc(r.g)}</td><td>${fmt.int(r.t.parcels)}</td><td>${fmt.int(r.t.viable)}</td><td>${fmt.int(r.t.units)}</td><td>${fmt.int(r.t.rentalUnits)}</td><td>${fmt.int(r.t.izUnits)}</td>${k !== "base" ? `<td>${fmt.signed(r.t.units - r.b.units)}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
  return { title: `${GL}s ranked by ${Q.delta ? `${ML} gained` : ML} · ${esc(SCEN_NAME(st, k))}`, html, follow: top ? [`Why is ${top.g} not viable for rentals?`, `How many units does ${top.g} yield?`] : [] };
}

function answerParcel(env, Q) {
  const { C, run, st } = env;
  const p = Q.places.find((x) => x.kind === "addr");
  if (!p) return { title: "Address not found", html: `<p>No parcel in the assessor data matches “${esc(Q.places[0].label)}”. Try the address as the assessor writes it (e.g. “85-95 Prescott St”), or search in the Parcels tab.</p>`, follow: [] };
  const i = p.i, ctx = run.ctx;
  const z = C.zones[C.zone[i]], R = st.rules[z] || {};
  const cells = CE.SCEN_KEYS.map((k) => {
    const P = CE.evalParcel(C, ctx, st.scen[k], i);
    if (!P) return `<tr><td>${esc(st.scen[k].short)}</td><td colspan="4">Not counted (${!R.res ? "district allows no housing" : "excluded property class"})</td></tr>`;
    const c = pick(P, "condo"), r = pick(P, "rental");
    const f = (o, T) => `${o.viable ? "<b>viable</b>" : "not viable"} · ${fmt.int(o.units)} units, ${o.stories} st · ${pp(o.poc)} on cost (needs ${T === "rental" && P.g.rentTest === 1 ? "yield test" : pp(required(o, P.g, T))})`;
    return `<tr><td>${esc(st.scen[k].short)}</td><td>${f(c, "condo")}</td><td>${f(r, "rental")}</td><td>${P.c.viable ? `${P.c.tenure}, ${fmt.int(P.c.units)} units` : "–"}</td></tr>`;
  });
  const M = maskOf(p, C, st), k = Q.scen || st.mapK;
  const T = Q.tenure && Q.tenure !== "both" ? Q.tenure : "rule";
  const html = `<p><b>${esc(p.label)}</b> (${esc(C.id[i])}): ${esc(z)}, ${esc(C.nhoods[C.nh[i]] || "")}, ${fmt.int(C.area[i])} sf lot, ${esc(C.classes[C.cls[i]])}, assessed ${usd0(C.av[i])}, ${fmt.int(C.units0[i])} existing units.</p>
    <div class="scroll"><table class="data mini"><thead><tr><th>Scenario</th><th>As condos</th><th>As rental</th><th>Built under the tenure rule</th></tr></thead><tbody>${cells.join("")}</tbody></table></div>
    ${run.ev[k].ok[i] ? whyBlock(env, M, k, T, Q) : ""}`;
  return { title: esc(p.label), html, follow: [`Why is ${C.nhoods[C.nh[i]]} not viable for rentals?`] };
}

export const PRESETS = [
  "Why is North Cambridge not viable for rentals?",
  "Why don't condos pencil in Cambridgeport under the baseline?",
  "Which neighborhoods gain the most units under Scenario 1?",
  "Compare North Cambridge and Mid-Cambridge",
  "How many rental units does the Mass Ave corridor yield?",
  "Which districts have the most affordable units under Scenario 2?",
  "Why is C-1 not viable for rentals under Scenario 2?",
];

function help(env) {
  return { title: "Try asking about a place", html: `<p>The Query tab answers from the model's own numbers, with the inputs in the sidebar. Name a place and, if you like, a scenario and condos or rentals:</p>
    <ul><li><b>Places:</b> a neighborhood (${env.C.nhoods.map(esc).join(", ")}), a zoning district (C-1, BA-2, MAS-12…), a corridor or area (Mass Ave, Cambridge St, Fresh Pond, Alewife, Memorial Drive, Central Square, Harvard Square), a zip code, an address, or the whole city.</li>
    <li><b>Questions:</b> why parcels are or aren't viable; how many units a place yields; compare two places; which neighborhoods, districts or zips have the most units, rental units or affordable units, or gain the most under a scenario.</li>
    <li><b>Scenarios:</b> “baseline” or “today”, “Scenario 1”, “Scenario 2”. Without one, answers use the scenario picked in the header.</li></ul>`, follow: PRESETS.slice(0, 3) };
}

/** Answer one question. env = { C, run, st }. Returns { title, html, follow, parsed }. */
export function ask(q, env) {
  const Q = parse(q, env.C, env.st);
  const a = { parcel: answerParcel, why: answerWhy, compare: answerCompare, rank: answerRank, summary: answerSummary, help }[Q.kind](env, Q);
  const k = Q.scen || env.st.mapK;
  a.understood = [
    Q.places.length ? Q.places.map((p) => p.label).join(", ") : "all of Cambridge",
    Q.kind === "rank" || Q.kind === "summary" || Q.kind === "compare" || Q.kind === "help" ? null : SCEN_NAME(env.st, k) + (Q.scen ? "" : " (header)"),
    Q.tenure ? { both: "condos and rentals", rental: "rentals", condo: "condos" }[Q.tenure] : null,
  ].filter(Boolean).join(" · ");
  a.parsed = Q;
  return a;
}
