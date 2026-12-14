// Service worker de Cuentas P2P: guarda la "cáscara" para que abra rápido y sin internet.
const CACHE = "cuentas-p2p-v16";
const SHELL = [
  "./", "./index.html", "./styles.css", "./app.js", "./calc.js", "./ocr.js", "./gemini.js", "./plan.js", "./syklo-paste.js", "./share.js", "./qr.js", "./firebase-config.js", "./manifest.json",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png", "./icons/apple-touch-icon.png",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  // solo borra cachés viejas de ESTA app (no toca las de Cuentas de Ventas)
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("cuentas-p2p-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const sdk = false; // SDK de Firebase, Google APIs y Gemini: siempre directo a la red
  const inScope = sameOrigin && url.pathname.startsWith(new URL(self.registration.scope).pathname);
  // Tesseract, SheetJS (jsdelivr), Firestore y Auth van directo a la red (el navegador los guarda por su cuenta)
  if (!(inScope || sdk)) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res && (res.ok || res.type === "opaque")) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || (req.mode === "navigate" ? caches.match("./index.html") : undefined)))
  );
});
