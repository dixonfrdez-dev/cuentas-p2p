// Cuentas P2P — cálculos puros (sin Firebase ni pantalla). Se prueban con node.
export const TZ = "America/Caracas";
export const EPS = 1e-6;

export const METHODS = {
  pm: { label: "Pago Móvil", cur: "VES" },
  bancaribe: { label: "Bancaribe", cur: "VES" },
  banco: { label: "Otro banco / transferencia", cur: "VES" },
  wally: { label: "Wally", cur: "USD" },
  zinli: { label: "Zinli", cur: "USD" },
};
export const curOf = (method) => (METHODS[method] || METHODS.pm).cur;

export const DEFAULT_CFG = {
  apoloPct: 0.002, apoloAuto: true,
  pmPct: 0.003, pmMin: 14,
  capitalInicial: 0, incluirGanancia: true,
  metaBs: 0, metaUsdt: 0,
  loteViejoH: 6, sonido: true, gananciaDia: "venta",
  bsInicial: 0, wallyInicial: 0,
};

/** Lee números con coma o punto.
 *  mode "bs": el punto es separador de miles ("1.060,1" = 1060,1; "20.600" = 20600; "1.060,100" = 1060,1)
 *  mode "dec": el punto también es decimal ("9.81" = 9,81; "1,049" = 1,049) */
export function parseNum(raw, mode = "dec") {
  let s = String(raw ?? "").trim().replace(/\s|\$|bs\.?|usdt|usd|ves/gi, "");
  if (!s) return NaN;
  if (s.includes(",")) {
    s = s.replace(/\./g, "").replace(/,(?=.*,)/g, "").replace(",", ".");
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, "");
  } else if (mode === "bs" && /^\d{1,3}\.\d{3}$/.test(s)) {
    s = s.replace(".", "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export const fmt = (n, d = 2) => (Number(n) || 0).toLocaleString("es-VE", { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtQ = (n, d = 4) => (Number(n) || 0).toLocaleString("es-VE", { minimumFractionDigits: 0, maximumFractionDigits: d });
export const money = (n, cur, d = 2) => (cur === "USD" ? (n < 0 ? "−$" : "$") + fmt(Math.abs(n), d) : (n < 0 ? "−Bs " : "Bs ") + fmt(Math.abs(n), d));
export const signed = (n, cur, d = 2) => (n >= 0 ? "+" : "") + money(n, cur, d);

// ---------- fechas en hora de Venezuela ----------
export const dayKey = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
export const hourOf = (ms) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date(ms)));
export function weekStartKey(ms) {
  const [y, m, d] = dayKey(ms).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  return dt.toISOString().slice(0, 10);
}
/** period: hoy | semana | mes | todo | "YYYY-MM-DD" (un día exacto) */
export function inPeriod(ms, period, now = Date.now()) {
  if (!period || period === "todo") return true;
  const k = dayKey(ms);
  if (/^\d{4}-\d{2}-\d{2}$/.test(period)) return k === period;
  if (period === "hoy") return k === dayKey(now);
  if (period === "semana") return k >= weekStartKey(now) && k <= dayKey(now);
  if (period === "mes") return k.slice(0, 7) === dayKey(now).slice(0, 7);
  return true;
}
/** Fecha/hora local de Caracas (UTC-4 fijo) → ms */
export const caracasMs = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h + 4, mi);

// ---------- comisiones ----------
export function apoloFeeOf(op, cfg = DEFAULT_CFG) {
  if (op.apoloFee != null && op.apoloFee !== "" && Number.isFinite(Number(op.apoloFee))) return Number(op.apoloFee);
  return cfg.apoloAuto === false ? 0 : (Number(op.usdt) || 0) * cfg.apoloPct;
}
export function pmFee(amountBs, cfg = DEFAULT_CFG) {
  return amountBs > 0 ? Math.max(cfg.pmMin, amountBs * cfg.pmPct) : 0;
}
/** Comisión bancaria: SOLO cuando compras USDT pagando por Pago Móvil. Una sola vez por orden. */
export function bankFeeOf(op, cfg = DEFAULT_CFG) {
  if (op.type !== "compra" || op.method !== "pm") return 0;
  if (op.bankFee != null && op.bankFee !== "" && Number.isFinite(Number(op.bankFee))) return Number(op.bankFee);
  return pmFee((Number(op.usdt) || 0) * (Number(op.price) || 0), cfg);
}

