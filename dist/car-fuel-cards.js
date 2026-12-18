/*
 * Car Fuel Cards for Home Assistant
 *  - car-fuel-history-card: fuel consumption, distance and tank level by date range, with navigation.
 *  - car-trips-card: list of trips grouped by day, with progressive loading.
 * https://github.com/jesuslg123/ha-car-fuel-cards  (MIT)
 */
const CFC_VERSION = "1.3.0";

const CFC_STRINGS = {
  en: {
    history: "History", week: "Week", month: "Month", quarter: "3 months", year: "Year", dates: "Dates",
    prev: "Previous", next: "Next", today_btn: "Back to today", km: "km", litres: "litres", l100: "L/100km",
    refuels: "refuels", tap: "Tap a bar to see details", consumption: "Consumption (L/100km)",
    distance: "Distance (km)", tank: "Tank (L)", refuel: "refuel", tank_lvl: "tank", week_of: "Week",
    loading_err: "Error loading data", no_data: "No data",
    hist_foot: (k) => `Light consumption bars: less than ${k} km in that period, low-confidence value. Many cars report whole litres only, so litres are spread over the trips between readings.`,
    trips: "Recent trips", of: "of", no_trips: "No trips yet", today: "Today", yesterday: "Yesterday",
    short: "short", refuel_pill: "Refuel", refilled: "tank refilled", en_route: "refuel en route", before: "refuelled before", more: (n) => `Show ${n} more`,
    trips_foot: (k) => `"~": the car reports whole litres, so they are spread over the trips. Grey: under ${k} km, rough value close to your average. Blue: refuel during the trip, estimated with your average.`,
  },
  es: {
    history: "Histórico", week: "Semana", month: "Mes", quarter: "3 meses", year: "Año", dates: "Fechas",
    prev: "Anterior", next: "Siguiente", today_btn: "Volver a hoy", km: "km", litres: "litros", l100: "L/100km",
    refuels: "repostajes", tap: "Toca una barra para ver el detalle", consumption: "Consumo (L/100km)",
    distance: "Km recorridos", tank: "Depósito (L)", refuel: "repostaje", tank_lvl: "depósito", week_of: "Semana",
    loading_err: "Error cargando datos", no_data: "Sin datos",
    hist_foot: (k) => `Barras de consumo claras: menos de ${k} km en ese periodo, dato poco fiable. El coche da los litros sin decimales, así que se reparten entre los viajes de cada depósito.`,
    trips: "Últimos viajes", of: "de", no_trips: "Sin viajes todavía", today: "Hoy", yesterday: "Ayer",
    short: "corto", refuel_pill: "Repostaje", refilled: "depósito rellenado", en_route: "repostaje en ruta", before: "repostaje antes de salir", more: (n) => `Mostrar ${n} más`,
    trips_foot: (k) => `"~": el coche da litros enteros y se reparten entre los viajes. Gris: menos de ${k} km, valor orientativo cercano a tu media. Azul: repostaje durante el viaje, estimado con tu media.`,
  },
};

const cfcLang = (hass, cfg) => {
  const l = (cfg && cfg.language) || (hass && ((hass.locale && hass.locale.language) || hass.language)) || "en";
  return String(l).toLowerCase().startsWith("es") ? "es" : "en";
};
const cfcFmt = (lang) => ({
  num: (v, dec = 0) => Number(v).toLocaleString(lang, { minimumFractionDigits: dec, maximumFractionDigits: dec }),
  mon: (d) => d.toLocaleDateString(lang, { month: "short" }).replace(".", ""),
  monL: (d) => d.toLocaleDateString(lang, { month: "long" }),
  dayN: (d) => d.toLocaleDateString(lang, { weekday: "narrow" }),
  dayS: (d) => { const s = d.toLocaleDateString(lang, { weekday: "short" }).replace(".", ""); return s.charAt(0).toUpperCase() + s.slice(1); },
  dayL: (d) => { const s = d.toLocaleDateString(lang, { weekday: "long" }); return s.charAt(0).toUpperCase() + s.slice(1); },
  hhmm: (d) => d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" }),
});

const sod = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const tsOf = (v) => (typeof v === "number" ? v : new Date(v).getTime());
const isTrue = (x) => x === true || x === "True" || x === "true";
const isRefuel = (v) => v.repostaje === true || v.repostaje === "True" || v.refuel === true || v.refuel === "True";

/*
 * Spread whole-litre fuel readings over the trips between them.
 * "23 L" means 23 to 24 L, so a single drop says little about one short trip. For each tank this
 * finds the most likely real level at every reading, assuming trips vary about 1.3 L/100km
 * around this car's own average (which starts at 5.5 and is learned from the data).
 * readings: [{t, km, l}], oldest first. Returns [{t, km, l, refuel}], one per distance step or refuel.
 * Keep in sync with examples/car_trips_package.yaml.
 */
