// The log of wrong owner passwords on the Feedback tab, and an email when there are several in a day.
// Kept in the same Redis store as the feedback. Files starting with _ are not served as functions by Vercel.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const LOG = "c1zm:failed-logins", ALERTED = "c1zm:failed-logins:alerted";
const KEEP = 2000, ALERT_AT = 5, DAY_S = 86400;

// Wrong passwords are often nearly right, so they are encrypted with a key made from the storage token.
const key = (secret) => createHash("sha256").update(`failed-login:${secret}`).digest();
function seal(text, secret) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(secret), iv);
  const data = Buffer.concat([c.update(text.slice(0, 200), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}
function unseal(sealed, secret) {
  try {
    const [iv, tag, data] = sealed.split(".").map((s) => Buffer.from(s, "base64url"));
    const d = createDecipheriv("aes-256-gcm", key(secret), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString("utf8");
  } catch { return ""; } // the storage token has changed since
}

export async function listFailures(kv, secret) {
  const rows = (await kv(["LRANGE", LOG, "0", String(KEEP - 1)])) || [];
  return rows.map((s) => JSON.parse(s)).map((f) => ({ ...f, tried: f.tried ? unseal(f.tried, secret) : "" }));
}

// Never throws, so a storage or mail problem doesn't change the answer to the visitor.
export async function recordFailure(req, tried, { kv, secret, fetchImpl }) {
  try {
    const h = (n) => { const v = String(req.headers[n] || ""); try { return decodeURIComponent(v); } catch { return v; } };
    await kv(["LPUSH", LOG, JSON.stringify({
      at: new Date().toISOString(), tried: seal(tried, secret), action: req.method === "DELETE" ? "Delete feedback" : "View feedback",
      ip: h("x-real-ip") || h("x-forwarded-for").split(",")[0].trim() || "unknown",
      place: ["x-vercel-ip-city", "x-vercel-ip-country-region", "x-vercel-ip-country"].map(h).filter(Boolean).join(", "),
      device: String(req.headers["user-agent"] || "").slice(0, 300),
    })]);
    await kv(["LTRIM", LOG, "0", String(KEEP - 1)]);
    const recent = (await listFailures(kv, secret)).filter((f) => Date.parse(f.at) > Date.now() - DAY_S * 1000);
    const { RESEND_API_KEY, LOGIN_ALERT_EMAIL, EMAIL_FROM } = process.env;
    if (recent.length < ALERT_AT || !RESEND_API_KEY || !LOGIN_ALERT_EMAIL) return;
    if ((await kv(["SET", ALERTED, "1", "NX", "EX", String(DAY_S)])) !== "OK") return; // one email in 24 hours
    try {
      const when = (at) => new Date(at).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "medium" });
      const r = await fetchImpl("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: EMAIL_FROM || "Cambridge zoning model <onboarding@resend.dev>", to: [LOGIN_ALERT_EMAIL],
          subject: `Cambridge zoning model: ${recent.length} failed logins in 24 hours`,
          text: `There have been ${recent.length} wrong owner passwords on the Feedback tab in the last 24 hours. The latest (Eastern time):\n\n`
            + recent.slice(0, 20).map((f) => `- ${when(f.at)}: ${f.action}\n  IP ${f.ip}${f.place ? ` (${f.place})` : ""}, ${f.device || "unknown device"}`).join("\n")
            + "\n\nThe full log, with the passwords that were tried, is on the Feedback tab under Owner. You get this email at most once in 24 hours, so check there for later attempts.\n",
        }),
      });
      if (!r.ok) throw new Error(`Resend answered ${r.status}`);
    } catch (e) {
      await kv(["DEL", ALERTED]); // let the next failure try again
      throw e;
    }
  } catch (e) { console.error("Could not log a failed login", e.message); }
}