/** Ganancia de cerrar `take` USDT de un lote con una compra a `pb`.
 *  = take·(Pventa − Pcompra) − comisión banco (su parte) − Apolo de la venta (valorada a Pventa) − Apolo de la compra (valorada a Pcompra) */
export function pieceGain({ take, ps, pb, saleFeeRate, bankShare, buyFeeShare }) {
  return take * (ps - pb) - bankShare - saleFeeRate * take * ps - buyFeeShare * pb;
}

/** Precio máximo de recompra para no perder (sin contar el mínimo fijo del banco). */
export function breakEven(ps, saleFeeRate, cfg = DEFAULT_CFG, method = "bancaribe") {
  const bank = method === "pm" ? cfg.pmPct : 0;
  return (ps * (1 - saleFeeRate)) / (1 + cfg.apoloPct + bank);
}

export function sortOps(ops) {
  const rank = { venta: 0, gasto: 1, compra: 2 };
  return [...ops].sort((a, b) => (a.at || 0) - (b.at || 0) || (rank[a.type] ?? 3) - (rank[b.type] ?? 3));
}

/** Motor de lotes: cada venta abre un lote; cada compra cierra lotes abiertos de la misma moneda (VES o USD),
 *  del más viejo al más nuevo. Los gastos/retiros sacan USDT de un lote sin ganancia ni pérdida. */
export function computeLots(ops, cfg = DEFAULT_CFG) {
  const lots = [];
  const info = {};
  const realized = []; // {at, cur, gain, lotN, opId}
  let n = 0;
  for (const op of sortOps(ops)) {
    const cur = curOf(op.method);
    const usdt = Number(op.usdt) || 0;
    const price = Number(op.price) || 0;
    if (op.type === "venta") {
      n++;
      const fee = apoloFeeOf(op, cfg);
      const lot = { n, opId: op.id, op, cur, usdt, remaining: usdt, ps: price, saleFee: fee, saleFeeRate: usdt > 0 ? fee / usdt : 0,
        pieces: [], gastos: [], gain: 0, openedAt: op.at, closedAt: null, user: op.user || "" };
      lots.push(lot);
      info[op.id] = { kind: "venta", lotN: n, cur, total: usdt * price, fee, outUSDT: usdt + fee };
    } else if (op.type === "gasto") {
      let lot = lots.find((l) => l.n === Number(op.lotN));
      if (!lot || lot.remaining < EPS) lot = lots.find((l) => l.remaining > EPS && (!op.method || l.cur === cur));
      const take = lot ? Math.min(lot.remaining, usdt) : 0;
      if (lot) {
        lot.remaining -= take;
        lot.gastos.push({ opId: op.id, take, at: op.at, bs: Number(op.bs) || take * lot.ps, label: op.label || "" });
        if (lot.remaining < EPS) { lot.remaining = 0; lot.closedAt = lot.closedAt || op.at; }
      }
      info[op.id] = { kind: "gasto", lotN: lot?.n ?? null, take, cur: lot?.cur || cur, value: Number(op.bs) || (lot ? take * lot.ps : 0) };
    } else if (op.type === "compra") {
      const total = usdt * price;
      const bank = bankFeeOf(op, cfg);
      const fee = apoloFeeOf(op, cfg);
      let left = usdt;
      const pieces = [];
      for (const lot of lots) {
        if (left < EPS) break;
        if (lot.cur !== cur || lot.remaining < EPS) continue;
        const take = Math.min(lot.remaining, left);
        const share = usdt > 0 ? take / usdt : 0;
        const bankShare = bank * share, buyFeeShare = fee * share;
        const gain = pieceGain({ take, ps: lot.ps, pb: price, saleFeeRate: lot.saleFeeRate, bankShare, buyFeeShare });
        lot.remaining -= take;
        lot.gain += gain;
        const closed = lot.remaining < EPS;
        if (closed) { lot.remaining = 0; lot.closedAt = op.at; }
        const piece = { opId: op.id, lotN: lot.n, take, gain, bankShare, buyFeeShare, pb: price, at: op.at, closesLot: closed, user: op.user || "" };
        lot.pieces.push(piece);
        pieces.push(piece);
        realized.push({ at: cfg.gananciaDia === "compra" ? op.at : lot.openedAt, buyAt: op.at, cur, gain, lotN: lot.n, opId: op.id, take, ps: lot.ps });
        left -= take;
      }
      info[op.id] = { kind: "compra", cur, total, bank, paid: total + bank, fee, inUSDT: usdt - fee, pieces, sinLote: left > EPS ? left : 0 };
    }
  }
  for (const l of lots) l.closed = l.remaining < EPS;
  return { lots, info, realized, cfgDia: cfg.gananciaDia || "venta" };
}