function cfcSpreadFuel(readings) {
  const tanks = [];
  for (const q of readings) {
    const p = tanks[tanks.length - 1], last = p && p[p.length - 1];
    if (!last || q.l - last.l >= 3) tanks.push([{ ...q }]);
    else if (q.km > last.km) p.push({ ...q, l: Math.min(q.l, last.l) });
    else last.l = Math.min(q.l, last.l);
  }
  let lit = 0, dist = 0;
  for (const p of tanks) { lit += p[0].l - p[p.length - 1].l; dist += p[p.length - 1].km - p[0].km; }
  const avg = (100 * (lit + 3)) / (dist + (3 / 5.5) * 100);
  const out = [];
  let prev = null;
  for (const p of tanks) {
    const n = p.length, x0 = p[0].km, c = [], d = [], g = [];
    // Refuel: at the station (no distance) or only noticed at the end of the next trip.
    if (prev) out.push({ t: p[0].t, km: x0 - prev.km, l: ((x0 - prev.km) * avg) / 100, refuel: true });
    const w = (i) => (i > 0 && i < n ? 1 / (0.013 * (p[i].km - p[i - 1].km)) ** 2 : 0);
    for (let i = 0; i < n; i++) {
      const a = w(i), b = w(i + 1), piv = 12 + b + (i ? a * (1 - c[i - 1]) : 0);
      d.push((12 * (p[i].l + 0.5 + (avg * (p[i].km - x0)) / 100) + (i ? a * d[i - 1] : 0)) / piv);
      c.push(b / piv);
    }
    for (let i = n - 1; i >= 0; i--) g[i] = d[i] + (i < n - 1 ? c[i] * g[i + 1] : 0);
    for (let i = 1; i < n; i++) {
      const km = p[i].km - p[i - 1].km;
      out.push({ t: p[i].t, km, l: Math.max(0, g[i - 1] - g[i] + (km * avg) / 100), refuel: false });
    }
    prev = p[n - 1];
  }
  return out;
}

function niceMax(v, min) {
  const m = Math.max(v, min || 1);
  const p = Math.pow(10, Math.floor(Math.log10(m)));
  for (const k of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * p >= m) return k * p;
  return 10 * p;
}

const consColor = (v, c) => (v < c.good_below ? "#2e9e5b" : v < c.bad_above ? "#e8a33a" : "#d9534f");

/* ------------------------------------------------------------------ */
/* car-fuel-history-card                                               */
/* ------------------------------------------------------------------ */
class CarFuelHistoryCard extends HTMLElement {
  static getStubConfig() { return { mileage: "sensor.my_car_mileage", fuel: "sensor.my_car_fuel_quantity" }; }

  setConfig(config) {
    if (!config || !config.mileage || !config.fuel) throw new Error("car-fuel-history-card: 'mileage' and 'fuel' entities are required");
    this._c = { title: null, default_mode: "month", min_km: 40, good_below: 5.5, bad_above: 7, ...config };
    const modes = { week: "week", semana: "week", month: "month", mes: "month", quarter: "quarter", trimestre: "quarter", year: "year", "año": "year", custom: "custom" };
    this._mode = modes[this._c.default_mode] || "month";
    this._anchor = new Date();
    this._cs = addDays(sod(new Date()), -29);
    this._ce = sod(new Date());
    this._cache = {};
    this._sel = null;
    this._data = null;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    const st = hass.states[this._c.mileage];
    const sig = st && st.state;
    if (first) { this._lastSig = sig; this._load(); return; }
    if (sig !== this._lastSig) { this._lastSig = sig; this._cache = {}; this._load(); }
  }

  connectedCallback() {
    if (!this._ro) {
      this._ro = new ResizeObserver(() => {
        const w = this.clientWidth;
        if (w && Math.abs(w - (this._w || 0)) > 4) { this._w = w; this._render(); }
      });
    }
    this._ro.observe(this);
  }
  disconnectedCallback() { this._ro && this._ro.disconnect(); }
  getCardSize() { return 12; }

  get _t() { return CFC_STRINGS[cfcLang(this._hass, this._c)]; }
  get _f() { return cfcFmt(cfcLang(this._hass, this._c) === "es" ? "es-ES" : (this._hass && this._hass.locale && this._hass.locale.language) || "en"); }

  _range() {
    const a = this._anchor;
    let s, e, unit, src;
    if (this._mode === "week") {
      s = sod(a); s = addDays(s, -((s.getDay() + 6) % 7)); e = addDays(s, 7); unit = "day"; src = "hour";
    } else if (this._mode === "month") {
      s = new Date(a.getFullYear(), a.getMonth(), 1); e = addMonths(s, 1); unit = "day"; src = "hour";
    } else if (this._mode === "quarter") {
      e = new Date(a.getFullYear(), a.getMonth() + 1, 1); s = addMonths(e, -3); unit = "week"; src = "day";
    } else if (this._mode === "year") {
      s = new Date(a.getFullYear(), 0, 1); e = new Date(a.getFullYear() + 1, 0, 1); unit = "month"; src = "day";
    } else {
      s = sod(this._cs); e = addDays(sod(this._ce), 1);
      const days = (e - s) / 864e5;
      unit = days <= 45 ? "day" : days <= 200 ? "week" : "month";
      src = days <= 45 ? "hour" : "day";
    }
    const b = [];
    let t = unit === "week" ? addDays(s, -((s.getDay() + 6) % 7)) : new Date(s);
    if (unit === "month") t = new Date(s.getFullYear(), s.getMonth(), 1);
    while (t < e) {
      const n = unit === "day" ? addDays(t, 1) : unit === "week" ? addDays(t, 7) : addMonths(t, 1);
      b.push({ s: new Date(Math.max(t, s)), e: new Date(Math.min(n, e)), km: 0, l: 0, refuel: 0, fuelEnd: null });
      t = n;
    }
    return { s, e, unit, src, b };
  }

