// Cuentas P2P — «Agregar por captura» con Gemini (Firebase AI Logic). Si falla, app.js usa el lector del teléfono (ocr.js).
import { fixDateParts, dayKey } from "./calc.js";
import { methodOf } from "./ocr.js";

export const PROMPT = `Esta imagen es una captura de la app Apolo Pay, pantalla «Órdenes → Culminadas» (operaciones P2P de USDT).
Extrae TODAS las órdenes visibles y devuelve SOLO JSON con la forma {"ordenes":[...]}.
Para cada orden:
- usuario: nombre de la contraparte tal como aparece (puede ser un correo).
- orden: número de orden (solo dígitos, como texto).
- tipo: "compra" o "venta" tal como lo indica la tarjeta.
- precio: precio/tasa por USDT como número.
- cantidadUSDT: cantidad o importe en USDT como número.
- montoTotal: monto total en la moneda de pago, si se ve; si no, null.
- moneda: "VES" si se paga en bolívares (Pago Móvil, Bancaribe, bancos) o "USD" (Wally, Zinli).
- metodo: método de pago tal como aparece (ej. "Pago Móvil", "Bancaribe", "Wally", "Zinli").
- fecha: "YYYY-MM-DD"; hora: "HH:mm" en formato 24 h.
- estado: "completada", "cancelada" u "otra".
- confianza: "alta" o "baja".
IMPORTANTE: los números usan formato venezolano: el punto separa miles y la coma es decimal (1.060,1 = 1060.1; 1,049 = 1.049; 8,35 = 8.35). Devuélvelos como números JSON normales.
No inventes datos: si un campo no se ve, pon null. Si una orden está cortada en el borde de la captura, inclúyela con confianza "baja".`;

/** El prompt con la fecha de hoy (para que no adivine el año). */
export const promptFor = (now = Date.now()) => PROMPT + `
Hoy es ${dayKey(now)} (hora de Venezuela). Si la captura no muestra el año, usa el año de hoy (o el anterior si la fecha quedaría en el futuro). Las fechas de Apolo se escriben día/mes (ej. 08/12 = 8 de diciembre). Devuelve fecha como "YYYY-MM-DD".`;

export function buildSchema(Schema) {
  const s = (o = {}) => Schema.string(o);
  return Schema.object({
    properties: {
      ordenes: Schema.array({
        items: Schema.object({
          properties: {
            usuario: s({ nullable: true }),
            orden: s({ nullable: true }),
            tipo: Schema.enumString({ enum: ["compra", "venta"], nullable: true }),
            precio: Schema.number({ nullable: true }),
            cantidadUSDT: Schema.number({ nullable: true }),
            montoTotal: Schema.number({ nullable: true }),
            moneda: Schema.enumString({ enum: ["VES", "USD"], nullable: true }),
            metodo: s({ nullable: true }),
            fecha: s({ nullable: true }),
            hora: s({ nullable: true }),
            estado: Schema.enumString({ enum: ["completada", "cancelada", "otra"] }),
            confianza: Schema.enumString({ enum: ["alta", "baja"] }),
          },
          optionalProperties: ["usuario", "orden", "tipo", "precio", "cantidadUSDT", "montoTotal", "moneda", "metodo", "fecha", "hora"],
        }),
      }),
    },
  });
}

