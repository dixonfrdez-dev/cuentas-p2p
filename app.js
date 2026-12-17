// Cuentas P2P — PWA con Firebase (Auth + Firestore). Datos en p2pUsers/{uid}/...
import { firebaseConfig, RECAPTCHA_SITE_KEY, GEMINI_MODEL } from "./firebase-config.js";
import * as C from "./calc.js";
import { parseApoloText, methodOf } from "./ocr.js";
import { parseSykloText } from "./syklo-paste.js";
import * as P from "./plan.js";
import { openShare } from "./share.js";

const OWNER_EMAIL = "dixonfrdez@gmail.com";
const SDK = "https://www.gstatic.com/firebasejs/13.4.0";
const GEMINI_ON = !!RECAPTCHA_SITE_KEY && !/PENDIENTE/.test(RECAPTCHA_SITE_KEY);
const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
const ROOT = "p2pUsers";
const PAGO_DOC = "pagoP2P";
const APP_NAME = "Cuentas P2P";

const $app = document.getElementById("app");
const $modal = document.getElementById("modal-root");
const $toast = document.getElementById("toast");
const { fmt, fmtQ, money, signed, METHODS, curOf, parseNum, TZ, PLATFORMS, platOf, unitOf } = C;

// ---------- utilidades ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const bsF = (n) => money(n, "VES");
const usdF = (n) => money(n, "USD");
const qF = (n, d = 4) => fmtQ(n, d);
const priceF = (p, cur) => (cur === "USD" ? fmt(p, 3) : fmtQ(p, 3));
const inF = (n) => (n == null || n === "" || !Number.isFinite(Number(n)) ? "" : String(Math.round(Number(n) * 1e8) / 1e8).replace(".", ","));
function toast(msg, ms = 2800) {
  $toast.textContent = msg; $toast.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => $toast.classList.remove("show"), ms);
}
const whenF = (ms) => (Number.isFinite(ms) && ms > 0 ? new Intl.DateTimeFormat("es-VE", { timeZone: TZ, day: "2-digit", month: "short", ...(C.dayKey(ms).slice(0, 4) !== C.dayKey(Date.now()).slice(0, 4) ? { year: "numeric" } : {}), hour: "numeric", minute: "2-digit" }).format(new Date(ms)) : "sin fecha");
const dayF = (k) => { const [y, m, d] = k.split("-").map(Number); return new Intl.DateTimeFormat("es-VE", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "short", year: "numeric" }).format(new Date(Date.UTC(y, m - 1, d))); };
const tsToMs = (v) => (v && typeof v.toMillis === "function" ? v.toMillis() : typeof v === "number" ? v : null);
function toLocalInput(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
const dateTxt = (ms) => { if (!(Number.isFinite(ms) && ms > 0)) return "sin fecha"; const v = toLocalInput(ms); return `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)} ${v.slice(11)}`; };
function fromLocalInput(v) {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? C.caracasMs(+m[1], +m[2], +m[3], +m[4], +m[5]) : NaN;
}
const ageF = (ms) => C.fmtDur(Math.max(0, Date.now() - ms));
const initial = (u) => (String(u || "?").replace(/^@/, "").trim()[0] || "?").toUpperCase();
const MARKS = { confiable: { l: "Confiable", c: "g" }, lento: { l: "Paga lento", c: "a" }, cuidado: { l: "Cuidado", c: "r" } };

// ---------- estado ----------
const S = {
  fb: null, user: null, profile: null, isAdmin: false,
  ops: [], notes: {}, cfg: { ...C.DEFAULT_CFG }, cuadres: {},
  tab: "dash", period: "hoy", day: null, search: "", platF: "todas",
  adminUsers: [], adminUnsub: null, unsub: [], deferredPrompt: null, ready: false,
};
const isOwner = () => (S.user?.email || "").toLowerCase() === OWNER_EMAIL;
const calcAll = () => C.computeLots(S.ops, S.cfg);
// ---------- plataformas (Apolo Pay / Syklo) ----------
const hasSyklo = () => S.ops.some((o) => platOf(o) === "syklo");
/** Última plataforma usada (se recuerda en este teléfono). */
function lastPlat() {
  try { const v = localStorage.getItem("p2p-plat"); if (v) return platOf(v); } catch {}
  return platOf(C.sortOps(S.ops).reverse().find((o) => o.type !== "gasto") || null);
}
function setLastPlat(p) { try { localStorage.setItem("p2p-plat", platOf(p)); } catch {} }
/** Plataforma por defecto en formularios y calculadoras: la del filtro si hay uno, si no la última usada. */
const defPlat = () => (S.platF === "apolo" || S.platF === "syklo" ? S.platF : lastPlat());
/** Unidad para mostrar en la vista actual. */
const uView = () => (S.platF === "syklo" ? "USDC" : S.platF === "apolo" ? "USDT" : hasSyklo() ? "USDT/USDC" : "USDT");
const platTag = (p) => `<span class="tag pl ${platOf(p)}">${PLATFORMS[platOf(p)].short}</span>`;
const platOptions = (sel) => Object.entries(PLATFORMS).map(([k, x]) => `<option value="${k}" ${k === platOf(sel) ? "selected" : ""}>${x.label}</option>`).join("");
const platField = (id, sel, label = "Plataforma") => `<label class="f" for="${id}">${label}</label><select id="${id}" class="in" data-plat>${platOptions(sel)}</select>`;
/** Operaciones y lotes de la vista (filtro Todas / Apolo / Syklo). */
const viewData = (all = calcAll()) => C.filterPlat(S.ops, all, S.platF);
const noteOf = (u) => S.notes[C.userKey(u)] || null;
const markTag = (u) => { const n = noteOf(u); const m = n && MARKS[n.mark]; return m ? `<span class="tag ${m.c}">${m.l}</span>` : ""; };

// ---------- sonido ----------
function chime() {
  if (S.cfg.sonido === false) return;
  try {
    const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
    const ac = chime.ac || (chime.ac = new A());
    if (ac.state === "suspended") ac.resume();
    const t0 = ac.currentTime;
    [[880, 0], [1318.5, 0.12], [1760, 0.24]].forEach(([f, dt]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + dt); g.gain.exponentialRampToValueAtTime(0.35, t0 + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 1.2);
      o.connect(g).connect(ac.destination); o.start(t0 + dt); o.stop(t0 + dt + 1.3);
    });
  } catch {}
}

// ---------- instalar ----------
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.deferredPrompt = e; });
window.addEventListener("appinstalled", () => { S.deferredPrompt = null; toast("¡App instalada! ✅"); render(); });
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
async function doInstall() {
  if (S.deferredPrompt) { S.deferredPrompt.prompt(); await S.deferredPrompt.userChoice.catch(() => null); S.deferredPrompt = null; render(); }
  else if (isIOS()) alert("En iPhone: toca Compartir (cuadrito con flecha) y luego «Agregar a pantalla de inicio».");
  else alert("Abre el menú de Chrome (⋮) y toca «Instalar app» o «Agregar a pantalla principal».");
}
const installBtn = (cls = "btn sec") => (isStandalone() ? "" : `<button class="${cls}" data-act="install">📲 Instalar app</button>`);
if ("serviceWorker" in navigator && location.protocol !== "file:") window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));

