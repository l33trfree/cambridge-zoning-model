// Run: node tests/claude.mjs  (the Query tab's Claude path: the /api/ask handler with a stand-in client, and the
// browser-side tools run against the citywide model; no API key or network needed)
import fs from "fs";
import { fileURLToPath } from "node:url";
const R = new URL("..", import.meta.url); const rd = (p) => fs.readFileSync(fileURLToPath(new URL(p, R)));
const CE = await import("../site/js/city-engine.js");
const { runTool, markdown } = await import("../site/js/city-claude.js");
const api = await import("../api/ask.js");
const C = CE.prepareCity(JSON.parse(rd("site/data/city.json"))); const p = JSON.parse(rd("site/data/defaults.json"));
const st = { scen: CE.DEFAULT_SCENARIOS, city: CE.DEFAULT_CITY, rules: CE.DEFAULT_RULES, include: CE.defaultInclude(C.classes), g: p.globals, mapK: "s1" };
const run = CE.runAll(C, p, st.city, st.rules, st.scen, st.include); run.off = new Uint8Array(C.n);
const env = { C, run, st };
let bad = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) { bad++; console.log("FAIL", what); } };

// tools
const fp = runTool(env, "find_parcels", { overlay: "Central Square", min_allowed_stories: 18, scenario: "s1", limit: 5 });
check(fp.totals.parcels_matched > 0 && fp.parcels.every((r) => r.allowed_stories >= 18 && r.overlays.includes("Central Square")), "find_parcels Central Square 18 stories");
check(fp.parcels.every((r) => r.at_allowed_height && r.at_allowed_height.stories === r.allowed_stories), "at_allowed_height on listed rows");
const base = runTool(env, "find_parcels", { overlay: "Central Square", min_allowed_stories: 18, scenario: "base" });
check(base.totals.parcels_matched === 0, "no 18-story Central Square parcels in the baseline");
const tot = CE.totals(C, run.ev.s1, (i) => C.nh[i] === C.nhoods.indexOf("North Cambridge"));
const nc = runTool(env, "find_parcels", { neighborhood: "north cambridge", scenario: "s1", limit: 1 });
check(nc.totals.viable === tot.viable && nc.totals.units_on_viable === tot.units, "find_parcels totals match the engine");
check(runTool(env, "find_parcels", { neighborhood: "Nowhere" }).error, "unknown neighborhood is an error");
const pd = runTool(env, "parcel_detail", { parcel_id: fp.parcels[0].id, scenario: "s1" });
check(pd.heights?.length > 1 && pd.chosen && pd.special_path?.stories >= 18, "parcel_detail heights");
check(!runTool(env, "parcel_detail", { address: "19 Camp Street" }).error, "parcel_detail by address");
const gi = runTool(env, "get_inputs", {});
check(gi.header_scenario === "Scenario 1" && gi.neighborhoods.length > 5 && JSON.stringify(gi).length < 60000, "get_inputs");
check(!/NaN|undefined/.test(JSON.stringify([fp, pd, gi])), "no NaN/undefined in tool output");
check(api.TOOLS.every((t) => ["get_inputs", "find_parcels", "parcel_detail", "query_model"].includes(t.name)), "tool names match");

// markdown stays escaped
const md = markdown("**Yes**, <script>x</script>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two");
check(/<b>Yes<\/b>/.test(md) && /&lt;script&gt;/.test(md) && /<table/.test(md) && /<ul><li>one/.test(md), "markdown subset");

// handler
const mkRes = () => { const r = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.body = JSON.parse(s); } }; return r; };
const req = (method, body) => ({ method, body, headers: {}, socket: {} });
let sent = null;
const client = { beta: { messages: { create: async (x) => { sent = x; return { content: [{ type: "text", text: "hi" }], stop_reason: "end_turn", model: x.model }; } } } };
const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
let res = mkRes(); await api.default(req("POST", { messages: [{ role: "user", content: "q" }] }), res);
check(res.statusCode === 503, "503 without a key");
res = mkRes(); await api.default(req("POST", { messages: [{ role: "assistant", content: "x" }] }), res, { client });
check(res.statusCode === 400, "400 when the conversation doesn't start with the user");
res = mkRes(); await api.default(req("POST", { messages: [{ role: "system", content: "x" }] }), res, { client });
check(res.statusCode === 400, "400 on a system turn from the browser");
res = mkRes(); await api.default(req("POST", { messages: [{ role: "user", content: "q" }] }), res, { client });
check(res.statusCode === 200 && res.body.content[0].text === "hi" && sent.system === api.SYSTEM && sent.tools === api.TOOLS && sent.model === api.MODEL, "200 with the server's system prompt and tools");
if (key) process.env.ANTHROPIC_API_KEY = key;

console.log(`${n - bad}/${n} Claude-path checks pass`);
process.exit(bad ? 1 : 0);
