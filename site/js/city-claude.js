// Claude answers for the Query tab. Claude runs on the server (/api/ask); the tools it calls run here, against the
// citywide model with the sidebar inputs, so every number in an answer comes from the model itself.
import * as CE from "./city-engine.js";
import * as E from "./engine.js";
import { ask } from "./city-ask.js";
import { esc } from "./charts.js";

const MAX_TURNS = 12;
const SK = CE.SCEN_KEYS;
const SNAME = { base: "Baseline", s1: "Scenario 1", s2: "Scenario 2" };
const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ tools
const scenOf = (env, k) => (SK.includes(k) ? k : env.st.mapK);
const lc = (s) => String(s || "").trim().toLowerCase();

function placeTest(env, a) {
  const { C } = env, tests = [], used = [];
  if (a.neighborhood) {
    const j = C.nhoods.findIndex((n) => lc(n) === lc(a.neighborhood)), k = j >= 0 ? j : C.nhoods.findIndex((n) => lc(n).includes(lc(a.neighborhood)));
    if (k < 0) return { error: `No neighborhood called "${a.neighborhood}". Neighborhoods: ${C.nhoods.join(", ")}.` };
    tests.push((i) => C.nh[i] === k); used.push(C.nhoods[k]);
  }
  if (a.district) {
    const j = C.zones.findIndex((z) => lc(z) === lc(a.district));
    if (j < 0) return { error: `No zoning district "${a.district}". Districts: ${C.zones.join(", ")}.` };
    tests.push((i) => C.zone[i] === j); used.push(C.zones[j]);
  }
  if (a.overlay) {
    const js = new Set(C.overlays.map((o, j) => (lc(o).includes(lc(a.overlay)) ? j : -1)).filter((j) => j >= 0));
    const ps = new Set(C.puds.map((o, j) => (o && lc(o).split("/").some((x) => x.includes(lc(a.overlay))) ? j : -1)).filter((j) => j >= 0));
    if (!js.size && !ps.size) return { error: `No overlay or PUD matching "${a.overlay}". Overlays: ${C.overlays.join(", ")}.` };
    tests.push((i) => C.ov[i].some((j) => js.has(j)) || ps.has(C.pud[i]));
    used.push(`overlay ~ "${a.overlay}"`);
  }
  if (a.zip) { tests.push((i) => C.zip[i] === a.zip); used.push(a.zip); }
  return { test: (i) => tests.every((t) => t(i)), label: used.join(" · ") || "all of Cambridge" };
}

/** What the model builds on parcel i under scenario k, and the tallest height its rules allow (no pro forma rerun). */
function parcelRow(env, k, i) {
  const { C, run, st } = env, ev = run.ev[k];
  const su = CE.parcelSetup(C, i, run.ctx, st.scen[k]);
  const allowed = su ? Math.max(su.hi, su.pud?.hi || 0) : null;
  const special = su?.pud && su.pud.hi > su.hi ? (su.pud.upz ? "Central Square upzoning" : "PUD special permit") : null;
  return {
    id: C.id[i], address: C.addr[i] || null, district: C.zones[C.zone[i]], neighborhood: C.nhoods[C.nh[i]] || null, zip: C.zip[i],
    overlays: [...C.ov[i].map((j) => C.overlays[j]), ...(C.pud[i] ? [C.puds[C.pud[i]]] : [])],
    lot_sf: Math.round(C.area[i]), assessed_value: Math.round(C.av[i]), existing_units: C.units0[i], property_class: C.classes[C.cls[i]],
    counted: !!ev.ok[i], switched_off: !!run.off?.[i],
    allowed_stories: allowed, allowed_by: su ? special || "district rules" : null,
    height_capped_by_overlay: su ? !!su.capped : null,
    viable: !!ev.viable[i],
    built: ev.viable[i] ? { stories: ev.stories[i], units: ev.units[i], tenure: ev.rental[i] ? "rental" : "condo", affordable_units: r1(ev.izUnits[i]), via: special && ev.stories[i] > su.hi ? special : "district rules" } : null,
    profit_on_cost: ev.ok[i] ? r3(ev.poc[i]) : null,
  };
}