// ---------- 📊 uso de la app (cálculo APROXIMADO de lecturas/escrituras de Firestore) ----------
// El navegador no puede leer el uso real de Firebase: cada app cuenta lo suyo y lo guarda 1 vez cada ~5 min
// en <raíz>/{uid}/usage/{AAAA-MM-DD} con increment(). Si las reglas aún no lo permiten, se calla y sigue.
const U_TZ = "America/Caracas";
export const uDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: U_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
const uShift = (key, n) => { const d = new Date(key + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const USAGE_LIMITS = { r: 50000, w: 20000 };
/** Envuelve el módulo de Firestore: cuenta documentos que llegan del servidor y operaciones de escritura. */
export function makeUsage(F, { app, root, uid, db, now = () => Date.now(), every = 300000 }) {
  const c = { r: 0, w: 0, m: 0, opens: 0 }, seen = new WeakSet();
  let off = false, busy = false, lastFlush = now(), timer = null;
  const pathCol = (ref) => { const p = String(ref?.path || "").split("/"); return p[0] === root ? p[2] || "" : ""; };
  const isMove = (ref) => { const k = pathCol(ref); return !!k && k !== "settings" && k !== "usage"; };
  const W = { ...F };
  const countSnap = (s, listener) => {
    if (!s || (s.metadata && s.metadata.fromCache)) return;
    if (Array.isArray(s.docs)) {
      const all = s.docs.length, ch = typeof s.docChanges === "function" ? s.docChanges().length : all;
      // primera respuesta del servidor de una escucha: el servidor cobra todos los documentos (mínimo 1)
      if (listener && !seen.has(listener)) { seen.add(listener); c.r += Math.max(1, all); }
      else c.r += listener ? ch : Math.max(1, all);
    } else c.r += 1;
  };
  W.onSnapshot = (ref, ...a) => {
    const i = a.findIndex((x) => typeof x === "function");
    if (i < 0) return F.onSnapshot(ref, ...a);
    const key = {}, next = a[i];
    a[i] = (s) => { try { countSnap(s, key); } catch {} return next(s); };
    return F.onSnapshot(ref, ...a);
  };
  for (const k of ["getDocs", "getDocsFromServer", "getDoc", "getDocFromServer"]) if (F[k]) W[k] = (...a) => F[k](...a).then((s) => { try { countSnap(s, null); } catch {} return s; });
  for (const k of ["setDoc", "updateDoc", "deleteDoc", "addDoc"]) if (F[k]) W[k] = (ref, ...a) => { c.w += 1; if (isMove(ref)) c.m += 1; return F[k](ref, ...a); };
  if (F.writeBatch) W.writeBatch = (...a) => {
    const b = F.writeBatch(...a); let n = 0, mv = false;
    const wrap = (k) => { const f = b[k].bind(b); b[k] = (ref, ...x) => { n += 1; if (isMove(ref)) mv = true; f(ref, ...x); return b; }; };
    ["set", "update", "delete"].forEach(wrap);
    const commit = b.commit.bind(b); b.commit = () => { c.w += n; if (mv) c.m += 1; return commit(); };
    return b;
  };
  const pending = () => c.r + c.w + c.opens > 0;
  function flush() {
    if (off || busy || !uid() || !pending()) return Promise.resolve(false);
    const take = { ...c }; c.r = c.w = c.m = c.opens = 0; busy = true; lastFlush = now();
    const t = now(), ref = F.doc(db(), root, uid(), "usage", uDay(t));
    // la propia escritura del contador cuenta +1 (y nada más)
    return F.setDoc(ref, { r: F.increment(take.r), w: F.increment(take.w + 1), m: F.increment(take.m), opens: F.increment(take.opens), last: t, app, date: uDay(t) }, { merge: true })
      .then(() => true)
      .catch((e) => { if (e && e.code === "permission-denied") off = true; else { c.r += take.r; c.w += take.w; c.m += take.m; c.opens += take.opens; } return false; })
      .finally(() => { busy = false; });
  }
  function start() {
    if (timer || typeof setInterval !== "function") return;
    timer = setInterval(() => { if (now() - lastFlush >= every) flush(); }, 60000); timer?.unref?.();
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  }
  function open() { c.opens += 1; lastFlush = now() - every + 30000; start(); } // la apertura se guarda a los ~30 s
  return { F: W, flush, open, counts: c, reset: () => { off = false; c.r = c.w = c.m = c.opens = 0; } };
}
/** Resumen por usuario a partir de sus documentos de uso (los del admin no ven los datos de los demás). */
export function usageSummary(users, byUid, now = Date.now()) {
  const today = uDay(now), d7 = uShift(today, -6), d30 = uShift(today, -29);
  const wd = new Date(today + "T12:00:00Z").getUTCDay(), monday = uShift(today, -((wd + 6) % 7));
  const rows = users.map((u) => {
    const docs = (byUid[u.id] || []).filter((d) => d.date >= d30);
    const act = (from) => docs.filter((d) => d.date >= from && (Number(d.opens) > 0 || Number(d.r) > 0 || Number(d.w) > 0)).length;
    const sum = (from, f, to = "9999") => docs.filter((d) => d.date >= from && d.date <= to).reduce((a, d) => a + (Number(d[f]) || 0), 0);
    const last = Math.max(0, ...docs.map((d) => Number(d.last) || 0));
    return { id: u.id, name: u.name || "", email: u.email || "", last, act7: act(d7), act30: act(d30), opens7: sum(d7, "opens"), moves: sum(monday, "m"),
      rHoy: sum(today, "r", today), wHoy: sum(today, "w", today), r7: sum(d7, "r"), w7: sum(d7, "w") };
  }).sort((a, b) => b.last - a.last);
  return { rows, today, d30 };
}
export function usageBar(used, limit) {
  const pct = limit > 0 ? (used / limit) * 100 : 0;
  return { used, limit, pct: Math.round(pct * 10) / 10, left: Math.max(0, limit - used), cls: pct >= 80 ? "red" : pct >= 50 ? "warn" : "ok" };
}
/** Carga (solo al abrir, no en vivo): por usuario, sus días de los últimos 30 (una consulta simple, sin índice compuesto);
 *  de la otra app del mismo proyecto, solo el documento de hoy de cada usuario. */
export async function loadUsage(F, db, { root, users, otherRoot = null, now = Date.now() }) {
  const today = uDay(now), d30 = uShift(today, -29), byUid = {};
  await Promise.all(users.map((u) => F.getDocs(F.query(F.collection(db, root, u.id, "usage"), F.where("date", ">=", d30)))
    .then((qs) => { byUid[u.id] = qs.docs.map((d) => ({ id: d.id, ...d.data() })); }).catch(() => { byUid[u.id] = []; })));
  let other = null;
  if (otherRoot) {
    other = { r: 0, w: 0, users: 0, ok: true };
    try {
      const qs = await F.getDocs(F.collection(db, otherRoot));
      await Promise.all(qs.docs.map((d) => F.getDoc(F.doc(db, otherRoot, d.id, "usage", today)).then((s) => {
        const x = s.exists() ? s.data() : null; if (x) { other.r += Number(x.r) || 0; other.w += Number(x.w) || 0; other.users += 1; }
      }).catch(() => {})));
    } catch { other.ok = false; }
  }
  return { byUid, other, at: now };
}
export function usageCardHtml(st, { appLabel, otherLabel = null, esc = (s) => String(s), when = (ms) => new Date(ms).toLocaleString("es-VE") }) {
  const n = (x) => Math.round(Number(x) || 0).toLocaleString("es-VE");
  const head = `<div class="card" id="uso-card"><h2>📊 Uso de la app</h2>`;
  const note = `<p class="note">Es un cálculo aproximado. La cifra exacta está en la consola de Firebase → Firestore → Uso. Se reinicia ~4:00 a. m. hora de Venezuela.</p>`;
  if (!st || st.loading) return `${head}<p class="note">Cuánto usa cada persona la app y cuánto queda del cupo gratis de Firebase de hoy.</p>
    <button class="btn sec" data-act="uso-load" ${st && st.loading ? "disabled" : ""}>${st && st.loading ? "⏳ Cargando…" : "📊 Ver uso de la app"}</button>${note}</div>`;
  const S2 = usageSummary(st.users, st.data.byUid, st.data.at);
  const mineR = S2.rows.reduce((a, r) => a + r.rHoy, 0), mineW = S2.rows.reduce((a, r) => a + r.wHoy, 0);
  const o = st.data.other, R = usageBar(mineR + (o ? o.r : 0), USAGE_LIMITS.r), Wb = usageBar(mineW + (o ? o.w : 0), USAGE_LIMITS.w);
  const bar = (t, b) => `<div class="uso-bar"><div class="s"><b>${t}</b>: ${n(b.used)} de ${n(b.limit)} (${String(b.pct).replace(".", ",")} %) · Queda gratis: <b>${n(b.left)}</b></div>
    <div style="height:10px;border-radius:99px;background:var(--surface-2);border:1px solid var(--border);overflow:hidden"><div style="height:100%;width:${Math.min(100, b.pct)}%;background:${b.cls === "red" ? "#dc2626" : b.cls === "warn" ? "#f59e0b" : "#16a34a"}"></div></div></div>`;
  return `${head}<h3 style="margin:6px 0">Hoy en este proyecto</h3>
    ${otherLabel ? `<p class="note">${esc(otherLabel)} comparten esta cuota${o && !o.ok ? " (no se pudo leer la otra app)" : ""}. ${esc(appLabel)}: ${n(mineR)} lecturas / ${n(mineW)} escrituras${o ? ` · la otra: ${n(o.r)} / ${n(o.w)}` : ""}.</p>` : ""}
    ${bar("Lecturas estimadas", R)}${bar("Escrituras estimadas", Wb)}
    <div class="list" style="margin-top:10px">${S2.rows.map((r) => `<div class="row uso-user" style="display:block"><div class="t">${esc(r.name || r.email || "(sin nombre)")}</div>
      <div class="s">Última vez: ${r.last ? esc(when(r.last)) : "sin datos todavía"} · Días activo: ${r.act7}/7 · ${r.act30}/30 · Aperturas (7 días): ${n(r.opens7)}</div>
      <div class="s">Movimientos anotados esta semana: ${n(r.moves)} · Hoy: ${n(r.rHoy)} lecturas / ${n(r.wHoy)} escrituras · 7 días: ${n(r.r7)} / ${n(r.w7)}</div></div>`).join("") || `<div class="empty">Sin usuarios.</div>`}</div>
    <div class="gap"></div><div style="display:flex;gap:8px"><button class="btn sec" style="flex:1" data-act="uso-load">🔄 Actualizar</button><button class="btn sec" style="flex:1" data-act="uso-close">✖️ Cerrar</button></div>${note}</div>`;
}
let USAGE = null;
let usoState = null;
function loadUsoAdmin() {
  if (!S.fb || usoState?.loading) return;
  const users = [...S.adminUsers];
  usoState = { loading: true }; scheduleRender();
  loadUsage(S.fb.F, S.fb.db, { root: ROOT, users, otherRoot: "users" })
    .then((data) => { usoState = { users, data }; })
    .catch((e) => { console.warn("uso", e); usoState = null; toast("No se pudo leer el uso"); })
    .finally(scheduleRender);
}
const usoCard = () => usageCardHtml(usoState, { appLabel: "Cuentas P2P", otherLabel: "Cuentas P2P + Ventas", esc, when: whenF });

// ---------- arranque ----------
const configured = firebaseConfig && firebaseConfig.apiKey && !/PEGA_AQUI/.test(firebaseConfig.apiKey);
async function boot() {
  if (!configured) { $app.innerHTML = `<div class="auth"><div class="card"><h2>⚙️ Falta conectar Firebase</h2><p class="note">Pega los datos en <b>firebase-config.js</b> (ver INSTRUCCIONES.md).</p></div></div>`; return; }
  try {
    const [appMod, authMod, fsMod] = await Promise.all([import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`)]);
    const app = appMod.initializeApp(firebaseConfig, "cuentas-p2p");
    // App Check primero (protege el cupo de Gemini). Si no hay clave, la captura usa el lector del teléfono.
    let appCheckOk = false;
    if (GEMINI_ON) {
      try {
        const acMod = await import(`${SDK}/firebase-app-check.js`);
        acMod.initializeAppCheck(app, { provider: new acMod.ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
        appCheckOk = true;
      } catch (e) { console.warn("App Check no disponible", e); }
    }
    const auth = authMod.getAuth(app); auth.languageCode = "es";
    let db;
    try { db = fsMod.initializeFirestore(app, { localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }) }); }
    catch { db = fsMod.getFirestore(app); }
    USAGE = makeUsage(fsMod, { app: "p2p", root: ROOT, uid: () => S.user?.uid, db: () => S.fb.db });
    S.fb = { app, auth, db, A: authMod, F: USAGE.F, gemini: appCheckOk };
    authMod.onAuthStateChanged(auth, onUser);
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<div class="auth"><div class="card center-msg"><div class="em">📶</div><h2>No se pudo cargar</h2><p class="note">Revisa tu internet y vuelve a abrir la app.</p><button class="btn" onclick="location.reload()">Reintentar</button></div></div>`;
  }
}
function stopListeners() { S.unsub.forEach((u) => { try { u(); } catch {} }); S.unsub = []; stopData(); stopAdmin(); }
async function onUser(user) {
  stopListeners();
  S.user = user; S.profile = null; S.isAdmin = false; S.ops = []; S.notes = {}; S.cfg = { ...C.DEFAULT_CFG }; S.ready = false;
  if (!user) return renderAuth();
  const { db, F } = S.fb;
  const email = (user.email || "").toLowerCase();
  const ref = F.doc(db, ROOT, user.uid);
  try {
    let snap = await F.getDoc(ref);
    if (!snap.exists()) {
      const name = S.pendingName || user.displayName || email.split("@")[0];
      await F.setDoc(ref, { email, name, status: email === OWNER_EMAIL ? "aprobado" : "pendiente", createdAt: F.serverTimestamp(), lastLoginAt: F.serverTimestamp() });
      snap = await F.getDoc(ref);
    } else await F.updateDoc(ref, { lastLoginAt: F.serverTimestamp() }).catch(() => {});
    S.profile = snap.data();
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<div class="auth"><div class="card center-msg"><div class="em">⚠️</div><h2>No se pudo leer tu cuenta</h2><p class="note">${esc(e.code || e.message)}<br>Si eres el dueño, revisa que pegaste las reglas nuevas de Firestore (INSTRUCCIONES.md).</p><button class="btn sec" data-act="logout">Salir</button></div></div>`;
    bindCommon(); return;
  }
  if (email === OWNER_EMAIL) S.isAdmin = true;
  else { try { S.isAdmin = (await F.getDoc(F.doc(db, "config", "admins"))).exists(); } catch { S.isAdmin = false; } }
  S.pago = P.cleanPago(null);
  S.unsub.push(F.onSnapshot(F.doc(db, "config", PAGO_DOC), (s) => { S.pago = P.cleanPago(s.data()); S.pagoPrice = Number(s.data()?.price) > 0 ? Number(s.data().price) : null; scheduleRender(); }, () => {}));
  S.unsub.push(F.onSnapshot(ref, (s) => {
    const before = S.profile?.status; S.profile = s.data() || S.profile;
    if (before !== S.profile?.status) { startDataIfAllowed(); render(); } else scheduleRender();
  }, () => {}));
  startDataIfAllowed();
  render();
}
let dataUnsub = [];
function stopData() { dataUnsub.forEach((u) => { try { u(); } catch {} }); dataUnsub = []; }
const canUse = () => S.profile?.status === "aprobado" || isOwner();
const col = (c) => S.fb.F.collection(S.fb.db, ROOT, S.user.uid, c);
const docRef = (c, id) => S.fb.F.doc(S.fb.db, ROOT, S.user.uid, c, id);
const settingsRef = () => docRef("settings", "main");
function startDataIfAllowed() {
  stopData();
  if (!canUse()) return;
  const { F } = S.fb;
  if (USAGE && !S.usoOpened) { S.usoOpened = true; USAGE.open(); }
  let got = 0;
  const mark = () => { if (++got >= 3) S.ready = true; scheduleRender(); };
  dataUnsub.push(F.onSnapshot(col("ops"), (qs) => { S.ops = qs.docs.map((d) => ({ id: d.id, ...d.data() })); mark(); }, (e) => { console.error(e); toast("Sin permiso para leer datos: " + (e.code || "")); }));
  dataUnsub.push(F.onSnapshot(col("notes"), (qs) => { S.notes = Object.fromEntries(qs.docs.map((d) => [d.id, d.data()])); mark(); }, () => {}));
  dataUnsub.push(F.onSnapshot(settingsRef(), (s) => { const d = s.data() || {}; S.cfg = { ...C.DEFAULT_CFG, ...(d.cfg || {}) }; S.cuadres = d.cuadres || {}; mark(); }, () => {}));
}
let rt = null;
function scheduleRender() { clearTimeout(rt); rt = setTimeout(render, 40); }
async function saveCfg(patch) {
  S.cfg = { ...S.cfg, ...patch };
  await S.fb.F.setDoc(settingsRef(), { cfg: S.cfg, updatedAt: S.fb.F.serverTimestamp() }, { merge: true });
}
async function saveCuadre(key, data) {
  S.cuadres = { ...S.cuadres, [key]: { ...data, at: Date.now() } };
  await S.fb.F.setDoc(settingsRef(), { cuadres: S.cuadres }, { merge: true });
}

// ---------- login ----------
let authMode = "login";
const LOGO = `<div class="logo"><img src="icon-192.png" alt=""><h1>Cuentas P2P</h1><p>Lotes, ganancias y comisiones de tus operaciones USDT/USDC (Apolo Pay y Syklo)</p></div>`;
function renderAuth(msg = "", ok = "") {
  $app.innerHTML = `<div class="auth">${LOGO}
    <div class="card glass">
      <div class="switch"><button data-mode="login" class="${authMode === "login" ? "on" : ""}">Entrar</button><button data-mode="signup" class="${authMode === "signup" ? "on" : ""}">Crear cuenta</button></div>
      ${authMode === "signup" ? `<label class="f" for="a-name">Tu nombre</label><input id="a-name" class="in" autocomplete="name" placeholder="Ej: Dixon">` : ""}
      <label class="f" for="a-email">Correo</label><input id="a-email" class="in" type="email" autocomplete="email" inputmode="email" placeholder="tucorreo@gmail.com">
      <label class="f" for="a-pass">Clave</label><input id="a-pass" class="in" type="password" autocomplete="${authMode === "signup" ? "new-password" : "current-password"}" placeholder="Mínimo 6 caracteres">
      <div class="err" id="a-err">${esc(msg)}</div>${ok ? `<div class="okmsg">${esc(ok)}</div>` : ""}
      <button class="btn" id="a-go">${authMode === "signup" ? "Crear mi cuenta" : "Entrar"}</button>
      ${authMode === "login" ? `<div class="center"><button class="link" id="a-reset">¿Olvidaste tu clave?</button></div>` : `<p class="note">Al crear tu cuenta, el administrador debe aprobarte antes de usar la app.</p>`}
      <p class="note small">Si ya tienes cuenta en «Cuentas de Ventas», entra con el mismo correo y clave.</p>
    </div>${installBtn()}<button class="btn sec share-open" data-share>📤 Compartir la app</button></div>`;
  $app.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { authMode = b.dataset.mode; renderAuth(); }));
  const { auth, A } = S.fb;
  const errText = (e) => ({
    "auth/invalid-email": "Ese correo no es válido.", "auth/missing-password": "Escribe tu clave.",
    "auth/weak-password": "La clave debe tener al menos 6 caracteres.", "auth/email-already-in-use": "Ese correo ya tiene cuenta. Toca «Entrar».",
    "auth/invalid-credential": "Correo o clave incorrectos.", "auth/wrong-password": "Correo o clave incorrectos.",
    "auth/user-not-found": "No hay cuenta con ese correo.", "auth/too-many-requests": "Demasiados intentos. Espera un rato.",
    "auth/network-request-failed": "Sin conexión a internet.", "auth/operation-not-allowed": "Activa «Correo/contraseña» en Firebase Authentication.",
  }[e.code] || "Error: " + (e.code || e.message));
  document.getElementById("a-go").onclick = async () => {
    const email = document.getElementById("a-email").value.trim().toLowerCase(), pass = document.getElementById("a-pass").value;
    const btn = document.getElementById("a-go"); btn.disabled = true;
    try {
      if (authMode === "signup") {
        const name = (document.getElementById("a-name")?.value || "").trim();
        if (!name) throw { code: "x", message: "Escribe tu nombre." };
        S.pendingName = name;
        const cred = await A.createUserWithEmailAndPassword(auth, email, pass);
        try { await A.updateProfile(cred.user, { displayName: name }); } catch {}
      } else await A.signInWithEmailAndPassword(auth, email, pass);
    } catch (e) { btn.disabled = false; document.getElementById("a-err").textContent = e.code === "x" ? e.message : errText(e); }
  };
  const reset = document.getElementById("a-reset");
  if (reset) reset.onclick = async () => {
    const email = document.getElementById("a-email").value.trim();
    if (!email) { document.getElementById("a-err").textContent = "Escribe tu correo arriba y toca otra vez «¿Olvidaste tu clave?»."; return; }
    try { await A.sendPasswordResetEmail(auth, email); renderAuth("", "Te enviamos un correo para cambiar la clave (revisa Spam)."); }
    catch (e) { document.getElementById("a-err").textContent = errText(e); }
  };
  bindCommon();
}
function renderWaiting() {
  const blocked = S.profile?.status === "bloqueado";
  const waAviso = blocked ? "" : P.avisoAprobacionLink(S.pago?.whatsapp, APP_NAME, S.user.email);
  $app.innerHTML = `<div class="auth">${LOGO}<div class="card glass center-msg"><div class="em">${blocked ? "🚫" : "⏳"}</div>
    <h2>${blocked ? "Tu acceso está bloqueado" : "Esperando aprobación"}</h2>
    <p class="note">${blocked ? "El administrador te quitó el acceso." : `Hola ${esc(S.profile?.name || "")}, tu cuenta (<b>${esc(S.user.email)}</b>) ya está creada. Cuando el administrador te apruebe, esta pantalla se abre sola.`}</p>
    ${S.isAdmin ? `<button class="btn" data-act="tab" data-tab="admin">Abrir panel de admin</button>` : ""}
    ${waAviso ? `<a class="btn" href="${esc(waAviso)}" target="_blank" rel="noopener">💬 Avisar por WhatsApp para que me aprueben</a><div class="gap"></div>` : ""}
    <button class="btn sec" data-act="logout">Salir</button></div>${installBtn()}<button class="btn sec share-open" data-share>📤 Compartir la app</button></div>`;
  bindCommon();
}

// ---------- suscripción (prueba / pagado) ----------
const plan = () => P.planState(S.profile, Date.now(), isOwner());
const readOnly = () => canUse() && !plan().active;
const dayOnly = (ms) => new Intl.DateTimeFormat("es-VE", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" }).format(new Date(ms));
const myPrice = () => P.priceFor(S.profile, S.pago?.price ?? 2);
const priceTxt = () => `$${fmt(myPrice(), 2)}/mes`;
function payInfoHtml() {
  const pg = S.pago || P.cleanPago(null);
  const msg = `Hola, ya pagué la suscripción de ${APP_NAME} (${priceTxt()}). Mi correo en la app: ${S.user?.email || ""}. Te mando el comprobante.`;
  const wa = P.waLink(pg.whatsapp, msg);
  return `<div class="pay-price">${esc(priceTxt())}</div>
    ${pg.methods.trim() ? `<div class="pay-methods">${esc(pg.methods)}</div>` : `<p class="note">Pídele los datos de pago al administrador.</p>`}
    ${wa ? `<a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">✅ Ya pagué — mandar comprobante por WhatsApp</a>` : ""}
    <p class="note">Cuando el administrador confirme tu pago, la app se activa sola.</p>`;
}
function planBar() {
  const p = plan();
  if (p.kind === "owner" || !canUse()) return "";
  if (p.kind === "expired") return `<div class="card glass plan-exp"><div class="em">⏰</div>
    <h2>${p.wasPaid ? "Tu suscripción venció" : "Tu prueba terminó"}</h2>
    <p class="note">Tus datos siguen guardados: puedes verlos y bajar tu respaldo. Para seguir anotando, paga la suscripción:</p>
    ${payInfoHtml()}
    <div class="two"><button class="btn sec" data-act="export-xlsx">⬇️ Excel</button><button class="btn sec" data-act="export-json">⬇️ JSON</button></div></div>`;
  if (p.kind === "trial") return `<button class="plan-bar" data-act="pago">🎁 Te queda${p.daysLeft === 1 ? "" : "n"} <b>${p.daysLeft} día${p.daysLeft === 1 ? "" : "s"}</b> de prueba gratis · Ver precio</button>`;
  if (p.kind === "paid" && p.daysLeft <= 3) return `<button class="plan-bar" data-act="pago">⏳ Tu suscripción vence en <b>${p.daysLeft} día${p.daysLeft === 1 ? "" : "s"}</b> · Renovar</button>`;
  return "";
}
function sheetPago() {
  const p = plan();
  const head = p.kind === "trial" ? `<p class="note">Prueba gratis hasta el <b>${esc(dayOnly(p.until))}</b>. Después cuesta:</p>`
    : p.kind === "paid" ? `<p class="note">Pagado hasta el <b>${esc(dayOnly(p.until))}</b>. Para renovar:</p>`
    : `<p class="note">${p.wasPaid ? "Tu suscripción venció" : "Tu prueba terminó"}. Puedes ver tus datos, pero para anotar necesitas pagar:</p>`;
  openSheet("💳 Suscripción", head + payInfoHtml() + `<button class="btn sec" data-close>Cerrar</button>`);
}
// acciones que guardan datos: si la prueba/suscripción venció, se muestra el cobro
const WRITE_ACTS = new Set(["op", "ocr", "paste-syklo", "gasto", "import", "seed", "fixdates", "fixdate1", "user"]);
// admin: estado del plan de cada usuario + ajustes de cobro
function planPill(x) {
  if ((x.email || "").toLowerCase() === OWNER_EMAIL) return `<span class="tag g">Dueño · gratis</span>`;
  if ((x.status || "pendiente") !== "aprobado") return "";
  const p = P.planState(x, Date.now(), false);
  if (p.kind === "free") return `<span class="tag g">💝 Gratis siempre</span>`;
  if (p.kind === "paid") return `<span class="tag g">Pagado hasta ${esc(dayOnly(p.until))}</span>${pricePill(x)}`;
  if (p.kind === "trial") return `<span class="tag a">Prueba hasta ${esc(dayOnly(p.until))}</span>${pricePill(x)}`;
  return `<span class="tag r">Vencido${p.until ? " " + esc(dayOnly(p.until)) : ""}</span>${pricePill(x)}`;
}
// precio que paga cada usuario (especial o general)
function pricePill(x) {
  if ((x.email || "").toLowerCase() === OWNER_EMAIL || (x.status || "pendiente") !== "aprobado" || x.free === true) return "";
  const esp = P.cleanPrecio(x.precio);
  return esp != null ? ` <span class="tag a">💲 Precio: $${fmt(esp, 2)}/mes (especial)</span>`
    : ` <span class="price-gen">Precio general $${fmt(S.pago?.price ?? 2, 2)}/mes</span>`;
}
function planBtns(x) {
  if ((x.email || "").toLowerCase() === OWNER_EMAIL || (x.status || "pendiente") !== "aprobado") return "";
  return `<button class="btn green-b small" data-act="plan" data-id="${esc(x.id)}" data-m="1">+1 mes</button><button class="btn green-b small" data-act="plan" data-id="${esc(x.id)}" data-m="3">+3 meses</button><button class="btn sec small" data-act="plan-menos" data-id="${esc(x.id)}">−1 mes</button><button class="btn sec small" data-act="plan-fecha" data-id="${esc(x.id)}">📅 Fecha exacta</button><button class="btn red-b small" data-act="plan" data-id="${esc(x.id)}" data-m="0">Quitar</button><button class="btn sec small" data-act="plan" data-id="${esc(x.id)}" data-m="-1">${x.free === true ? "Quitar gratis" : "💝 Gratis siempre"}</button><button class="btn sec small" data-act="precio" data-id="${esc(x.id)}">💲 Precio especial</button>`;
}
function cobroCard() {
  const pg = S.pago || P.cleanPago(null);
  return `<div class="card glass"><h2>💳 Ajustes de cobro</h2>
    ${numField("pg-price", "Precio por mes (USD)", "2", String(pg.price).replace(".", ","))}
    <label class="f" for="pg-methods">Cómo te pagan (lo ve quien tiene que pagar)</label>
    <textarea id="pg-methods" class="in" rows="4" placeholder="Escribe aquí tus datos de pago">${esc(pg.methods)}</textarea>
    <label class="f" for="pg-wa">Tu WhatsApp para recibir comprobantes</label>
    <input id="pg-wa" class="in" type="tel" inputmode="tel" placeholder="Ej: 0414-0000000" value="${esc(pg.whatsapp)}">
    <div class="err" id="pg-err"></div>
    <button class="btn" id="pg-save">Guardar ajustes de cobro</button>
    <p class="note">Usuarios nuevos: ${P.TRIAL_DAYS} días gratis desde que los apruebas. Los que ya estaban: prueba hasta el ${esc(dayOnly(P.LEGACY_END_MS - 1))}. Tú (dueño) nunca pagas.</p></div>`;
}
async function savePago() {
  const err = document.getElementById("pg-err");
  const price = parseNum(val("pg-price"), "dec");
  if (!(price > 0)) { err.textContent = "Pon un precio válido."; return; }
  try {
    await S.fb.F.setDoc(S.fb.F.doc(S.fb.db, "config", PAGO_DOC), { price, methods: val("pg-methods").trim(), whatsapp: val("pg-wa").trim(), updatedAt: S.fb.F.serverTimestamp() });
    toast("Ajustes de cobro guardados ✅");
  } catch (e) { err.textContent = "No se pudo guardar: " + (e.code || e.message); }
}
function sheetPrecio(id) {
  const x = S.adminUsers.find((u) => u.id === id); if (!x) return;
  const esp = P.cleanPrecio(x.precio), gen = S.pago?.price ?? 2;
  openSheet("💲 Precio especial", `<p class="note">Para <b>${esc(x.name || x.email || "")}</b>. Precio general: <b>$${fmt(gen, 2)}/mes</b>${esp != null ? ` · ahora paga <b>$${fmt(esp, 2)}/mes</b> (especial)` : ""}.</p>
    ${numField("pp-val", "Precio por mes para este usuario (USD)", "Ej: 1,50", esp != null ? String(esp).replace(".", ",") : "")}
    <p class="note" id="pp-hint">Ese precio lo verá solo esta persona (en su prueba, al pagar y al compartir). Los demás siguen con el general.</p>
    <div class="err" id="pp-err"></div>
    <button class="btn" id="pp-save">Guardar</button>
    ${esp != null ? `<button class="btn sec" id="pp-del">Quitar (usar precio general)</button>` : ""}`);
  const inp = document.getElementById("pp-val"), hint = document.getElementById("pp-hint");
  const base = hint.textContent;
  inp.addEventListener("input", () => {
    const v = parseNum(val("pp-val"), "dec");
    hint.innerHTML = v === 0 ? "Con $0 mejor usa <b>💝 Gratis siempre</b>: así nunca le vence ni le sale pantalla de pago." : esc(base);
  });
  document.getElementById("pp-save").onclick = async () => {
    const err = document.getElementById("pp-err");
    const v = P.cleanPrecio(parseNum(val("pp-val"), "dec"));
    if (v == null) { err.textContent = "Pon un precio válido (ej: 1,50)."; return; }
    try { await S.fb.F.updateDoc(S.fb.F.doc(S.fb.db, ROOT, id), { precio: v, planChangedAt: S.fb.F.serverTimestamp() }); closeSheet(); toast(`Precio especial $${fmt(v, 2)}/mes ✅`); }
    catch (e) { err.textContent = "No se pudo guardar: " + (e.code || e.message); }
  };
  const del = document.getElementById("pp-del");
  if (del) del.onclick = async () => {
    try { await S.fb.F.updateDoc(S.fb.F.doc(S.fb.db, ROOT, id), { precio: S.fb.F.deleteField(), planChangedAt: S.fb.F.serverTimestamp() }); closeSheet(); toast("Ahora usa el precio general ✅"); }
    catch (e) { document.getElementById("pp-err").textContent = "No se pudo: " + (e.code || e.message); }
  };
}
async function changePlan(id, months) {
  const x = S.adminUsers.find((u) => u.id === id); if (!x) return;
  const { F } = S.fb; const now = Date.now();
  let upd;
  if (months === -1) {
    const on = x.free !== true;
    if (!on && !confirm(`¿Quitarle el acceso gratis a ${x.name || x.email}? Pasará a prueba/pagado normal.`)) return;
    try { await F.updateDoc(F.doc(S.fb.db, ROOT, id), { free: on, planChangedAt: F.serverTimestamp() }); toast(on ? "💝 Gratis para siempre ✅" : "Gratis quitado"); }
    catch (e) { toast("No se pudo: " + (e.code || e.message)); }
    return;
  }
  if (months > 0) {
    const cur = P.planState(x, now, false);
    const base = cur.kind === "paid" ? cur.until : now;
    upd = { paidUntil: F.Timestamp.fromMillis(P.extendPaid(base, months, now)) };
  } else {
    if (!confirm(`¿Quitarle el acceso pagado/prueba a ${x.name || x.email}? Podrá ver sus datos pero no anotar.`)) return;
    upd = { paidUntil: F.Timestamp.fromMillis(now), trialEnds: F.Timestamp.fromMillis(now) };
  }
  try { await F.updateDoc(F.doc(S.fb.db, ROOT, id), { ...upd, planChangedAt: F.serverTimestamp() }); toast(months > 0 ? `+${months} mes${months > 1 ? "es" : ""} ✅` : "Acceso quitado"); }
  catch (e) { toast("No se pudo: " + (e.code || e.message)); }
}

// −1 mes: corregir si se puso un mes de más (baja 30 días de paidUntil).
async function menosMes(id) {
  const x = S.adminUsers.find((u) => u.id === id); if (!x) return;
  const cur = P.tsMs(x.paidUntil);
  if (!cur) { toast("No tiene mes pagado que bajar (está en prueba o gratis)"); return; }
  const nuevo = P.subtractMonth(cur), now = Date.now();
  const quien = x.name || x.email || "";
  const msg = nuevo <= now
    ? `¿Bajarle un mes a ${quien}? Quedaría vencido el ${dayOnly(nuevo)} y no podría anotar. ¿Seguro?`
    : `¿Bajarle un mes a ${quien}? Vencería el ${dayOnly(nuevo)} (antes ${dayOnly(cur)}).`;
  if (!confirm(msg)) return;
  const { F } = S.fb;
  try { await F.updateDoc(F.doc(S.fb.db, ROOT, id), { paidUntil: F.Timestamp.fromMillis(nuevo), planChangedAt: F.serverTimestamp() }); toast(`−1 mes ✅ Vence el ${dayOnly(nuevo)}${x.free === true ? " (sigue 💝 Gratis siempre)" : ""}`); }
  catch (e) { toast("No se pudo: " + (e.code || e.message)); }
}
// 📅 Fecha exacta: poner el vencimiento en la fecha que pagó, fin del día en Caracas.
function sheetFechaExacta(id) {
  const x = S.adminUsers.find((u) => u.id === id); if (!x) return;
  const cur = P.tsMs(x.paidUntil), st = P.planState(x, Date.now(), false);
  const actual = x.free === true ? "💝 Gratis siempre (esta fecha no le afecta mientras siga gratis)"
    : st.kind === "paid" ? `Pagado hasta el <b>${esc(dayOnly(st.until))}</b>`
    : st.kind === "trial" ? `En prueba gratis hasta el <b>${esc(dayOnly(st.until))}</b>`
    : "Vencido";
  openSheet("📅 Fecha exacta de vencimiento", `<p class="note">Para <b>${esc(x.name || x.email || "")}</b>. Ahora: ${actual}.</p>
    <label class="f" for="pf-fecha">Vence el día</label><input id="pf-fecha" class="in" type="date" value="${P.dateInputValue(cur && cur > Date.now() ? cur : Date.now() + 30 * P.DAY)}">
    <p class="note">Queda pagado hasta el final de ese día (hora de Venezuela). Sirve si pagó por una fecha o unos meses exactos.</p>
    <div class="err" id="pf-err"></div>
    <button class="btn" id="pf-save">Guardar fecha</button>
    <button class="btn sec" data-close>Cancelar</button>`);
  document.getElementById("pf-save").onclick = async () => {
    const err = document.getElementById("pf-err");
    const ms = P.exactDateEndMs(val("pf-fecha"));
    if (ms == null) { err.textContent = "Escoge una fecha válida."; return; }
    if (ms <= Date.now() && !confirm(`Esa fecha ya pasó: quedaría vencido el ${dayOnly(ms)}. ¿Seguro?`)) return;
    const { F } = S.fb;
    try { await F.updateDoc(F.doc(S.fb.db, ROOT, id), { paidUntil: F.Timestamp.fromMillis(ms), planChangedAt: F.serverTimestamp() }); closeSheet(); toast(`📅 Pagado hasta el ${dayOnly(ms)} ✅${x.free === true ? " (sigue 💝 Gratis siempre)" : ""}`); }
    catch (e) { err.textContent = "No se pudo guardar: " + (e.code || e.message); }
  };
}

// ---------- pantalla principal ----------
const TABS = [["dash", "📊", "Dashboard"], ["ves", "🇻🇪", "Resumen VES"], ["usd", "💵", "Operaciones USD"], ["ratings", "⭐", "Ratings"], ["ajustes", "⚙️", "Ajustes"]];
const tabCur = () => (S.tab === "ves" ? "VES" : S.tab === "usd" ? "USD" : null);
function render() {
  if (!S.fb) return;
  if (!S.user) return renderAuth();
  if (!S.profile) return;
  if (!canUse() && !(S.isAdmin && S.tab === "admin")) return renderWaiting();
  const res = calcAll();
  let body = "";
  if (S.tab === "dash" || S.tab === "ves" || S.tab === "usd") body = viewSummary(viewData(res), tabCur());
  else if (S.tab === "ratings") body = viewRatings(res);
  else if (S.tab === "ajustes") body = viewAjustes(res);
  else if (S.tab === "admin" && S.isAdmin) body = viewAdmin();
  const y = window.scrollY;
  $app.innerHTML = `<div class="wrap">
    <div class="topbar"><div class="brand"><img src="icon-192.png" alt="">Cuentas P2P</div>
      <div class="tb-r">${S.isAdmin ? `<button class="icon-btn ${S.tab === "admin" ? "on" : ""}" data-act="tab" data-tab="admin" aria-label="Admin">👑</button>` : ""}
      <button class="btn sec small share-top" data-share aria-label="Compartir la app">📤<span class="share-lbl"> Compartir</span></button>
      <button class="icon-btn" data-act="calendar" aria-label="Calendario">📅</button>
      <button class="btn sec small" data-act="logout">Salir</button></div></div>
    ${!S.ready ? `<div class="note center">Cargando tus datos…</div>` : ""}
    ${S.tab !== "admin" ? planBar() : ""}
    ${body}
  </div>
  <nav class="tabs">${TABS.map(([k, ic, l]) => `<button class="tab ${S.tab === k ? "on" : ""}" data-act="tab" data-tab="${k}"><span class="ic">${ic}</span><span class="tl">${l}</span></button>`).join("")}</nav>`;
  bindCommon();
  window.scrollTo(0, y);
  if (S.tab === "admin" && S.isAdmin) startAdmin(); else stopAdmin();
}

const PER = { hoy: "Hoy", semana: "Semana", mes: "Mes", todo: "Todo" };
function viewSummary(vd, cur) {
  const { ops: V, res } = vd;
  const period = S.day || S.period;
  const U = uView();
  const t = C.periodTotals(V, res, period, cur);
  const label = S.day ? dayF(S.day) : { hoy: "Hoy", semana: "Esta semana", mes: "Este mes", todo: "Todo" }[S.period];
  const bigs = cur === "USD" ? [signed(t.gainUSD, "USD")] : cur === "VES" ? [signed(t.gainVES, "VES")] : [signed(t.gainVES, "VES"), signed(t.gainUSD, "USD")];
  const today = C.periodTotals(V, res, "hoy", null);
  const goalBar = (lbl, val, meta, unit) => {
    if (!(meta > 0)) return `<div class="goal"><div class="gl"><span>${lbl}</span><button class="link w" data-act="tab" data-tab="ajustes">Poner meta</button></div></div>`;
    const pct = Math.max(0, Math.min(100, (val / meta) * 100));
    return `<div class="goal"><div class="gl"><span>${lbl}</span><span>${unit === "VES" ? bsF(val) : fmt(val) + " USDT"} / ${unit === "VES" ? bsF(meta) : fmt(meta) + " USDT"} · ${Math.round(pct)}%</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
  };
  const lots = res.lots.filter((l) => !l.closed && (!cur || l.cur === cur)).sort((a, b) => a.n - b.n);
  const old = lots.filter((l) => Date.now() - l.openedAt > (Number(S.cfg.loteViejoH) || 6) * 3600e3);
  const hist = C.sortOps(V).reverse().filter((o) => (!cur || curOf(o.method) === cur || (o.type === "gasto" && res.info[o.id]?.cur === cur)) && C.inPeriod(o.at, period));
  return `
  <div class="card hero">
    <div class="chips">${Object.entries(PER).map(([k, l]) => `<button class="chip ${!S.day && S.period === k ? "on" : ""}" data-act="period" data-p="${k}">${l}</button>`).join("")}
      ${S.day ? `<button class="chip on" data-act="clearday">📅 ${esc(dayF(S.day))} ✕</button>` : `<button class="chip" data-act="calendar">📅 Fecha</button>`}</div>
    <div class="chips plats">${[["todas", "Todas"], ["apolo", "Apolo"], ["syklo", "Syklo"]].map(([k, l]) => `<button class="chip small ${S.platF === k ? "on" : ""}" data-act="platf" data-p="${k}">${l}</button>`).join("")}</div>
    <div class="label">Ganancia neta · ${esc(label)}${cur ? ` · ${cur === "VES" ? "Bolívares" : "USD (Wally/Zinli)"}` : ""}${S.platF !== "todas" ? ` · ${PLATFORMS[S.platF].label}` : ""}</div>
    ${bigs.map((b, i) => `<div class="${i ? "big2" : "big"}">${b}</div>`).join("")}
    <div class="sub">${t.nOps} operaciones · ${fmtQ(t.ventasUSDT, 2)} ${U} vendidos · ${fmtQ(t.comprasUSDT, 2)} comprados · ${t.cierres} lote(s) cerrado(s)</div>
    <div class="goals">${cur !== "USD" ? goalBar("Meta Bs de hoy", today.gainVES, S.cfg.metaBs, "VES") : ""}${cur !== "VES" ? goalBar("Meta Cripto de hoy", today.gainUSD, S.cfg.metaUsdt, "USD") : ""}</div>
  </div>
  ${badDatesCard()}
  <div class="actions">
    <button class="act sell" data-act="op" data-type="venta"><span class="ic">↗</span>Venta</button>
    <button class="act buy" data-act="op" data-type="compra"><span class="ic">↙</span>Compra</button>
    <button class="act cam" data-act="ocr"><span class="ic">📷</span>Por captura</button>
    <button class="act cam paste" data-act="paste-syklo"><span class="ic">📋</span>Pegar operaciones de Syklo</button>
  </div>
  ${old.length ? `<div class="card warn"><b>⏰ Lote${old.length > 1 ? "s" : ""} sin recomprar hace rato</b>${old.map((l) => { const be = C.lotBreakEven(l, S.cfg); return `<div class="s">Lote #${l.n}${hasSyklo() ? " (" + PLATFORMS[l.plat].short + ")" : ""}: faltan <b>${qF(l.remaining, 2)} ${unitOf(l.plat)}</b> · abierto hace ${ageF(l.openedAt)} · para no perder ${l.cur === "USD" ? "≤ " + fmt(be.usd, 3) : `PM ≤ ${fmt(be.pm, 3)} · Bancaribe ≤ ${fmt(be.bancaribe, 3)}`}</div>`; }).join("")}</div>` : ""}
  <div class="card glass"><div class="hrow"><h3>📦 Lotes abiertos</h3><span class="muted">${lots.length}</span></div>
    ${lots.length ? lots.map((l) => lotCard(l)).join("") : `<div class="empty">No hay lotes abiertos. Cada venta abre un lote y las compras lo cierran.</div>`}
  </div>
  <div class="card glass"><h3>🧰 Herramientas</h3><div class="tools">
    ${[["anuncio", "🧮", "Armador de anuncio", true], ["resumen", "🧾", "Resumen del día", true], ["proyeccion", "📈", "Proyección", true], ["publicar", "🧮", "¿Cuánto puedo publicar?", cur !== "USD"], ["bscuadre", "🏦", "Bs que deberías tener", cur !== "USD"], ["recompra", "🎯", "Calculadora de recompra", true], ["brecha", "↔️", "Calculadora de brecha", true],
      ["costo", "🧾", "Costo real por " + (S.platF === "syklo" ? "USDC" : "USDT"), true], ["saldos", "⚖️", "Cuadre de saldos", true], ["capital", "💼", "Tu capital", true], ["stats", "📈", "Estadísticas", true], ["chart", "📉", "Gráfica del capital", true]]
      .filter((x) => x[3]).map(([k, ic, l]) => `<button class="tool" data-act="tool" data-k="${k}"><span>${ic}</span>${l}</button>`).join("")}
  </div></div>
  <div class="card glass"><div class="hrow"><h3>🧾 Operaciones · ${esc(label)}</h3><span class="muted">${hist.length}</span></div>
    ${hist.length ? hist.map((o) => opCard(o, res)).join("") : `<div class="empty">Sin operaciones en este período.${V.length && !S.day && S.period !== "todo" ? ` Tienes <b>${V.length}</b> operaciones en total: toca <button class="link" data-act="period" data-p="todo">«Todo»</button> para verlas.` : ""}</div>`}
  </div>`;
}

function lotCard(l) {
  const be = C.lotBreakEven(l, S.cfg);
  const realized = l.pieces.reduce((a, p) => a + p.gain, 0);
  const done = l.usdt - l.remaining;
  const pct = l.usdt > 0 ? (done / l.usdt) * 100 : 0;
  return `<div class="lot ${l.cur === "USD" ? "usd" : "ves"}">
    <div class="lt"><b>Lote #${l.n}</b> ${platTag(l.plat)} <span class="muted">${esc(l.op.user || "")} · ${METHODS[l.op.method]?.label || ""} · ${whenF(l.openedAt)}</span></div>
    <div class="lrow"><div><div class="k">Faltan por recomprar</div><div class="v">${qF(l.remaining, 4)} ${unitOf(l.plat)}</div></div><div><div class="k">Vendiste a</div><div class="v">${priceF(l.ps, l.cur)}</div></div></div>
    <div class="bar thin"><i style="width:${pct}%"></i></div>
    <div class="s">De ${qF(l.usdt, 4)} ${unitOf(l.plat)}${l.gastos.length ? ` · gastado/retirado ${qF(l.gastos.reduce((a, g) => a + g.take, 0), 4)}` : ""} · realizado <b class="${realized >= 0 ? "green" : "red"}">${signed(realized, l.cur)}</b> · abierto hace ${ageF(l.openedAt)}</div>
    <div class="be">Para no perder: ${l.cur === "USD" ? `recompra a <b>≤ ${fmt(be.usd, 3)}</b>` : `Pago Móvil <b>≤ ${fmt(be.pm, 3)}</b> · Bancaribe <b>≤ ${fmt(be.bancaribe, 3)}</b>`}</div>
    <div class="lbtns"><button class="btn small sec" data-act="tool" data-k="recompra" data-lot="${l.n}">🎯 Recomprar</button><button class="btn small sec" data-act="gasto" data-lot="${l.n}">Gasté / retiré de este lote</button></div>
  </div>`;
}

function opCard(o, res) {
  const i = res.info[o.id] || {};
  const cur = i.cur || curOf(o.method);
  const met = METHODS[o.method]?.label || "";
  const pl = i.plat || platOf(o), U = unitOf(pl);
  if (o.type === "gasto") {
    return `<div class="op gasto" data-act="opview" data-id="${esc(o.id)}">
      <div class="av">−</div><div class="ob"><div class="ot"><b>${esc(o.label || "Gasto / retiro")}</b><span class="tag a">GASTO</span></div>
      <div class="oa"><span class="q">${qF(o.usdt, 4)} ${U}</span><span>${cur === "USD" ? usdF(i.value || 0) : bsF(i.value || 0)}</span></div>
      <div class="of">${i.lotN ? `Del lote #${i.lotN}` : "Sin lote"} · ${whenF(o.at)} · sin ganancia ni pérdida</div></div></div>`;
  }
  const sale = o.type === "venta";
  let extra = "", foot = "";
  if (sale) {
    const lot = res.lots.find((l) => l.n === i.lotN);
    if (lot) {
      if (lot.closed && lot.pieces.length) extra = `<div class="gain ${lot.gain >= 0 ? "pos" : "neg"}">Ganancia del lote #${lot.n}: <b>${signed(lot.gain, cur)}</b></div>`;
      else if (lot.closed) extra = `<div class="gain">Lote #${lot.n} cerrado sin recompras (gasto/retiro)</div>`;
      else extra = `<div class="gain open">Lote #${lot.n} abierto · faltan ${qF(lot.remaining, 4)} ${U}${lot.pieces.length ? ` · realizado ${signed(lot.pieces.reduce((a, p) => a + p.gain, 0), cur)}` : ""}</div>`;
    }
    foot = `Lote #${i.lotN ?? "?"}`;
  } else {
    const parts = (i.pieces || []).map((p) => (p.closesLot ? `Cerró lote #${p.lotN} (${qF(p.take, 2)} ${U}, ${signed(p.gain, cur)})` : `${qF(p.take, 2)} ${U} del lote #${p.lotN} (${signed(p.gain, cur)})`));
    if (i.sinLote >= 0.0001) parts.push(`${qF(i.sinLote, 4)} ${U} sin lote`);
    foot = parts.join(" · ") || "Sin lote abierto";
  }
  const total = sale ? i.total : i.paid;
  const fourth = `Com. ${PLATFORMS[pl].short} ${qF(i.fee, 4)} ${U}${!sale && i.bank ? ` · banco ${bsF(i.bank)}` : ""}`;
  return `<div class="op ${sale ? "venta" : "compra"}" data-act="opview" data-id="${esc(o.id)}">
    <div class="av">${esc(initial(o.user))}</div>
    <div class="ob"><div class="ot"><b>${esc(o.user || "(sin usuario)")}</b> ${markTag(o.user)}<span class="tag ${sale ? "r" : "g"}">${sale ? "VENTA" : "COMPRA"}</span>${platTag(pl)}</div>
      <div class="om">${esc(met)} · ${whenF(o.at)}</div>
      <div class="oa"><span class="q">${qF(o.usdt, 4)} ${U}</span><span>${sale ? "" : "Pagaste "}${money(total || 0, cur)}</span><span class="muted">@ ${priceF(o.price, cur)}</span></div>
      <div class="om">${fourth}</div>
      ${extra}
      <div class="of">${o.order ? `#${esc(o.order)} · ` : ""}${esc(foot)} · Completado</div></div></div>`;
}

// ---------- Ratings (usuarios) ----------
function userStats(res) {
  const m = new Map();
  const get = (u) => { const k = C.userKey(u); if (!m.has(k)) m.set(k, { name: u, key: k, ops: 0, ventas: 0, compras: 0, usdt: 0, gainVES: 0, gainUSD: 0, last: 0 }); return m.get(k); };
  for (const o of S.ops) {
    if (!o.user || o.type === "gasto") continue;
    const s = get(o.user); s.ops++; s.usdt += Number(o.usdt) || 0; s.last = Math.max(s.last, o.at || 0);
    if (o.type === "venta") s.ventas++; else s.compras++;
    for (const p of res.info[o.id]?.pieces || []) { if (res.info[o.id].cur === "USD") s.gainUSD += p.gain; else s.gainVES += p.gain; }
  }
  for (const [k, n] of Object.entries(S.notes)) if (!m.has(k)) m.set(k, { name: n.name || k, key: k, ops: 0, ventas: 0, compras: 0, usdt: 0, gainVES: 0, gainUSD: 0, last: 0 });
  return [...m.values()];
}
function viewRatings(res) {
  const q = S.search.trim().toLowerCase();
  const list = userStats(res).filter((u) => !q || u.name.toLowerCase().includes(q)).sort((a, b) => b.last - a.last);
  return `<div class="card glass"><h2>⭐ Ratings de usuarios</h2>
    <input id="r-search" class="in" placeholder="Buscar usuario…" value="${esc(S.search)}" autocomplete="off">
    <p class="note">Marca a cada contraparte: confiable, paga lento o cuidado. La marca sale en el historial y al anotar una operación.</p>
    ${list.length ? list.map((u) => { const n = S.notes[u.key]; return `<div class="urow" data-act="user" data-u="${esc(u.name)}">
      <div class="av">${esc(initial(u.name))}</div><div class="ob"><div class="ot"><b>${esc(u.name)}</b> ${markTag(u.name)}</div>
      <div class="om">${u.ops} op. (${u.ventas} ventas · ${u.compras} compras) · ${qF(u.usdt, 2)} USDT${u.last ? " · última " + whenF(u.last) : ""}</div>
      ${u.gainVES || u.gainUSD ? `<div class="om">Ganancia de sus cierres: ${u.gainVES ? signed(u.gainVES, "VES") : ""} ${u.gainUSD ? signed(u.gainUSD, "USD") : ""}</div>` : ""}
      ${n?.text ? `<div class="om">📝 ${esc(n.text)}</div>` : ""}</div></div>`; }).join("") : `<div class="empty">Sin usuarios todavía.</div>`}
  </div>`;
}
function sheetUser(name) {
  const res = calcAll();
  const k = C.userKey(name), n = S.notes[k] || {};
  const ops = C.sortOps(S.ops).reverse().filter((o) => C.userKey(o.user) === k);
  let mark = n.mark || "";
  openSheet(esc(name), `<div class="seg3">${["", "confiable", "lento", "cuidado"].map((m) => `<button data-mk="${m}" class="${mark === m ? "on" : ""} ${m ? MARKS[m].c : ""}">${m ? MARKS[m].l : "Sin marca"}</button>`).join("")}</div>
    <label class="f" for="u-note">Nota</label><textarea id="u-note" class="in" rows="2" placeholder="Ej: paga rápido por Pago Móvil">${esc(n.text || "")}</textarea>
    <button class="btn" id="u-save">Guardar</button><div class="gap"></div>
    ${ops.length ? ops.map((o) => opCard(o, res)).join("") : `<div class="empty">Sin operaciones con este usuario.</div>`}`);
  document.querySelectorAll("[data-mk]").forEach((b) => (b.onclick = () => { mark = b.dataset.mk; document.querySelectorAll("[data-mk]").forEach((x) => x.classList.toggle("on", x === b)); }));
  document.getElementById("u-save").onclick = async () => {
    try { await S.fb.F.setDoc(docRef("notes", k), { name, mark, text: document.getElementById("u-note").value.trim(), updatedAt: Date.now() }); closeSheet(); toast("Guardado"); }
    catch (e) { toast("No se pudo guardar: " + (e.code || e.message)); }
  };
  bindSheetOps();
}

// ---------- Ajustes ----------
function viewAjustes(res) {
  const c = S.cfg;
  const cap = C.capital(S.ops, res, C.capCfg(c, "todas"));
  return `<div class="card glass"><h2>⚙️ Comisiones</h2>
    <label class="toggle"><input type="checkbox" id="s-apoloAuto" ${c.apoloAuto !== false ? "checked" : ""}> Comisión automática de Apolo Pay (${fmtQ(c.apoloPct * 100, 3)} %)</label>
    <label class="toggle"><input type="checkbox" id="s-sykloAuto" ${c.sykloAuto !== false ? "checked" : ""}> Comisión automática de Syklo (${fmtQ((Number(c.sykloPct) || 0) * 100, 3)} %)</label>
    <p class="note">Apagada, escribes la comisión de esa plataforma a mano en cada operación.</p>
    <div class="two"><div>${numField("s-apoloPct", "Comisión Apolo (%)", "0,2", inF(c.apoloPct * 100))}</div><div>${numField("s-sykloPct", "Comisión Syklo (%)", "0", inF((Number(c.sykloPct) || 0) * 100))}</div></div>
    <p class="note">Cada operación usa la comisión de su plataforma. Syklo viene en 0 %: cámbialo si te cobra algo.</p>
    ${numField("s-pmPct", "Pago Móvil (%)", "0,3", inF(c.pmPct * 100))}
    ${numField("s-pmMin", "Mínimo Pago Móvil (Bs)", "14", inF(c.pmMin), "bs")}
    <p class="note">La comisión de Pago Móvil se cobra solo cuando <b>compras</b> USDT pagando por Pago Móvil, una sola vez por orden. Bancaribe, otros bancos, transferencias, Wally y Zinli no la llevan.</p>
  </div>
  <div class="card glass"><h2>🎯 Metas diarias</h2>
    <div class="two"><div>${numField("s-metaBs", "Meta Bs (Pago Móvil, bancos)", "10.000", inF(c.metaBs), "bs")}</div><div>${numField("s-metaUsdt", "Meta Cripto (USDT, Wally/Zinli)", "5", inF(c.metaUsdt))}</div></div>
  </div>
  <div class="card glass"><h2>💼 Capital y saldos iniciales</h2>
    ${numField("s-cap", "Capital inicial (USDT)", "57,381", inF(c.capitalInicial))}
    <label class="toggle"><input type="checkbox" id="s-incl" ${c.incluirGanancia ? "checked" : ""}> Sumar la ganancia al capital</label>
    ${numField("s-sykIni", "Saldo inicial Syklo (USDC)", "0", inF(c.sykloInicial))}
    <div class="two"><div>${numField("s-bsIni", "Bs iniciales que no son del negocio", "156", inF(c.bsInicial), "bs")}</div><div>${numField("s-wIni", "Wally inicial ($)", "0", inF(c.wallyInicial))}</div></div>
    <p class="note">El capital inicial es tu saldo de Apolo (USDT). Si también trabajas por Syklo, pon su saldo inicial en USDC.</p>
    <p class="note">Capital actual: <b>${fmt(cap.total, 4)} ${hasSyklo() || c.sykloInicial ? "USDT/USDC" : "USDT"}</b> (${fmt(cap.enLotes, 4)} en lotes abiertos).</p>
  </div>
  <div class="card glass"><h2>🔔 Avisos</h2>
    <label class="f" for="s-viejo">Avisar si un lote sigue abierto después de</label>
    <select id="s-viejo" class="in">${[3, 6, 12, 24].map((h) => `<option value="${h}" ${Number(c.loteViejoH) === h ? "selected" : ""}>${h} horas</option>`).join("")}</select>
    <label class="f" for="s-gdia">La ganancia de un lote cuenta en el día de…</label><select id="s-gdia" class="in"><option value="venta" ${c.gananciaDia !== "compra" ? "selected" : ""}>la venta que abrió el lote</option><option value="compra" ${c.gananciaDia === "compra" ? "selected" : ""}>la compra que lo cerró</option></select></label>
    <label class="toggle"><input type="checkbox" id="s-sonido" ${c.sonido !== false ? "checked" : ""}> Campanita al cerrar un lote</label>
    <button class="btn sec small" data-act="chime">🔔 Probar sonido</button>
  </div>
  <div class="err" id="s-err"></div><button class="btn" id="s-save">Guardar ajustes</button>
  <div class="card glass"><h2>💾 Respaldo</h2>
    <div class="two"><button class="btn sec" data-act="export-xlsx">⬇️ Excel</button><button class="btn sec" data-act="export-json">⬇️ JSON</button></div>
    <button class="btn sec" data-act="import">⬆️ Importar respaldo (Excel, CSV o JSON)</button>
    <button class="btn sec" data-act="paste-syklo">📋 Pegar operaciones de Syklo</button>
    <p class="note">Puedes traer el respaldo en Excel que bajas de «Cuentas P2P» en Muse. Las operaciones repetidas (mismo número de orden) se saltan.</p>
    ${isOwner() ? `<button class="btn sec" data-act="seed">📥 Cargar mis operaciones de Apolo (6–7 dic)</button>` : ""}
  </div>
  <div class="card glass"><h2>📤 Compartir la app</h2><p class="note">Pásale el enlace o el QR a otros traders. Tú los apruebas desde el panel 👑.</p><button class="btn" data-share>📤 Compartir la app</button></div>
  <div class="card glass"><h2>📱 App</h2>${installBtn("btn sec") || `<p class="note">Ya la tienes instalada ✅</p>`}
    ${S.isAdmin ? `<button class="btn sec" data-act="tab" data-tab="admin">👑 Panel de administrador</button>` : ""}
    <p class="note">Sesión: ${esc(S.user.email)}</p><button class="btn sec" data-act="logout">Cerrar sesión</button></div>`;
}
async function saveAjustes() {
  if (readOnly()) { sheetPago(); return; }
  const err = document.getElementById("s-err");
  const n = (id, mode) => parseNum(val(id), mode);
  const patch = {
    apoloAuto: document.getElementById("s-apoloAuto").checked,
    apoloPct: n("s-apoloPct") / 100, pmPct: n("s-pmPct") / 100, pmMin: n("s-pmMin", "bs"),
    sykloAuto: document.getElementById("s-sykloAuto").checked, sykloPct: (n("s-sykloPct") || 0) / 100, sykloInicial: n("s-sykIni") || 0,
    metaBs: n("s-metaBs", "bs") || 0, metaUsdt: n("s-metaUsdt") || 0,
    capitalInicial: n("s-cap") || 0, incluirGanancia: document.getElementById("s-incl").checked,
    bsInicial: n("s-bsIni", "bs") || 0, wallyInicial: n("s-wIni") || 0,
    loteViejoH: Number(val("s-viejo")) || 6, sonido: document.getElementById("s-sonido").checked, gananciaDia: document.getElementById("s-gdia").value,
  };
  if (!(patch.apoloPct >= 0) || !(patch.sykloPct >= 0) || !(patch.pmPct >= 0) || !(patch.pmMin >= 0)) { err.textContent = "Revisa las comisiones."; return; }
  try { await saveCfg(patch); toast("Ajustes guardados ✅"); render(); } catch (e) { err.textContent = "No se pudo guardar: " + (e.code || e.message); }
}

// ---------- Admin ----------
function viewAdmin() {
  const u = [...S.adminUsers].sort((a, b) => (tsToMs(b.createdAt) || 0) - (tsToMs(a.createdAt) || 0));
  const pend = u.filter((x) => (x.status || "pendiente") === "pendiente").length;
  const d = (v) => { const ms = tsToMs(v); return ms ? whenF(ms) : "—"; };
  return `<div class="card hero"><div class="label">Panel de administrador · Cuentas P2P</div><div class="big">${u.length} usuario${u.length === 1 ? "" : "s"}</div><div class="sub">${pend} esperando aprobación</div></div>
  ${usoCard()}
  ${cobroCard()}
  <div class="card glass"><h2>👑 Quién entra a tu app</h2>
  ${u.length ? u.map((x) => {
    const me = x.id === S.user.uid, st = x.status || "pendiente";
    let btns = "";
    if (!me) {
      if (st === "pendiente") btns = `<button class="btn green-b small" data-act="st" data-id="${esc(x.id)}" data-st="aprobado">Aprobar</button><button class="btn red-b small" data-act="st" data-id="${esc(x.id)}" data-st="bloqueado">Bloquear</button>`;
      else if (st === "aprobado") btns = `<button class="btn red-b small" data-act="st" data-id="${esc(x.id)}" data-st="bloqueado">Bloquear</button>`;
      else btns = `<button class="btn green-b small" data-act="st" data-id="${esc(x.id)}" data-st="aprobado">Volver a aprobar</button>`;
    }
    return `<div class="admin-user"><div class="hrow"><div><b>${esc(x.name || "(sin nombre)")}</b> ${me ? '<span class="tag g">TÚ</span>' : ""}<div class="om" style="word-break:break-all">${esc(x.email || "")}</div></div>
      <span class="status-pill st-${esc(st)}">${esc(st)}</span></div>
      <div class="om">Registrado: ${d(x.createdAt)} · Último ingreso: ${d(x.lastLoginAt)}</div>
      ${planPill(x) ? `<div class="om">${planPill(x)}</div>` : ""}${btns || planBtns(x) ? `<div class="lbtns">${btns}${planBtns(x)}</div>` : ""}</div>`;
  }).join("") : `<div class="empty">Cargando usuarios…</div>`}
  <p class="note">Cada persona ve solo sus propias cuentas. Esta lista es solo de «Cuentas P2P» (la de «Cuentas de Ventas» es aparte).</p></div>`;
}
function startAdmin() {
  if (S.adminUnsub) return;
  const { db, F } = S.fb;
  S.adminUnsub = F.onSnapshot(F.collection(db, ROOT), (qs) => { S.adminUsers = qs.docs.map((d) => ({ id: d.id, ...d.data() })); if (S.tab === "admin") scheduleRender(); },
    (e) => toast("No se pudo leer la lista de usuarios: " + (e.code || "")));
}
function stopAdmin() { if (S.adminUnsub) { try { S.adminUnsub(); } catch {} S.adminUnsub = null; } }

// ---------- hojas / formularios ----------
function numField(id, label, ph = "", value = "", mode = "dec") {
  return `<label class="f" for="${id}">${label}</label><div class="numwrap"><input id="${id}" class="in" type="text" inputmode="decimal" autocomplete="off" data-mode="${mode}" placeholder="${esc(ph)}" value="${esc(value)}"><button type="button" class="comma" data-comma="${id}" aria-label="Poner coma">,</button></div>`;
}
function wireCommas(root) {
  root.querySelectorAll("[data-comma]").forEach((b) => {
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => {
      const inp = document.getElementById(b.dataset.comma);
      const s = inp.selectionStart ?? inp.value.length, en = inp.selectionEnd ?? inp.value.length;
      inp.value = inp.value.slice(0, s) + "," + inp.value.slice(en);
      inp.focus(); try { inp.setSelectionRange(s + 1, s + 1); } catch {}
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
}
function openSheet(title, inner, cls = "") {
  $modal.innerHTML = `<div class="overlay" id="ov"><div class="sheet ${cls}" role="dialog" aria-modal="true"><button class="x" data-close aria-label="Cerrar">✕</button><h2>${title}</h2>${inner}</div></div>`;
  const ov = document.getElementById("ov");
  ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest("[data-close]")) closeSheet(); });
  wireCommas(ov);
  return ov;
}
function closeSheet() { $modal.innerHTML = ""; }
const val = (id) => document.getElementById(id)?.value ?? "";
const numOf = (id) => { const el = document.getElementById(id); return el ? parseNum(el.value, el.dataset.mode || "dec") : NaN; };
function bindSheetOps() {
  document.querySelectorAll("#ov [data-act='opview']").forEach((el) => (el.onclick = () => sheetOpView(el.dataset.id)));
}
const methodOptions = (sel) => Object.entries(METHODS).map(([k, m]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${m.label}</option>`).join("");
const knownUsers = () => [...new Set(S.ops.map((o) => o.user).filter(Boolean).concat(Object.values(S.notes).map((n) => n.name).filter(Boolean)))].sort();

/** Avisa si una operación nueva cerró lotes (campanita + aviso). */
function lotCloseNotice(before, after, opId) {
  const closedNow = after.lots.filter((l) => l.closed && !before.lots.find((b) => b.n === l.n)?.closed);
  const info = after.info[opId];
  if (closedNow.length) {
    chime();
    const partial = (info?.pieces || []).filter((p) => !p.closesLot);
    openSheet("🎉 ¡Lote cerrado!", closedNow.map((l) => `<div class="closed-box ${l.gain >= 0 ? "pos" : "neg"}"><div class="k">Lote #${l.n} · ${qF(l.usdt, 4)} ${unitOf(l.plat)}</div><div class="big">${signed(l.gain, l.cur)}</div><div class="s">ganancia neta del lote (ya con comisiones)</div></div>`).join("")
      + (partial.length ? `<p class="note">Además: ${partial.map((p) => `${qF(p.take, 4)} USDT del lote #${p.lotN} (${signed(p.gain, info.cur)}), quedan ${qF(after.lots.find((l) => l.n === p.lotN).remaining, 4)}`).join(" · ")}</p>` : "")
      + `<button class="btn" data-close>Listo</button>`);
  } else if (info?.pieces?.length) {
    const p = info.pieces[info.pieces.length - 1];
    toast(`Cerró ${qF(p.take, 4)} USDT del lote #${p.lotN} (${signed(p.gain, info.cur)}). Quedan ${qF(after.lots.find((l) => l.n === p.lotN).remaining, 4)}`, 4500);
  }
}

// ---------- operaciones con fecha rara ----------
function badDatesCard() {
  const bad = C.sortOps(C.badDateOps(S.ops));
  if (!bad.length) return "";
  const fixable = bad.filter((o) => C.fixAt(o.at, Date.now(), C.FIRST_OP_MS).ok);
  return `<div class="card warn"><b>⚠️ ${bad.length} operaci${bad.length === 1 ? "ón" : "ones"} con fecha rara</b>
    <p class="note">Por eso no salen en Hoy / Semana. Corrígelas para que cuenten bien en los lotes.</p>
    ${bad.map((o) => `<div class="s" style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap"><span>${o.type === "venta" ? "Venta" : o.type === "compra" ? "Compra" : esc(o.type || "")} ${qF(o.usdt, 4)} USDT${o.user ? ` · ${esc(o.user)}` : ""}${o.order ? ` · #${esc(o.order)}` : ""} · guardada: <b>${esc(dateTxt(o.at))}</b></span><button class="btn sec small" data-act="fixdate1" data-id="${esc(o.id)}">Corregir fecha</button></div>`).join("")}
    ${fixable.length ? `<button class="btn small" data-act="fixdates">🛠️ Arreglar año automáticamente (${fixable.length})</button>` : ""}</div>`;
}
async function fixDatesAuto() {
  const now = Date.now();
  const list = C.badDateOps(S.ops).map((o) => ({ o, fx: C.fixAt(o.at, now, C.FIRST_OP_MS) })).filter((x) => x.fx.ok);
  if (!list.length) return toast("No hay fechas que pueda arreglar solo. Usa «Corregir fecha».");
  if (!confirm(`Voy a cambiar la fecha de ${list.length} operaci${list.length === 1 ? "ón" : "ones"}:\n\n` + list.map((x) => `#${x.o.order || "—"}: ${dateTxt(x.o.at)} → ${dateTxt(x.fx.at)}`).join("\n") + "\n\nNo se borra nada. ¿Seguir?")) return;
  try {
    for (const x of list) await S.fb.F.updateDoc(docRef("ops", x.o.id), { at: x.fx.at, updatedAt: Date.now(), dateFixedFrom: Number.isFinite(x.o.at) ? x.o.at : null });
    toast(`Arreglé ${list.length} fecha${list.length === 1 ? "" : "s"} ✅`, 3500);
  } catch (e) { toast("No se pudo arreglar: " + (e.code || e.message)); }
}

// ---------- anotar / editar operación ----------
function sheetOp(type = "venta", existing = null) {
  const ex = existing || {};
  let ty = ex.type || type;
  const lastMethod = C.sortOps(S.ops).reverse().find((o) => o.method)?.method || "pm";
  const method0 = ex.method || (S.tab === "usd" ? "wally" : S.tab === "ves" ? "pm" : lastMethod);
  const plat0 = existing ? platOf(ex) : defPlat();
  const users = knownUsers();
  openSheet(existing ? "✏️ Editar operación" : "Anotar operación", `
    <div class="seg"><button data-ty="venta" class="r ${ty === "venta" ? "on" : ""}">Venta</button><button data-ty="compra" class="g ${ty === "compra" ? "on" : ""}">Compra</button></div>
    <div class="two"><div>${platField("o-plat", plat0)}</div><div><label class="f" for="o-met">Método</label><select id="o-met" class="in">${methodOptions(method0)}</select></div></div>
    <div class="two"><div>${numField("o-usdt", `Cantidad (${unitOf(plat0)})`, "Ej: 9,81", inF(ex.usdt))}</div><div>${numField("o-price", "Precio", "", inF(ex.price), curOf(method0) === "VES" ? "bs" : "dec")}</div></div>
    <label class="f" for="o-user">Usuario (contraparte)</label><input id="o-user" class="in" list="o-users" autocomplete="off" value="${esc(ex.user || "")}" placeholder="Ej: gatamarie">
    <datalist id="o-users">${users.map((u) => `<option value="${esc(u)}">`).join("")}</datalist><div id="o-mark" class="note"></div>
    <div class="two"><div><label class="f" for="o-order">N° de orden</label><input id="o-order" class="in" inputmode="numeric" value="${esc(ex.order || "")}" placeholder="Ej: 1577103"></div>
      <div><label class="f" for="o-at">Fecha y hora</label><input id="o-at" class="in" type="datetime-local" value="${toLocalInput(ex.at || Date.now())}"></div></div>
    <div id="o-feewrap"></div>
    <div class="preview" id="o-prev"></div>
    <div class="err" id="o-err"></div><button class="btn" id="o-ok">${existing ? "Guardar cambios" : "Guardar"}</button>`);
  const feeWrap = document.getElementById("o-feewrap");
  const drawFees = () => {
    const m = val("o-met"), pl = val("o-plat"), PL = PLATFORMS[platOf(pl)];
    const auto = C.platAuto(S.cfg, pl);
    const hasManualFee = ex.apoloFee != null && (!auto || ex.id);
    const ul = document.querySelector('label[for="o-usdt"]'); if (ul) ul.textContent = `Cantidad (${unitOf(pl)})`;
    feeWrap.innerHTML = `${auto && !hasManualFee ? `<p class="note">Comisión ${PL.short} automática: ${fmtQ(C.platPct(S.cfg, pl) * 100, 3)} % de la orden.</p>` : numField("o-fee", `Comisión ${PL.short} (${unitOf(pl)})`, "Ej: 0,0196", inF(ex.apoloFee))}
      ${ty === "compra" && m === "pm" ? numField("o-bank", "Comisión del banco (Bs) — vacío = automática", "auto", inF(ex.bankFee), "bs") : ""}`;
    wireCommas(feeWrap);
    document.getElementById("o-price").dataset.mode = curOf(m) === "VES" ? "bs" : "dec";
    document.getElementById("o-price").placeholder = curOf(m) === "VES" ? "Ej: 1.060,3" : "Ej: 1,049";
  };
  const build = () => {
    const o = { type: ty, platform: platOf(val("o-plat")), method: val("o-met"), usdt: numOf("o-usdt"), price: numOf("o-price"), user: val("o-user").trim(), order: val("o-order").trim(), at: fromLocalInput(val("o-at")) };
    const fee = document.getElementById("o-fee") ? numOf("o-fee") : NaN;
    o.apoloFee = Number.isFinite(fee) ? fee : null;
    const bank = document.getElementById("o-bank") ? numOf("o-bank") : NaN;
    o.bankFee = ty === "compra" && o.method === "pm" && Number.isFinite(bank) ? bank : null;
    return o;
  };
  const prev = () => {
    const o = build(), el = document.getElementById("o-prev");
    const n = noteOf(o.user); document.getElementById("o-mark").innerHTML = n && MARKS[n.mark] ? `${markTag(o.user)} ${esc(n.text || "")}` : "";
    if (!(o.usdt > 0 && o.price > 0)) { el.innerHTML = "Escribe cantidad y precio para ver la cuenta."; return; }
    const cur = curOf(o.method), U = unitOf(o.platform), PS = PLATFORMS[o.platform].short;
    const others = S.ops.filter((x) => x.id !== ex.id);
    const sim = C.computeLots([...others, { ...o, id: "__new", at: Number.isFinite(o.at) ? o.at : Date.now() }], S.cfg);
    const i = sim.info.__new;
    if (ty === "venta") {
      const lot = sim.lots.find((l) => l.n === i.lotN); const be = C.lotBreakEven(lot, S.cfg);
      el.innerHTML = `Recibes <b>${money(i.total, cur)}</b> · salen ${qF(i.outUSDT, 4)} ${U} (${PS} ${qF(i.fee, 4)})<br>Abre el <b>lote #${i.lotN}</b> de ${PS}. Para no perder: ${cur === "USD" ? `recompra ≤ <b>${fmt(be.usd, 3)}</b>` : `Pago Móvil ≤ <b>${fmt(be.pm, 3)}</b> · Bancaribe ≤ <b>${fmt(be.bancaribe, 3)}</b>`}`;
    } else {
      el.innerHTML = `Pagas <b>${money(i.paid, cur)}</b>${i.bank ? ` (incluye banco ${bsF(i.bank)})` : ""} · recibes ${qF(i.inUSDT, 4)} ${U} (${PS} ${qF(i.fee, 4)})<br>`
        + (i.pieces.length ? i.pieces.map((p) => `${p.closesLot ? "✅ Cierra" : "Cierra"} ${qF(p.take, 4)} ${U} del lote #${p.lotN}: <b class="${p.gain >= 0 ? "green" : "red"}">${signed(p.gain, cur)}</b>`).join("<br>") : `No hay lotes abiertos de ${PS} en esta moneda.`)
        + (i.sinLote >= 0.0001 ? `<br><span class="amber">${qF(i.sinLote, 4)} ${U} quedan sin lote (compraste más de lo que vendiste).</span>` : "");
    }
    const dup = o.order ? others.find((x) => String(x.order) === String(o.order)) : null;
    if (dup) {
      el.innerHTML += `<br><span class="red">Ojo: ya tienes una operación con la orden #${esc(o.order)}:</span> <b>${dup.type === "venta" ? "Venta" : dup.type === "compra" ? "Compra" : esc(dup.type || "")}</b> ${qF(dup.usdt, 4)} USDT${dup.price ? ` @ ${fmtQ(dup.price, 4)}` : ""}${dup.user ? ` · ${esc(dup.user)}` : ""} · <b>${esc(dateTxt(dup.at))}</b>`
        + `<br><button class="btn sec small" type="button" id="o-dupedit">✏️ Ver / editar esa operación</button>`;
      const b = document.getElementById("o-dupedit"); if (b) b.onclick = () => (dup.type === "gasto" ? sheetGasto(dup.lotN, dup) : sheetOp(dup.type, dup));
    }
  };
  document.querySelectorAll("[data-ty]").forEach((b) => (b.onclick = () => { ty = b.dataset.ty; document.querySelectorAll("[data-ty]").forEach((x) => x.classList.toggle("on", x === b)); drawFees(); prev(); }));
  document.getElementById("o-met").onchange = () => { drawFees(); prev(); };
  document.getElementById("o-plat").onchange = () => { drawFees(); prev(); };
  document.getElementById("ov").addEventListener("input", prev);
  drawFees(); prev();
  document.getElementById("o-ok").onclick = async () => {
    const err = document.getElementById("o-err"); err.textContent = "";
    const o = build();
    if (!(o.usdt > 0)) return (err.textContent = `Escribe la cantidad de ${unitOf(o.platform)}.`);
    if (!(o.price > 0)) return (err.textContent = "Escribe el precio.");
    if (!Number.isFinite(o.at)) return (err.textContent = "Revisa la fecha.");
    if (o.order && S.ops.some((x) => x.id !== ex.id && x.order === o.order) && !confirm(`Ya existe la orden #${o.order}. ¿Guardar igual?`)) return;
    const btn = document.getElementById("o-ok"); btn.disabled = true;
    setLastPlat(o.platform);
    const before = calcAll();
    try {
      let id = ex.id;
      if (id) await S.fb.F.updateDoc(docRef("ops", id), { ...o, updatedAt: Date.now() });
      else id = (await S.fb.F.addDoc(col("ops"), { ...o, createdAt: Date.now() })).id;
      closeSheet();
      const after = C.computeLots([...S.ops.filter((x) => x.id !== id), { ...o, id }], S.cfg);
      if (!existing) lotCloseNotice(before, after, id); else toast("Cambios guardados");
      if (!existing && ty === "venta") toast(`Venta guardada · abre lote #${after.info[id].lotN}`);
      else if (!existing && !after.info[id]?.pieces?.length) toast("Compra guardada");
    } catch (e) { btn.disabled = false; err.textContent = "No se pudo guardar: " + (e.code || e.message); }
  };
}
function sheetOpView(id) {
  const o = S.ops.find((x) => x.id === id); if (!o) return;
  const res = calcAll();
  openSheet("Operación", `${opCard(o, res)}<div class="two"><button class="btn sec" id="v-edit">✏️ Editar</button><button class="btn red-b" id="v-del">🗑️ Borrar</button></div>
    ${o.user ? `<button class="btn sec" id="v-user">⭐ Ver / marcar a ${esc(o.user)}</button>` : ""}`);
  document.getElementById("v-edit").onclick = () => (o.type === "gasto" ? sheetGasto(o.lotN, o) : sheetOp(o.type, o));
  document.getElementById("v-del").onclick = async () => {
    if (!confirm("¿Borrar esta operación? Los lotes y ganancias se recalculan.")) return;
    try { await S.fb.F.deleteDoc(docRef("ops", id)); closeSheet(); toast("Borrada"); } catch (e) { toast("No se pudo borrar: " + (e.code || "")); }
  };
  const vu = document.getElementById("v-user"); if (vu) vu.onclick = () => sheetUser(o.user);
}
function sheetGasto(lotN, existing = null) {
  const res = calcAll();
  const lot = res.lots.find((l) => l.n === Number(lotN));
  if (!lot) return toast("No encontré ese lote");
  const ex = existing || {};
  const avail = lot.remaining + (ex.usdt || 0);
  openSheet(`Gasté / retiré del lote #${lot.n}`, `<p class="note">Lo que anotes sale del lote sin ganancia ni pérdida, y se descuenta del capital, de la oferta sugerida y del cuadre. Disponible: <b>${qF(avail, 4)} ${unitOf(lot.plat)}</b> (vendidos a ${priceF(lot.ps, lot.cur)}).</p>
    <div class="two"><div>${numField("g-usdt", unitOf(lot.plat), "", inF(ex.usdt))}</div><div>${numField("g-val", lot.cur === "USD" ? "o en $" : "o en Bs", "", inF(ex.bs), lot.cur === "USD" ? "dec" : "bs")}</div></div>
    <label class="f" for="g-label">¿En qué?</label><input id="g-label" class="in" value="${esc(ex.label || "Gasto de la casa")}">
    <label class="f" for="g-at">Fecha y hora</label><input id="g-at" class="in" type="datetime-local" value="${toLocalInput(ex.at || Date.now())}">
    <div class="preview" id="g-prev"></div><div class="err" id="g-err"></div><button class="btn" id="g-ok">Guardar</button>`);
  let last = "usdt";
  const sync = (e) => {
    if (e?.target?.id === "g-usdt") last = "usdt"; else if (e?.target?.id === "g-val") last = "val";
    const u = numOf("g-usdt"), v = numOf("g-val");
    const usdt = last === "usdt" ? u : v / lot.ps, bsv = last === "usdt" ? u * lot.ps : v;
    document.getElementById("g-prev").innerHTML = usdt > 0 ? `Sale del lote: <b>${qF(usdt, 8)} ${unitOf(lot.plat)}</b> = <b>${money(bsv, lot.cur)}</b>${usdt > avail + 1e-9 ? `<br><span class="red">Es más de lo que queda en el lote.</span>` : ""}` : "Escribe USDT o el monto.";
  };
  document.getElementById("ov").addEventListener("input", sync); sync();
  document.getElementById("g-ok").onclick = async () => {
    const u = numOf("g-usdt"), v = numOf("g-val");
    const usdt = last === "usdt" ? u : v / lot.ps, bsv = last === "usdt" ? u * lot.ps : v;
    if (!(usdt > 0)) return (document.getElementById("g-err").textContent = "Escribe cuánto.");
    const at = fromLocalInput(val("g-at"));
    const d = { type: "gasto", platform: lot.plat, usdt: Math.min(usdt, avail), bs: bsv, lotN: lot.n, method: lot.op.method, label: val("g-label").trim() || "Gasto", at: Number.isFinite(at) ? at : Date.now(), user: "", order: "" };
    try {
      if (ex.id) await S.fb.F.updateDoc(docRef("ops", ex.id), d); else await S.fb.F.addDoc(col("ops"), { ...d, createdAt: Date.now() });
      closeSheet(); toast("Gasto / retiro anotado");
    } catch (e) { document.getElementById("g-err").textContent = e.code || e.message; }
  };
}

// ---------- herramientas ----------
function lotOptions(res, sel, cur) {
  return res.lots.filter((l) => !l.closed && (!cur || l.cur === cur)).map((l) => `<option value="${l.n}" ${l.n === Number(sel) ? "selected" : ""}>Lote #${l.n}${hasSyklo() ? " · " + PLATFORMS[l.plat].short : ""} · faltan ${qF(l.remaining, 4)} · ${priceF(l.ps, l.cur)}</option>`).join("");
}
function tool(k, lotN) {
  const res = calcAll(), cfg = S.cfg;
  const VD = viewData(res); // operaciones de la vista (filtro de plataforma)
  const vCfg = C.capCfg(cfg, S.platF);
  const wirePlat = (cb) => document.querySelectorAll("#ov [data-plat]").forEach((el) => (el.onchange = () => { setLastPlat(el.value); cb(); }));
  const vesOptions = (sel = "pm") => Object.entries(METHODS).filter(([, m]) => m.cur === "VES").map(([k, m]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${m.label}</option>`).join("");
  if (k === "publicar") {
    const last = S.cuadres.bs?.banco;
    openSheet("🧮 ¿Cuánto puedo publicar?", `<p class="note">Para tu anuncio de <b>compra</b> en bolívares: así no te toman una orden que no puedas pagar.</p>
      ${numField("t-saldo", "Saldo real del banco (Bs)", "Ej: 7.213,10", inF(last), "bs")}
      <div class="two"><div>${numField("t-price", "Precio de compra", "Ej: 1.060,3", "", "bs")}</div><div><label class="f" for="t-met">Método</label><select id="t-met" class="in">${vesOptions("pm")}</select></div></div>
      ${platField("t-plat", defPlat())}
      <div class="preview" id="t-out"></div>`);
    const out = () => {
      const pl = val("t-plat"), U = unitOf(pl);
      const r = C.cuantoPublicar({ saldo: numOf("t-saldo"), price: numOf("t-price"), method: val("t-met"), platform: pl }, S.ops, res, cfg);
      document.getElementById("t-out").innerHTML = numOf("t-saldo") > 0 && numOf("t-price") > 0
        ? `Con ese saldo te alcanza para <b>${fmt(r.max, 2)} ${U}</b> como máximo.<br>Te faltan por recomprar <b>${fmt(r.pendiente, 2)} ${U}</b> de lotes en Bs de ${PLATFORMS[platOf(pl)].short}.<br>👉 Pon el total del anuncio en <b>${fmt(r.sugerido, 2)} ${U}</b> (con 1 % de margen).<br>Si te lo toman todo pagas ${bsF(r.pagar)} y te sobran <b class="${r.sobra >= 0 ? "green" : "red"}">${bsF(r.sobra)}</b>.<br><span class="muted">Bájalo cada vez que se llene una orden.</span>`
        : "Escribe tu saldo y el precio.";
    };
    document.getElementById("ov").addEventListener("input", out); document.getElementById("t-met").onchange = out; wirePlat(out); out();
  } else if (k === "bscuadre") {
    const b = C.bsEsperados(S.ops, res, cfg), last = S.cuadres.bs;
    openSheet("🏦 Bs que deberías tener", `<div class="kv"><span>Saldo inicial (no del negocio)</span><b>${bsF(b.inicial)}</b></div>
      <div class="kv"><span>+ Ventas cobradas en Bs</span><b>${bsF(b.ventas)}</b></div><div class="kv"><span>− Compras pagadas</span><b>${bsF(b.compras)}</b></div>
      <div class="kv"><span>− Comisiones Pago Móvil</span><b>${bsF(b.comis)}</b></div><div class="kv"><span>− Gastos / retiros en Bs</span><b>${bsF(b.gastos)}</b></div>
      <div class="kv big"><span>Deberías tener</span><b>${bsF(b.esperado)}</b></div>
      ${numField("t-banco", "¿Cuánto dice tu banco? (Bs)", "Ej: 7.213,10", inF(last?.banco), "bs")}
      <div class="preview" id="t-out"></div><button class="btn sec" id="t-save">Guardar cuadre</button>
      <p class="note">El saldo inicial se cambia en Ajustes.</p>`);
    const out = () => { const v = numOf("t-banco"); const d = v - b.esperado; document.getElementById("t-out").innerHTML = v >= 0 ? (Math.abs(d) < 1 ? `✅ Cuadra (diferencia ${bsF(d)})` : `${d > 0 ? "Te sobran" : "Te faltan"} <b class="${d > 0 ? "green" : "red"}">${bsF(Math.abs(d))}</b> frente a lo anotado.`) : "Escribe lo que dice tu banco."; };
    document.getElementById("ov").addEventListener("input", out); out();
    document.getElementById("t-save").onclick = async () => { await saveCuadre("bs", { banco: numOf("t-banco"), esperado: b.esperado }); toast("Cuadre guardado"); };
  } else if (k === "saldos") {
    const c = C.cuadreSaldos(S.ops, res, cfg), last = S.cuadres.saldos || {};
    const showS = hasSyklo() || Number(cfg.sykloInicial) > 0;
    openSheet("⚖️ Cuadre de saldos", `<div class="kv"><span>Apolo debería tener</span><b>${fmt(c.apolo, 4)} USDT</b></div>${showS ? `<div class="kv"><span>Syklo debería tener</span><b>${fmt(c.syklo, 4)} USDC</b></div>` : ""}<div class="kv"><span>Wally/Zinli debería tener</span><b>${usdF(c.wally)}</b></div>
      <p class="note">Calculado desde tu capital inicial (${fmt(cfg.capitalInicial, 4)} USDT)${showS ? `, saldo inicial Syklo (${fmt(cfg.sykloInicial, 4)} USDC)` : ""} y Wally inicial (${usdF(cfg.wallyInicial)}), con las comisiones de cada plataforma. Si tienes anuncios abiertos, suma lo que está en ellos.</p>
      <div class="two"><div>${numField("t-apolo", "Apolo real (USDT)", "", inF(last.apolo))}</div><div>${numField("t-wally", "Wally real ($)", "", inF(last.wally))}</div></div>
      ${showS ? numField("t-syklo", "Syklo real (USDC)", "", inF(last.syklo)) : ""}
      <div class="preview" id="t-out"></div><button class="btn sec" id="t-save">Guardar cuadre</button>`);
    const out = () => {
      const a = numOf("t-apolo"), w = numOf("t-wally"), sy = numOf("t-syklo"); const line = (x, e, cur) => (Number.isFinite(x) ? (Math.abs(x - e) < (cur === "USD" ? 0.01 : 0.001) ? "✅ cuadra" : `${x > e ? "sobra" : "falta"} <b>${cur === "USD" ? usdF(Math.abs(x - e)) : fmt(Math.abs(x - e), 4) + " " + cur}</b>`) : "—");
      document.getElementById("t-out").innerHTML = `Apolo: ${line(a, c.apolo, "USDT")}${showS ? `<br>Syklo: ${line(sy, c.syklo, "USDC")}` : ""}<br>Wally: ${line(w, c.wally, "USD")}`;
    };
    document.getElementById("ov").addEventListener("input", out); out();
    document.getElementById("t-save").onclick = async () => { await saveCuadre("saldos", { apolo: numOf("t-apolo"), wally: numOf("t-wally"), ...(showS ? { syklo: numOf("t-syklo") } : {}) }); toast("Cuadre guardado"); };
  } else if (k === "capital") {
    const c = C.capital(VD.ops, VD.res, vCfg), U = uView();
    openSheet("💼 Tu capital" + (S.platF !== "todas" ? " · " + PLATFORMS[S.platF].short : ""), `<div class="kv"><span>Capital inicial</span><b>${fmt(c.inicial, 4)} ${U}</b></div>
      <div class="kv"><span>${cfg.incluirGanancia ? "+" : "(no se suma)"} Ganancia acumulada</span><b>${fmt(c.gainUSDT, 4)} ${U}</b></div>
      <div class="kv"><span>− Gastos / retiros</span><b>${fmt(c.gastos, 4)} ${U}</b></div>
      <div class="kv big"><span>Capital actual</span><b>${fmt(c.total, 4)} ${U}</b></div>
      ${c.enLotes > 1e-6 ? `<p class="note amber">${fmt(c.enLotes, 4)} ${U} siguen en lotes abiertos (los vendiste y falta recomprarlos).</p>` : ""}
      <div class="kv"><span>Sugerido para tu próxima oferta de venta</span><b>${fmt(Math.max(0, c.disponible), 2)} ${U}</b></div>
      <p class="note">Las ganancias en Bs se pasan a USDT con el precio de venta de su lote. Cambia el capital inicial en Ajustes.</p>`);
  } else if (k === "brecha") {
    const defMet = tabCur() === "USD" ? "wally" : "pm";
    const metOpts = (sel) => `<optgroup label="Bolívares (Bs)">${Object.entries(METHODS).filter(([, x]) => x.cur === "VES").map(([kk, x]) => `<option value="${kk}" ${kk === sel ? "selected" : ""}>${x.label} (Bs)</option>`).join("")}</optgroup><optgroup label="Dólares ($)">${Object.entries(METHODS).filter(([, x]) => x.cur === "USD").map(([kk, x]) => `<option value="${kk}" ${kk === sel ? "selected" : ""}>${x.label} ($)</option>`).join("")}</optgroup>`;
    openSheet("↔️ Calculadora de brecha", `<div class="two"><div><label class="f" for="t-met">Moneda y método</label><select id="t-met" class="in">${metOpts(defMet)}</select></div><div>${platField("t-plat", defPlat())}</div></div>
      <div class="two"><div>${numField("t-pb", "Compro a", "Ej: 1.051", "", "bs")}</div><div>${numField("t-ps", "Vendo a", "Ej: 1.078", "", "bs")}</div></div>
      ${numField("t-q", "Cantidad (USDT/USDC)", "57")}<div class="preview" id="t-out"></div>`);
    const out = () => {
      const pb = numOf("t-pb"), ps = numOf("t-ps"), q = numOf("t-q") || 1, m = val("t-met"), cur = curOf(m), pl = val("t-plat"), U = unitOf(pl);
      const usd = cur === "USD", sym = usd ? "$" : "Bs";
      ["t-pb", "t-ps"].forEach((i) => (document.getElementById(i).dataset.mode = usd ? "dec" : "bs"));
      document.getElementById("t-pb").placeholder = usd ? "Ej: 1,016" : "Ej: 1.051";
      document.getElementById("t-ps").placeholder = usd ? "Ej: 1,049" : "Ej: 1.078";
      document.querySelector("label[for='t-pb']").textContent = `Compro a (${sym} por ${U})`;
      document.querySelector("label[for='t-ps']").textContent = `Vendo a (${sym} por ${U})`;
      document.querySelector("label[for='t-q']").textContent = `Cantidad (${U})`;
      const beLine = (be) => `Precio máximo de recompra para no perder: <b>≤ ${usd ? "$" + fmt(be, 3) : "Bs " + fmtQ(be, 3)}</b> por ${U}`;
      if (!(ps > 0)) { document.getElementById("t-out").innerHTML = `Escribe a cuánto vendes y a cuánto compras (${sym} por ${U}).`; return; }
      if (!(pb > 0)) { document.getElementById("t-out").innerHTML = `${beLine(C.brecha({ pb: ps, ps, q, method: m, platform: pl }, cfg).be)}<br><span class="muted">Escribe el precio de compra para ver la ganancia.</span>`; return; }
      const r = C.brecha({ pb, ps, q, method: m, platform: pl }, cfg), alt = m === "pm" ? C.brecha({ pb, ps, q, method: "bancaribe", platform: pl }, cfg) : null;
      const dec = usd ? 3 : 2, crypto = (r.gainCrypto >= 0 ? "+" : "−") + fmtQ(Math.abs(r.gainCrypto), 4) + " " + U;
      document.getElementById("t-out").innerHTML = `Brecha por ${U}: <b>${usd ? "$" + fmt(r.diff, 3) : "Bs " + fmtQ(r.diff, 3)}</b> (${fmt(r.pct, 2)} %)<br>Ganancia neta con ${METHODS[m].label}: <b class="${r.gain >= 0 ? "green" : "red"}">${signed(r.gain, cur, dec)} ≈ ${crypto}</b><br>Ganancia por ${U}: <b class="${r.gainPerUnit >= 0 ? "green" : "red"}">${signed(r.gainPerUnit, cur, 3)}</b>${alt ? `<br>Por Bancaribe sería: <b>${signed(alt.gain, cur, dec)} ≈ ${(alt.gainCrypto >= 0 ? "+" : "−") + fmtQ(Math.abs(alt.gainCrypto), 4)} ${U}</b>` : ""}<br>${beLine(r.be)}<br><span class="muted">Incluye la comisión de ${PLATFORMS[platOf(pl)].short} (${fmtQ(C.platPct(cfg, pl) * 100, 3)} %) en la venta y la compra${m === "pm" ? " y el banco (en órdenes muy pequeñas el mínimo de Bs " + fmt(cfg.pmMin, 0) + " sube el costo)" : ""}. El ≈ en ${U} es la ganancia pasada a cripto al precio de compra.</span>`;
    };
    wirePlat(out);
    document.getElementById("ov").addEventListener("input", out); document.getElementById("t-met").onchange = out; out();
  } else if (k === "recompra") {
    const open = res.lots.filter((l) => !l.closed);
    openSheet("🎯 Calculadora de recompra", `<label class="f" for="t-lot">Lote</label><select id="t-lot" class="in">${lotOptions(res, lotN || open[0]?.n)}<option value="manual" ${open.length ? "" : "selected"}>Escribir a mano…</option></select>
      <div id="t-man" class="hidden"><div class="two"><div>${numField("t-ps", "Vendí a", "1.082", "", "bs")}</div><div>${numField("t-q", "Cantidad por recomprar", "6,24")}</div></div>${platField("t-plat", defPlat())}</div>
      ${numField("t-want", "Ganancia que quieres (en la moneda del lote)", "Ej: 100", "", "bs")}
      <div class="preview" id="t-out"></div>`);
    const out = () => {
      const sel = val("t-lot"), man = sel === "manual";
      document.getElementById("t-man").classList.toggle("hidden", !man);
      const l = man ? null : open.find((x) => x.n === Number(sel));
      const pl = l ? l.plat : platOf(val("t-plat"));
      const ps = l ? l.ps : numOf("t-ps"), q = l ? l.remaining : numOf("t-q"), sfr = l ? l.saleFeeRate : C.platPct(cfg, pl), cur = l ? l.cur : (ps < 10 ? "USD" : "VES");
      document.getElementById("t-want").dataset.mode = cur === "USD" ? "dec" : "bs";
      if (!(ps > 0 && q > 0)) { document.getElementById("t-out").innerHTML = "Elige un lote o escribe los datos."; return; }
      const want = numOf("t-want") || 0;
      const r = C.recompra({ ps, q, saleFeeRate: sfr, deseado: want, method: "bancaribe", platform: pl }, cfg), rpm = C.recompra({ ps, q, saleFeeRate: sfr, deseado: want, method: "pm", platform: pl }, cfg);
      document.getElementById("t-out").innerHTML = (cur === "USD"
        ? `Para no perder: recompra <b>≤ ${fmt(r.beUsd, 3)}</b>${want ? `<br>Para ganar ${usdF(want)}: recompra a <b>${fmt(r.price, 3)}</b>` : ""}`
        : `Para no perder:<br>• Pago Móvil <b>≤ ${fmt(r.bePm, 3)}</b><br>• Bancaribe <b>≤ ${fmt(r.beBancaribe, 3)}</b>${want ? `<br>Para ganar ${bsF(want)}:<br>• Pago Móvil a <b>${fmt(rpm.price, 3)}</b><br>• Bancaribe a <b>${fmt(r.price, 3)}</b>` : ""}`)
        + `<br><span class="muted">${qF(q, 4)} ${unitOf(pl)} por recomprar en ${PLATFORMS[pl].short} · cuenta su comisión (${fmtQ(C.platPct(cfg, pl) * 100, 3)} %) en venta y compra${cur === "VES" ? " y el 0,3 % de Pago Móvil (en órdenes muy pequeñas el mínimo de Bs " + fmt(cfg.pmMin, 0) + " sube el costo)" : ""}.</span>`;
    };
    document.getElementById("ov").addEventListener("input", out); document.getElementById("t-lot").onchange = out; wirePlat(out); out();
  } else if (k === "costo") {
    openSheet("🧾 Costo real por USDT/USDC", `<div class="two"><div>${numField("t-price", "Precio de compra", "1.040", "", "bs")}</div><div><label class="f" for="t-met">Método</label><select id="t-met" class="in">${methodOptions("pm")}</select></div></div>
      ${platField("t-plat", defPlat())}
      <div class="two"><div>${numField("t-q", "Tamaño de la orden", "5")}</div><div>${numField("t-sell", "Precio de venta (opcional)", "1.078", "", "bs")}</div></div><div class="preview" id="t-out"></div>`);
    const out = () => {
      const m = val("t-met"), cur = curOf(m);
      ["t-price", "t-sell"].forEach((i) => (document.getElementById(i).dataset.mode = cur === "VES" ? "bs" : "dec"));
      const p = numOf("t-price"), q = numOf("t-q");
      if (!(p > 0 && q > 0)) { document.getElementById("t-out").innerHTML = "Escribe precio y tamaño."; return; }
      const pl = val("t-plat"), U = unitOf(pl);
      const r = C.costoReal({ price: p, method: m, q, sellPrice: numOf("t-sell"), platform: pl }, cfg);
      document.getElementById("t-out").innerHTML = `Pagas ${money(r.total + r.bank, cur)}${r.bank ? ` (banco ${bsF(r.bank)})` : ""} y recibes ${qF(r.recibidos, 4)} ${U}<br>Costo real: <b>${priceF(r.costo, cur)} por ${U}</b>${r.minRec ? `<br>Para que el mínimo del banco no pese, compra órdenes de <b>${r.minRec} ${U} o más</b>.` : ""}${r.gananciaUSDT != null ? `<br>Frente a la venta: <b class="${r.gananciaUSDT >= 0 ? "green" : "red"}">${signed(r.gananciaUSDT, cur, 3)} por ${U}</b>` : ""}`;
    };
    document.getElementById("ov").addEventListener("input", out); document.getElementById("t-met").onchange = out; wirePlat(out); out();
  } else if (k === "stats") {
    const curs = tabCur() ? [tabCur()] : ["VES", "USD"];
    const block = (cur) => {
      const st = C.stats(VD.ops, VD.res, cur);
      if (!st.nCierres && !st.horas.some(Boolean)) return "";
      const maxH = Math.max(1, ...st.horas);
      return `<h3>${cur === "VES" ? "🇻🇪 Bolívares" : "💵 USD (Wally/Zinli)"}</h3>
      <div class="kv"><span>Brecha promedio</span><b>${cur === "VES" ? "Bs " + fmtQ(st.brechaProm, 3) : fmtQ(st.brechaProm, 3)}</b></div>
      <div class="kv"><span>Tiempo promedio para cerrar un lote</span><b>${st.tCierre ? C.fmtDur(st.tCierre) : "—"}</b></div>
      <div class="kv"><span>Cierres (recompras)</span><b>${st.nCierres} · con ganancia ${st.conGanancia}</b></div>
      <div class="kv"><span>Ganancia promedio por cierre</span><b>${money(cur === "VES" ? st.gainPorCierreVES : st.gainPorCierreUSD, cur)}</b></div>
      <div class="note">Horas en que se mueven tus órdenes</div><div class="hours">${st.horas.map((v, h) => `<div class="hb" title="${h}:00 · ${v}"><i style="height:${(v / maxH) * 100}%"></i><span>${h % 3 === 0 ? h : ""}</span></div>`).join("")}</div>`;
    };
    openSheet("📈 Estadísticas", curs.map(block).join("") || `<div class="empty">Sin datos todavía.</div>`);
  } else if (k === "anuncio") {
    const defMet = tabCur() === "USD" ? "wally" : "pm";
    const lastBs = S.cuadres.bs?.banco;
    openSheet("🧮 Armador de anuncio", `<p class="note">Pon lo que ves en tu plataforma y te digo cómo armar tu anuncio sin perder ni pasarte de tu saldo.</p>
      <div class="chips" id="a-modo"><button class="chip on" data-m="compra">Comprar</button><button class="chip" data-m="venta">Vender</button></div>
      <div class="two"><div>${platField("a-plat", defPlat())}</div><div><label class="f" for="a-met">Método</label><select id="a-met" class="in">${methodOptions(defMet)}</select></div></div>
      <div class="two"><div id="a-rival-w"></div><div id="a-rmin-w"></div></div>
      <div id="a-saldo-w"></div>
      <div class="preview" id="t-out"></div>`);
    let modo = "compra";
    const isUSD = () => C.curOf(val("a-met")) === "USD";
    const fields = () => {
      const keep = (id) => document.getElementById(id)?.value || "";
      const rv = keep("a-rival"), rm = keep("a-rmin"), sd = keep("a-saldo");
      const mode = isUSD() ? "dec" : "bs";
      document.getElementById("a-rival-w").innerHTML = numField("a-rival", modo === "compra" ? "Mejor comprador que ves" : "Mejor vendedor que ves", isUSD() ? "Ej: 1,012" : "Ej: 1.060,2", rv, mode);
      document.getElementById("a-rmin-w").innerHTML = modo === "compra" ? numField("a-rmin", `Su mínimo (${unitOf(val("a-plat"))}, opcional)`, "Ej: 5", rm) : "";
      document.getElementById("a-saldo-w").innerHTML = modo === "compra" ? numField("a-saldo", isUSD() ? "Tu saldo en " + (val("a-met") === "zinli" ? "Zinli" : "Wally") + " ($)" : "Saldo real del banco (Bs)", isUSD() ? "Ej: 10" : "Ej: 7.213,10", sd || (!isUSD() ? inF(lastBs) : ""), isUSD() ? "dec" : "bs") : "";
      wireCommas(document.getElementById("ov"));
    };
    const out = () => {
      const met = val("a-met"), cur = C.curOf(met), d = cur === "USD" ? 3 : 2;
      const P = (x) => (cur === "USD" ? fmt(x, 3) : fmt(x, 1));
      const rival = numOf("a-rival"), rmin = numOf("a-rmin"), saldo = numOf("a-saldo");
      const pl = platOf(val("a-plat")), U = unitOf(pl), PS = PLATFORMS[pl].short;
      const el = document.getElementById("t-out");
      if (!(rival > 0)) { el.innerHTML = modo === "compra" ? `Escribe el precio del mejor comprador que ves en ${PS} para ese método.` : `Escribe el precio del mejor vendedor que ves en ${PS}.`; return; }
      const r = C.armarAnuncio({ modo, method: met, rival, rivalMin: rmin > 0 ? rmin : 0, saldo: saldo > 0 ? saldo : 0, platform: pl }, S.ops, res, cfg);
      if (modo === "venta") {
        el.innerHTML = `👉 Precio: <b>${P(r.precio)}</b> (un paso debajo del rival)<br>Total: <b>${fmt(r.total, 2)} ${U}</b> (tu capital libre en ${PS}) · mínimo ${fmt(r.minimo, 0)}<br>`
          + `Recibes ${money(r.recibes, cur)} · ${PS} te cobra ${qF(r.fee, 4)} ${U}<br>`
          + (r.be ? `Para no perder después, recompra a ${cur === "USD" ? `<b>≤ ${fmt(r.be.usd, 3)}</b>` : `Pago Móvil <b>≤ ${fmt(r.be.pm, 2)}</b> · Bancaribe <b>≤ ${fmt(r.be.bancaribe, 2)}</b>`}` : "")
          + (r.warn ? `<br><span class="amber">${esc(r.warn)}</span>` : "");
        return;
      }
      let h = "";
      if (r.status === "pierde") h += `<div class="card warn" style="margin:0 0 8px"><b class="red">⚠️ ${esc(r.warn)}</b></div>`;
      else if (r.warn) h += `<span class="amber">${esc(r.warn)}</span><br>`;
      h += `👉 Precio: <b>${P(r.precio)}</b>${r.status === "tope" ? ` <span class="amber">(tope para no perder; el rival + 1 paso pasaba de ahí)</span>` : r.status === "ok" ? " (un paso arriba del rival)" : ""}`;
      if (r.tope != null) h += `<br><span class="muted">Para no perder en el lote #${r.limLot}: ≤ ${fmt(r.be, d)} · tope con margen ${P(r.tope)}</span>`;
      if (r.total > 0) {
        h += `<br>Total a publicar: <b>${fmt(r.total, 2)} ${U}</b>` + (r.limitaSaldo ? ` <span class="amber">(lo limita tu saldo; faltan ${fmt(r.pendiente, 2)} por recomprar)</span>` : r.pendiente > 0 ? ` (lo que falta por recomprar)` : "");
        h += `<br>Mínimo: <b>${String(r.minimo).replace(".", ",")} ${U}</b>` + (cur === "VES" && met === "pm" ? ` · a ese mínimo el ${U} te cuesta ${fmt(r.costoMin.costo, 2)} real (comisión Pago Móvil incluida)` : "");
        h += `<br>Si te lo toman todo pagas <b>${money(r.pagar, cur)}</b>` + (r.sobra != null ? ` y te sobran <b class="${r.sobra >= 0 ? "green" : "red"}">${money(r.sobra, cur)}</b>` : ` <span class="muted">(pon tu saldo para revisar que te alcance)</span>`);
        if (r.pieces.length) h += `<br>Ganancia estimada: <b class="${r.gain >= 0 ? "green" : "red"}">${signed(r.gain, cur)}</b><br><span class="muted">${r.pieces.map((p) => `${p.closes ? "✅ cierra" : "cierra"} ${qF(p.take, 2)} ${U} del lote #${p.lotN}: ${signed(p.gain, cur)}`).join("<br>")}</span>`;
      } else if (saldo > 0) h += `<br><span class="red">Tu saldo no alcanza para una orden a ese precio.</span>`;
      el.innerHTML = h;
    };
    const ov = document.getElementById("ov");
    document.querySelectorAll("#a-modo [data-m]").forEach((b) => (b.onclick = () => { modo = b.dataset.m; document.querySelectorAll("#a-modo [data-m]").forEach((x) => x.classList.toggle("on", x === b)); fields(); out(); }));
    document.getElementById("a-met").onchange = () => { fields(); out(); };
    wirePlat(() => { fields(); out(); });
    ov.addEventListener("input", out); fields(); out();
  } else if (k === "proyeccion") {
    const p = C.proyeccion(VD.ops, VD.res, vCfg);
    const pctTxt = (x) => (x == null ? `<button class="link" data-act="tab" data-tab="ajustes" data-close>poner meta</button>` : `<b class="${x >= 100 ? "green" : "amber"}">${Math.round(x)} %</b>`);
    openSheet("📈 Proyección", p.n ? `<p class="note">Basado en tus últimos <b>${p.n} día${p.n > 1 ? "s" : ""} con operaciones</b> (${p.dias.map((d) => dayF(d)).join(", ")}).</p>
      <div class="kv"><span>Ganancia promedio por día</span><b>${fmt(p.avgUSDT, 3)} ${uView()}</b></div>
      <div class="kv"><span>· en Bs (Pago Móvil, bancos)</span><b>${signed(p.avgVES, "VES")}</b></div>
      <div class="kv"><span>· en $ (Wally, Zinli)</span><b>${signed(p.avgUSD, "USD")}</b></div>
      <div class="kv"><span>Capital actual</span><b>${fmt(p.capital, 2)} USDT</b></div>
      <div class="kv"><span>Rendimiento diario</span><b>${fmt(p.rate * 100, 2)} %</b></div>
      <h3 style="margin-top:12px">Si sigues igual…</h3>
      <div class="kv"><span>En 7 días · sin reinvertir</span><b>+${fmt(p.p7.sin, 2)} USDT</b></div>
      <div class="kv"><span>En 7 días · reinvirtiendo</span><b>+${fmt(p.p7.con, 2)} USDT → ${fmt(p.capital7, 2)}</b></div>
      <div class="kv"><span>En 30 días · sin reinvertir</span><b>+${fmt(p.p30.sin, 2)} USDT</b></div>
      <div class="kv big"><span>En 30 días · reinvirtiendo</span><b>+${fmt(p.p30.con, 2)} USDT → ${fmt(p.capital30, 2)}</b></div>
      <div class="preview">Meta Bs: con tu promedio vas al ${pctTxt(p.metaBsPct)} de tu meta diaria.<br>Meta Cripto: vas al ${pctTxt(p.metaUsdtPct)} de tu meta diaria.</div>
      <p class="note">Es un cálculo aproximado con tus días pasados, no una promesa: el mercado cambia y con pocos días el promedio se mueve mucho. «Reinvirtiendo» supone que cada día operas también lo que ganaste. Gastos o retiros lo bajan.</p>`
      : `<div class="empty">Todavía no hay días con operaciones para calcular un promedio.</div>`);
  } else if (k === "resumen") {
    openSheet("🧾 Resumen del día", `<label class="f" for="r-day">Día</label><input id="r-day" class="in" type="date" value="${S.day || C.dayKey(Date.now())}">
      <div id="r-card"></div>
      <div class="two"><button class="btn sec" id="r-img">🖼️ Guardar imagen</button><button class="btn" id="r-share">📤 Compartir</button></div>
      <a class="btn sec" id="r-wa" target="_blank" rel="noopener" style="display:block;text-align:center;margin-top:8px">💬 Mandar por WhatsApp</a>`, "wide");
    let R = null;
    const draw = () => {
      const day = val("r-day") || C.dayKey(Date.now());
      R = C.resumenDia(VD.ops, VD.res, cfg, day);
      document.getElementById("r-card").innerHTML = `<div class="card hero" style="margin-top:10px">
        <div class="muted">${esc(dayF(day))}</div>
        <div class="big">${signed(R.gainVES, "VES")}</div><div class="amber" style="font-weight:700">${signed(R.gainUSD, "USD")}</div>
        <div class="s">${R.nOps} operaciones · ${fmt(R.ventasUSDT, 2)} USDT vendidos · ${fmt(R.comprasUSDT, 2)} comprados</div>
        ${R.metaBsPct != null ? `<div class="s">Meta Bs: ${Math.round(R.metaBsPct)} %</div>` : ""}${R.metaUsdtPct != null ? `<div class="s">Meta Cripto: ${Math.round(R.metaUsdtPct)} %</div>` : ""}</div>
        <div class="kv"><span>Lotes cerrados</span><b>${R.cerrados.length ? R.cerrados.map((l) => `#${l.n} <span class="${l.gain >= 0 ? "green" : "red"}">${signed(l.gain, l.cur)}</span>`).join(" · ") : "—"}</b></div>
        ${R.abiertos.map((l) => `<div class="kv"><span>Lote #${l.n} por recomprar</span><b>${fmt(l.remaining, 2)} ${unitOf(l.plat)} · ${l.cur === "USD" ? `≤ ${fmt(l.be.usd, 3)}` : `PM ≤ ${fmt(l.be.pm, 2)}`}</b></div>`).join("")}`;
      document.getElementById("r-wa").href = "https://wa.me/?text=" + encodeURIComponent(C.textoResumen(R, cfg, dayF(day)));
    };
    const png = () => new Promise((ok) => resumenCanvas(R).toBlob(ok, "image/png"));
    document.getElementById("r-day").onchange = draw; draw();
    document.getElementById("r-img").onclick = async () => {
      const b = await png(); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `resumen-p2p-${R.day}.png`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast("Imagen guardada");
    };
    document.getElementById("r-share").onclick = async () => {
      const text = C.textoResumen(R, cfg, dayF(R.day));
      try {
        const b = await png(); const f = new File([b], `resumen-p2p-${R.day}.png`, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], text }); return; }
        if (navigator.share) { await navigator.share({ text }); return; }
        await navigator.clipboard.writeText(text); toast("Resumen copiado: pégalo donde quieras");
      } catch (e) { if (e && e.name === "AbortError") return; try { await navigator.clipboard.writeText(text); toast("Resumen copiado"); } catch { toast("No se pudo compartir; usa WhatsApp"); } }
    };
  } else if (k === "chart") {
    const ser = C.capitalSeries(VD.ops, VD.res, vCfg);
    openSheet("📉 Crecimiento del capital", ser.length ? chartSvg(ser) + `<p class="note">Capital en USDT al cierre de cada día (incluye ganancias${cfg.incluirGanancia ? "" : " — desactivado"} y resta gastos/retiros).</p>` : `<div class="empty">Sin datos todavía.</div>`);
  }
}
/** Dibuja el resumen del día en un canvas (sin librerías). */
function resumenCanvas(R) {
  const W = 1080, pad = 70, lines = [];
  const cv = document.createElement("canvas");
  const rows = [];
  rows.push({ t: dayF(R.day), f: "500 40px system-ui, sans-serif", c: "#a7f3d0", h: 60 });
  rows.push({ t: "Ganancia neta", f: "500 34px system-ui, sans-serif", c: "#d1fae5", h: 56 });
  rows.push({ t: signed(R.gainVES, "VES"), f: "800 96px system-ui, sans-serif", c: R.gainVES >= 0 ? "#ffffff" : "#fecaca", h: 112 });
  rows.push({ t: signed(R.gainUSD, "USD"), f: "800 60px system-ui, sans-serif", c: "#fbbf24", h: 84 });
  rows.push({ t: `${R.nOps} operaciones · ${fmt(R.ventasUSDT, 2)} USDT vendidos · ${fmt(R.comprasUSDT, 2)} comprados`, f: "500 32px system-ui, sans-serif", c: "#d1fae5", h: 70 });
  if (R.metaBsPct != null || R.metaUsdtPct != null) rows.push({ t: [R.metaBsPct != null ? `Meta Bs ${Math.round(R.metaBsPct)} %` : "", R.metaUsdtPct != null ? `Meta Cripto ${Math.round(R.metaUsdtPct)} %` : ""].filter(Boolean).join("   ·   "), f: "600 34px system-ui, sans-serif", c: "#fde68a", h: 70 });
  rows.push({ t: "✅ Lotes cerrados", f: "700 40px system-ui, sans-serif", c: "#ffffff", h: 66, sep: true });
  if (R.cerrados.length) R.cerrados.forEach((l) => rows.push({ t: `Lote #${l.n}${l.user ? " · " + l.user : ""}   ${signed(l.gain, l.cur)}`, f: "600 36px system-ui, sans-serif", c: l.gain >= 0 ? "#6ee7b7" : "#fca5a5", h: 54 }));
  else rows.push({ t: "Ninguno", f: "500 34px system-ui, sans-serif", c: "#a7f3d0", h: 54 });
  if (R.abiertos.length) {
    rows.push({ t: "📦 Por recomprar", f: "700 40px system-ui, sans-serif", c: "#ffffff", h: 66, sep: true });
    R.abiertos.forEach((l) => rows.push({ t: `Lote #${l.n}: ${fmt(l.remaining, 2)} USDT · no pasar de ${l.cur === "USD" ? fmt(l.be.usd, 3) : fmt(l.be.pm, 2) + " (PM)"}`, f: "500 34px system-ui, sans-serif", c: "#d1fae5", h: 54 }));
  }
  const H = pad * 2 + 110 + rows.reduce((a, r) => a + r.h + (r.sep ? 30 : 0), 0) + 60;
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, "#064e3b"); bg.addColorStop(1, "#022c22");
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W - 120, 120, 10, W - 120, 120, 420); glow.addColorStop(0, "rgba(245,158,11,.35)"); glow.addColorStop(1, "rgba(245,158,11,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  g.fillStyle = "#fbbf24"; g.font = "800 46px system-ui, sans-serif"; g.textBaseline = "top";
  g.fillText("₮  Cuentas P2P · Resumen del día", pad, pad);
  let y = pad + 110;
  for (const r of rows) {
    if (r.sep) { g.strokeStyle = "rgba(167,243,208,.35)"; g.lineWidth = 2; g.beginPath(); g.moveTo(pad, y + 8); g.lineTo(W - pad, y + 8); g.stroke(); y += 30; }
    g.font = r.f; g.fillStyle = r.c;
    let t = r.t; while (g.measureText(t).width > W - 2 * pad && t.length > 4) t = t.slice(0, -2);
    if (t !== r.t) t = t.slice(0, -1) + "…";
    g.fillText(t, pad, y); y += r.h;
  }
  g.font = "500 26px system-ui, sans-serif"; g.fillStyle = "rgba(209,250,229,.6)"; g.fillText("dixonfrdez-dev.github.io/cuentas-p2p", pad, H - pad);
  return cv;
}
function chartSvg(ser) {
  const W = 320, H = 170, P = 26;
  const vs = ser.map((s) => s.value), mn = Math.min(...vs), mx = Math.max(...vs), span = mx - mn || 1;
  const x = (i) => P + (ser.length === 1 ? (W - 2 * P) / 2 : (i * (W - 2 * P)) / (ser.length - 1));
  const y = (v) => H - P - ((v - mn) / span) * (H - 2 * P);
  const pts = ser.map((s, i) => `${x(i).toFixed(1)},${y(s.value).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Gráfica del capital"><defs><linearGradient id="gf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#10b981" stop-opacity=".45"/><stop offset="1" stop-color="#10b981" stop-opacity="0"/></linearGradient></defs>
    <polygon points="${x(0)},${H - P} ${pts} ${x(ser.length - 1)},${H - P}" fill="url(#gf)"/><polyline points="${pts}" fill="none" stroke="#10b981" stroke-width="2.5"/>
    ${ser.map((s, i) => `<circle cx="${x(i)}" cy="${y(s.value)}" r="3" fill="#f59e0b"/>`).join("")}
    <text x="${P}" y="14" class="ct">${fmt(mx, 2)}</text><text x="${P}" y="${H - 6}" class="ct">${fmt(mn, 2)}</text>
    <text x="${W - P}" y="${H - 6}" text-anchor="end" class="ct">${ser[ser.length - 1].day.slice(8)}/${ser[ser.length - 1].day.slice(5, 7)}</text></svg>`;
}
function sheetCalendar() {
  const days = [...new Set(S.ops.map((o) => C.dayKey(o.at)))].sort().reverse().slice(0, 21);
  openSheet("📅 Ver un día", `<label class="f" for="c-day">Fecha</label><input id="c-day" class="in" type="date" value="${S.day || C.dayKey(Date.now())}">
    <button class="btn" id="c-go">Ver operaciones y ganancias de ese día</button>
    ${days.length ? `<h3>Días con operaciones</h3><div class="daychips">${days.map((d) => `<button class="chip-opt" data-day="${d}">${esc(dayF(d))}</button>`).join("")}</div>` : ""}
    ${S.day ? `<button class="btn sec" id="c-clear">Quitar fecha</button>` : ""}`);
  const go = (d) => { if (!d) return; S.day = d; closeSheet(); if (!["dash", "ves", "usd"].includes(S.tab)) S.tab = "dash"; render(); window.scrollTo(0, 0); };
  document.getElementById("c-go").onclick = () => go(val("c-day"));
  document.querySelectorAll("[data-day]").forEach((b) => (b.onclick = () => go(b.dataset.day)));
  const c = document.getElementById("c-clear"); if (c) c.onclick = () => { S.day = null; closeSheet(); render(); };
}

// ---------- respaldo: exportar / importar ----------
let xlsxP = null;
function loadXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return (xlsxP = xlsxP || new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = XLSX_URL; s.async = true;
    s.onload = () => res(window.XLSX); s.onerror = () => { xlsxP = null; rej(new Error("No se pudo descargar el lector de Excel (revisa tu internet)")); };
    document.head.appendChild(s);
  }));
}

function download(name, blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
function exportRows(res) {
  return C.sortOps(S.ops).map((o) => {
    const i = res.info[o.id] || {};
    const gain = o.type === "venta" ? (res.lots.find((l) => l.n === i.lotN)?.gain ?? 0) : (i.pieces || []).reduce((a, p) => a + p.gain, 0);
    return { Fecha: dateTxt(o.at), Tipo: o.type, Plataforma: PLATFORMS[platOf(o)].label, "Método": METHODS[o.method]?.label || o.method || "", Usuario: o.user || "", Orden: o.order || "", USDT: Number(o.usdt) || 0, Precio: Number(o.price) || 0,
      "Comisión plataforma": i.fee ?? (o.apoloFee ?? ""), "Comisión banco (Bs)": i.bank || 0, Total: o.type === "venta" ? i.total : o.type === "compra" ? i.paid : i.value, Lote: o.type === "compra" ? (i.pieces || []).map((p) => p.lotN).join("+") : i.lotN ?? "",
      Ganancia: Math.round(gain * 100) / 100, "Bs gasto": o.type === "gasto" ? Number(o.bs) || "" : "", Concepto: o.label || "" };
  });
}
async function exportXlsx() {
  try {
    const X = await loadXLSX(); const res = calcAll();
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(exportRows(res)), "Operaciones");
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(res.lots.map((l) => ({ Lote: l.n, Plataforma: PLATFORMS[l.plat].label, Moneda: l.cur, Usuario: l.op.user || "", "Abierto": dateTxt(l.openedAt), USDT: l.usdt, "Precio venta": l.ps, Faltan: Math.round(l.remaining * 1e6) / 1e6, Estado: l.closed ? "Cerrado" : "Abierto", Ganancia: Math.round(l.gain * 100) / 100, Cerrado: l.closedAt ? dateTxt(l.closedAt) : "" }))), "Lotes");
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(Object.values(S.notes).map((n) => ({ Usuario: n.name, Marca: MARKS[n.mark]?.l || "", Nota: n.text || "" }))), "Usuarios");
    X.writeFile(wb, `cuentas-p2p-${C.dayKey(Date.now())}.xlsx`);
  } catch (e) { toast(e.message || String(e)); }
}
function exportJson() {
  const data = { app: "cuentas-p2p", version: 1, exportedAt: Date.now(), ops: S.ops.map(({ id, ...o }) => ({ ...o, platform: platOf(o) })), notes: S.notes, cfg: S.cfg };
  download(`cuentas-p2p-${C.dayKey(Date.now())}.json`, new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
}
const normH = (h) => String(h || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9%]+/g, " ").trim();
function pickCol(keys, tests) { for (const t of tests) { const k = keys.find((x) => t.test(normH(x))); if (k) return k; } return null; }
function parseAnyDate(v, hourV) {
  if (v == null || v === "") return NaN;
  if (v instanceof Date && !isNaN(v)) { let ms = C.caracasMs(v.getFullYear(), v.getMonth() + 1, v.getDate(), v.getHours(), v.getMinutes()); return ms; }
  if (typeof v === "number") { if (v > 1e11) return v; const d = new Date(Math.round((v - 25569) * 864e5)); return C.caracasMs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()); }
  const s = String(v).trim() + (hourV ? " " + hourV : "");
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (m) return /Z|[+-]\d{2}:?\d{2}$/.test(s) ? Date.parse(s) : C.caracasMs(+m[1], +m[2], +m[3], +(m[4] || 12), +(m[5] || 0));
  const rows = parseApoloText(s.replace(/,/g, " "), {});
  return rows[0]?.at ?? (Number.isFinite(Date.parse(s)) ? Date.parse(s) : NaN);
}
function mapImportRow(r) {
  const keys = Object.keys(r);
  const K = {
    fecha: pickCol(keys, [/^fecha$/, /fecha|date|dia/]), hora: pickCol(keys, [/^hora$/, /^time$/]),
    tipo: pickCol(keys, [/^tipo$/, /tipo|operacion|type|clase/]),
    usdt: pickCol(keys, [/^usdt$/, /cantidad.*usdt|usdt.*cantidad|monto usdt|importe usdt/, /^cantidad$/, /usdt/, /importe|monto/]),
    precio: pickCol(keys, [/^precio$/, /precio|tasa|price/]),
    metodo: pickCol(keys, [/metodo|method/, /^pago$|forma de pago|banco/]),
    user: pickCol(keys, [/usuario|contraparte|user|cliente|comprador|vendedor/]),
    orden: pickCol(keys, [/orden|order|^n /, /^id$|referencia/]),
    fee: pickCol(keys, [/comision plataforma|comision apolo|comision syklo|apolo|fee/, /comision.*(usdt|usdc)/]),
    plat: pickCol(keys, [/^plataforma$/, /plataforma|platform|exchange/]),
    bank: pickCol(keys, [/comision (banco|bancaria|pago movil)|banco bs|comision bs/]),
    bs: pickCol(keys, [/bs gasto|^bs$|bolivares|monto bs/]),
    lote: pickCol(keys, [/^lote$/]), label: pickCol(keys, [/concepto|nota|descripcion|detalle/]),
  };
  const g = (k) => (K[k] ? r[K[k]] : "");
  const t = normH(g("tipo"));
  const type = /vent|vend|sell/.test(t) ? "venta" : /compr|buy/.test(t) ? "compra" : /gasto|retiro|retire/.test(t) ? "gasto" : null;
  const num = (v, mode = "dec") => (typeof v === "number" ? v : parseNum(v, mode));
  const method = methodOf(String(g("metodo") || "")) || null;
  const priceRaw = g("precio");
  const price = typeof priceRaw === "number" ? priceRaw : parseNum(priceRaw, method && curOf(method) === "USD" ? "dec" : "bs");
  const op = { type, platform: /syklo/.test(normH(g("plat"))) ? "syklo" : "apolo", method: method || (price > 0 && price < 10 ? "wally" : "pm"), usdt: num(g("usdt")), price, user: String(g("user") || "").trim(), order: String(g("orden") || "").replace(/\.0$/, "").replace(/^#/, "").trim(),
    at: parseAnyDate(g("fecha"), K.hora && K.hora !== K.fecha ? g("hora") : ""), apoloFee: Number.isFinite(num(g("fee"))) && g("fee") !== "" ? num(g("fee")) : null };
  const bank = num(g("bank"), "bs"); if (type === "compra" && op.method === "pm" && Number.isFinite(bank) && g("bank") !== "" && bank > 0) op.bankFee = bank; else op.bankFee = null;
  if (type === "gasto") { op.bs = num(g("bs"), "bs") || null; op.lotN = parseInt(g("lote"), 10) || null; op.label = String(g("label") || "Gasto"); delete op.price; op.price = 0; }
  const ok = type && op.usdt > 0 && Number.isFinite(op.at) && (type === "gasto" || op.price > 0);
  return { op, ok, missing: !type ? "tipo" : !(op.usdt > 0) ? "cantidad" : !Number.isFinite(op.at) ? "fecha" : type !== "gasto" && !(op.price > 0) ? "precio" : "" };
}
async function readBackupFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".json")) {
    const j = JSON.parse(await file.text());
    const arr = Array.isArray(j) ? j : j.ops || j.operaciones || [];
    const rows = arr.map((o) => (o.type && o.at ? { op: { ...o, platform: platOf(o), at: typeof o.at === "number" ? o.at : parseAnyDate(o.at) }, ok: true, missing: "" } : mapImportRow(o)));
    return { rows, notes: j.notes || null, cfg: j.cfg || null };
  }
  const X = await loadXLSX();
  const wb = X.read(await file.arrayBuffer(), { type: "array", cellDates: true });
  const sheetNames = wb.SheetNames;
  const opsName = sheetNames.find((n) => /oper|movim|transac/i.test(n)) || sheetNames[0];
  const data = X.utils.sheet_to_json(wb.Sheets[opsName], { defval: "", raw: true });
  const rows = data.map(mapImportRow).filter((r) => r.op.type || r.op.usdt > 0);
  let notes = null;
  const uName = sheetNames.find((n) => /usuar|contrap|rating|nota/i.test(n));
  if (uName) {
    notes = {};
    for (const r of X.utils.sheet_to_json(wb.Sheets[uName], { defval: "" })) {
      const keys = Object.keys(r);
      const u = r[pickCol(keys, [/usuario|contraparte|user|nombre/])]; if (!u) continue;
      const mk = normH(r[pickCol(keys, [/marca|rating|estado|calific/])] || "");
      notes[C.userKey(u)] = { name: String(u), mark: /confi/.test(mk) ? "confiable" : /lent/.test(mk) ? "lento" : /cuid/.test(mk) ? "cuidado" : "", text: String(r[pickCol(keys, [/nota|comentario|observ/])] || "") };
    }
  }
  return { rows, notes, cfg: null };
}
const isDup = (o) => (o.order ? S.ops.some((x) => x.order && String(x.order) === String(o.order))
  : S.ops.some((x) => x.type === o.type && Math.abs((x.at || 0) - (o.at || 0)) < 60000 && Math.abs((Number(x.usdt) || 0) - (Number(o.usdt) || 0)) < 1e-6));