export function lotBreakEven(lot, cfg = DEFAULT_CFG) {
  if (lot.cur === "USD") return { usd: breakEven(lot.ps, lot.saleFeeRate, cfg, "wally") };
  return { pm: breakEven(lot.ps, lot.saleFeeRate, cfg, "pm"), bancaribe: breakEven(lot.ps, lot.saleFeeRate, cfg, "bancaribe") };
}

/** Totales de un período (y opcionalmente de una moneda). */
export function periodTotals(ops, res, period, cur = null, now = Date.now()) {
  const t = { gainVES: 0, gainUSD: 0, ventas: 0, compras: 0, ventasUSDT: 0, comprasUSDT: 0, nOps: 0, cierres: 0 };
  for (const r of res.realized) if (inPeriod(r.at, period, now) && (!cur || r.cur === cur)) { if (r.cur === "USD") t.gainUSD += r.gain; else t.gainVES += r.gain; }
  for (const op of ops) {
    if (!inPeriod(op.at, period, now)) continue;
    if (cur && curOf(op.method) !== cur) continue;
    if (op.type === "venta") { t.ventasUSDT += Number(op.usdt) || 0; t.nOps++; }
    if (op.type === "compra") { t.comprasUSDT += Number(op.usdt) || 0; t.nOps++; }
  }
  for (const l of res.lots) if (l.closedAt && l.pieces.length && inPeriod(res.cfgDia === "compra" ? l.closedAt : l.openedAt, period, now) && (!cur || l.cur === cur)) t.cierres++;
  return t;
}

/** Capital: inicial + ganancias (si se incluyen, pasadas a USDT con el precio de venta del lote) − gastos/retiros. */
export function capital(ops, res, cfg = DEFAULT_CFG) {
  let gainUSDT = 0;
  for (const r of res.realized) gainUSDT += r.cur === "USD" ? r.gain : (r.ps > 0 ? r.gain / r.ps : 0);
  const gastos = ops.filter((o) => o.type === "gasto").reduce((a, o) => a + (Number(o.usdt) || 0), 0);
  const enLotes = res.lots.reduce((a, l) => a + l.remaining, 0);
  const total = (Number(cfg.capitalInicial) || 0) + (cfg.incluirGanancia ? gainUSDT : 0) - gastos;
  return { inicial: Number(cfg.capitalInicial) || 0, gainUSDT, gastos, total, enLotes, disponible: total - enLotes };
}

/** Bs que deberías tener en el banco: inicial (que no es del negocio) + ventas cobradas en Bs − compras pagadas (con comisión) − gastos en Bs. */
export function bsEsperados(ops, res, cfg = DEFAULT_CFG) {
  let v = Number(cfg.bsInicial) || 0, ventas = 0, compras = 0, comis = 0, gastos = 0;
  for (const op of ops) {
    const i = res.info[op.id];
    if (!i) continue;
    if (op.type === "venta" && i.cur === "VES") ventas += i.total;
    if (op.type === "compra" && i.cur === "VES") { compras += i.total; comis += i.bank; }
    if (op.type === "gasto" && i.cur === "VES") gastos += i.value;
  }
  v += ventas - compras - comis - gastos;
  return { esperado: v, ventas, compras, comis, gastos, inicial: Number(cfg.bsInicial) || 0 };
}