function findParcels(env, a) {
  const { C, run } = env, k = scenOf(env, a.scenario), ev = run.ev[k];
  const pt = placeTest(env, a);
  if (pt.error) return pt;
  const rows = [];
  let counted = 0, viable = 0, units = 0, iz = 0;
  for (let i = 0; i < C.n; i++) {
    if (!pt.test(i)) continue;
    if (a.min_lot_sf && C.area[i] < a.min_lot_sf) continue;
    if (a.viable === true && !ev.viable[i]) continue;
    if (a.viable === false && ev.viable[i]) continue;
    if (a.tenure && (!ev.viable[i] || (a.tenure === "rental") !== !!ev.rental[i])) continue;
    if (a.min_built_stories && !(ev.viable[i] && ev.stories[i] >= a.min_built_stories)) continue;
    const row = parcelRow(env, k, i);
    if (a.min_allowed_stories && !(row.allowed_stories >= a.min_allowed_stories)) continue;
    if (ev.ok[i]) counted++;
    if (ev.viable[i]) { viable++; units += ev.units[i]; iz += ev.izUnits[i]; }
    rows.push(row);
  }
  const key = { units: (r) => r.built?.units || 0, profit_on_cost: (r) => r.profit_on_cost ?? -9, lot_size: (r) => r.lot_sf, allowed_stories: (r) => r.allowed_stories || 0, assessed_value: (r) => r.assessed_value }[a.sort || "units"];
  rows.sort((x, y) => key(y) - key(x) || (y.profit_on_cost ?? -9) - (x.profit_on_cost ?? -9));
  const limit = Math.max(1, Math.min(50, a.limit || 20));
  return {
    scenario: SNAME[k], filter: pt.label,
    totals: { parcels_matched: rows.length, counted_for_redevelopment: counted, viable, units_on_viable: units, affordable_units: Math.round(iz) },
    note: "Parcels not counted are excluded property classes (condominiums, tax-exempt, institutional, public, affordable) or in districts with no housing. profit_on_cost is for the option the tenure rule picks, at its best height.",
    parcels: rows.slice(0, limit).map((r) => ({ ...r, at_allowed_height: atAllowed(env, k, C.id.indexOf(r.id), r.allowed_stories) })), listed: Math.min(limit, rows.length),
  };
}

/** For a listed parcel: does the option built to the full allowed height pencil (tenure rule), and at what profit on cost? */
function atAllowed(env, k, i, h) {
  if (h == null) return null;
  const { C, run, st } = env;
  const P = CE.evalParcel(C, run.ctx, st.scen[k], i);
  const t = P && P.tries.find((x) => x.h === h);
  if (!t) return null;
  const o = t.pf.cases.A, full = o.stories === h;
  return { stories: h, pencils: full && !!o.viable, profit_on_cost: full ? r3(o.poc) : r3(t.pf.size?.A?.poc6 ?? NaN), units: full ? o.units : (t.pf.hi?.units ?? null), note: full ? undefined : `at this height the better option is ${o.stories} stories (${o.viable ? "viable" : "not viable"})` };
}

function findParcel(env, a) {
  const { C } = env;
  if (a.parcel_id) { const i = C.id.indexOf(a.parcel_id); if (i >= 0) return i; }
  if (a.address) {
    const q = lc(a.address).replace(/\./g, "").replace(/\bstreet\b/, "st").replace(/\bavenue\b/, "ave").replace(/\broad\b/, "rd").replace(/\bsquare\b/, "sq");
    let i = C.addr.findIndex((s) => lc(s) === q);
    if (i < 0) i = C.addr.findIndex((s) => s && lc(s).startsWith(q));
    if (i < 0) {
      const m = q.match(/^(\d+)\w*\s+(.+)$/);
      if (m) i = C.addr.findIndex((s) => { const n = lc(s).match(/^([\d]+)\w*(?:-(\d+)\w*)?\s+(.+)$/); return n && n[3] === m[2] && +m[1] >= +n[1] && +m[1] <= +(n[2] || n[1]); });
    }
    return i;
  }
  return -1;
}

