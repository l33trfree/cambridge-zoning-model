// Wrong owner passwords are logged and the fifth in a day sends one email. Run: node tests/failed-logins.mjs
import assert from "node:assert/strict";
Object.assign(process.env, { KV_REST_API_URL: "https://kv.test", KV_REST_API_TOKEN: "t", FEEDBACK_PASSWORD: "right-one", RESEND_API_KEY: "k", LOGIN_ALERT_EMAIL: "owner@example.com" });
const { default: handler } = await import("../api/feedback.js");
const lists = {}, keys = {}, mails = [];
const fetch = async (url, init) => {
  const b = JSON.parse(init.body);
  if (url.includes("resend")) { mails.push(b); return { ok: true, json: async () => ({}) }; }
  const [c, k, v] = b;
  const result = c === "LPUSH" ? (lists[k] ||= []).unshift(v) : c === "LRANGE" ? lists[k] || [] : c === "SET" ? (keys[k] ? null : ((keys[k] = v), "OK")) : c === "DEL" ? delete keys[k] : "OK";
  return { ok: true, json: async () => ({ result }) };
};
const call = async (pw) => {
  let body; const res = { setHeader() {}, end: (s) => { body = JSON.parse(s); } };
  await handler({ method: "GET", url: "/api/feedback", headers: { ...(pw ? { "x-feedback-password": pw } : {}), "x-real-ip": "203.0.113.9", "user-agent": "Test" } }, res, { fetch });
  return { status: res.statusCode, body };
};
assert.equal((await call("")).status, 401);
for (let i = 1; i <= 4; i++) assert.equal((await call(`wrong-${i}`)).status, 401);
assert.equal(mails.length, 0, "four is under the limit; no password isn't a try");
await call("wrong-5"); await call("wrong-6");
assert.equal(mails.length, 1);
assert.deepEqual(mails[0].to, ["owner@example.com"]);
assert.ok(mails[0].text.includes("203.0.113.9") && !mails[0].text.includes("wrong-"), "no passwords in the email");
assert.ok(!JSON.stringify(lists).includes("wrong-"), "stored encrypted");
const ok = await call("right-one");
assert.equal(ok.status, 200);
assert.deepEqual(ok.body.failedLogins.map((f) => f.tried), ["wrong-6", "wrong-5", "wrong-4", "wrong-3", "wrong-2", "wrong-1"]);
console.log("failed logins: ok");
