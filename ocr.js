// Cuentas P2P — «Agregar por captura»: lectura gratis en el propio teléfono con Tesseract.js (sin claves ni servicios pagos).
import { parseNum, caracasMs, dayKey, fixDateParts } from "./calc.js";

const TESS_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";

// ---------------- parser (puro, se prueba con node) ----------------
const MONTHS = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12,
  jan: 1, apr: 4, aug: 8, dec: 12 };
const KEYWORDS = /^(compra|venta|comprar|vender|completad[ao]|culminad[ao]|finalizad[ao]|cancelad[ao]|pago|m[oó]vil|movil|wally|zinli|bancaribe|banesco|mercantil|usdt|usd|ves|bs|precio|importe|monto|cantidad|orden|fecha|tasa|total|detalle|ver|estado|m[eé]todo|ordenes|órdenes|culminadas|en|curso|hoy|ayer|apolo|p2p|transferencia|banco|recibiste|enviaste|pagaste|tether)$/i;
const USERLIKE = /^@?[A-Za-z0-9][A-Za-z0-9_.\-]{2,40}(@[A-Za-z0-9.\-]+\.[a-z]{2,})?$/;
const ORDER_LABELED = /(?:orden|order|n[°ºo]\.?|nro\.?|#|id)\s*[:#]?\s*(\d{6,8})(?!\d)/i;
const ORDER_BARE = /(?<![\d.,:\/])(\d{6,8})(?![\d.,:\/])/;
const DATE_NUM = /(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/;
const DATE_TXT = /(\d{1,2})\s*(?:de\s+)?(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|apr|aug|dec)[a-z]*\.?\s*(?:de\s+)?(\d{4})?/i;
const DATE_TXT2 = /(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|apr|aug|dec)[a-z]*\.?\s+(\d{1,2}),?\s*(\d{4})?/i;
const TIME = /(?<![\d.,])(\d{1,2}):(\d{2})(?::\d{2})?(?![\d,])\s*(?:([ap])\.?\s*m\.?)?/i;
const NUM = /(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+,\d+|\d+\.\d+|\d+)/g;

function typeOf(s) {
  const m = s.match(/\b(compra|venta|comprar|vender|compraste|vendiste)\b/i);
  if (!m) return null;
  return /^compr/i.test(m[1]) ? "compra" : "venta";
}
export function methodOf(s) {
  if (/pago\s*m[oó0]v[il1]l|pagom[oó]vil|p\.\s*m[oó]vil|\bpm\b/i.test(s)) return "pm";
  if (/bancaribe/i.test(s)) return "bancaribe";
  if (/wally/i.test(s)) return "wally";
  if (/zinli/i.test(s)) return "zinli";
  if (/bancamiga/i.test(s)) return "bancamiga";
  if (/\bbnc\b|nacional de cr[eé]dito/i.test(s)) return "bnc";
  if (/banesco/i.test(s)) return "banesco";
  if (/mercantil|provincial|venezuela|tesoro|bicentenario|transferencia/i.test(s)) return "banco";
  return null;
}
function userOfLine(line) {
  const tok = line.replace(/[✓✔•·|]/g, " ").trim().split(/\s+/)[0] || "";
  const t = tok.replace(/^@/, "").replace(/[:,;]$/, "");
  if (!USERLIKE.test(t) || !/[a-z]/i.test(t) || KEYWORDS.test(t)) return null;
  if (/^\d/.test(t) && !/[a-z]{2}/i.test(t)) return null;
  if (/^(ene(ro)?|feb(rero)?|mar(zo)?|abr(il)?|may(o)?|jun(io)?|jul(io)?|ago(sto)?|sep(t(iembre)?)?|set(iembre)?|oct(ubre)?|nov(iembre)?|dic(iembre)?|jan|apr|aug|dec)\.?$/i.test(t)) return null;
  if (/[:\/]/.test(line.split(/\s+/)[0])) return null;
  // la línea no debe ser una etiqueta tipo "Precio 1.060,1"
  if (/\b(precio|importe|monto|fecha|orden|tasa|total|m[eé]todo|estado)\b/i.test(line)) return null;
  return t;
}
function dateOf(s, year) {
  let d = null, mo = null, y = null, m;
  if ((m = s.match(DATE_NUM))) { d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  else if ((m = s.match(DATE_TXT))) { d = +m[1]; mo = MONTHS[m[2].toLowerCase().slice(0, 3)]; y = m[3] ? +m[3] : year; }
  else if ((m = s.match(DATE_TXT2))) { mo = MONTHS[m[1].toLowerCase().slice(0, 3)]; d = +m[2]; y = m[3] ? +m[3] : year; }
  if (!d || !mo || mo > 12 || d > 31) return null;
  return { d, mo, y: y || year, raw: m[0] };
}
function timeOf(s) {
  const m = s.match(TIME);
  if (!m) return null;
  let h = +m[1]; const mi = +m[2];
  if (h > 23 || mi > 59) return null;
  if (m[3]) { const pm = m[3].toLowerCase() === "p"; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  return { h, mi, raw: m[0] };
}

/** Saca los números de una línea con su etiqueta de moneda. */
function numbersOf(line, skip) {
  let s = line;
  for (const k of skip) if (k) s = s.split(k).join(" ");
  const out = [];
  let m;
  NUM.lastIndex = 0;
  while ((m = NUM.exec(s))) {
    const before = s.slice(Math.max(0, m.index - 5), m.index).toLowerCase();
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 6).toLowerCase();
    let tag = null;
    if (/^\s*usdt/.test(after) || /usdt\s*$/.test(before)) tag = "usdt";
    else if (/^\s*(bs|ves)/.test(after) || /(bs\.?|ves)\s*$/.test(before)) tag = "bs";
    else if (/^\s*(usd|\$)/.test(after) || /(usd|\$)\s*$/.test(before)) tag = "usd";
    const v = parseNum(m[0], "bs");
    if (Number.isFinite(v)) out.push({ v, raw: m[0], tag });
  }
  return out;
}

function analyzeBlock(lines, idxs, year, confOf) {
  const row = { order: "", type: null, price: null, usdt: null, method: null, user: "", at: null, status: "completada", src: {} };
  const text = lines.join("\n");
  const firstIdx = (re) => lines.findIndex((l) => re.test(l));
  // orden
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(ORDER_LABELED) || lines[i].match(ORDER_BARE);
    if (m) { row.order = m[1]; row.src.order = idxs[i]; break; }
  }
  // tipo, estado, método
  for (let i = 0; i < lines.length; i++) { const t = typeOf(lines[i]); if (t) { row.type = t; row.src.type = idxs[i]; break; } }
  if (/cancelad|expirad|rechazad|anulad/i.test(text)) row.status = "cancelada";
  for (let i = 0; i < lines.length; i++) { const me = methodOf(lines[i]); if (me) { row.method = me; row.src.method = idxs[i]; break; } }
  // usuario
  for (let i = 0; i < lines.length; i++) { const u = userOfLine(lines[i]); if (u && u !== row.order) { row.user = u; row.src.user = idxs[i]; break; } }
  // fecha y hora
  let date = null, time = null;
  for (let i = 0; i < lines.length && !date; i++) { const d = dateOf(lines[i], year); if (d) { date = d; row.src.at = idxs[i]; } }
  // la hora: primero en la línea de la fecha, luego en las demás (sin la barra de estado del teléfono)
  const dl = row.src.at != null ? idxs.indexOf(row.src.at) : -1;
  if (dl >= 0) time = timeOf(lines[dl].replace(DATE_NUM, " "));
  for (let i = 0; i < lines.length && !time; i++) { if (/%/.test(lines[i])) continue; const t = timeOf(lines[i].replace(DATE_NUM, " ")); if (t && (/[ap]\.?\s*m/i.test(lines[i]) || dateOf(lines[i], year))) time = t; }
  if (date) { const fx = fixDateParts({ y: date.y, mo: date.mo, d: date.d, h: time ? time.h : 12, mi: time ? time.mi : 0 }); row.at = fx.at; row.dateFixed = fx.adjusted; row.dateOdd = fx.adjusted || !fx.ok; }
  row.noTime = !time;
  // números
  const all = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const skip = [row.order, date?.raw, time?.raw];
    const tm = l.match(TIME); if (tm && (date && l.includes(date.raw) || /[ap]\.?\s*m/i.test(l) || /^\s*\d{1,2}:\d{2}/.test(l))) skip.push(tm[0]);
    const label = /precio|tasa/i.test(l) ? "precio" : /importe|cantidad|monto|total/i.test(l) ? "importe" : null;
    for (const n of numbersOf(l, skip)) all.push({ ...n, line: i, label });
  }
  // un número en la línea siguiente a una etiqueta sola ("Precio" ↵ "1.060,1")
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^(precio|tasa)\s*:?$/i.test(lines[i].trim())) all.filter((n) => n.line === i + 1).forEach((n) => (n.label = n.label || "precio"));
    if (/^(importe|cantidad|monto)\s*:?$/i.test(lines[i].trim())) all.filter((n) => n.line === i + 1).forEach((n) => (n.label = n.label || "importe"));
  }
  const usdtC = all.filter((n) => n.tag === "usdt" && n.v > 0);
  if (usdtC.length) {
    const pick = usdtC.find((n) => n.label === "importe") || usdtC[0];
    row.usdt = pick.v; row.src.usdt = idxs[pick.line];
  }
  const isUSD = row.method === "wally" || row.method === "zinli";
  const isVES = row.method && !isUSD;
  const others = all.filter((n) => n.tag !== "usdt" && n.v > 0);
  const priceRange = (v) => (isUSD ? v >= 0.8 && v <= 1.3 : isVES ? v >= 100 && v <= 20000 : (v >= 0.8 && v <= 1.3) || (v >= 100 && v <= 20000));
  let price = null;
  // 1) el que coincide con total = USDT × precio
  if (row.usdt) {
    for (const p of others) if (priceRange(p.v)) for (const t of others) if (t !== p && Math.abs(t.v - row.usdt * p.v) <= Math.max(0.02, t.v * 0.01)) { price = price || p; }
  }
  // 2) el que está en la línea de «Precio»
  price = price || others.find((n) => n.label === "precio" && priceRange(n.v));
  // 3) el primero con rango de precio
  price = price || others.find((n) => priceRange(n.v) && n.label !== "importe");
  if (price) { row.price = price.v; row.src.price = idxs[price.line]; }
  if (!row.method && row.price) row.method = row.price < 5 ? "wally" : "pm";
  // si no hay USDT pero sí total en Bs/USD
  if (!row.usdt && row.price) {
    const tot = others.find((n) => n !== price && n.v > row.price * 1.2 && (n.label === "importe" || n.tag === "bs" || n.tag === "usd"));
    if (tot) { row.usdt = Math.round((tot.v / row.price) * 10000) / 10000; row.src.usdt = idxs[tot.line]; row.usdtFromTotal = true; }
  }
  // banderas: faltantes o poco confiables
  row.flags = {};
  for (const f of ["order", "type", "price", "usdt", "method", "user", "at"]) {
    const missing = f === "user" ? !row.user : f === "order" ? !row.order : row[f] == null;
    const low = !missing && confOf && row.src[f] != null && confOf(row.src[f]) < 65;
    if (missing || low || (f === "usdt" && row.usdtFromTotal) || (f === "at" && (row.noTime || row.dateOdd))) row.flags[f] = missing ? "falta" : "revisar";
  }
  return row;
}