const opt = (o, req) => (o ? { stories: o.stories, units: o.units, tenure: o.tenure, viable: !!o.viable, profit_on_cost: r3(o.poc), profit_on_cost_needed: req == null ? null : r3(req), total_cost: Math.round(o.cost), value_or_revenue: Math.round(o.rev), gross_sf: Math.round(o.gsf), affordable_share: o.izShare || 0, addition_to_existing: !!o.add } : null);

function parcelDetail(env, a) {
  const { C, run, st } = env, k = scenOf(env, a.scenario);
  const i = findParcel(env, a);
  if (i < 0) return { error: `No parcel matches ${a.address ? `"${a.address}"` : `id "${a.parcel_id}"`}. Use find_parcels to look it up.` };
  const base = parcelRow(env, k, i);
  const P = CE.evalParcel(C, run.ctx, st.scen[k], i);
  if (!P) return { ...base, scenario: SNAME[k], note: "Not counted: excluded property class or a district with no housing." };
  const g = P.g;
  const req = (o) => (o.tenure === "rental" ? (g.rentTest === 1 ? null : E.reqPoc(o.cost, g, g.rentHurdle)) : E.reqPoc(o.cost, g));
  const seen = new Set();
  const heights = P.tries.filter((t) => !seen.has(t.h) && seen.add(t.h)).map((t) => ({
    max_stories_tried: t.h,
    best_condo: opt(t.pf.condo.A, req(t.pf.condo.A)), best_rental: opt(t.pf.rental.A, req(t.pf.rental.A)), tenure_rule_pick: opt(t.pf.cases.A, req(t.pf.cases.A)),
    months_total: t.pf.cases.A?.months?.total ?? null,
  }));
  return {
    ...base, scenario: SNAME[k],
    land_cost: Math.round(P.lot.land), base_stories: P.su.lo, district_max_stories: P.su.hi, special_path: P.su.pud ? { stories: P.su.pud.hi, kind: P.su.pud.upz ? "Central Square upzoning" : "PUD special permit", extra_permit_months: P.su.pud.months } : null,
    tax_abatement: !!P.su.abate, inclusionary_share: P.su.iz,
    chosen: opt(P.c, req(P.c)),
    heights,
    note: "Each height row is a separate pro forma where the taller option may go up to that many stories; best_condo / best_rental are the better of the base and taller options at that height.",
  };
}

const plain = (html) => {
  const d = document.createElement("div");
  d.innerHTML = html.replace(/<\/(p|li|tr|h4|div)>/g, "</$1>\n").replace(/<br\s*\/?>/g, "\n").replace(/<\/t[dh]>/g, " | </td>");
  return d.textContent.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
};
function queryModel(env, a) {
  const r = ask(String(a.question || ""), env);
  return `${plain(r.title)}\n(read as: ${r.understood})\n\n${plain(r.html)}`;
}

function getInputs(env) {
  const { C, st, run } = env, g = run.ctx.p.globals;
  return {
    header_scenario: SNAME[st.mapK],
    tenure_rule: { size: `condos, or rentals for buildings over ${g.rentalOver ?? 20} units`, condo: "all condos", rental: "all rentals", best: "whichever of condo or rental pays better" }[st.g.tenure] || st.g.tenure,
    scenarios: Object.fromEntries(SK.map((k) => [k, st.scen[k]])),
    central_square_options: CE.CSQ_OPTIONS,
    height_limits: st.city.limits,
    corridor_areas: st.city.corridorAreas, cdd_amendment_districts: st.city.cddFams,
    abatement: st.city.abatement,
    assumptions: Object.fromEntries(["hard", "minProfit", "minProfitPct", "sofr", "eqSpread", "capRate", "vacancy", "saleCost", "izDisc", "unitNsf", "rentUnitNsf", "landPrem", "permitMonths", "pbMonths", "pbGsf", "midHardPrem", "hiHardPrem"].filter((x) => g[x] != null).map((x) => [x, g[x]])),
    zip_markets: run.ctx.p.zips,
    big_sites_switched_off: (st.bigOff || []).length,
    neighborhoods: C.nhoods, districts: C.zones, overlays: C.overlays, puds: [...new Set(C.puds.filter(Boolean))], zips: [...new Set(C.zip)].sort(),
  };
}