  _label(r) {
    const f = this._f, { s, e } = r, last = addDays(e, -1);
    if (this._mode === "month") return `${f.monL(s)} ${s.getFullYear()}`;
    if (this._mode === "year") return `${s.getFullYear()}`;
    if (this._mode === "quarter") return `${f.mon(s)} – ${f.mon(last)} ${last.getFullYear()}`;
    const sameM = s.getMonth() === last.getMonth();
    return `${s.getDate()}${sameM ? "" : " " + f.mon(s)} – ${last.getDate()} ${f.mon(last)} ${last.getFullYear()}`;
  }

  _shift(dir) {
    const a = this._anchor;
    if (this._mode === "week") this._anchor = addDays(a, 7 * dir);
    else if (this._mode === "month") this._anchor = new Date(a.getFullYear(), a.getMonth() + dir, 1);
    else if (this._mode === "quarter") this._anchor = new Date(a.getFullYear(), a.getMonth() + 3 * dir, 1);
    else if (this._mode === "year") this._anchor = new Date(a.getFullYear() + dir, 0, 1);
    else {
      const len = Math.round((sod(this._ce) - sod(this._cs)) / 864e5) + 1;
      this._cs = addDays(this._cs, len * dir); this._ce = addDays(this._ce, len * dir);
    }
    this._sel = null;
    this._load();
  }

  async _load() {
    if (!this._hass) return;
    const r = this._range();
    const key = `${r.src}|${r.s.getTime()}|${r.e.getTime()}`;
    this._loading = true; this._render();
    try {
      if (!this._cache[key]) {
        this._cache[key] = await this._hass.callWS({
          type: "recorder/statistics_during_period",
          // Wider than the range: a litre drop after it still tells how much was used inside it.
          start_time: addDays(r.s, -45).toISOString(), end_time: addDays(r.e, 45).toISOString(),
          statistic_ids: [this._c.mileage, this._c.fuel],
          period: r.src, types: ["state", "change"],
        });
      }
      if (this._range().s.getTime() !== r.s.getTime()) return;
      this._data = this._aggregate(r, this._cache[key]);
      this._err = null;
    } catch (err) {
      this._err = err.message || String(err);
    }
    this._loading = false;
    this._render();
  }

  _aggregate(r, res) {
    const kmRows = res[this._c.mileage] || [], fRows = res[this._c.fuel] || [];
    const idx = (t) => { for (let i = 0; i < r.b.length; i++) if (t >= r.b[i].s && t < r.b[i].e) return i; return -1; };
    const line = [], byT = new Map();
    for (const f of fRows) {
      if (f.state == null) continue;
      const t = tsOf(f.start), i = idx(t);
      byT.set(t, { t, l: Number(f.state) });
      if (i >= 0) { r.b[i].fuelEnd = Number(f.state); line.push([tsOf(f.end || t), Number(f.state)]); }
    }
    for (const k of kmRows) {
      const q = byT.get(tsOf(k.start));
      if (q && k.state != null) q.km = Number(k.state);
    }
    const readings = [...byT.values()].filter((q) => q.km > 0 && Number.isFinite(q.l)).sort((x, y) => x.t - y.t);
    for (const st of cfcSpreadFuel(readings)) {
      const b = r.b[idx(st.t)];
      if (!b) continue;
      b.km += st.km; b.l += st.l;
      if (st.refuel) b.refuel++;
    }
    for (const b of r.b) b.cons = b.km > 0 ? (b.l / b.km) * 100 : null;
    const tot = r.b.reduce((a, b) => ({ km: a.km + b.km, l: a.l + b.l, refuel: a.refuel + b.refuel }), { km: 0, l: 0, refuel: 0 });
    tot.cons = tot.km > 0 ? (tot.l / tot.km) * 100 : null;
    return { r, tot, line };
  }

  _xLabel(r, b, i, n) {
    const f = this._f;
    if (r.unit === "month") return f.mon(b.s);
    if (r.unit === "week") return `${b.s.getDate()} ${f.mon(b.s)}`;
    if (n <= 7) return `${f.dayN(b.s)} ${b.s.getDate()}`;
    return b.s.getDate() === 1 || i === 0 ? `${b.s.getDate()} ${f.mon(b.s)}` : `${b.s.getDate()}`;
  }

