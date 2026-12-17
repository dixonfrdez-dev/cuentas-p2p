// Cuentas P2P — cálculos puros (sin Firebase ni pantalla). Se prueban con node.
export const TZ = "America/Caracas";
export const EPS = 1e-6;

export const METHODS = {
  pm: { label: "Pago Móvil", cur: "VES" },
  bancaribe: { label: "Bancaribe", cur: "VES" },
  banco: { label: "Otro banco / transferencia", cur: "VES" },
  wally: { label: "Wally", cur: "USD" },
  zinli: { label: "Zinli", cur: "USD" },
  bancamiga: { label: "Bancamiga", cur: "VES" },
  bnc: { label: "BNC", cur: "VES" },
  banesco: { label: "Banesco", cur: "VES" },
};
export const curOf = (method) => (METHODS[method] || METHODS.pm).cur;

// ---------- plataformas ----------
export const PLATFORMS = {
  apolo: { label: "Apolo Pay", short: "Apolo", unit: "USDT" },
  syklo: { label: "Syklo", short: "Syklo", unit: "USDC" },
};
/** Plataforma de una operación o lote: todo lo que no diga "syklo" es Apolo (datos viejos sin el campo). */
export const platOf = (x) => ((x && typeof x === "object" ? x.platform : x) === "syklo" ? "syklo" : "apolo");
export const unitOf = (plat) => (plat === "syklo" ? "USDC" : plat === "apolo" ? "USDT" : "USDT/USDC");
/** % de comisión de la plataforma (para calculadoras). */
export const platPct = (cfg, plat) => (platOf(plat) === "syklo" ? Number(cfg.sykloPct) || 0 : cfg.apoloPct);
export const platAuto = (cfg, plat) => (platOf(plat) === "syklo" ? cfg.sykloAuto !== false : cfg.apoloAuto !== false);
/** Config con la comisión de esa plataforma puesta en apoloPct/apoloAuto (así las fórmulas no cambian). */
export function cfgFor(cfg, plat) {
  if (platOf(plat) === "apolo") return cfg;
  return { ...cfg, apoloPct: platPct(cfg, plat), apoloAuto: platAuto(cfg, plat) };
}

