// Small SVG chart helpers: line/step chart with crosshair tooltip, and HTML bar rows.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export { esc };

export const fmt = {
  int: (v) => (v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("en-US")),
  signed: (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(Math.round(v)).toLocaleString("en-US"),
  pct: (v, d = 0) => (v == null || isNaN(v) ? "–" : (v * 100).toFixed(d) + "%"),
  usd: (v) => {
    if (v == null || isNaN(v)) return "–";
    const a = Math.abs(v), s = v < 0 ? "−" : "";
    if (a >= 1e9) return s + "$" + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return s + "$" + (a / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return s + "$" + (a / 1e3).toFixed(0) + "k";
    return s + "$" + a.toFixed(0);
  },
  sf: (v) => {
    if (v == null || isNaN(v)) return "–";
    const a = Math.abs(v), s = v < 0 ? "−" : "";
    if (a >= 1e6) return s + (a / 1e6).toFixed(1) + "M sf";
    if (a >= 1e4) return s + (a / 1e3).toFixed(0) + "k sf";
    return s + Math.round(a).toLocaleString("en-US") + " sf";
  },
  compact: (v) => {
    const a = Math.abs(v), s = v < 0 ? "−" : "";
    if (a >= 1e6) return s + (a / 1e6).toFixed(1) + "M";
    if (a >= 1e4) return s + (a / 1e3).toFixed(0) + "k";
    if (a >= 1e3) return s + (a / 1e3).toFixed(1) + "k";
    return s + (Math.round(a * 100) / 100).toLocaleString("en-US");
  },
};

export function fmtUnit(v, unit) {
  if (unit === "pct" || unit === "pctx") { const h = v * 100; return fmt.pct(v, Math.abs(h - Math.round(h)) < 0.01 ? 0 : Math.abs(h * 10 - Math.round(h * 10)) < 0.01 ? 1 : 2); }
  if (unit === "mo") return Math.round(v) + " mo";
  if (unit === "usd") return "$" + Math.round(v).toLocaleString("en-US");
  if (unit === "sf") return Math.round(v).toLocaleString("en-US") + " sf";
  if (unit === "ft") return (Math.round(v * 10) / 10) + " ft";
  return String(Math.round(v * 100) / 100);
}

function niceTicks(lo, hi, n = 5) {
  if (lo === hi) { hi = lo + 1; }
  const span = hi - lo, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) || mag * 10;
  const t = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) t.push(Math.round(v / step) * step);
  return t;
}

/**
 * lineChart(container, opts)
 * opts: { series:[{name, color, pts:[[x,y],...], dash}], xFmt, yFmt, step, marks:[{x,label}], hline:{y,label},
 *         yZero:true, height, xLabel, yLabel }
 */