export const TOOL_IMPL = { get_inputs: getInputs, find_parcels: findParcels, parcel_detail: parcelDetail, query_model: queryModel };
export function runTool(env, name, input) {
  const f = TOOL_IMPL[name];
  if (!f) return { error: `Unknown tool ${name}` };
  return f(env, input || {});
}

// ------------------------------------------------------------------ conversation
const LABEL = {
  get_inputs: () => "read the model's inputs",
  find_parcels: (a) => `found parcels (${[a.neighborhood, a.district, a.overlay, a.zip, a.min_allowed_stories && `${a.min_allowed_stories}+ stories allowed`, a.viable === true && "viable", a.tenure, a.scenario && SNAME[a.scenario]].filter(Boolean).join(", ") || "citywide"})`,
  parcel_detail: (a) => `looked at ${a.address || a.parcel_id}${a.scenario ? ` under ${SNAME[a.scenario]}` : ""}`,
  query_model: (a) => `asked the model: “${a.question}”`,
};

/** Is Claude set up on this site? Cached. */
let avail = null;
export function claudeAvailable() {
  if (!avail) avail = fetch("/api/ask", { method: "GET" }).then((r) => (r.ok ? r.json() : { configured: false })).then((j) => !!j.configured).catch(() => false);
  return avail;
}

/**
 * Ask Claude one question (with earlier turns of this thread in `history`). getEnv() returns the current { C, run, st }.
 * onStep(text) reports progress. Returns { text, steps, messages }.
 */
export async function askClaude(question, getEnv, { history = [], onStep = () => {} } = {}) {
  const messages = [...history, { role: "user", content: question }];
  const steps = [];
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const r = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `The server answered ${r.status}`);
    messages.push({ role: "assistant", content: j.content });
    if (j.stop_reason === "refusal") return { text: "Claude declined to answer this question.", steps, messages };
    const uses = j.content.filter((b) => b.type === "tool_use");
    if (j.stop_reason !== "tool_use" || !uses.length) {
      const text = j.content.filter((b) => b.type === "text").map((b) => b.text).join("\n\n").trim();
      return { text: text || (j.stop_reason === "max_tokens" ? "The answer ran too long." : "No answer came back."), steps, messages };
    }
    const env = getEnv(), results = [];
    for (const u of uses) {
      const lab = (LABEL[u.name] || (() => u.name))(u.input || {});
      steps.push(lab); onStep(lab);
      await new Promise((res) => setTimeout(res, 0)); // let the progress line paint
      let out, err = false;
      try { out = runTool(env, u.name, u.input); if (out && out.error) err = true; } catch (e) { out = { error: e.message }; err = true; }
      results.push({ type: "tool_result", tool_use_id: u.id, content: typeof out === "string" ? out : JSON.stringify(out), ...(err ? { is_error: true } : {}) });
    }
    messages.push({ role: "user", content: results });
  }
  throw new Error("Claude took too many steps on this question.");
}

// ------------------------------------------------------------------ markdown (a safe subset)
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<i>$2</i>").replace(/`([^`]+)`/g, "<code>$1</code>");
export function markdown(md) {
  const lines = md.replace(/\r/g, "").split("\n"), out = [];
  let i = 0;
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")) {
      const head = cells(l); i += 2;
      const body = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(cells(lines[i++]));
      out.push(`<div class="scroll"><table class="data mini"><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { out.push(`<h5>${inline(h[2])}</h5>`); i++; continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l), items = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ""));
      out.push(`<${ordered ? "ol" : "ul"}>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*([-*•]|\d+[.)])\s+|^#{1,6}\s|^\s*\|.*\|\s*$/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    out.push(`<p>${para.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}