export const DEFAULT_CFG = {
  apoloPct: 0.002, apoloAuto: true,
  sykloPct: 0, sykloAuto: true, sykloInicial: 0,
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

// ---------- arreglo de fechas (capturas sin año, día/mes invertido) ----------
const DAY_MS = 86400e3;
export const FIRST_OP_MS = caracasMs(2026, 12, 1);
/** Partes de una fecha en hora de Venezuela. */
export function partsOf(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}
const validDay = (y, mo, d) => mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && new Date(Date.UTC(y, mo - 1, d)).getUTCDate() === d;
/** Si la fecha queda > 1 día en el futuro o antes de minMs (por defecto hace 60 días), prueba con el año de hoy,
 *  el año anterior y con día/mes invertidos. Devuelve { at, adjusted, ok }. */
export function fixDateParts({ y, mo, d, h = 12, mi = 0 }, now = Date.now(), minMs = now - 60 * DAY_MS) {
  const ok = (ms) => Number.isFinite(ms) && ms <= now + DAY_MS && ms >= minMs;
  const orig = validDay(y, mo, d) ? caracasMs(y, mo, d, h, mi) : NaN;
  if (ok(orig)) return { at: orig, adjusted: false, ok: true };
  const cy = Number(dayKey(now).slice(0, 4));
  const cands = [[cy, mo, d], [cy - 1, mo, d]];
  if (d <= 12 && d !== mo) cands.push([y, d, mo], [cy, d, mo], [cy - 1, d, mo]);
  for (const [yy, mm, dd] of cands) {
    if (!validDay(yy, mm, dd)) continue;
    const ms = caracasMs(yy, mm, dd, h, mi);
    if (ok(ms)) return { at: ms, adjusted: true, ok: true };
  }
  return { at: orig, adjusted: false, ok: false };
}
export const fixAt = (ms, now = Date.now(), minMs) => (Number.isFinite(ms) && ms > 0 ? fixDateParts(partsOf(ms), now, minMs) : { at: ms, adjusted: false, ok: false });
/** Operaciones con fecha rara: sin fecha, > 1 día en el futuro o antes del 1 dic 2026. */
export function badDateOps(ops, now = Date.now()) {
  return ops.filter((o) => !Number.isFinite(o.at) || !(o.at > 0) || o.at > now + DAY_MS || o.at < FIRST_OP_MS);
}

// ---------- comisiones ----------
/** Comisión de la plataforma de la operación (Apolo o Syklo). `apoloFee` guardado a mano manda. */
export function apoloFeeOf(op, cfg = DEFAULT_CFG) {
  if (op.apoloFee != null && op.apoloFee !== "" && Number.isFinite(Number(op.apoloFee))) return Number(op.apoloFee);
  const plat = platOf(op);
  return platAuto(cfg, plat) ? (Number(op.usdt) || 0) * platPct(cfg, plat) : 0;
}
export const platFeeOf = apoloFeeOf;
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

/** Motor de lotes: cada venta abre un lote; cada compra cierra lotes abiertos de la misma plataforma
 *  (Apolo / Syklo) y la misma moneda (VES o USD), del más viejo al más nuevo. Los gastos/retiros sacan USDT de un lote sin ganancia ni pérdida. */
export function computeLots(ops, cfg = DEFAULT_CFG) {
  const lots = [];
  const info = {};
  const realized = []; // {at, cur, gain, lotN, opId}
  let n = 0;
  for (const op of sortOps(ops)) {
    const cur = curOf(op.method);
    const plat = platOf(op);
    const usdt = Number(op.usdt) || 0;
    const price = Number(op.price) || 0;
    if (op.type === "venta") {
      n++;
      const fee = apoloFeeOf(op, cfg);
      const lot = { n, opId: op.id, op, cur, plat, usdt, remaining: usdt, ps: price, saleFee: fee, saleFeeRate: usdt > 0 ? fee / usdt : 0,
        pieces: [], gastos: [], gain: 0, openedAt: op.at, closedAt: null, user: op.user || "" };
      lots.push(lot);
      info[op.id] = { kind: "venta", lotN: n, cur, plat, total: usdt * price, fee, outUSDT: usdt + fee };
    } else if (op.type === "gasto") {
      let lot = lots.find((l) => l.n === Number(op.lotN));
      if (!lot || lot.remaining < EPS) lot = lots.find((l) => l.remaining > EPS && l.plat === plat && (!op.method || l.cur === cur));
      const take = lot ? Math.min(lot.remaining, usdt) : 0;
      if (lot) {
        lot.remaining -= take;
        lot.gastos.push({ opId: op.id, take, at: op.at, bs: Number(op.bs) || take * lot.ps, label: op.label || "" });
        if (lot.remaining < EPS) { lot.remaining = 0; lot.closedAt = lot.closedAt || op.at; }
      }
      info[op.id] = { kind: "gasto", lotN: lot?.n ?? null, take, cur: lot?.cur || cur, plat: lot?.plat || plat, value: Number(op.bs) || (lot ? take * lot.ps : 0) };
    } else if (op.type === "compra") {
      const total = usdt * price;
      const bank = bankFeeOf(op, cfg);
      const fee = apoloFeeOf(op, cfg);
      let left = usdt;
      const pieces = [];
      for (const lot of lots) {
        if (left < EPS) break;
        if (lot.cur !== cur || lot.plat !== plat || lot.remaining < EPS) continue;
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
        realized.push({ at: cfg.gananciaDia === "compra" ? op.at : lot.openedAt, buyAt: op.at, cur, plat, gain, lotN: lot.n, opId: op.id, take, ps: lot.ps });
        left -= take;
      }
      info[op.id] = { kind: "compra", cur, plat, total, bank, paid: total + bank, fee, inUSDT: usdt - fee, pieces, sinLote: left > EPS ? left : 0 };
    }
  }
  for (const l of lots) l.closed = l.remaining < EPS;
  return { lots, info, realized, cfgDia: cfg.gananciaDia || "venta" };
}

export function lotBreakEven(lot, cfg0 = DEFAULT_CFG) {
  const cfg = cfgFor(cfg0, lot.plat);
  if (lot.cur === "USD") return { usd: breakEven(lot.ps, lot.saleFeeRate, cfg, "wally") };
  return { pm: breakEven(lot.ps, lot.saleFeeRate, cfg, "pm"), bancaribe: breakEven(lot.ps, lot.saleFeeRate, cfg, "bancaribe") };
}

/** Deja solo las operaciones, lotes y ganancias de una plataforma (null/"todas" = todo).
 *  Los lotes se calculan con TODAS las operaciones (cada plataforma cierra solo los suyos), y luego se filtra. */
export function filterPlat(ops, res, plat) {
  if (!plat || plat === "todas") return { ops, res };
  const keep = (x) => platOf(x.plat ?? x) === plat;
  return {
    ops: ops.filter((o) => platOf(o) === plat || (o.type === "gasto" && res.info[o.id]?.plat === plat)),
    res: { ...res, lots: res.lots.filter(keep), realized: res.realized.filter(keep) },
  };
}
/** Config con el capital inicial de la vista: Apolo = capital inicial, Syklo = saldo inicial Syklo, todas = ambos. */
export function capCfg(cfg, plat) {
  const a = Number(cfg.capitalInicial) || 0, s = Number(cfg.sykloInicial) || 0;
  const v = plat === "syklo" ? s : plat === "apolo" ? a : a + s;
  return v === a ? cfg : { ...cfg, capitalInicial: v };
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

/** Cuadre Apolo (USDT), Syklo (USDC) y Wally/Zinli (USD). */
export function cuadreSaldos(ops, res, cfg = DEFAULT_CFG) {
  const bal = { apolo: Number(cfg.capitalInicial) || 0, syklo: Number(cfg.sykloInicial) || 0 };
  let wally = Number(cfg.wallyInicial) || 0;
  for (const op of ops) {
    const i = res.info[op.id];
    if (!i) continue;
    const p = platOf(op);
    if (op.type === "venta") { bal[p] -= i.outUSDT; if (i.cur === "USD") wally += i.total; }
    if (op.type === "compra") { bal[p] += i.inUSDT; if (i.cur === "USD") wally -= i.total; }
  }
  return { apolo: bal.apolo, syklo: bal.syklo, wally };
}

/** Cuánto puedo publicar en un anuncio de compra. */
export function cuantoPublicar({ saldo, price, method, platform = "apolo" }, ops, res, cfg = DEFAULT_CFG) {
  const pm = method === "pm";
  let max = 0;
  if (saldo > 0 && price > 0) {
    max = pm ? Math.min(saldo / (price * (1 + cfg.pmPct)), (saldo - cfg.pmMin) / price) : saldo / price;
    max = Math.max(0, max);
  }
  const plat = platOf(platform);
  const pendiente = res.lots.filter((l) => l.cur === "VES" && l.plat === plat).reduce((a, l) => a + l.remaining, 0);
  const lim = Math.floor(max * 0.99 * 100) / 100;
  const pend2 = Math.round(pendiente * 100) / 100;
  const sugerido = pendiente > EPS && pend2 <= lim ? pend2 : lim;
  const pagar = sugerido * price + (pm ? pmFee(sugerido * price, cfg) : 0);
  return { max, pendiente, sugerido, pagar, sobra: saldo - pagar };
}

/** Costo real por USDT recibido al comprar. */
export function costoReal({ price, method, q, sellPrice, platform = "apolo" }, cfg0 = DEFAULT_CFG) {
  const cfg = cfgFor(cfg0, platform);
  const total = q * price;
  const bank = method === "pm" ? pmFee(total, cfg) : 0;
  const recibidos = q * (1 - cfg.apoloPct);
  const costo = recibidos > 0 ? (total + bank) / recibidos : 0;
  const minRec = method === "pm" ? Math.ceil(cfg.pmMin / (cfg.pmPct * price)) : 0;
  const venta = sellPrice > 0 ? sellPrice * (1 - cfg.apoloPct) : 0;
  return { total, bank, recibidos, costo, minRec, gananciaUSDT: venta ? venta - costo : null };
}

/** Calculadora de brecha: comprar a pb y vender a ps q USDT/USDC (Bs por Pago Móvil/banco o $ por Wally/Zinli).
 *  gainCrypto = ganancia pasada a USDT/USDC al precio de compra (lo que te queda en cripto al recomprar). */
export function brecha({ pb, ps, q, method, platform = "apolo" }, cfg0 = DEFAULT_CFG) {
  const cfg = cfgFor(cfg0, platform);
  const bank = method === "pm" ? pmFee(q * pb, cfg) : 0;
  const gain = q * (ps - pb) - bank - cfg.apoloPct * q * ps - cfg.apoloPct * q * pb;
  return { diff: ps - pb, pct: pb > 0 ? ((ps - pb) / pb) * 100 : 0, gain, bank,
    gainPerUnit: q > 0 ? gain / q : 0, gainCrypto: pb > 0 ? gain / pb : 0,
    be: breakEven(ps, cfg.apoloPct, cfg, method) };
}

/** Precio de recompra para ganar `deseado` en un lote (o datos manuales). */
export function recompra({ ps, q, saleFeeRate, deseado = 0, method, platform = "apolo" }, cfg0 = DEFAULT_CFG) {
  const cfg = cfgFor(cfg0, platform);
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

// ---------- Armador de anuncio ----------
const floorTo = (x, step) => Math.floor(x / step + 1e-9) * step;
const roundD = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
/** Armador de anuncio de compra o venta.
 *  compra: precio = mejor comprador rival + 1 paso, con tope en el precio para no perder del lote abierto más exigente (menos margen).
 *  venta: precio = mejor vendedor rival − 1 paso, total = capital libre. */
export function armarAnuncio({ modo = "compra", method = "pm", rival = 0, rivalMin = 0, saldo = 0, platform = "apolo" }, ops, res, cfg0 = DEFAULT_CFG, now = Date.now()) {
  const plat = platOf(platform);
  const cfg = cfgFor(cfg0, plat);
  const cur = curOf(method);
  const VES = cur === "VES";
  const step = VES ? 0.1 : 0.001, dec = VES ? 1 : 3;
  const margin = VES ? 0.3 : 0.002;
  const out = { modo, cur, plat, step, warn: null, status: "ok" };
  if (modo === "venta") {
    const f = filterPlat(ops, res, plat);
    const cap = capital(f.ops, f.res, capCfg(cfg, plat));
    out.precio = rival > 0 ? roundD(rival - step, dec) : null;
    out.total = Math.max(0, Math.floor(cap.disponible * 100) / 100);
    out.fee = out.total * cfg.apoloPct;
    out.recibes = out.precio ? out.total * out.precio : 0;
    out.minimo = VES ? 5 : 2;
    if (out.precio) out.be = { pm: breakEven(out.precio, cfg.apoloPct, cfg, "pm"), bancaribe: breakEven(out.precio, cfg.apoloPct, cfg, "bancaribe"), usd: breakEven(out.precio, cfg.apoloPct, cfg, "wally") };
    if (!(out.total > 0)) { out.status = "sin"; out.warn = `No tienes ${unitOf(plat)} libres en ${PLATFORMS[plat].short}: todo tu capital está en lotes abiertos por recomprar.`; }
    return out;
  }
  // compra
  const open = res.lots.filter((l) => !l.closed && l.cur === cur && l.plat === plat && l.remaining > EPS).sort((a, b) => a.n - b.n);
  const beOf = (l) => { const b = lotBreakEven(l, cfg0); return VES ? (method === "pm" ? b.pm : b.bancaribe) : b.usd; };
  let limLot = null, be = Infinity;
  for (const l of open) { const v = beOf(l); if (v < be) { be = v; limLot = l; } }
  out.pendiente = open.reduce((a, l) => a + l.remaining, 0);
  out.lotes = open.map((l) => ({ n: l.n, remaining: l.remaining, be: beOf(l) }));
  out.be = Number.isFinite(be) ? be : null;
  out.limLot = limLot ? limLot.n : null;
  const tope = out.be != null ? floorTo(out.be - margin, step) : null;
  out.tope = tope != null ? roundD(tope, dec) : null;
  let precio = rival > 0 ? roundD(rival + step, dec) : null;
  if (precio != null && out.tope != null && precio > out.tope) {
    if (rival >= out.tope) { out.status = "pierde"; out.warn = `A ese precio pierdes en el lote #${out.limLot}: no subas de ${fmt(out.tope, dec)}. Quédate en el tope o espera a que el rival baje.`; }
    else out.status = "tope";
    precio = out.tope;
  }
  if (precio == null && out.tope != null) precio = out.tope;
  out.precio = precio;
  if (!open.length) { out.status = "sinlotes"; out.warn = `No tienes lotes abiertos de ${PLATFORMS[plat].short} en esta moneda: esta compra no cerraría nada (no hay ganancia que calcular).`; }
  if (!(precio > 0)) return out;
  // total a publicar
  const pm = method === "pm";
  let max = Infinity;
  if (saldo > 0) {
    max = pm ? Math.min(saldo / (precio * (1 + cfg.pmPct)), (saldo - cfg.pmMin) / precio) : saldo / precio;
    max = Math.max(0, Math.floor(max * 0.99 * 100) / 100);
  }
  out.maxSaldo = Number.isFinite(max) ? max : null;
  const pend2 = Math.round(out.pendiente * 100) / 100;
  out.total = open.length ? Math.min(pend2, max) : (Number.isFinite(max) ? max : 0);
  out.limitaSaldo = Number.isFinite(max) && max < pend2 - EPS;
  out.pagar = out.total * precio + (pm ? pmFee(out.total * precio, cfg) : 0);
  out.sobra = saldo > 0 ? saldo - out.pagar : null;
  // mínimo sugerido
  let floorQ = VES ? (pm ? Math.ceil((cfg.pmMin / (0.006 * precio)) * 2) / 2 : 1) : 1;
  let m = VES ? 5 : 2;
  if (rivalMin > 0 && rivalMin <= m) m = Math.max(floorQ, Math.floor((rivalMin - (VES ? 0.5 : 0.5)) * 2) / 2);
  if (out.total > 0) m = Math.min(m, Math.floor(out.total * 100) / 100);
  out.minimo = m;
  out.minFloor = floorQ;
  out.costoMin = costoReal({ price: precio, method, q: m }, cfg);  // cfg ya es el de la plataforma
  // ganancia estimada si se llena todo
  if (out.total > 0) {
    const sim = computeLots([...ops, { id: "__ad", type: "compra", usdt: out.total, price: precio, method, platform: plat, at: now }], cfg0);
    const i = sim.info.__ad;
    out.pieces = i.pieces.map((p) => ({ lotN: p.lotN, take: p.take, gain: p.gain, closes: p.closesLot }));
    out.gain = i.pieces.reduce((a, p) => a + p.gain, 0);
  } else { out.pieces = []; out.gain = 0; }
  return out;
}

// ---------- Proyección ----------
/** Ganancia diaria promedio (últimos 7 días con actividad) y proyección a 7 y 30 días. */
export function proyeccion(ops, res, cfg = DEFAULT_CFG, now = Date.now()) {
  const today = dayKey(now);
  const days = new Map();
  const get = (k) => days.get(k) || days.set(k, { usdt: 0, ves: 0, usd: 0 }).get(k);
  for (const op of ops) if ((op.type === "venta" || op.type === "compra") && dayKey(op.at) <= today) get(dayKey(op.at));
  for (const r of res.realized) {
    const k = dayKey(r.at); if (k > today) continue;
    const d = get(k);
    if (r.cur === "USD") { d.usd += r.gain; d.usdt += r.gain; } else { d.ves += r.gain; d.usdt += r.ps > 0 ? r.gain / r.ps : 0; }
  }
  const keys = [...days.keys()].sort().reverse().slice(0, 7);
  const n = keys.length;
  const sum = (f) => keys.reduce((a, k) => a + days.get(k)[f], 0);
  const avgUSDT = n ? sum("usdt") / n : 0, avgVES = n ? sum("ves") / n : 0, avgUSD = n ? sum("usd") / n : 0;
  const cap = capital(ops, res, cfg).total;
  const rate = cap > 0 ? avgUSDT / cap : 0;
  const comp = (d) => (cap > 0 ? cap * ((1 + rate) ** d - 1) : avgUSDT * d);
  return {
    n, dias: keys.slice().sort(), avgUSDT, avgVES, avgUSD, capital: cap, rate,
    p7: { sin: avgUSDT * 7, con: comp(7) }, p30: { sin: avgUSDT * 30, con: comp(30) },
    capital7: cap + comp(7), capital30: cap + comp(30),
    metaBsPct: cfg.metaBs > 0 ? (avgVES / cfg.metaBs) * 100 : null,
    metaUsdtPct: cfg.metaUsdt > 0 ? (avgUSD / cfg.metaUsdt) * 100 : null,
  };
}

// ---------- Resumen del día ----------
export function resumenDia(ops, res, cfg = DEFAULT_CFG, day = dayKey(Date.now())) {
  const t = periodTotals(ops, res, day);
  const byCompra = res.cfgDia === "compra";
  const cerrados = res.lots.filter((l) => l.closedAt && l.pieces.length && dayKey(byCompra ? l.closedAt : l.openedAt) === day)
    .map((l) => ({ n: l.n, cur: l.cur, plat: l.plat, gain: l.gain, usdt: l.usdt, user: l.user }));
  const ganDia = new Map();
  for (const r of res.realized) if (dayKey(r.at) === day) ganDia.set(r.lotN, (ganDia.get(r.lotN) || 0) + r.gain);
  const abiertos = res.lots.filter((l) => !l.closed && l.remaining > EPS).map((l) => ({ n: l.n, cur: l.cur, plat: l.plat, remaining: l.remaining, ps: l.ps, be: lotBreakEven(l, cfg), user: l.user }));
  return {
    day, ...t, cerrados, abiertos, ganDia: [...ganDia.entries()].map(([n, g]) => ({ n, gain: g })),
    metaBsPct: cfg.metaBs > 0 ? (t.gainVES / cfg.metaBs) * 100 : null,
    metaUsdtPct: cfg.metaUsdt > 0 ? (t.gainUSD / cfg.metaUsdt) * 100 : null,
  };
}
/** Texto del resumen para compartir (WhatsApp, etc.). */
export function textoResumen(r, cfg = DEFAULT_CFG, dayLabel = r.day) {
  const L = [`🧾 Resumen P2P · ${dayLabel}`, `Ganancia neta: ${signed(r.gainVES, "VES")} · ${signed(r.gainUSD, "USD")}`,
    `${r.nOps} operaciones · ${fmtQ(r.ventasUSDT, 2)} USDT vendidos · ${fmtQ(r.comprasUSDT, 2)} USDT comprados`];
  if (r.cerrados.length) L.push("✅ Lotes cerrados: " + r.cerrados.map((l) => `#${l.n} ${signed(l.gain, l.cur)}`).join(" · "));
  if (r.abiertos.length) L.push("📦 Por recomprar: " + r.abiertos.map((l) => `#${l.n} ${fmtQ(l.remaining, 2)} ${unitOf(l.plat)} (no pasar de ${l.cur === "USD" ? fmt(l.be.usd, 3) : fmt(l.be.pm, 2) + " PM"})`).join(" · "));
  if (r.metaBsPct != null) L.push(`Meta Bs: ${Math.round(r.metaBsPct)} %`);
  if (r.metaUsdtPct != null) L.push(`Meta Cripto: ${Math.round(r.metaUsdtPct)} %`);
  return L.join("\n");
}
