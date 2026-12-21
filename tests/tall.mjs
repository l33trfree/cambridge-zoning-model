// Run: node tests/tall.mjs  (Insights: taller buildings in Central Square and Alewife, and what they need to pencil)
import fs from "fs";
import { fileURLToPath } from "node:url";
const R = new URL("..", import.meta.url); const rd = (p) => fs.readFileSync(fileURLToPath(new URL(p, R)));
const CE = await import("../site/js/city-engine.js");
const C = CE.prepareCity(JSON.parse(rd("site/data/city.json"))); const p = JSON.parse(rd("site/data/defaults.json"));
const run = CE.runAll(C, p, CE.DEFAULT_CITY, CE.DEFAULT_RULES, CE.DEFAULT_SCENARIOS, CE.defaultInclude(C.classes));
const cen = C.overlays.indexOf(CE.CENTRAL), test = (i) => C.ov[i].includes(cen);
let bad = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) { bad++; console.log("FAIL", what); } };
check(CE.tallStudy(C, run.ctx, CE.DEFAULT_SCENARIOS.base, run.ev.base, test).length === 0, "no 7+ story Central Square sites in the baseline");
const s1 = CE.tallStudy(C, run.ctx, CE.DEFAULT_SCENARIOS.s1, run.ev.s1, test);
const g18 = s1.find((G) => G.H === 18);
check(g18 && g18.via === "upz" && g18.n > 50 && g18.fits <= g18.n && g18.pencils < g18.fits, "Scenario 1: 18-story Central Square group");
// the solver's answers really do make the building pencil, and fail just short of it
const row = g18.rows.find((r) => !r.viable && r.price != null && r.hard != null);
const ok = (o, ctx = run.ctx) => CE.tallOption(C, ctx, CE.DEFAULT_SCENARIOS.s1, row.i, o).pick.viable;
check(ok({ priceMul: row.price, rentMul: row.price }) && !ok({ priceMul: row.price * 0.98, rentMul: row.price * 0.98 }), "price threshold");
check(ok({}, { ...run.ctx, hardMul: row.hard }) && !ok({}, { ...run.ctx, hardMul: row.hard * 1.02 }), "construction threshold");
check(!Object.values(g18).some((v) => typeof v === "number" && isNaN(v) && v !== g18.medLand), "no NaN in the summary");
console.log(`${n - bad}/${n} taller-building checks pass`);
process.exit(bad ? 1 : 0);
