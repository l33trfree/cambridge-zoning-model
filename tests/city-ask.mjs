// Run: node tests/city-ask.mjs  (smoke test for the citywide Query tab: each preset parses and answers)
import fs from "fs";
import { fileURLToPath } from "node:url";
const R = new URL("..", import.meta.url); const rd = (p) => fs.readFileSync(fileURLToPath(new URL(p, R)));
const CE = await import("../site/js/city-engine.js");
const { ask, PRESETS } = await import("../site/js/city-ask.js");
const C = CE.prepareCity(JSON.parse(rd("site/data/city.json"))); const p = JSON.parse(rd("site/data/defaults.json"));
const st = { scen: CE.DEFAULT_SCENARIOS, city: CE.DEFAULT_CITY, rules: CE.DEFAULT_RULES, include: CE.defaultInclude(C.classes), g: p.globals, mapK: "s1" };
const run = CE.runAll(C, p, st.city, st.rules, st.scen, st.include); run.off = new Uint8Array(C.n);
const cases = [
  ...PRESETS.map((q) => [q, null]),
  ["why is north cambridge not viable for rentals?", { kind: "why", tenure: "rental", place: "North Cambridge" }],
  ["Which neighborhoods gain the most units under Scenario 1?", { kind: "rank", scen: "s1" }],
  ["why isn't 19 Camp Street viable?", { kind: "parcel", place: "19 Camp St" }],
  ["Is BA-2 viable for rentals vs condos?", { kind: "why", tenure: "both", place: "BA-2" }],
  ["How many units in 02139 under the baseline?", { kind: "summary", scen: "base", place: "zip 02139" }],
  ["Do any of the 18 story buildings in Central Square pencil?", { kind: "why", place: "Central Square" }],
  ["hello", { kind: "help" }],
];
let bad = 0;
for (const [q, want] of cases) {
  const a = ask(q, { C, run, st }), Q = a.parsed;
  const errs = [];
  if (!a.html || /NaN|undefined/.test(a.html + a.title)) errs.push("NaN/undefined in answer");
  if (want) for (const [k, v] of Object.entries(want)) { const got = k === "place" ? Q.places[0]?.label : Q[k]; if (got !== v) errs.push(`${k}: ${got} ≠ ${v}`); }
  if (errs.length) { bad++; console.log("FAIL", q, errs.join("; ")); }
}
console.log(`${cases.length - bad}/${cases.length} questions answered as expected`);
process.exit(bad ? 1 : 0);