/** Cuadre Apolo (USDT) y Wally/Zinli (USD). */
export function cuadreSaldos(ops, res, cfg = DEFAULT_CFG) {
  let apolo = Number(cfg.capitalInicial) || 0, wally = Number(cfg.wallyInicial) || 0;
  for (const op of ops) {
    const i = res.info[op.id];
    if (!i) continue;
    if (op.type === "venta") { apolo -= i.outUSDT; if (i.cur === "USD") wally += i.total; }
    if (op.type === "compra") { apolo += i.inUSDT; if (i.cur === "USD") wally -= i.total; }
  }
  return { apolo, wally };
}

/** Cuánto puedo publicar en un anuncio de compra. */
export function cuantoPublicar({ saldo, price, method }, ops, res, cfg = DEFAULT_CFG) {
  const pm = method === "pm";
  let max = 0;
  if (saldo > 0 && price > 0) {
    max = pm ? Math.min(saldo / (price * (1 + cfg.pmPct)), (saldo - cfg.pmMin) / price) : saldo / price;
    max = Math.max(0, max);
  }
  const pendiente = res.lots.filter((l) => l.cur === "VES").reduce((a, l) => a + l.remaining, 0);
  const lim = Math.floor(max * 0.99 * 100) / 100;
  const pend2 = Math.round(pendiente * 100) / 100;
  const sugerido = pendiente > EPS && pend2 <= lim ? pend2 : lim;
  const pagar = sugerido * price + (pm ? pmFee(sugerido * price, cfg) : 0);
  return { max, pendiente, sugerido, pagar, sobra: saldo - pagar };
}

/** Costo real por USDT recibido al comprar. */
export function costoReal({ price, method, q, sellPrice }, cfg = DEFAULT_CFG) {
  const total = q * price;
  const bank = method === "pm" ? pmFee(total, cfg) : 0;
  const recibidos = q * (1 - cfg.apoloPct);
  const costo = recibidos > 0 ? (total + bank) / recibidos : 0;
  const minRec = method === "pm" ? Math.ceil(cfg.pmMin / (cfg.pmPct * price)) : 0;
  const venta = sellPrice > 0 ? sellPrice * (1 - cfg.apoloPct) : 0;
  return { total, bank, recibidos, costo, minRec, gananciaUSDT: venta ? venta - costo : null };
}

/** Calculadora de brecha: comprar a pb y vender a ps q USDT. */
export function brecha({ pb, ps, q, method }, cfg = DEFAULT_CFG) {
  const bank = method === "pm" ? pmFee(q * pb, cfg) : 0;
  const gain = q * (ps - pb) - bank - cfg.apoloPct * q * ps - cfg.apoloPct * q * pb;
  return { diff: ps - pb, pct: pb > 0 ? ((ps - pb) / pb) * 100 : 0, gain, bank, be: breakEven(ps, cfg.apoloPct, cfg, method) };
}

/** Precio de recompra para ganar `deseado` en un lote (o datos manuales). */
export function recompra({ ps, q, saleFeeRate, deseado = 0, method }, cfg = DEFAULT_CFG) {
  const bank = method === "pm" ? cfg.pmPct : 0;
  const price = q > 0 ? (q * ps * (1 - saleFeeRate) - deseado) / (q * (1 + cfg.apoloPct + bank)) : 0;
  return { price, bePm: breakEven(ps, saleFeeRate, cfg, "pm"), beBancaribe: breakEven(ps, saleFeeRate, cfg, "bancaribe"), beUsd: breakEven(ps, saleFeeRate, cfg, "wally") };
}