  _geom(n) {
    const W = Math.max(260, (this._w || 400) - 32);
    const L = 30, R = 6, plot = W - L - R, band = plot / n;
    return { W, L, R, plot, band, cx: (i) => L + band * (i + 0.5) };
  }

  _axes(g, H, top, max, fmt) {
    const nice = (st) => { const p = Math.pow(10, Math.floor(Math.log10(st))); return [1, 1.5, 2, 2.5, 3, 4, 5].some((k) => Math.abs(st / p - k) < 1e-9); };
    const ticks = [5, 4, 3, 2].find((n) => nice(max / n)) || 4;
    let s = "";
    for (let k = 0; k <= ticks; k++) {
      const v = (max / ticks) * k, y = top + (H - top) * (1 - v / max);
      s += `<line x1="${g.L}" x2="${g.W - g.R}" y1="${y}" y2="${y}" class="grid"/><text x="${g.L - 6}" y="${y + 3.5}" class="yl">${fmt(v)}</text>`;
    }
    return s;
  }

  _xAxis(g, r, H) {
    const n = r.b.length, step = Math.ceil(n / Math.max(1, Math.floor(g.plot / 44)));
    return r.b.map((b, i) => (i % step === 0 ? `<text x="${g.cx(i)}" y="${H + 14}" class="xl">${this._xLabel(r, b, i, n)}</text>` : "")).join("");
  }

  _selBand(g, top, H) {
    return this._sel == null ? "" : `<rect x="${g.L + g.band * this._sel}" y="${top - 14}" width="${g.band}" height="${H - top + 14}" class="selband"/>`;
  }

  _hits(g, top, H, n) {
    let s = "";
    for (let i = 0; i < n; i++) s += `<rect data-i="${i}" x="${g.L + g.band * i}" y="${top - 14}" width="${g.band}" height="${H - top + 30}" class="hit"/>`;
    return s;
  }