async function writeOps(list, extraNotes) {
  const { F, db } = S.fb;
  const clean = (o) => { const d = { ...o, createdAt: Date.now() }; Object.keys(d).forEach((k) => d[k] === undefined && delete d[k]); delete d.id; return d; };
  for (let i = 0; i < list.length; i += 400) {
    const b = F.writeBatch(db);
    list.slice(i, i + 400).forEach((o) => b.set(F.doc(col("ops")), clean(o)));
    await b.commit();
  }
  if (extraNotes) {
    const b = F.writeBatch(db);
    Object.entries(extraNotes).slice(0, 400).forEach(([k, n]) => b.set(docRef("notes", k), { ...n, updatedAt: Date.now() }, { merge: true }));
    await b.commit();
  }
}
function sheetImport() {
  openSheet("⬆️ Importar respaldo", `<p class="note">Elige el Excel (.xlsx), CSV o JSON. Te muestro lo que encontré antes de guardar nada.</p>
    <input id="i-file" type="file" class="in" accept=".xlsx,.xls,.csv,.json,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
    <div id="i-out" class="gap"></div>`);
  document.getElementById("i-file").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const out = document.getElementById("i-out"); out.innerHTML = `<div class="note">Leyendo ${esc(f.name)}…</div>`;
    try {
      const { rows, notes } = await readBackupFile(f);
      const seen = new Set();
      rows.forEach((r) => { r.dup = isDup(r.op) || (r.op.order && seen.has(r.op.order)); if (r.op.order) seen.add(r.op.order); r.on = r.ok && !r.dup; });
      const draw = () => {
        const n = rows.filter((r) => r.on).length;
        out.innerHTML = `<p class="note">Encontré <b>${rows.length}</b> filas: ${rows.filter((r) => r.dup).length} ya anotadas · ${rows.filter((r) => !r.ok).length} incompletas${notes ? ` · ${Object.keys(notes).length} usuarios con marca` : ""}.</p>
          <div class="imp">${rows.map((r, i) => `<label class="irow ${r.dup ? "dup" : !r.ok ? "bad" : ""}"><input type="checkbox" data-i="${i}" ${r.on ? "checked" : ""} ${r.ok ? "" : "disabled"}>
            <span><b>${esc(r.op.type || "?")}</b> ${platTag(r.op)} ${qF(r.op.usdt, 4)} ${unitOf(platOf(r.op))}${r.op.price ? " @ " + esc(fmtQ(r.op.price, 3)) : ""} · ${esc(METHODS[r.op.method]?.label || "")} · ${esc(r.op.user || "")} ${r.op.order ? "#" + esc(r.op.order) : ""} · ${Number.isFinite(r.op.at) ? whenF(r.op.at) : "sin fecha"}
            ${r.dup ? `<i class="muted">ya anotada</i>` : !r.ok ? `<i class="red">falta ${esc(r.missing)}</i>` : ""}</span></label>`).join("")}</div>
          <button class="btn" id="i-go" ${n ? "" : "disabled"}>Importar ${n} operaci${n === 1 ? "ón" : "ones"}</button>`;
        out.querySelectorAll("[data-i]").forEach((c) => (c.onchange = () => { rows[+c.dataset.i].on = c.checked; draw(); }));
        document.getElementById("i-go").onclick = async () => {
          const list = C.sortOps(rows.filter((r) => r.on).map((r) => r.op));
          try { await writeOps(list, notes); closeSheet(); toast(`Importadas ${list.length} operaciones ✅ Los lotes se recalcularon.`, 4000); }
          catch (er) { toast("No se pudo importar: " + (er.code || er.message)); }
        };
      };
      draw();
    } catch (er) { out.innerHTML = `<div class="err">No pude leer el archivo: ${esc(er.message || er)}</div>`; }
  };
}
async function seedMine() {
  if (!isOwner()) return;
  const ops = C.seedOps().filter((o) => !isDup(o));
  if (!ops.length) return toast("Esas operaciones ya están anotadas");
  if (!confirm(`Voy a cargar ${ops.length} operaciones del 6 y 7 de diciembre (lotes #1, #2 y #3), marcar a tus 8 contrapartes como confiables y poner: capital inicial 57,381 USDT, meta Bs 10.000, meta Cripto 5 USDT y Bs iniciales 156. ¿Sigo?`)) return;
  try {
    const notes = {}; C.SEED_USERS.forEach((u) => (notes[C.userKey(u)] = { name: u, mark: "confiable", text: noteOf(u)?.text || "" }));
    await writeOps(C.sortOps(ops), notes);
    await saveCfg(C.SEED_CFG);
    toast("Listo ✅ Tus operaciones de Apolo quedaron cargadas", 4000);
    S.period = "todo"; S.tab = "dash"; render();
  } catch (e) { toast("No se pudo cargar: " + (e.code || e.message)); }
}