const num = (v) => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  // por si llega como texto venezolano
  let t = String(v).replace(/[^\d.,-]/g, "");
  if (/,/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** Convierte la respuesta JSON de Gemini en filas para la tabla de revisión (mismo formato que ocr.js). */
export function mapGeminiOrders(json, { file, now = Date.now() } = {}) {
  let data = json;
  if (typeof data === "string") { try { data = JSON.parse(data.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return []; } }
  const list = Array.isArray(data) ? data : (data && Array.isArray(data.ordenes) ? data.ordenes : []);
  return list.map((o) => {
    const flags = {};
    const type = o.tipo === "compra" || o.tipo === "venta" ? o.tipo : (/compr/i.test(o.tipo || "") ? "compra" : /vent/i.test(o.tipo || "") ? "venta" : null);
    let method = methodOf(String(o.metodo || ""));
    if (!method && o.moneda === "USD") method = null;
    const usdt = num(o.cantidadUSDT);
    const price = num(o.precio);
    const order = o.orden != null ? String(o.orden).replace(/\D/g, "") || null : null;
    const user = o.usuario ? String(o.usuario).trim().replace(/^@/, "") : "";
    let at = null;
    let d = String(o.fecha || "").match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!d) { const m = String(o.fecha || "").match(/(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?/); if (m) { const yy = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : Number(dayKey(now).slice(0, 4)); d = [m[0], yy, +m[2], +m[1]]; } }
    const h = String(o.hora || "").match(/(\d{1,2}):(\d{2})/);
    let dateFixed = false;
    if (d) { const fx = fixDateParts({ y: +d[1], mo: +d[2], d: +d[3], h: h ? +h[1] : 12, mi: h ? +h[2] : 0 }, now); at = fx.at; dateFixed = fx.adjusted; if (fx.adjusted || !fx.ok) flags.at = true; }
    if (!type) flags.type = true;
    if (!method) flags.method = true;
    if (!(usdt > 0)) flags.usdt = true;
    if (!(price > 0)) flags.price = true;
    if (!order) flags.order = true;
    if (!user) flags.user = true;
    if (!at || !h) flags.at = true;
    // precio fuera de rango para su moneda → revisar
    const cur = method ? (["wally", "zinli"].includes(method) ? "USD" : "VES") : o.moneda;
    if (price > 0 && cur === "VES" && (price < 50 || price > 100000)) flags.price = true;
    if (price > 0 && cur === "USD" && (price < 0.5 || price > 2)) flags.price = true;
    // si trae el monto total, comprobar que cuadre con cantidad × precio
    const total = num(o.montoTotal);
    if (total > 0 && usdt > 0 && price > 0 && Math.abs(usdt * price - total) / total > 0.02) { flags.usdt = true; flags.price = true; }
    if (o.confianza === "baja") ["type", "usdt", "price", "method", "user", "order", "at"].forEach((f) => (flags[f] = true));
    const status = o.estado === "cancelada" ? "cancelada" : "completada";
    return { type, usdt, price, method, user, order, at, status, flags, file, dateFixed };
  });
}

/** Achica la imagen a máx. 1600 px y la pasa a JPEG base64. */
async function toJpegBase64(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.9).split(",")[1];
}

/** Lee las capturas con Gemini. Lanza error si Gemini no está disponible (para usar el lector del teléfono). */
export async function readWithGemini(files, { app, sdk, model: modelName }, onProgress = () => {}) {
  onProgress(0.05, "Leyendo con Gemini…");
  const AI = await import(`${sdk}/firebase-ai.js`);
  const ai = AI.getAI(app, { backend: new AI.GoogleAIBackend() });
  // Intentos: si un modelo/config da error interno, prueba el siguiente.
  const tries = [
    { model: modelName, generationConfig: { responseMimeType: "application/json", responseSchema: buildSchema(AI.Schema) } },
    { model: modelName, generationConfig: { responseMimeType: "application/json" } },
    { model: "gemini-3.5-flash-lite", generationConfig: { responseMimeType: "application/json" } },
    { model: "gemini-4-hydrogen" },
  ];
  let ti = 0, lastErr = null;
  const all = []; let text = "";
  for (let i = 0; i < files.length; i++) {
    onProgress((i + 0.3) / files.length, `Leyendo con Gemini… captura ${i + 1} de ${files.length}`);
    const data = await toJpegBase64(files[i]);
    let out = null;
    while (ti < tries.length) {
      try {
        const model = AI.getGenerativeModel(ai, tries[ti]);
        const res = await model.generateContent([promptFor(), { inlineData: { mimeType: "image/jpeg", data } }]);
        out = res.response.text(); break;
      } catch (e) { console.warn("Gemini intento", ti, tries[ti].model, e); lastErr = e; ti++; }
    }
    if (out == null) throw lastErr || new Error("Gemini sin respuesta");
    all.push(...mapGeminiOrders(out, { file: i + 1 }));
    text += `\n--- captura ${i + 1} (Gemini ${tries[ti].model}) ---\n` + out;
  }
  onProgress(1, "Listo");
  const seen = new Set();
  return { rows: all.filter((r) => !r.order || (!seen.has(r.order) && seen.add(r.order))), text };
}
