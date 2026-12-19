import fs from "fs";
import { fileURLToPath } from "node:url";
const R = new URL("..", import.meta.url); const rd = (p) => fs.readFileSync(fileURLToPath(new URL(p, R)));
// Run: node tests/citywide.mjs  (prints baseline and scenario totals for the citywide view)
const CE = await import("../site/js/city-engine.js");
const raw = JSON.parse(rd("site/data/city.json")); const p = JSON.parse(rd("site/data/defaults.json"));
const C = CE.prepareCity(raw);
const inc = CE.defaultInclude(C.classes);
let t0=Date.now();
const run = CE.runAll(C, p, CE.DEFAULT_CITY, CE.DEFAULT_RULES, CE.DEFAULT_SCENARIOS, inc);
console.log("ms", Date.now()-t0, "abatement uplift", (run.ctx.up-1)*100);
const c1 = C.zones.indexOf("C-1");
for (const k of CE.SCEN_KEYS) {
  console.log(k, JSON.stringify(CE.totals(C, run.ev[k])), "C-1:", JSON.stringify(CE.totals(C, run.ev[k], i=>C.zone[i]===c1)), "E[units]", Math.round(CE.expected(run, CE.DEFAULT_SCENARIOS, k, "units", C)));
}
const fams={};for(const [z,r] of Object.entries(CE.DEFAULT_RULES)){const zi=C.zones.indexOf(z); for(const k of CE.SCEN_KEYS){const t=CE.totals(C,run.ev[k],i=>C.zone[i]===zi);(fams[r.fam]??={})[k]=((fams[r.fam]??{})[k]||0)+t.units;}}
console.log(fams);