// ---------- Pegar operaciones copiadas de Syklo (sin IA, sin internet) ----------
function lastSykloMethod() {
  try { const v = localStorage.getItem("p2p-syklo-method"); if (v && METHODS[v]) return v; } catch {}
  return C.sortOps(S.ops).reverse().find((o) => platOf(o) === "syklo" && o.method)?.method || "pm";
}
function sheetPasteSyklo() {
  openSheet("📋 Pegar operaciones de Syklo", `<p class="note">En Syklo copia una o varias operaciones completas (fecha, contraparte, montos y precio) y pégalas aquí. Se leen en tu teléfono: <b>gratis y sin internet</b>.</p>
    <textarea id="sp-txt" class="in" rows="8" placeholder="02/12/2026 13:41 - 6a3f5059&#10;Transacción completada&#10;Contraparte:&#10;…&#10;Monto enviado:&#10;…"></textarea>
    <div class="two"><button class="btn sec" id="sp-clip">📋 Pegar del portapapeles</button><button class="btn" id="sp-read">Leer</button></div>
    <div id="sp-out"></div>`, "wide");
  const ta = document.getElementById("sp-txt");
  document.getElementById("sp-clip").onclick = async () => {
    try { const t = await navigator.clipboard.readText(); if (t) { ta.value = t; sykloRead(); } else toast("El portapapeles está vacío. Copia la operación en Syklo primero."); }
    catch { toast("No pude leer el portapapeles: mantén presionado el cuadro y toca «Pegar».", 4000); ta.focus(); }
  };
  document.getElementById("sp-read").onclick = () => sykloRead();
}
function sykloRead() {
  const out = document.getElementById("sp-out"), ta = document.getElementById("sp-txt"); if (!out || !ta) return;
  const rows = parseSykloText(ta.value);
  if (!rows.length) { out.innerHTML = `<div class="empty">No encontré operaciones en ese texto. Copia la operación <b>completa</b> en Syklo (desde la línea de fecha y código, ej. «02/12/2026 13:41 - 6a3f5059», hasta el precio) y pégala otra vez.</div>`; return; }
  let mAll = lastSykloMethod();
  const R = rows.map((r) => ({ ...r, flags: { ...r.flags }, on: r.status === "completada", method: r.cur === "USD" ? (METHODS[mAll]?.cur === "USD" ? mAll : "wally") : mAll, ownM: false }));
  const dupOf = (r) => r.order && S.ops.some((x) => String(x.order) === String(r.order));
  const okRow = (r) => r.type && r.usdt > 0 && r.price > 0 && r.method && Number.isFinite(r.at) && r.at;
  const cell = (r, i, f) => {
    const cls = r.flags[f] ? "flag" : "";
    if (f === "type") return `<select class="in ${cls}" data-i="${i}" data-f="type"><option value="">?</option><option value="venta" ${r.type === "venta" ? "selected" : ""}>Venta</option><option value="compra" ${r.type === "compra" ? "selected" : ""}>Compra</option></select>`;
    if (f === "method") return `<select class="in ${cls}" data-i="${i}" data-f="method">${methodOptions(r.method)}</select>`;
    if (f === "at") return `<input class="in ${cls}" type="datetime-local" data-i="${i}" data-f="at" value="${Number.isFinite(r.at) && r.at ? toLocalInput(r.at) : ""}"><div class="note" style="margin:2px 0 0"><b>${esc(dateTxt(r.at))}</b></div>`;
    if (f === "usdt" || f === "price") return `<input class="in ${cls}" inputmode="decimal" data-i="${i}" data-f="${f}" value="${r[f] != null && Number.isFinite(r[f]) ? esc(f === "price" && curOf(r.method) === "VES" ? fmtQ(r[f], 4) : inF(r[f])) : ""}">${f === "usdt" && r.shownQty ? `<div class="note" style="margin:2px 0 0">Syklo muestra ${esc(fmtQ(r.shownQty, 2))}</div>` : ""}`;
    return `<input class="in ${cls}" data-i="${i}" data-f="${f}" value="${esc(r[f] || "")}">`;
  };
  const FIELDS = ["type", "usdt", "price", "method", "user", "order", "at"];
  const LBL = { type: "Tipo", usdt: "USDC", price: "Precio", method: "Método", user: "Contraparte", order: "Código", at: "Fecha" };
  const draw = () => {
    const n = R.filter((r) => r.on && okRow(r) && !dupOf(r)).length;
    out.innerHTML = `<label class="f" for="sp-mall">Método de pago de estas operaciones</label><select id="sp-mall" class="in">${methodOptions(mAll)}</select>
      <p class="note">Encontré <b>${R.length}</b> operaci${R.length === 1 ? "ón" : "ones"} de <b>Syklo</b>. Syklo no dice el método en el texto: elígelo arriba (o cámbialo en cada una). Lo amarillo revísalo. 🗑️ quita una fila.</p>
      <div class="ocr-list">${R.map((r, i) => `<div class="ocr-row ${!r.on ? "off" : ""} ${dupOf(r) ? "dup" : ""}">
        <div class="ocr-h"><label><input type="checkbox" data-on="${i}" ${r.on ? "checked" : ""}> ${r.type === "venta" ? "Venta" : r.type === "compra" ? "Compra" : "Operación"} ${i + 1}${r.total ? ` · ${esc(money(r.total, r.cur === "USD" ? "USD" : "VES"))}` : ""}</label>
          ${r.status !== "completada" ? `<span class="tag r">${esc(r.status.toUpperCase())}</span>` : ""}${dupOf(r) ? `<span class="tag a">YA ANOTADA</span>` : ""}<button class="link red" data-del="${i}">🗑️</button></div>
        <div class="ocr-g">${FIELDS.map((f) => `<div><span class="k">${LBL[f]}</span>${cell(r, i, f)}</div>`).join("")}</div>
      </div>`).join("")}</div>
      <p class="note">El USDC se calcula exacto con el monto y el precio (Syklo lo redondea a 2 decimales). La comisión de Syklo (Ajustes) y la de Pago Móvil (solo compras por Pago Móvil) se calculan solas. Las ya anotadas (mismo código) se saltan.</p>
      <div class="warnline">Revisa los datos antes de guardar.</div>
      <button class="btn" id="sp-go" ${n ? "" : "disabled"}>Guardar ${n} operaci${n === 1 ? "ón" : "ones"}</button>`;
    const ma = document.getElementById("sp-mall");
    ma.onchange = () => { mAll = ma.value; R.forEach((r) => { if (!r.ownM) r.method = mAll; }); draw(); };
    out.querySelectorAll("[data-f]").forEach((el) => (el.onchange = () => {
      const r = R[+el.dataset.i], f = el.dataset.f, v = el.value;
      if (f === "usdt") r.usdt = parseNum(v, "dec");
      else if (f === "price") r.price = parseNum(v, curOf(r.method) === "VES" ? "bs" : "dec");
      else if (f === "at") r.at = fromLocalInput(v);
      else if (f === "method") { r.method = v; r.ownM = true; }
      else r[f] = v.trim() || (f === "user" ? "" : null);
      delete r.flags[f]; draw();
    }));
    out.querySelectorAll("[data-on]").forEach((c) => (c.onchange = () => { R[+c.dataset.on].on = c.checked; draw(); }));
    out.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { R.splice(+b.dataset.del, 1); draw(); }));
    const go = document.getElementById("sp-go");
    if (go) go.onclick = async () => {
      const list = C.sortOps(R.filter((r) => r.on && okRow(r) && !dupOf(r)).map((r) => ({ type: r.type, platform: "syklo", method: r.method, usdt: r.usdt, price: r.price, user: r.user || "", order: r.order || "", at: r.at, apoloFee: null, bankFee: null, source: "pegado-syklo" })));
      const seen = new Set(); const uniq = list.filter((o) => !o.order || (!seen.has(o.order) && seen.add(o.order)));
      go.disabled = true;
      const before = calcAll();
      try {
        await writeOps(uniq);
        try { localStorage.setItem("p2p-syklo-method", mAll); } catch {}
        setLastPlat("syklo");
        closeSheet();
        const after = C.computeLots([...S.ops, ...uniq.map((o, k) => ({ ...o, id: "__sp" + k }))], S.cfg);
        const closed = after.lots.filter((l) => l.closed && l.pieces.length && !before.lots.find((b) => b.n === l.n)?.closed);
        if (closed.length) { chime(); openSheet("🎉 ¡Lote cerrado!", closed.map((l) => `<div class="closed-box ${l.gain >= 0 ? "pos" : "neg"}"><div class="k">Lote #${l.n}</div><div class="big">${signed(l.gain, l.cur)}</div></div>`).join("") + `<p class="note">Guardé ${uniq.length} operaciones de Syklo.</p><button class="btn" data-close>Listo</button>`); }
        else toast(`Guardé ${uniq.length} operaci${uniq.length === 1 ? "ón" : "ones"} de Syklo ✅`, 3500);
      } catch (er) { go.disabled = false; toast("No se pudo guardar: " + (er.code || er.message)); }
    };
  };
  draw();
}

