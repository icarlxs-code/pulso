// Service worker do Pulso: guarda o app e as músicas já abertas para jogar sem conexão.
const VERSION = 'pulso-v10';
const CORE = ['./', './index.html', './manifest.webmanifest', './songs/catalog.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && !k.startsWith('pulso-modelos')).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.url.includes('version.json')) return; // sempre da rede (conferência de versão)
  if (req.url.includes('/modelos/')) return; // separador de voz: guardado pelo próprio app (cache próprio)
  const isCatalog = req.url.endsWith('catalog.json');
  // catálogo: rede primeiro (novidades); demais arquivos: cache primeiro (áudio e charts são imutáveis por versão)
  if (isCatalog || req.mode === 'navigate') {
    // sempre do servidor, sem cache do navegador: abre direto na última versão publicada
    e.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html'))),
    );
    return;
  }
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