/** Arregla confusiones típicas del lector: O→0 y l/I→1 dentro de números, "USD T"→"USDT". */
export function normalizeOcr(l) {
  return String(l).replace(/\s+/g, " ")
    .replace(/(?<![A-Za-z])[\dOoIl|]{6,8}(?![A-Za-z\d])/g, (t) => ((t.match(/\d/g) || []).length >= 4 ? t.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1") : t))
    .replace(/(?<=[\d.,])[oO](?=[\d.,]|$|\s)|(?<=\s|^)[oO](?=[.,]\d)/g, "0")
    .replace(/(?<=\d)[oO](?=\d)/g, "0")
    .replace(/(?<=[\d.,])[lI|](?=[\d.,])/g, "1")
    .replace(/(?<=\d[.,]\d*)[lI|](?=\s|$)/g, "1")
    .replace(/\bU\s?S\s?D\s?T\b/gi, "USDT")
    .replace(/(\d)\s+,\s*(\d)/g, "$1,$2")
    .trim();
}

/** Convierte el texto leído de capturas de «Órdenes → Culminadas» en filas. */
export function parseApoloText(text, { year, lineConf } = {}) {
  year = year || Number(dayKey(Date.now()).slice(0, 4));
  const rawLines = String(text || "").split(/\r?\n/);
  const lines = [], idxs = [];
  rawLines.forEach((l, i) => { const t = normalizeOcr(l); if (t) { lines.push(t); idxs.push(i); } });
  const confOf = lineConf ? (i) => (lineConf[i] ?? 100) : null;
  let anchors = [];
  lines.forEach((l, i) => { if (ORDER_LABELED.test(l) || ORDER_BARE.test(l)) anchors.push(i); });
  if (!anchors.length) lines.forEach((l, i) => { if (typeOf(l)) anchors.push(i); });
  if (!anchors.length) return [];
  // separar en tarjetas: probar desplazamientos y quedarse con el que da tarjetas más completas
  const diffs = anchors.slice(1).map((a, i) => a - anchors[i]).sort((a, b) => a - b);
  const p = diffs.length ? diffs[Math.floor(diffs.length / 2)] : lines.length;
  const maxOff = Math.min(Math.max(0, p - 1), anchors[0], 8);
  let best = null;
  for (let off = 0; off <= maxOff; off++) {
    const blocks = anchors.map((a, k) => {
      const s = Math.max(0, a - off), e = k + 1 < anchors.length ? Math.max(s + 1, anchors[k + 1] - off) : lines.length;
      return { lines: lines.slice(s, e), idxs: idxs.slice(s, e) };
    });
    let score = 0;
    for (const b of blocks) {
      const t = b.lines.join("\n");
      const types = b.lines.filter((l) => typeOf(l)).length;
      const users = b.lines.filter((l) => userOfLine(l)).length;
      const usdts = (t.match(/usdt/gi) || []).length;
      score += (types === 1 ? 3 : 0) + (users === 1 ? 2 : 0) + (usdts >= 1 ? 1 : 0) + (dateOf(t, year) ? 1 : 0) + (methodOf(t) ? 1 : 0);
    }
    if (!best || score > best.score) best = { score, blocks };
  }
  const rows = best.blocks.map((b) => analyzeBlock(b.lines, b.idxs, year, confOf));
  // quitar repetidas (dos capturas que se solapan)
  const seen = new Set();
  return rows.filter((r) => { if (!r.order) return true; if (seen.has(r.order)) return false; seen.add(r.order); return true; });
}

// ---------------- lectura en el teléfono ----------------
let tessPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tessPromise) return tessPromise;
  tessPromise = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = TESS_URL; s.async = true;
    s.onload = () => (window.Tesseract ? res(window.Tesseract) : rej(new Error("No cargó el lector")));
    s.onerror = () => { tessPromise = null; rej(new Error("No se pudo descargar el lector (revisa tu internet)")); };
    document.head.appendChild(s);
  });
  return tessPromise;
}

