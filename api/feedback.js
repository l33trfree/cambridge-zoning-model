// Vercel serverless function: collect feedback, and list it only for the owner.
//   POST /api/feedback            body: {kind, area, message, name, email, inputs, website}  -> {ok}
//   GET  /api/feedback            header x-feedback-password                                   -> {items, failedLogins}
//   DELETE /api/feedback?id=...   header x-feedback-password                                   -> {ok}
// Storage: Upstash Redis over REST (add "Upstash for Redis" from the Vercel Marketplace; it sets
// KV_REST_API_URL / KV_REST_API_TOKEN or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN).
// Password: FEEDBACK_PASSWORD env var if set; otherwise checked against the salted scrypt hash below.
// The password itself is never stored in this (public) repository.
import { scryptSync, timingSafeEqual, randomUUID, createHash } from "node:crypto";
import { listFailures, recordFailure } from "./_failed-logins.js";

const SALT = "077a677ab303081ef466215eb0b5d2ec";
const HASH = "22751f4fbd7c4eb5f42a439420218a759b6c0654acb558b0da4ea125a3ebecb7";
const KEY = "c1zm:feedback";
const MAX_ITEMS = 2000;

const env = (a, b) => process.env[a] || process.env[b] || "";
const kvUrl = () => env("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL");
const kvToken = () => env("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN");

export async function redis(cmd, fetchImpl = fetch) {
  const r = await fetchImpl(kvUrl(), {
    method: "POST",
    headers: { Authorization: `Bearer ${kvToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || `storage error ${r.status}`);
  return j.result;
}

export function passwordOk(pw) {
  if (typeof pw !== "string" || !pw || pw.length > 200) return false;
  const want = process.env.FEEDBACK_PASSWORD;
  if (want) {
    const a = createHash("sha256").update(pw).digest(), b = createHash("sha256").update(want).digest();
    return timingSafeEqual(a, b);
  }
  const h = scryptSync(pw, SALT, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(h, Buffer.from(HASH, "hex"));
}

const clip = (v, n) => (typeof v === "string" ? v.slice(0, n).trim() : "");
const KINDS = ["model-change", "problem", "feedback"];

function readBody(req) {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  if (typeof req.body === "string") { try { return Promise.resolve(JSON.parse(req.body)); } catch { return Promise.resolve({}); } }
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > 100000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

const send = (res, code, obj) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res, deps = {}) {
  const fetchImpl = deps.fetch || fetch;
  const kv = (cmd) => redis(cmd, fetchImpl);
  if (!kvUrl() || !kvToken()) return send(res, 503, { error: "Feedback storage is not set up yet." });
  try {
    if (req.method === "POST") {
      const b = await readBody(req);
      if (b.website) return send(res, 200, { ok: true }); // honeypot: bots fill hidden fields
      const message = clip(b.message, 5000);
      if (message.length < 3) return send(res, 400, { error: "Please write a message." });
      let inputs = null;
      if (b.inputs && typeof b.inputs === "object") { const s = JSON.stringify(b.inputs); if (s.length < 20000) inputs = b.inputs; }
      const item = {
        id: randomUUID(), at: new Date().toISOString(),
        kind: KINDS.includes(b.kind) ? b.kind : "feedback",
        area: clip(b.area, 120), name: clip(b.name, 120), email: clip(b.email, 200), message, inputs,
        page: clip(b.page, 200),
      };
      await kv(["LPUSH", KEY, JSON.stringify(item)]);
      await kv(["LTRIM", KEY, "0", String(MAX_ITEMS - 1)]);
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" || req.method === "DELETE") {
      const pw = req.headers["x-feedback-password"];
      if (!passwordOk(pw)) {
        if (pw) await recordFailure(req, String(pw), { kv, secret: kvToken(), fetchImpl });
        await sleep(800); return send(res, 401, { error: "Wrong password." });
      }
      const raw = (await kv(["LRANGE", KEY, "0", String(MAX_ITEMS - 1)])) || [];
      if (req.method === "GET") return send(res, 200, { items: raw.map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean), failedLogins: (await listFailures(kv, kvToken())).slice(0, 500) });
      const id = new URL(req.url, "http://x").searchParams.get("id");
      const hit = raw.find((s) => { try { return JSON.parse(s).id === id; } catch { return false; } });
      if (hit) await kv(["LREM", KEY, "1", hit]);
      return send(res, 200, { ok: !!hit });
    }
    res.setHeader("Allow", "GET, POST, DELETE");
    return send(res, 405, { error: "Method not allowed" });
  } catch (e) {
    return send(res, 500, { error: "Could not reach feedback storage." });
  }
}
