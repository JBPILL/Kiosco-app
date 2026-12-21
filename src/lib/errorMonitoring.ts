/**
 * Monitoreo liviano de errores compatible con Sentry Envelope API v7.
 * - 0 dependencias npm adicionales (no engorda el bundle inicial).
 * - Inactivo por defecto (no-op total) mientras VITE_SENTRY_DSN esté vacío.
 * - Sanitización estricta (PII & Secret Scrubbing): elimina JWTs, tokens, emails, URIs y CUITs antes de enviar.
 */

export interface ParsedSentryDsn {
  endpointUrl: string
  publicKey: string
  projectId: string
}

export interface ErrorMonitorContext {
  source?: string
  componentStack?: string | null
  kioscoId?: string | null
  rol?: string | null
  rubro?: string | null
}

const MAX_EVENTS_PER_SESSION = 10
let sentEventsCount = 0
const seenSignatures = new Set<string>()
let globalListenersAttached = false

export function parseSentryDsn(dsnRaw?: string | null): ParsedSentryDsn | null {
  const trimmed = dsnRaw?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    const publicKey = url.username.trim()
    const pathParts = url.pathname.split('/').filter(Boolean)
    const projectId = pathParts.at(-1)?.trim() || ''
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null
    const basePath = pathParts.slice(0, -1).join('/')
    const prefix = basePath ? `/${basePath}` : ''
    const endpointUrl = `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/?sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7`
    return { endpointUrl, publicKey, projectId }
  } catch {
    return null
  }
}

export function scrubSensitiveText(input?: string | null): string {
  if (!input) return ''
  return input
    // JWTs
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    // Bearer / Supabase / Mercado Pago tokens
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(sbp|sb_secret|sb_publishable|APP_USR)-[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]')
    .replace(/(apikey|token|password|secret|authorization)=([^\s&]+)/gi, '$1=[REDACTED]')
    // URIs de base de datos
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]')
    // Emails
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
    // CUITs de 11 dígitos con o sin guiones
    .replace(/\b(20|23|24|27|30|33|34)-?\d{8}-?\d\b/g, '[REDACTED_CUIT]')
}

function isBenignNoiseError(message: string): boolean {
  const lower = message.toLowerCase()
  if (
    lower.includes('resizeobserver loop') ||
    lower.includes('chunkloaderror') ||
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed')
  ) {
    return true
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
      return true
    }
  }
  return false
}

function makeEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '')
  }
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
}

export function isErrorMonitoringEnabled(): boolean {
  return parseSentryDsn(import.meta.env.VITE_SENTRY_DSN as string | undefined) !== null
}

export function reportCapturedError(error: unknown, context: ErrorMonitorContext = {}): boolean {
  try {
    const parsedDsn = parseSentryDsn(import.meta.env.VITE_SENTRY_DSN as string | undefined)
    if (!parsedDsn) return false
    if (sentEventsCount >= MAX_EVENTS_PER_SESSION) return false

    const errName = error instanceof Error ? error.name : 'UnhandledError'
    const rawMsg = error instanceof Error ? error.message : String(error ?? 'Unknown error')
    if (isBenignNoiseError(rawMsg)) return false

    const cleanMsg = scrubSensitiveText(rawMsg).slice(0, 500)
    const cleanStack = scrubSensitiveText(error instanceof Error ? error.stack : '').slice(0, 2500)
    const signature = `${errName}:${cleanMsg}`
    if (seenSignatures.has(signature)) return false

    seenSignatures.add(signature)
    sentEventsCount += 1

    const eventId = makeEventId()
    const nowIso = new Date().toISOString()
    const release = ((import.meta.env.VITE_APP_RELEASE as string | undefined) || 'alpaso-pos@1.0.0').trim()
    const environment = ((import.meta.env.VITE_SENTRY_ENVIRONMENT as string | undefined) || import.meta.env.MODE || 'production').trim()
    const route = typeof window !== 'undefined' ? window.location.pathname : '/'
    const online = typeof navigator !== 'undefined' ? String(navigator.onLine) : 'unknown'

    const envelopeHeader = JSON.stringify({
      event_id: eventId,
      sent_at: nowIso,
    })
    const itemHeader = JSON.stringify({ type: 'event' })
    const eventPayload = JSON.stringify({
      event_id: eventId,
      timestamp: nowIso,
      platform: 'javascript',
      level: 'error',
      release,
      environment,
      logger: context.source || 'browser',
      message: `${errName}: ${cleanMsg}`,
      tags: {
        route,
        online,
        source: context.source || 'global',
        rol: context.rol || 'anon',
        rubro: context.rubro || 'n/a',
      },
      extra: {
        kiosco_id: context.kioscoId || null,
        stack: cleanStack || null,
        component_stack: context.componentStack ? scrubSensitiveText(context.componentStack).slice(0, 1200) : null,
      },
    })

    const body = `${envelopeHeader}\n${itemHeader}\n${eventPayload}`
    if (typeof fetch === 'function') {
      void fetch(parsedDsn.endpointUrl, {
        method: 'POST',
        body,
        keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      }).catch(() => undefined)
    }
    return true
  } catch {
    return false
  }
}

export function initGlobalErrorMonitoring(
  contextResolver?: () => Pick<ErrorMonitorContext, 'kioscoId' | 'rol' | 'rubro'>
): void {
  if (globalListenersAttached || typeof window === 'undefined') return
  if (!isErrorMonitoringEnabled()) return
  globalListenersAttached = true

  window.addEventListener('error', (ev) => {
    const extra = contextResolver ? contextResolver() : {}
    reportCapturedError(ev.error || ev.message, { ...extra, source: 'window.onerror' })
  })

  window.addEventListener('unhandledrejection', (ev) => {
    const extra = contextResolver ? contextResolver() : {}
    reportCapturedError(ev.reason, { ...extra, source: 'unhandledrejection' })
  })
}

export function __resetErrorMonitorForTests(): void {
  sentEventsCount = 0
  seenSignatures.clear()
}