/** Agranda ×2, pasa a gris, invierte si la captura es oscura y sube el contraste. */
export async function preprocess(file) {
  const bmp = await (window.createImageBitmap ? createImageBitmap(file) : new Promise((res, rej) => {
    const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = URL.createObjectURL(file);
  }));
  const w0 = bmp.width, h0 = bmp.height;
  let sc = 2;
  const MAXPX = 14e6;
  if (w0 * h0 * sc * sc > MAXPX) sc = Math.max(1, Math.sqrt(MAXPX / (w0 * h0)));
  const w = Math.round(w0 * sc), h = Math.round(h0 * sc);
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = "high";
  cx.drawImage(bmp, 0, 0, w, h);
  const im = cx.getImageData(0, 0, w, h), d = im.data;
  const hist = new Uint32Array(256);
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; d[i] = g; hist[g]++; sum += g; }
  const n = d.length / 4, mean = sum / n, dark = mean < 110;
  // estiramiento de contraste (percentiles 2 % y 98 %)
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.02) { hi = v; break; } }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    let g = ((d[i] - lo) * 255) / span; g = g < 0 ? 0 : g > 255 ? 255 : g;
    if (dark) g = 255 - g;
    // curva tipo umbral suave: aclara el fondo y oscurece el texto
    g = 255 / (1 + Math.exp(-(g - 150) / 22));
    d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  if (bmp.close) bmp.close();
  return cv;
}