export function lineChart(el, opts) {
  el.classList.add("chart");
  el.innerHTML = "";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const tip = document.createElement("div");
  tip.className = "tip";
  el.append(svg, tip);
  const H = opts.height || 220;
  svg.setAttribute("height", H);
  const draw = () => {
    const W = Math.max(260, el.clientWidth);
    svg.setAttribute("width", W);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const m = { l: 56, r: 14, t: 12, b: 34 };
    const all = opts.series.flatMap((s) => s.pts);
    if (!all.length) { svg.innerHTML = ""; return; }
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    if (opts.hline) ys.push(opts.hline.y);
    let x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (opts.yZero !== false) y0 = Math.min(0, y0);
    if (y0 === y1) { y1 = y0 + 1; }
    const pad = (y1 - y0) * 0.06; y1 += pad; if (y0 < 0 || opts.yZero === false) y0 -= pad;
    if (x0 === x1) x1 = x0 + 1;
    const X = (v) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
    const Y = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
    const yt = niceTicks(y0, y1, 4), xt = niceTicks(x0, x1, Math.max(3, Math.floor(W / 90)));
    let s = "";
    for (const t of yt) s += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="ax" x="${m.l - 6}" y="${Y(t) + 4}" text-anchor="end">${esc(opts.yFmt ? opts.yFmt(t) : t)}</text>`;
    for (const t of xt) s += `<text class="ax" x="${X(t)}" y="${H - m.b + 16}" text-anchor="middle">${esc(opts.xFmt ? opts.xFmt(t) : t)}</text>`;
    s += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${Y(Math.max(y0, Math.min(0, y1)))}" y2="${Y(Math.max(y0, Math.min(0, y1)))}"/>`;
    if (opts.xLabel) s += `<text class="ax lab" x="${W - m.r}" y="${H - 4}" text-anchor="end">${esc(opts.xLabel)}</text>`;
    if (opts.hline) s += `<line class="hl" x1="${m.l}" x2="${W - m.r}" y1="${Y(opts.hline.y)}" y2="${Y(opts.hline.y)}"/><text class="ax" x="${W - m.r}" y="${Y(opts.hline.y) - 5}" text-anchor="end">${esc(opts.hline.label || "")}</text>`;
    for (const mk of opts.marks || []) {
      if (mk.x < x0 || mk.x > x1) continue;
      s += `<line class="mk" x1="${X(mk.x)}" x2="${X(mk.x)}" y1="${m.t}" y2="${H - m.b}"/>`;
      if (mk.label) s += `<text class="ax mkl" x="${X(mk.x) + 4}" y="${m.t + 10}">${esc(mk.label)}</text>`;
    }
    for (const se of opts.series) {
      let d = "";
      se.pts.forEach((p, i) => {
        if (i === 0) d += `M${X(p[0])},${Y(p[1])}`;
        else if (opts.step || se.step) d += `H${X(p[0])}V${Y(p[1])}`;
        else d += `L${X(p[0])},${Y(p[1])}`;
      });
      s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="2" ${se.dash ? 'stroke-dasharray="5 4"' : ""} stroke-linejoin="round"/>`;
      if (se.pts.length <= 40) for (const p of se.pts) s += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="2.5" fill="${se.color}"/>`;
    }
    s += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" style="display:none"/><rect class="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`;
    svg.innerHTML = s;
    const cross = svg.querySelector(".cross"), hit = svg.querySelector(".hit");
    const xsU = [...new Set(xs)].sort((a, b) => a - b);
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ev.clientX - r.left;
      const xv = x0 + ((px - m.l) / (W - m.l - m.r)) * (x1 - x0);
      let best = xsU[0];
      for (const v of xsU) if (Math.abs(v - xv) < Math.abs(best - xv)) best = v;
      cross.setAttribute("x1", X(best)); cross.setAttribute("x2", X(best)); cross.style.display = "";
      const rows = opts.series.map((se) => {
        const p = se.pts.find((q) => q[0] === best);
        return p ? `<div><i style="background:${se.color}"></i>${esc(se.name)}: <b>${esc(opts.yFmt ? opts.yFmt(p[1], true) : p[1])}</b></div>` : "";
      }).join("");
      tip.innerHTML = `<div class="th">${esc(opts.xFmt ? opts.xFmt(best, true) : best)}</div>${rows}`;
      tip.style.display = "block";
      const tx = X(best) + 12, tw = tip.offsetWidth;
      tip.style.left = (tx + tw > W ? X(best) - tw - 12 : tx) + "px";
      tip.style.top = m.t + "px";
    };
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerleave", () => { cross.style.display = "none"; tip.style.display = "none"; });
  };
  draw();
  const ro = new ResizeObserver(() => draw());
  ro.observe(el);
  if (opts.series.length > 1) {
    const lg = document.createElement("div");
    lg.className = "legend";
    lg.innerHTML = opts.series.map((s) => `<span><i style="background:${s.color}${s.dash ? ";opacity:.6" : ""}"></i>${esc(s.name)}</span>`).join("");
    el.append(lg);
  }
  return { redraw: draw };
}

/** Horizontal bars as HTML rows. rows: [{label, values:[{v, color, name}], note}] */
export function barRows(el, rows, { max, fmtV = fmt.int } = {}) {
  const mx = max || Math.max(1, ...rows.flatMap((r) => r.values.map((v) => Math.abs(v.v))));
  el.innerHTML = rows.map((r) => `
    <div class="brow">
      <div class="bl">${esc(r.label)}</div>
      <div class="bbars">${r.values.map((v) => `
        <div class="bar" title="${esc(v.name || "")}: ${esc(fmtV(v.v))}"><span style="width:${(Math.abs(v.v) / mx) * 100}%;background:${v.color}"></span><em>${esc(fmtV(v.v))}</em></div>`).join("")}
      </div>
    </div>`).join("");
}