  _bars(d, key, opts) {
    const r = d.r, n = r.b.length, g = this._geom(n), H = 150, top = 18;
    const vals = r.b.map((b) => b[key]);
    const max = niceMax(Math.max(0, ...vals.filter((v) => v != null)), opts.min);
    const bw = Math.min(28, Math.max(3, g.band * 0.68));
    const showLbl = g.band >= 22;
    let bars = "";
    r.b.forEach((b, i) => {
      const v = vals[i];
      if (v == null || v <= 0) return;
      const h = (H - top) * (v / max), x = g.cx(i) - bw / 2, y = H - h;
      const weak = opts.weak && opts.weak(b);
      bars += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(1, h)}" rx="${Math.min(4, bw / 3)}" fill="${opts.color(v, b)}" opacity="${weak ? 0.35 : 1}"/>`;
      if (showLbl) bars += `<text x="${g.cx(i)}" y="${y - 4}" class="dl">${opts.fmt(v)}</text>`;
    });
    return `<svg viewBox="0 0 ${g.W} ${H + 20}" width="100%">${this._selBand(g, top, H)}${this._axes(g, H, top, max, opts.axisFmt || opts.fmt)}${bars}${this._xAxis(g, r, H)}${this._hits(g, top, H, n)}</svg>`;
  }

  _fuelLine(d) {
    const r = d.r, n = r.b.length, g = this._geom(n), H = 130, top = 12, f = this._f;
    const pts = d.line.filter(([t]) => t > r.s.getTime() && t <= r.e.getTime() + 1);
    const max = niceMax(Math.max(10, ...pts.map((p) => p[1])), 10);
    const xOf = (t) => {
      for (let i = 0; i < n; i++) {
        const b = r.b[i];
        if (t <= b.e.getTime()) return g.L + g.band * (i + Math.max(0, Math.min(1, (t - b.s) / (b.e - b.s))));
      }
      return g.W - g.R;
    };
    const yOf = (v) => top + (H - top) * (1 - v / max);
    let path = "", area = "";
    if (pts.length) {
      let p = `M${xOf(pts[0][0])},${yOf(pts[0][1])}`;
      for (let k = 1; k < pts.length; k++) p += ` H${xOf(pts[k][0])} V${yOf(pts[k][1])}`;
      p += ` H${Math.min(xOf(Math.min(Date.now(), r.e.getTime())), g.W - g.R)}`;
      path = `<path d="${p}" class="fline"/>`;
      area = `<path d="${p} V${H} H${xOf(pts[0][0])} Z" class="farea"/>`;
    }
    this._fg = { g, r, pts, yOf, H };
    return `<div class="fwrap"><svg id="fsvg" viewBox="0 0 ${g.W} ${H + 20}" width="100%">
      ${this._selBand(g, top, H)}${this._axes(g, H, top, max, (v) => f.num(v))}${area}${path}${this._xAxis(g, r, H)}
      <g id="fhov" style="display:none"><line id="fhl" y1="${top}" y2="${H}" class="hline"/><circle id="fhc" r="4" class="hdot"/></g>
      ${this._hits(g, top, H, n)}</svg><div id="ftip" class="tip"></div></div>`;
  }

  _fuelHover(ev) {
    const fg = this._fg, sr = this.shadowRoot, svg = sr.querySelector("#fsvg");
    const hov = sr.querySelector("#fhov"), tip = sr.querySelector("#ftip");
    if (!fg || !svg) return;
    const hide = () => { hov.style.display = "none"; tip.style.display = "none"; };
    if (ev.type === "pointerleave") return hide();
    const rect = svg.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) * fg.g.W) / rect.width;
    const n = fg.r.b.length, pos = (x - fg.g.L) / fg.g.band;
    if (pos < 0 || pos >= n) return hide();
    const i = Math.floor(pos), b = fg.r.b[i];
    const t = b.s.getTime() + (pos - i) * (b.e - b.s);
    if (t > Date.now()) return hide();
    let v = null;
    for (const [pt, pv] of fg.pts) { if (pt <= t) v = pv; else break; }
    if (v == null) return hide();
    const y = fg.yOf(v), f = this._f, d = new Date(t);
    sr.querySelector("#fhl").setAttribute("x1", x);
    sr.querySelector("#fhl").setAttribute("x2", x);
    const c = sr.querySelector("#fhc"); c.setAttribute("cx", x); c.setAttribute("cy", y);
    hov.style.display = "";
    const when = `${f.dayS(d)} ${d.getDate()} ${f.mon(d)}${fg.r.src === "hour" ? " " + String(d.getHours()).padStart(2, "0") + ":00" : ""}`;
    tip.innerHTML = `<b>${f.num(v)} L</b><span>${when}</span>`;
    tip.style.display = "block";
    const px = (x * rect.width) / fg.g.W, py = (y * rect.height) / (fg.H + 20), tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(rect.width - tw, px - tw / 2))}px`;
    tip.style.top = `${Math.max(0, py - 44)}px`;
  }

  _bucketName(r, b) {
    const f = this._f;
    if (r.unit === "month") return `${f.monL(b.s)} ${b.s.getFullYear()}`;
    if (r.unit === "week") { const l = addDays(b.e, -1); return `${this._t.week_of} ${b.s.getDate()} ${f.mon(b.s)} – ${l.getDate()} ${f.mon(l)}`; }
    return `${f.dayS(b.s)} ${b.s.getDate()} ${f.mon(b.s)}`;
  }

  _render() {
    if (!this.shadowRoot || !this._c) return;
    const T = this._t, f = this._f, c = this._c;
    const r = this._range();
    const d = this._data && this._data.r.s.getTime() === r.s.getTime() && this._data.r.e.getTime() === r.e.getTime() ? this._data : null;
    const future = r.e > new Date();
    const t = d && d.tot;
    const sel = d && this._sel != null ? d.r.b[this._sel] : null;
    const detail = sel
      ? `<b>${this._bucketName(d.r, sel)}</b><span>${f.num(sel.km)} km</span><span>~${f.num(sel.l, 1)} L</span>
         <span>${sel.cons != null ? f.num(sel.cons, 1) + " L/100" : "–"}</span>${sel.refuel ? `<span>⛽ ${T.refuel}</span>` : ""}
         ${sel.fuelEnd != null ? `<span>${T.tank_lvl} ${f.num(sel.fuelEnd)} L</span>` : ""}`
      : `<span class="hint">${T.tap}</span>`;
    const modes = [["week", T.week], ["month", T.month], ["quarter", T.quarter], ["year", T.year], ["custom", T.dates]];

    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 16px; }
        .title { font-size:16px; font-weight:500; color:var(--secondary-text-color); }
        .seg { display:flex; background:var(--secondary-background-color); border-radius:10px; padding:3px; gap:2px; margin-top:12px; }
        .seg button { flex:1; border:none; background:none; padding:7px 4px; border-radius:8px; font:inherit; font-size:13px; color:var(--secondary-text-color); cursor:pointer; }
        .seg button.on { background:var(--card-background-color); color:var(--primary-text-color); font-weight:600; box-shadow:0 1px 3px rgba(0,0,0,.12); }
        .nav { display:flex; align-items:center; justify-content:space-between; margin:12px 0 4px; }
        .nav button { border:none; background:var(--secondary-background-color); color:var(--primary-text-color); width:36px; height:36px; border-radius:50%; font-size:20px; line-height:1; cursor:pointer; }
        .nav button:disabled { opacity:.3; cursor:default; }
        .nav button.today { display:block; width:auto; height:auto; margin:2px auto 0; padding:2px 6px; border-radius:6px; background:none; color:var(--primary-color); font:inherit; font-size:12px; }
        .lbl { font-size:15px; font-weight:600; color:var(--primary-text-color); text-transform:capitalize; text-align:center; }
        .dates { display:flex; gap:8px; align-items:center; justify-content:center; margin:8px 0 0; font-size:13px; color:var(--secondary-text-color); }
        .dates input { font:inherit; padding:6px 8px; border-radius:8px; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color); }
        .sum { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; margin:12px 0 4px; }
        .sum div { background:var(--secondary-background-color); border-radius:10px; padding:8px 6px; text-align:center; }
        .sum b { display:block; font-size:17px; color:var(--primary-text-color); font-variant-numeric:tabular-nums; }
        .sum span { font-size:11px; color:var(--secondary-text-color); }
        .detail { min-height:22px; display:flex; flex-wrap:wrap; gap:4px 12px; align-items:baseline; font-size:13px; color:var(--secondary-text-color); padding:10px 0 2px; }
        .detail b { color:var(--primary-text-color); font-weight:600; }
        .hint { font-style:italic; opacity:.8; }
        h4 { margin:14px 0 2px; font-size:13px; font-weight:500; color:var(--secondary-text-color); }
        .charts { transition:opacity .15s; } .charts.loading { opacity:.4; }
        svg { display:block; overflow:visible; }
        .grid { stroke:var(--divider-color); stroke-dasharray:3 3; }
        .yl { font-size:10px; fill:var(--secondary-text-color); text-anchor:end; }
        .xl { font-size:10px; fill:var(--secondary-text-color); text-anchor:middle; }
        .dl { font-size:10px; font-weight:600; fill:var(--primary-text-color); text-anchor:middle; opacity:.75; }
        .fline { fill:none; stroke:#4a90d9; stroke-width:2; }
        .farea { fill:#4a90d9; opacity:.14; stroke:none; }
        .selband { fill:var(--primary-color); opacity:.09; }
        .hit { fill:transparent; cursor:pointer; }
        .fwrap { position:relative; touch-action:pan-y; }
        .hline { stroke:var(--secondary-text-color); stroke-width:1; stroke-dasharray:3 3; opacity:.6; }
        .hdot { fill:#4a90d9; stroke:var(--card-background-color); stroke-width:2; }
        .tip { display:none; position:absolute; pointer-events:none; white-space:nowrap; padding:5px 9px; border-radius:8px; background:var(--card-background-color); box-shadow:0 2px 8px rgba(0,0,0,.18); font-size:12px; color:var(--secondary-text-color); }
        .tip b { color:var(--primary-text-color); font-size:14px; margin-right:6px; }
        .err { color:var(--error-color); font-size:13px; padding:8px 0; }
        .foot { font-size:11px; color:var(--secondary-text-color); margin-top:8px; }
      </style>
      <ha-card>
        <div class="title">${c.title || T.history}</div>
        <div class="seg">${modes.map(([k, l]) => `<button data-mode="${k}" class="${this._mode === k ? "on" : ""}">${l}</button>`).join("")}</div>
        ${this._mode === "custom" ? `<div class="dates"><input type="date" id="cs" value="${ymd(this._cs)}"> – <input type="date" id="ce" value="${ymd(this._ce)}"></div>` : ""}
        <div class="nav">
          <button id="prev" aria-label="${T.prev}">‹</button>
          <div><div class="lbl">${this._label(r)}</div>${!future && this._mode !== "custom" ? `<button class="today" id="today">${T.today_btn}</button>` : ""}</div>
          <button id="next" aria-label="${T.next}" ${future ? "disabled" : ""}>›</button>
        </div>
        <div class="sum">
          <div><b>${t ? f.num(t.km) : "–"}</b><span>${T.km}</span></div>
          <div><b>${t ? f.num(t.l) : "–"}</b><span>${T.litres}</span></div>
          <div><b>${t && t.cons != null ? f.num(t.cons, 1) : "–"}</b><span>${T.l100}</span></div>
          <div><b>${t ? t.refuel : "–"}</b><span>${T.refuels}</span></div>
        </div>
        <div class="detail">${detail}</div>
        ${this._err ? `<div class="err">${T.loading_err}: ${this._err}</div>` : ""}
        <div class="charts ${this._loading ? "loading" : ""}">
          ${d ? `
          <h4>${T.consumption}</h4>
          ${this._bars(d, "cons", { min: 8, color: (v) => consColor(v, c), fmt: (v) => f.num(v, 1), axisFmt: (v) => f.num(v), weak: (b) => b.km < c.min_km })}
          <h4>${T.distance}</h4>
          ${this._bars(d, "km", { min: 50, color: () => "#4a90d9", fmt: (v) => f.num(v) })}
          <h4>${T.tank}</h4>
          ${this._fuelLine(d)}` : `<div style="height:420px"></div>`}
        </div>
        <div class="foot">${T.hist_foot(c.min_km)}</div>
      </ha-card>`;

    const $ = (s) => this.shadowRoot.querySelector(s);
    this.shadowRoot.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
      this._mode = b.dataset.mode; this._sel = null;
      if (this._mode !== "custom") this._anchor = new Date();
      this._load();
    }));
    $("#prev").addEventListener("click", () => this._shift(-1));
    $("#next").addEventListener("click", () => this._shift(1));
    const today = $("#today");
    if (today) today.addEventListener("click", () => { this._anchor = new Date(); this._sel = null; this._load(); });
    const cs = $("#cs"), ce = $("#ce");
    if (cs) {
      const onDate = () => {
        const a = cs.value && new Date(cs.value + "T00:00"), b = ce.value && new Date(ce.value + "T00:00");
        if (a && b && a <= b) { this._cs = a; this._ce = b; this._sel = null; this._load(); }
      };
      cs.addEventListener("change", onDate); ce.addEventListener("change", onDate);
    }
    const fsvg = $("#fsvg");
    if (fsvg) for (const evn of ["pointermove", "pointerdown", "pointerleave"]) fsvg.addEventListener(evn, (e) => this._fuelHover(e));
    this.shadowRoot.querySelectorAll(".hit").forEach((h) => h.addEventListener("click", () => {
      const i = Number(h.dataset.i);
      this._sel = this._sel === i ? null : i;
      this._render();
    }));
  }
}