// ---------- Agregar por captura (lector gratis en el teléfono) ----------
function sheetOcr() {
  const useG = !!(S.fb && S.fb.gemini);
  openSheet("📷 Agregar por captura", `<p class="note">Elige una o varias capturas de Apolo en <b>Órdenes → Culminadas</b>. ${useG ? "Las lee <b>Gemini</b> (necesita internet)." : "La lectura se hace aquí mismo en tu teléfono, gratis (la primera vez descarga el lector, ~15 MB, necesita internet)."}</p>
    <div class="warnline">⚠️ ${useG ? "Gemini casi no se equivoca, pero" : "El lector se puede equivocar."} <b>Revisa los datos antes de guardar.</b></div>
    <input id="ocr-file" type="file" class="in" accept="image/*" multiple>
    <div id="ocr-prog" class="hidden"><div class="note" id="ocr-msg">…</div><div class="bar"><i id="ocr-bar" style="width:0%"></i></div></div>
    <div id="ocr-out"></div>`, "wide");
  document.getElementById("ocr-file").onchange = async (e) => {
    const files = [...e.target.files]; if (!files.length) return;
    const prog = document.getElementById("ocr-prog"), out = document.getElementById("ocr-out");
    prog.classList.remove("hidden"); out.innerHTML = "";
    const onP = (p, msg) => { const m = document.getElementById("ocr-msg"), b = document.getElementById("ocr-bar"); if (m) m.textContent = msg; if (b) b.style.width = Math.round(p * 100) + "%"; };
    try {
      let res = null;
      if (useG) {
        try {
          const { readWithGemini } = await import("./gemini.js");
          res = await readWithGemini(files, { app: S.fb.app, sdk: SDK, model: GEMINI_MODEL }, onP);
        } catch (gerr) { console.warn("Gemini falló", gerr); const em = String((gerr && (gerr.code || "")) + " " + ((gerr && gerr.message) || gerr)).slice(0, 300); toast("Gemini no disponible, usando lectura del teléfono", 3500); try { out.insertAdjacentHTML("beforebegin", `<p class="note" id="gem-err" style="color:#fbbf24;word-break:break-word">Detalle del error de Gemini: ${esc(em)}</p>`); } catch {} res = null; }
      }
      if (!res) { const { readScreenshots } = await import("./ocr.js"); res = await readScreenshots(files, onP); }
      const { rows, text } = res;
      prog.classList.add("hidden");
      ocrReview(rows, text);
    } catch (er) { prog.classList.add("hidden"); out.innerHTML = `<div class="err">No pude leer las capturas: ${esc(er.message || er)}</div>`; }
  };
}
function ocrReview(rows, text) {
  const out = document.getElementById("ocr-out"); if (!out) return;
  const R = rows.map((r) => ({ ...r, flags: { ...(r.flags || {}) }, on: r.status !== "cancelada" }));
  let plat = "apolo"; // las capturas son de Apolo; se puede cambiar arriba
  const FIELDS = ["type", "usdt", "price", "method", "user", "order", "at"];
  const dupOf = (r) => r.order && S.ops.some((x) => String(x.order) === String(r.order));
  const cell = (r, i, f) => {
    const cls = r.flags[f] ? "flag" : "";
    if (f === "type") return `<select class="in ${cls}" data-i="${i}" data-f="type"><option value="">?</option><option value="venta" ${r.type === "venta" ? "selected" : ""}>Venta</option><option value="compra" ${r.type === "compra" ? "selected" : ""}>Compra</option></select>`;
    if (f === "method") return `<select class="in ${cls}" data-i="${i}" data-f="method"><option value="">?</option>${methodOptions(r.method)}</select>`;
    if (f === "at") return `<input class="in ${cls}" type="datetime-local" data-i="${i}" data-f="at" value="${Number.isFinite(r.at) && r.at ? toLocalInput(r.at) : ""}"><div class="note" style="margin:2px 0 0"><b>${esc(dateTxt(r.at))}</b>${r.dateFixed ? ' · <span class="amber">ajusté el año/fecha, revísala</span>' : ""}</div>`;
    if (f === "usdt" || f === "price") return `<input class="in ${cls}" inputmode="decimal" data-i="${i}" data-f="${f}" value="${r[f] != null ? esc(f === "price" && curOf(r.method) === "VES" ? fmtQ(r[f], 4) : inF(r[f])) : ""}">`;
    return `<input class="in ${cls}" data-i="${i}" data-f="${f}" value="${esc(r[f] || "")}">`;
  };
  const okRow = (r) => r.type && r.usdt > 0 && r.price > 0 && r.method && Number.isFinite(r.at) && r.at;
  const draw = () => {
    const n = R.filter((r) => r.on && okRow(r) && !dupOf(r)).length;
    out.innerHTML = R.length ? `${platField("ocr-plat", plat, "Estas operaciones son de")}<p class="note">Encontré <b>${R.length}</b> orden${R.length === 1 ? "" : "es"}. Lo amarillo falta o el lector no está seguro: corrígelo. Toca 🗑️ para quitar una fila.</p>
      <div class="ocr-list">${R.map((r, i) => `<div class="ocr-row ${!r.on ? "off" : ""} ${dupOf(r) ? "dup" : ""}">
        <div class="ocr-h"><label><input type="checkbox" data-on="${i}" ${r.on ? "checked" : ""}> Orden ${i + 1}${r.file ? ` · captura ${r.file}` : ""}</label>
          ${r.status === "cancelada" ? `<span class="tag r">CANCELADA</span>` : ""}${dupOf(r) ? `<span class="tag a">YA ANOTADA</span>` : ""}<button class="link red" data-del="${i}">🗑️</button></div>
        <div class="ocr-g">${FIELDS.map((f) => `<div><span class="k">${{ type: "Tipo", usdt: "USDT", price: "Precio", method: "Método", user: "Usuario", order: "N° orden", at: "Fecha" }[f]}</span>${cell(r, i, f)}</div>`).join("")}</div>
      </div>`).join("")}</div>
      <p class="note">La comisión de la plataforma y la de Pago Móvil (solo compras por Pago Móvil) se calculan solas. Las ya anotadas (mismo n° de orden) se saltan.</p>
      <div class="warnline">Revisa los datos antes de guardar.</div>
      <button class="btn" id="ocr-go" ${n ? "" : "disabled"}>Guardar ${n} operaci${n === 1 ? "ón" : "ones"}</button>`
      : `<div class="empty">No encontré órdenes en las capturas. Prueba con una captura más nítida (sin recortar), o anótala a mano.</div>`;
    out.innerHTML += `<details class="gap"><summary class="muted">Ver texto leído</summary><pre class="ocr-txt">${esc(text || "")}</pre></details>`;
    out.querySelectorAll("[data-f]").forEach((el) => (el.onchange = () => {
      const r = R[+el.dataset.i], f = el.dataset.f, v = el.value;
      if (f === "usdt") r.usdt = parseNum(v, "dec");
      else if (f === "price") r.price = parseNum(v, curOf(r.method) === "VES" ? "bs" : "dec");
      else if (f === "at") { r.at = fromLocalInput(v); r.dateFixed = false; }
      else if (f === "order") r.order = v.replace(/\D/g, "");
      else r[f] = v.trim() || (f === "user" ? "" : null);
      delete r.flags[f]; draw();
    }));
    out.querySelectorAll("[data-on]").forEach((c) => (c.onchange = () => { R[+c.dataset.on].on = c.checked; draw(); }));
    const ps = document.getElementById("ocr-plat"); if (ps) ps.onchange = () => { plat = platOf(ps.value); draw(); };
    out.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { R.splice(+b.dataset.del, 1); draw(); }));
    const go = document.getElementById("ocr-go");
    if (go) go.onclick = async () => {
      const list = C.sortOps(R.filter((r) => r.on && okRow(r) && !dupOf(r)).map((r) => ({ type: r.type, platform: plat, method: r.method, usdt: r.usdt, price: r.price, user: r.user || "", order: r.order || "", at: r.at, apoloFee: null, bankFee: null, source: "captura" })));
      const seen = new Set(); const uniq = list.filter((o) => !o.order || (!seen.has(o.order) && seen.add(o.order)));
      go.disabled = true;
      const before = calcAll();
      try {
        await writeOps(uniq);
        closeSheet();
        const after = C.computeLots([...S.ops, ...uniq.map((o, k) => ({ ...o, id: "__ocr" + k }))], S.cfg);
        const closed = after.lots.filter((l) => l.closed && l.pieces.length && !before.lots.find((b) => b.n === l.n)?.closed);
        if (closed.length) { chime(); openSheet("🎉 ¡Lote cerrado!", closed.map((l) => `<div class="closed-box ${l.gain >= 0 ? "pos" : "neg"}"><div class="k">Lote #${l.n}</div><div class="big">${signed(l.gain, l.cur)}</div></div>`).join("") + `<p class="note">Guardé ${uniq.length} operaciones de las capturas.</p><button class="btn" data-close>Listo</button>`); }
        else toast(`Guardé ${uniq.length} operaci${uniq.length === 1 ? "ón" : "ones"} de las capturas ✅`, 3500);
      } catch (er) { go.disabled = false; toast("No se pudo guardar: " + (er.code || er.message)); }
    };
  };
  draw();
}

