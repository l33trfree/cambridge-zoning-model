// Vercel serverless function: the Query tab's Claude answers.
//   POST /api/ask   body: {messages}   -> {content, stop_reason}   (one Claude turn)
//   GET  /api/ask                      -> {ok, configured}         (is the key set?)
// The model itself runs in the browser. This function only holds the API key and calls Claude with a fixed system
// prompt and a fixed set of tools; when Claude calls a tool, the browser runs it against the citywide model with the
// sidebar inputs, appends the result to the conversation and posts it back here for the next turn.
// Key: ANTHROPIC_API_KEY env var in the Vercel project. Optional rate limit per visitor when Upstash Redis is set up
// (the same store as /api/feedback): ASK_LIMIT requests per hour, default 120.
import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { redis } from "./feedback.js";

export const MODEL = "claude-opus-5-5";
const MAX_BODY = 600000; // bytes of conversation, tool results included
const MAX_MESSAGES = 60;

export const SYSTEM = `You answer questions about a citywide housing redevelopment model of Cambridge, Massachusetts, on the "Query the model" tab of its website. The people asking are residents, city staff, councillors and developers looking at proposed zoning changes.

How the model works, in brief: every one of about 12,800 assessor parcels is tested for redevelopment. Parcels in excluded property classes (condominiums, tax-exempt, institutional, public, affordable housing) and in districts with no housing are not counted. For each eligible parcel the model builds the best option allowed (every height from the district's base to its maximum, plus any PUD special-permit or Central Square upzoning height) and runs a pro forma: land at assessed value plus a premium, hard and soft costs, financing over the timeline, sale prices or capitalized rents by zip code, inclusionary (affordable) units at a discount, and any tax abatement. A parcel is "viable" (it "pencils") when profit clears the minimum the sidebar sets. A tenure rule in the page header decides condo or rental (by default, buildings over 20 units are rentals). There are three scenarios: the Baseline (zoning today), Scenario 1 and Scenario 2; their exact policies are in get_inputs. Taller options (5+ stories, 7+ stories, towers over 12) carry hard-cost premiums, and planning-board projects take longer to permit, which adds carrying cost.

Rules for answering:
- Every number you give must come from a tool result in this conversation. Never estimate, recall or invent figures. If the tools can't answer something, say what they can't show.
- Use the tools: get_inputs for the scenarios and assumptions, find_parcels to filter and count parcels (by neighborhood, district, overlay such as Central Square or Harvard Square, zip, allowed height, viability), parcel_detail for one parcel at every height, and query_model for the site's built-in analyses (why a place does or doesn't pencil, with land and price tests; yields; comparisons; rankings). Call several tools in one turn when they don't depend on each other.
- When a question names a scenario, use it; otherwise use the scenario selected in the header (get_inputs says which) and say which one you used.
- Answer the question first, in a sentence or two, then the supporting numbers. Keep it short: a few short paragraphs, a small table where it helps. Plain English; explain jargon like "profit on cost" briefly if you use it.
- Write Markdown: **bold**, bullet lists, and pipe tables. No headings above level 3, no HTML, no code blocks.
- Mark the model's own limits where they matter (estimates marked GUESS in the inputs, single parcels rather than assembled sites).`;

const PLACE_PROPS = {
  neighborhood: { type: "string", description: "Neighborhood name, e.g. \"North Cambridge\", \"The Port\". Case-insensitive." },
  district: { type: "string", description: "Zoning district code, e.g. \"C-1\", \"BB\", \"MXD\", \"MAS-12\". Case-insensitive." },
  overlay: { type: "string", description: "Overlay district or PUD name, or part of it, e.g. \"Central Square\", \"Harvard Square\", \"PUD-5\", \"AOD\"." },
  zip: { type: "string", description: "Zip code, e.g. \"02139\"." },
  scenario: { type: "string", enum: ["base", "s1", "s2"], description: "base = Baseline (zoning today), s1 = Scenario 1, s2 = Scenario 2. Defaults to the scenario selected in the header." },
};