/* ------------------------------------------------------------------ */
/* car-trips-card                                                      */
/* ------------------------------------------------------------------ */
class CarTripsCard extends HTMLElement {
  static getStubConfig() { return { entity: "sensor.car_last_trip_consumption" }; }

  setConfig(config) {
    if (!config || !config.entity) throw new Error("car-trips-card: 'entity' is required");
    this._c = { title: null, attribute: "trips", page_size: 8, min_km: 15, good_below: 5.5, bad_above: 7, ...config };
    this._shown = this._c.page_size;
    this._sig = null;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
  }

  set hass(hass) {
    this._hass = hass;
    const st = hass.states[this._c.entity];
    const list = (st && (st.attributes[this._c.attribute] || st.attributes.viajes)) || [];
    if (list === this._list) return;
    this._list = list;
    const sig = JSON.stringify(list); // past trips can change too
    if (sig === this._sig) return;
    this._sig = sig;
    // Normalise English / Spanish keys
    this._trips = list.map((v) => ({
      end: v.fin || v.end, km: Number(v.km), litres: Number(v.litros != null ? v.litros : v.litres),
      l100: v.l100 == null || v.l100 === "None" ? null : Number(v.l100), refuel: isRefuel(v),
      est: isTrue(v.estimado) || isTrue(v.estimated),
      from: v.desde != null ? Number(v.desde) : v.from != null ? Number(v.from) : null,
      to: v.hasta != null ? Number(v.hasta) : v.to != null ? Number(v.to) : null,
    })).reverse();
    this._spread = this._trips.some((v) => !Number.isInteger(v.litres));
    this._render();
  }