// ---------- eventos comunes ----------
document.addEventListener("click", (ev) => {
  if (ev.target.closest && ev.target.closest("[data-share]")) openShare({ key: "p2p", price: S.user ? P.priceFor(S.profile, S.pagoPrice) : null, openSheet, toast });
});
function bindCommon() {
  document.querySelectorAll("#app [data-act]").forEach((el) => {
    el.onclick = async (e) => {
      const a = el.dataset.act;
      if (a !== "opview") e.stopPropagation();
      if (WRITE_ACTS.has(a) && readOnly()) { sheetPago(); return; }
      if (a === "tab") { S.tab = el.dataset.tab; render(); window.scrollTo(0, 0); }
      else if (a === "logout") { if (confirm("¿Cerrar sesión?")) { stopListeners(); await S.fb.A.signOut(S.fb.auth); } }
      else if (a === "install") doInstall();
      else if (a === "period") { S.period = el.dataset.p; S.day = null; render(); }
      else if (a === "platf") { S.platF = el.dataset.p; render(); }
      else if (a === "clearday") { S.day = null; render(); }
      else if (a === "calendar") sheetCalendar();
      else if (a === "op") sheetOp(el.dataset.type);
      else if (a === "ocr") sheetOcr();
      else if (a === "paste-syklo") sheetPasteSyklo();
      else if (a === "opview") sheetOpView(el.dataset.id);
      else if (a === "fixdates") fixDatesAuto();
      else if (a === "fixdate1") { const o = S.ops.find((x) => x.id === el.dataset.id); if (o) (o.type === "gasto" ? sheetGasto(o.lotN, o) : sheetOp(o.type, o)); }
      else if (a === "tool") tool(el.dataset.k, el.dataset.lot);
      else if (a === "gasto") sheetGasto(el.dataset.lot);
      else if (a === "user") sheetUser(el.dataset.u);
      else if (a === "chime") { const s = S.cfg.sonido; S.cfg.sonido = true; chime(); S.cfg.sonido = s; }
      else if (a === "export-xlsx") exportXlsx();
      else if (a === "export-json") exportJson();
      else if (a === "import") sheetImport();
      else if (a === "seed") seedMine();
      else if (a === "pago") sheetPago();
      else if (a === "plan") changePlan(el.dataset.id, Number(el.dataset.m));
      else if (a === "precio") sheetPrecio(el.dataset.id);
      else if (a === "plan-menos") menosMes(el.dataset.id);
      else if (a === "plan-fecha") sheetFechaExacta(el.dataset.id);
      else if (a === "uso-load") loadUsoAdmin();
      else if (a === "uso-close") { usoState = null; scheduleRender(); }
      else if (a === "st") {
        const F = S.fb.F, tgt = S.adminUsers.find((u) => u.id === el.dataset.id) || {};
        const upd = { status: el.dataset.st, reviewedAt: F.serverTimestamp() };
        // al aprobar por primera vez: arranca la prueba gratis
        if (el.dataset.st === "aprobado" && tgt.trialEnds == null && tgt.paidUntil == null) { upd.trialEnds = F.Timestamp.fromMillis(P.newTrialEnd()); upd.approvedAt = F.serverTimestamp(); }
        try { await F.updateDoc(F.doc(S.fb.db, ROOT, el.dataset.id), upd); toast(el.dataset.st === "aprobado" ? "Aprobado ✅" : "Bloqueado"); }
        catch (er) { toast("No se pudo: " + (er.code || er.message)); }
      }
    };
  });
  const save = document.getElementById("s-save"); if (save) save.onclick = saveAjustes;
  const pgs = document.getElementById("pg-save"); if (pgs) pgs.onclick = savePago;
  const rs = document.getElementById("r-search");
  if (rs) rs.oninput = () => { S.search = rs.value; const pos = rs.selectionStart; render(); const n = document.getElementById("r-search"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} } };
  wireCommas(document.getElementById("app"));
}

// aviso diario de lote viejo mientras la app está abierta
setInterval(() => { if (S.ready && ["dash", "ves", "usd"].includes(S.tab) && !$modal.innerHTML) render(); }, 5 * 60 * 1000);
export const __test = { S, tool, closeSheet };
boot();