export const TOOLS = [
  {
    name: "get_inputs",
    description: "The model's current inputs: the three scenarios and what each changes, the scenario selected in the header, the tenure rule, key cost and market assumptions, and the lists of neighborhoods, zoning districts, overlays and zip codes. Call it first when you need names or assumptions.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "find_parcels",
    description: "Filter the citywide parcels and get totals plus a list of matching parcels. Filters combine with AND. Each parcel row gives its address, district, neighborhood, overlays, lot size, assessed value, the tallest height its rules allow under the scenario (and whether that height comes from a PUD special permit or Central Square upzoning), and what the model builds there: viable or not, stories, units, condo or rental, affordable units, profit on cost. Listed rows also give at_allowed_height: whether the option built to the full allowed height pencils by itself, and its profit on cost. Use it to answer questions like \"do any of the 18-story sites in Central Square pencil\" (overlay \"Central Square\", min_allowed_stories 18).",
    input_schema: {
      type: "object",
      properties: {
        ...PLACE_PROPS,
        min_allowed_stories: { type: "integer", description: "Only parcels whose tallest allowed option (district, PUD or upzoning) is at least this many stories." },
        min_built_stories: { type: "integer", description: "Only parcels where the model builds a viable building of at least this many stories." },
        viable: { type: "boolean", description: "true = only viable parcels, false = only non-viable ones. Omit for both." },
        tenure: { type: "string", enum: ["condo", "rental"], description: "Only parcels the model builds as this tenure (implies viable)." },
        min_lot_sf: { type: "number", description: "Only lots at least this big (sf)." },
        sort: { type: "string", enum: ["units", "profit_on_cost", "lot_size", "allowed_stories", "assessed_value"], description: "Sort order for the list, largest first. Default units." },
        limit: { type: "integer", description: "Rows to list, 1-50. Default 20. Totals always cover every match." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "parcel_detail",
    description: "One parcel in depth under one scenario: its facts, the heights allowed, and for every height the model tries, the best condo option, the best rental option and the option the tenure rule picks, with units, cost, value and profit on cost against what is needed. Give an address (as the assessor writes it, e.g. \"85-95 Prescott St\") or a parcel id from find_parcels.",
    input_schema: {
      type: "object",
      properties: {
        address: { type: "string", description: "Street address, e.g. \"1035 Cambridge St\"." },
        parcel_id: { type: "string", description: "Parcel id as find_parcels returns it." },
        scenario: PLACE_PROPS.scenario,
      },
      additionalProperties: false,
    },
  },
  {
    name: "query_model",
    description: "Run the site's built-in question answerer and get its full analysis as text. It understands one or two places (neighborhood, zoning district, district family such as \"Mass Ave corridor\", area such as \"Fresh Pond\", zip, address or citywide), a scenario (\"baseline\", \"Scenario 1\", \"Scenario 2\"), condos or rentals, and four kinds of question: why parcels are or aren't viable (with how many would pencil on cheaper land or at higher prices or rents), how many units a place yields, a comparison of places, and rankings of neighborhoods, districts or zips. Phrase the question simply, e.g. \"Why is North Cambridge not viable for rentals under Scenario 2?\", \"Compare The Port and Riverside\", \"Which districts gain the most units under Scenario 1?\".",
    input_schema: {
      type: "object",
      properties: { question: { type: "string", description: "A simple question in the form above." } },
      required: ["question"],
      additionalProperties: false,
    },
  },
];

const send = (res, code, obj) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj)); };

function readBody(req) {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  if (typeof req.body === "string") { try { return Promise.resolve(JSON.parse(req.body)); } catch { return Promise.resolve(null); } }
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > MAX_BODY) { resolve(null); req.destroy(); } });
    req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch { resolve(null); } });
    req.on("error", () => resolve(null));
  });
}

/** Basic shape check: a user-first, alternating-ish list of {role, content}; no system turns from the browser. */
export function validMessages(m) {
  if (!Array.isArray(m) || !m.length || m.length > MAX_MESSAGES || m[0].role !== "user") return false;
  if (JSON.stringify(m).length > MAX_BODY) return false;
  return m.every((x) => x && (x.role === "user" || x.role === "assistant") && (typeof x.content === "string" || Array.isArray(x.content)));
}

const env = (a, b) => process.env[a] || process.env[b] || "";
async function overLimit(req) {
  if (!env("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL") || !env("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN")) return false;
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  const key = `c1zm:ask:${createHash("sha256").update(ip).digest("hex").slice(0, 16)}:${Math.floor(Date.now() / 3600000)}`;
  try {
    const n = await redis(["INCR", key]);
    if (n === 1) await redis(["EXPIRE", key, "3700"]);
    return n > (Number(process.env.ASK_LIMIT) || 120);
  } catch { return false; } // storage trouble shouldn't block answers
}

export default async function handler(req, res, deps = {}) {
  const configured = !!process.env.ANTHROPIC_API_KEY || !!deps.client;
  if (req.method === "GET") return send(res, 200, { ok: true, configured });
  if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return send(res, 405, { error: "Method not allowed" }); }
  if (!configured) return send(res, 503, { error: "Claude is not set up on this site (no ANTHROPIC_API_KEY)." });
  const b = await readBody(req);
  if (!b || !validMessages(b.messages)) return send(res, 400, { error: "Bad request." });
  if (await overLimit(req)) return send(res, 429, { error: "Too many questions this hour. Try again later." });
  const client = deps.client || new Anthropic();
  try {
    const r = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system: SYSTEM,
      tools: TOOLS,
      messages: b.messages,
    });
    return send(res, 200, { content: r.content, stop_reason: r.stop_reason, model: r.model });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return send(res, 429, { error: "Claude is busy. Try again in a minute." });
    if (e instanceof Anthropic.BadRequestError) return send(res, 400, { error: "Claude could not take this conversation: " + e.message });
    if (e instanceof Anthropic.AuthenticationError) return send(res, 503, { error: "The site's Claude key is not valid." });
    if (e instanceof Anthropic.APIError) return send(res, 502, { error: `Claude error ${e.status ?? ""}`.trim() });
    return send(res, 502, { error: "Could not reach Claude." });
  }
}