  getCardSize() { return 6; }

  _level(v) {
    const T = CFC_STRINGS[cfcLang(this._hass, this._c)];
    if (v.refuel && v.est && v.l100 != null) return { cls: "fuel est", txt: "~" + this._f.num(v.l100, 1) };
    if (v.refuel && v.l100 == null) return { cls: "fuel", txt: T.refuel_pill };
    if (v.km < this._c.min_km || !(v.litres > 0) || v.l100 == null) {
      // Short trip: with spread litres there is still a value, shown greyed out as a rough guide.
      if (this._spread && v.l100 != null) return { cls: "na val", txt: "~" + this._f.num(v.l100, 1) };
      return { cls: "na", txt: T.short };
    }
    const cls = v.l100 < this._c.good_below ? "good" : v.l100 < this._c.bad_above ? "mid" : "bad";
    return { cls, txt: this._f.num(v.l100, 1) };
  }

  _render() {
    const lang = cfcLang(this._hass, this._c), T = CFC_STRINGS[lang];
    this._f = cfcFmt(lang === "es" ? "es-ES" : (this._hass && this._hass.locale && this._hass.locale.language) || "en");
    const f = this._f;
    const items = this._trips.slice(0, this._shown);
    const groups = [];
    for (const v of items) {
      const d = new Date(v.end), key = d.toDateString();
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, d, rows: [] }; groups.push(g); }
      g.rows.push(v);
    }
    const totals = {};
    for (const v of this._trips) {
      const k = new Date(v.end).toDateString();
      totals[k] = totals[k] || { km: 0, l: 0 };
      if (v.refuel && v.l100 == null) continue;
      totals[k].km += v.km; totals[k].l += v.litres;
    }
    const today = new Date().toDateString(), yest = new Date(Date.now() - 864e5).toDateString();
    const dayName = (g) => (g.key === today ? T.today : g.key === yest ? T.yesterday : f.dayL(g.d));

    const html = groups.map((g) => {
      const t = totals[g.key];
      const avg = t.km > 0 && t.l > 0 ? f.num((t.l / t.km) * 100, 1) + " L/100" : "";
      return `<div class="day"><div class="dayname">${dayName(g)} <span>${g.d.getDate()} ${f.mon(g.d)}</span></div>
        <div class="daytot">${f.num(t.km)} km${avg ? " · " + avg : ""}</div></div>
        ${g.rows.map((v) => {
          if (v.from != null && v.to != null) {
            // Refuel entry: litres added and the jump of the gauge.
            return `<div class="row"><div class="time">${f.hhmm(new Date(v.end))}</div>
              <div class="info"><div class="km">+${f.num(v.litres)} L</div><div class="l">${T.tank_lvl} ${f.num(v.from)} → ${f.num(v.to)} L</div></div>
              <div class="pill fuel">⛽ ${T.refuel_pill}</div></div>`;
          }
          const lv = this._level(v);
          return `<div class="row"><div class="time">${f.hhmm(new Date(v.end))}</div>
            <div class="info"><div class="km">${f.num(v.km)} km</div><div class="l">${v.refuel && v.l100 == null ? T.refilled : (this._spread ? "~" + f.num(v.litres, 1) : f.num(v.litres)) + " L" + (v.refuel ? " · ⛽ " + (v.est ? T.en_route : T.before) : "")}</div></div>
            <div class="pill ${lv.cls}">${lv.txt}${["good", "mid", "bad", "fuel est", "na val"].includes(lv.cls) ? "<small> L/100</small>" : ""}</div></div>`;
        }).join("")}`;
    }).join("");

    const rest = this._trips.length - this._shown;
    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 16px 16px 8px; }
        .head { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:4px; }
        .title { font-size:16px; font-weight:500; color:var(--secondary-text-color); }
        .count { font-size:12px; color:var(--secondary-text-color); }
        .day { display:flex; justify-content:space-between; align-items:baseline; padding:14px 0 6px; border-bottom:1px solid var(--divider-color); }
        .dayname { font-weight:600; font-size:14px; color:var(--primary-text-color); }
        .dayname span { font-weight:400; color:var(--secondary-text-color); margin-left:4px; }
        .daytot { font-size:12px; color:var(--secondary-text-color); }
        .row { display:flex; align-items:center; gap:12px; padding:10px 0; border-bottom:1px solid color-mix(in srgb, var(--divider-color) 50%, transparent); }
        .time { width:44px; font-size:13px; color:var(--secondary-text-color); font-variant-numeric:tabular-nums; }
        .info { flex:1; display:flex; flex-wrap:wrap; column-gap:10px; row-gap:2px; align-items:baseline; }
        .km { font-size:15px; font-weight:500; color:var(--primary-text-color); font-variant-numeric:tabular-nums; }
        .l { font-size:13px; color:var(--secondary-text-color); }
        .pill { min-width:64px; text-align:center; padding:4px 10px; border-radius:999px; font-size:14px; font-weight:600; font-variant-numeric:tabular-nums; }
        .pill small { font-size:10px; font-weight:500; opacity:.8; }
        .good { background:color-mix(in srgb, #2e9e5b 16%, transparent); color:#2e9e5b; }
        .mid { background:color-mix(in srgb, #e8a33a 18%, transparent); color:#c7841c; }
        .bad { background:color-mix(in srgb, #d9534f 16%, transparent); color:#d9534f; }
        .na { background:var(--secondary-background-color); color:var(--secondary-text-color); font-weight:400; font-size:12px; }
        .fuel { background:color-mix(in srgb, #4a90d9 16%, transparent); color:#4a90d9; font-size:12px; }
        .fuel.est { font-size:14px; }
        .na.val { font-size:14px; font-weight:500; opacity:.75; }
        .more { display:block; width:100%; margin:10px 0 4px; padding:10px; border:none; border-radius:10px; background:var(--secondary-background-color); color:var(--primary-color); font:inherit; font-size:14px; font-weight:500; cursor:pointer; }
        .foot { font-size:11px; color:var(--secondary-text-color); padding:8px 0 4px; }
        .empty { padding:16px 0; color:var(--secondary-text-color); }
      </style>
      <ha-card>
        <div class="head"><div class="title">${this._c.title || T.trips}</div>
          <div class="count">${Math.min(this._shown, this._trips.length)} ${T.of} ${this._trips.length}</div></div>
        ${html || `<div class="empty">${T.no_trips}</div>`}
        ${rest > 0 ? `<button class="more">${T.more(Math.min(rest, this._c.page_size))}</button>` : ""}
        <div class="foot">${T.trips_foot(this._c.min_km)}</div>
      </ha-card>`;
    const btn = this.shadowRoot.querySelector(".more");
    if (btn) btn.addEventListener("click", () => { this._shown += this._c.page_size; this._render(); });
  }
}

if (!customElements.get("car-fuel-history-card")) customElements.define("car-fuel-history-card", CarFuelHistoryCard);
if (!customElements.get("car-trips-card")) customElements.define("car-trips-card", CarTripsCard);
window.customCards = window.customCards || [];
window.customCards.push(
  { type: "car-fuel-history-card", name: "Car fuel history", description: "Fuel consumption, distance and tank level by date range", preview: false },
  { type: "car-trips-card", name: "Car trips", description: "Trips grouped by day with consumption", preview: false },
);
console.info(`%c CAR-FUEL-CARDS %c v${CFC_VERSION} `, "background:#4a90d9;color:#fff;font-weight:600", "background:#eee;color:#333");
