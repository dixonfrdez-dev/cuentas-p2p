// Cuentas P2P — lector del texto copiado de Syklo (sin IA, funciona sin internet). Puro: se prueba con node.
import { caracasMs } from "./calc.js";

/** Número en formato venezolano: "." miles, "," decimal. "9.830,49"→9830.49 · "1.089"→1089 · "9,03"→9.03 */
export function numVE(raw) {
  let s = String(raw ?? "").replace(/[^\d.,-]/g, "");
  if (!s) return NaN;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(/,(?=.*,)/g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

const CRYPTO = /\b(USDC|USDT)\b/i;
const curOfTxt = (t) => (CRYPTO.test(t) ? "CRYPTO" : /\b(VES|BS\.?|BOL[IÍ]VARES)\b/i.test(t) ? "VES" : /\bUSD\b|\$/i.test(t) ? "USD" : null);
const cleanUser = (s) => String(s || "").replace(/[\u2600-\u27BF\u{1F000}-\u{1FAFF}\uFE0F\u200D✅✔️]/gu, "").replace(/\s+/g, " ").trim();

const HEAD = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*[-–—]\s*([A-Za-z0-9]+)\s*$/;

/** Valor de una etiqueta: en la misma línea ("Monto enviado: 9,03 USDC") o en la siguiente línea no vacía. */
function valueOf(lines, re) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (!m) continue;
    const rest = lines[i].slice(m.index + m[0].length).replace(/^\s*:?\s*/, "").trim();
    if (rest) return rest;
    for (let j = i + 1; j < lines.length; j++) if (lines[j].trim()) return lines[j].trim();
  }
  return "";
}

/** Convierte el texto pegado (uno o varios bloques) en filas para la tabla de revisión. */
export function parseSykloText(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  const blocks = [];
  let cur = null;
  for (const ln of lines) {
    const h = ln.match(HEAD);
    if (h) { cur = { head: h, lines: [] }; blocks.push(cur); }
    else if (cur) cur.lines.push(ln);
  }
  return blocks.map(({ head, lines: L }) => {
    const [, d, mo, y, hh, mi, id] = head;
    const flags = {};
    const at = caracasMs(+y, +mo, +d, +hh, +mi);
    const body = L.join("\n");
    const statusLine = L.map((s) => s.trim()).find((s) => /transacci[oó]n|completad|cancelad|expirad|proceso|pendiente|disputa|rechazad/i.test(s) && !/:\s*$/.test(s)) || "";
    const status = /completad/i.test(statusLine) ? "completada" : /cancelad/i.test(statusLine) ? "cancelada" : statusLine ? statusLine.replace(/^transacci[oó]n\s*/i, "").toLowerCase() || "otra" : "desconocido";
    const user = cleanUser(valueOf(L, /contraparte/i));
    const sent = valueOf(L, /monto\s+enviado/i), recv = valueOf(L, /monto\s+recibido/i), pr = valueOf(L, /precio/i);
    const sentCur = curOfTxt(sent), recvCur = curOfTxt(recv);
    let type = null, cryptoTxt = "", fiatTxt = "", fiatCur = null;
    if (sentCur === "CRYPTO" && recvCur && recvCur !== "CRYPTO") { type = "venta"; cryptoTxt = sent; fiatTxt = recv; fiatCur = recvCur; }
    else if (recvCur === "CRYPTO" && sentCur && sentCur !== "CRYPTO") { type = "compra"; cryptoTxt = recv; fiatTxt = sent; fiatCur = sentCur; }
    else flags.type = true;
    const shownQty = numVE(cryptoTxt), total = numVE(fiatTxt);
    let price = numVE(pr);
    if (!(price > 0) && total > 0 && shownQty > 0) { price = total / shownQty; flags.price = true; }
    let usdt = price > 0 && total > 0 ? Math.round((total / price) * 1e4) / 1e4 : shownQty;
    if (!(usdt > 0)) { usdt = NaN; flags.usdt = true; }
    if (shownQty > 0 && usdt > 0 && Math.abs(usdt - shownQty) > 0.01) flags.usdt = true;
    if (!(price > 0)) flags.price = true;
    if (!user) flags.user = true;
    return { type, usdt, price, total: total > 0 ? total : null, shownQty: shownQty > 0 ? shownQty : null, cur: fiatCur, user, order: id, at, status, platform: "syklo", flags, raw: [head[0], ...L].join("\n").trim(), _body: body };
  }).map(({ _body, ...r }) => r);
}
