// Service Worker para AlPaso POS PWA
// Estrategia Network-First: Siempre intenta obtener la versión más reciente de la red.
// Si no hay conexión a internet, usa la copia local guardada en caché.

const CACHE_NAME = 'alpaso-pos-v33'

function isValidAssetResponse(request, response) {
  const path = new URL(request.url).pathname
  const type = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
  if (request.destination === 'script' || /\.(?:m?js)$/.test(path)) {
    return ['text/javascript', 'application/javascript', 'application/x-javascript'].includes(type)
  }
  if (request.destination === 'style' || path.endsWith('.css')) return type === 'text/css'
  return true
}

function isHtmlResponse(response) {
  const type = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
  return type === 'text/html'
}

// En navegadores, fetch() same-origin devuelve 'basic'; new Response() sintético en pruebas devuelve 'default'.
// Se rechazan explícitamente respuestas 'opaque', 'opaqueredirect', 'cors' y 'error'.
function isCacheableSameOriginResponse(response) {
  return response.status === 200 && (response.type === 'basic' || response.type === 'default')
}

function offlineResponse() {
  return new Response('Sin conexión', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.ico',
  '/favicon.png',
  '/alpaso-logo.png',
  '/logo.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('alpaso-pos-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const { request } = event

  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') {
    return
  }

  const url = new URL(request.url)

  // Ignorar métodos no GET y orígenes externos (extensiones, etc.)
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return
  }

  // Peticiones a Supabase: ir siempre directamente a la red
  if (url.hostname.includes('supabase')) {
    return
  }

  // Navegación SPA: Network-First y cacheo de la shell HTML únicamente bajo '/index.html'
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.status === 200 && response.type === 'basic' && isHtmlResponse(response)) {
            const clone = response.clone()
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {})
            )
          }
          return response
        })
        .catch(async () => {
          return (await caches.match('/index.html')) || offlineResponse()
        })
    )
    return
  }

  // Assets estáticos (no navegación): Network-First con validación MIME estricta
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.status === 200 && !isValidAssetResponse(request, response)) {
          return new Response('Recurso inválido. Actualizá la aplicación.', {
            status: 502,
            headers: {
              'Cache-Control': 'no-store',
              'Content-Type': 'text/plain; charset=utf-8',
            },
          })
        }
        if (isCacheableSameOriginResponse(response)) {
          const clone = response.clone()
          event.waitUntil(
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {})
          )
        }
        return response
      })
      .catch(async () => {
        const cached = await caches.match(request)
        if (cached && isValidAssetResponse(request, cached)) {
          return cached
        }
        return offlineResponse()
      })
  )
})