export function stats(ops, res, cur = null) {
  const pieces = res.lots.filter((l) => !cur || l.cur === cur).flatMap((l) => l.pieces.map((p) => ({ ...p, ps: l.ps, cur: l.cur })));
  const w = pieces.reduce((a, p) => a + p.take, 0);
  const brechaProm = w > 0 ? pieces.reduce((a, p) => a + (p.ps - p.pb) * p.take, 0) / w : 0;
  const closed = res.lots.filter((l) => l.closed && l.pieces.length && (!cur || l.cur === cur));
  const tCierre = closed.length ? closed.reduce((a, l) => a + (l.closedAt - l.openedAt), 0) / closed.length : 0;
  const conGanancia = pieces.filter((p) => p.gain > 0).length;
  const horas = Array(24).fill(0);
  for (const op of ops) if ((op.type === "venta" || op.type === "compra") && (!cur || curOf(op.method) === cur)) horas[hourOf(op.at)]++;
  const gainVES = pieces.filter((p) => p.cur === "VES").reduce((a, p) => a + p.gain, 0);
  const gainUSD = pieces.filter((p) => p.cur === "USD").reduce((a, p) => a + p.gain, 0);
  return { brechaProm, tCierre, nCierres: pieces.length, conGanancia, horas, gainVES, gainUSD,
    gainPorCierreVES: pieces.filter((p) => p.cur === "VES").length ? gainVES / pieces.filter((p) => p.cur === "VES").length : 0,
    gainPorCierreUSD: pieces.filter((p) => p.cur === "USD").length ? gainUSD / pieces.filter((p) => p.cur === "USD").length : 0 };
}

/** Serie diaria del capital (para la gráfica). */
export function capitalSeries(ops, res, cfg = DEFAULT_CFG) {
  const days = new Map();
  const add = (ms, v) => { const k = dayKey(ms); days.set(k, (days.get(k) || 0) + v); };
  for (const r of res.realized) add(r.at, cfg.incluirGanancia ? (r.cur === "USD" ? r.gain : r.ps > 0 ? r.gain / r.ps : 0) : 0);
  for (const op of ops) if (op.type === "gasto") add(op.at, -(Number(op.usdt) || 0));
  for (const op of ops) if (!days.has(dayKey(op.at))) days.set(dayKey(op.at), 0);
  const keys = [...days.keys()].sort();
  let acc = Number(cfg.capitalInicial) || 0;
  return keys.map((k) => ({ day: k, value: (acc += days.get(k)) }));
}

export const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
export const userKey = (u) => String(u || "").trim().toLowerCase().replace(/[\/#\[\]\.$]/g, "_").slice(0, 120) || "_";

/** Operaciones conocidas de Dixon (6–7 dic 2026) para cargar de una vez. */
export function seedOps() {
  const C = caracasMs;
  return [
    { type: "venta", at: C(2026, 12, 6, 15, 11), usdt: 50, price: 1.049, method: "wally", user: "valentina_ms", order: "1574754", apoloFee: 0.1 },
    { type: "compra", at: C(2026, 12, 6, 19, 18), usdt: 25, price: 1.016, method: "wally", user: "casamoneyvzl", order: "1575348", apoloFee: 0.05 },
    { type: "compra", at: C(2026, 12, 6, 20, 22), usdt: 25, price: 1.016, method: "wally", user: "nelsonvf23", order: "1575490", apoloFee: 0.05 },
    { type: "venta", at: C(2026, 12, 7, 10, 53), usdt: 57, price: 1078, method: "pm", user: "danielito01", order: "1576223", apoloFee: 0.114 },
    { type: "gasto", at: C(2026, 12, 7, 12, 30), usdt: 38.39023191, bs: 41384.67, lotN: 2, method: "pm", label: "Gasto de la casa", user: "", order: "" },
    { type: "compra", at: C(2026, 12, 7, 13, 51), usdt: 5.6, price: 1060.1, method: "pm", user: "andreavallejo071@gmail.com", order: "1576622", apoloFee: 0.0112 },
    { type: "compra", at: C(2026, 12, 7, 13, 53), usdt: 5, price: 1060.1, method: "pm", user: "kihara", order: "1576626", apoloFee: 0.01 },
    { type: "venta", at: C(2026, 12, 7, 16, 26), usdt: 8.04, price: 1082, method: "pm", user: "rago55", order: "1577043", apoloFee: 0.016 },
    { type: "compra", at: C(2026, 12, 7, 16, 51), usdt: 9.81, price: 1060.3, method: "pm", user: "gatamarie", order: "1577103", apoloFee: 0.0196 },
  ];
}
export const SEED_USERS = ["valentina_ms", "casamoneyvzl", "nelsonvf23", "danielito01", "andreavallejo071@gmail.com", "kihara", "rago55", "gatamarie"];
export const SEED_CFG = { capitalInicial: 57.381, incluirGanancia: true, metaBs: 10000, metaUsdt: 5, bsInicial: 156 };