/** Lee varias capturas. onProgress(0..1, texto). Devuelve {rows, text}. */
export async function readScreenshots(files, onProgress = () => {}) {
  onProgress(0, "Descargando el lector (solo la primera vez)…");
  const T = await loadTesseract();
  let cur = 0;
  const worker = await T.createWorker("spa+eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text") onProgress((cur + m.progress) / files.length, `Leyendo captura ${cur + 1} de ${files.length}… ${Math.round(m.progress * 100)}%`);
      else if (/load|initializ/i.test(m.status || "")) onProgress(0, "Preparando el lector… " + Math.round((m.progress || 0) * 100) + "%");
    },
  });
  try {
    await worker.setParameters({ preserve_interword_spaces: "1" });
    const all = [];
    let text = "";
    for (cur = 0; cur < files.length; cur++) {
      onProgress(cur / files.length, `Preparando captura ${cur + 1} de ${files.length}…`);
      const cv = await preprocess(files[cur]);
      const { data } = await worker.recognize(cv);
      const lineConf = [];
      // confianza por línea en el mismo orden que el texto
      (data.lines || []).forEach((ln) => lineConf.push(ln.confidence));
      const rows = parseApoloText(data.text, { lineConf: alignConf(data.text, data.lines || []) });
      rows.forEach((r) => (r.file = cur + 1));
      all.push(...rows);
      text += `\n--- captura ${cur + 1} ---\n` + data.text;
    }
    onProgress(1, "Listo");
    const seen = new Set();
    return { rows: all.filter((r) => !r.order || (!seen.has(r.order) && seen.add(r.order))), text };
  } finally {
    try { await worker.terminate(); } catch {}
  }
}
function alignConf(text, lines) {
  const raw = String(text).split(/\r?\n/);
  const out = [];
  let j = 0;
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i].trim();
    if (!t) continue;
    while (j < lines.length && !lines[j].text.trim()) j++;
    out[i] = j < lines.length ? lines[j].confidence : 100;
    j++;
  }
  return out;
}
