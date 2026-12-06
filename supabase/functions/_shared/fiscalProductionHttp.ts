/** Handler HTTP fail-closed dedicado exclusivamente a ARCA PRODUCCION.
 * Pineado a lllkjnqpltnwvxzphncr, prefijo ARCA_PROD_ y certificado SaaS delegado.
 * Todos los flags permanecen cerrados por defecto hasta autorización explícita. */
import {
  FISCAL_ENVIRONMENTS,
  assertFiscalEnvironmentIsolation,
  readFiscalFlag,
} from './fiscalEnvironment.ts'
import type { FiscalSecretReader } from './fiscalPrivateCustody.ts'
import type { FiscalAuthClient } from './fiscalWorkerAuthorization.ts'
import { parseFiscalJson } from './fiscalStrictJson.ts'

export interface FiscalProductionHttpDependencies {
  readSecret: FiscalSecretReader
  createAdmin: (url: string) => FiscalAuthClient
  fetcher: typeof fetch
}

type ProductionCommand =
  | { accion: 'ESTADO_ENTORNO_FISCAL' }
  | { accion: 'CARGAR_EMISOR_FISCAL'; kiosco_id: string }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function parseProductionCommand(request: Request): Promise<ProductionCommand> {
  if (
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')
    || !['', 'identity'].includes(request.headers.get('content-encoding') ?? '')
  ) {
    throw new Error('FISCAL_SOLICITUD_INVALIDA')
  }
  const text = await request.text()
  if (text.length > 4096) throw new Error('FISCAL_SOLICITUD_INVALIDA')
  const body = parseFiscalJson(text)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('FISCAL_SOLICITUD_INVALIDA')
  }
  const obj = body as Record<string, unknown>
  const keys = Object.keys(obj)
  if (obj.accion === 'ESTADO_ENTORNO_FISCAL' && keys.length === 1) {
    return { accion: 'ESTADO_ENTORNO_FISCAL' }
  }
  if (
    obj.accion === 'CARGAR_EMISOR_FISCAL'
    && keys.length === 2
    && typeof obj.kiosco_id === 'string'
    && UUID_RE.test(obj.kiosco_id)
  ) {
    return { accion: 'CARGAR_EMISOR_FISCAL', kiosco_id: obj.kiosco_id.toLowerCase() }
  }
  throw new Error('FISCAL_SOLICITUD_INVALIDA')
}

export function createFiscalProductionHttpHandler(
  deps: FiscalProductionHttpDependencies,
): (request: Request) => Promise<Response> {
  const profile = FISCAL_ENVIRONMENTS.PRODUCCION
  return async (request) => {
    const originHeader = request.headers.get('origin')
    const allowed = originHeader === profile.allowedOrigin
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
      'X-Content-Type-Options': 'nosniff',
    }
    if (allowed) {
      Object.assign(headers, {
        'Access-Control-Allow-Origin': profile.allowedOrigin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      })
    }
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
    if (!allowed) return json({ codigo: 'ORIGEN_NO_PERMITIDO' }, 403)
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (request.method !== 'POST') return json({ codigo: 'METODO_NO_PERMITIDO' }, 405)

    try {
      assertFiscalEnvironmentIsolation('PRODUCCION', deps.readSecret)
    } catch {
      return json({
        codigo: 'PRODUCCION_FISCAL_AISLAMIENTO_INVALIDO',
        entorno: 'PRODUCCION',
        emision_habilitada: false,
      }, 503)
    }

    if (!readFiscalFlag('PRODUCCION', deps.readSecret, 'BACKEND_ENABLED')) {
      return json({
        codigo: 'PRODUCCION_FISCAL_NO_HABILITADA',
        entorno: 'PRODUCCION',
        emision_habilitada: false,
      }, 503)
    }

    const auth = request.headers.get('authorization')
    if (!auth || auth.length > 16400 || !/^Bearer \S+$/i.test(auth)) {
      return json({ codigo: 'SESION_REQUERIDA' }, 401)
    }

    let cmd: ProductionCommand
    try {
      cmd = await parseProductionCommand(request)
    } catch {
      return json({ codigo: 'SOLICITUD_INVALIDA' }, 400)
    }

    try {
      const admin = deps.createAdmin(profile.supabaseUrl)
      const token = auth.slice(7)
      const userRes = await admin.auth.getUser(token)
      const actorAuthId = userRes.data.user?.id
      if (userRes.error || !actorAuthId || !UUID_RE.test(actorAuthId)) {
        return json({ codigo: 'SESION_NO_CONFIRMADA' }, 401)
      }

      if (cmd.accion === 'ESTADO_ENTORNO_FISCAL') {
        return json({
          entorno: 'PRODUCCION',
          project_ref: profile.supabaseRef,
          modelo_custodia: 'CERTIFICADO_SAAS_DELEGADO_WSFE',
          backend_habilitado: true,
          emision_habilitada: readFiscalFlag('PRODUCCION', deps.readSecret, 'EMISSION_ENABLED'),
          conciliacion_habilitada: readFiscalFlag('PRODUCCION', deps.readSecret, 'RECONCILIATION_ENABLED'),
          notas_credito_habilitadas: readFiscalFlag('PRODUCCION', deps.readSecret, 'CREDIT_ENABLED'),
          ca_oficial_configurada: Boolean(deps.readSecret('ARCA_PROD_EXPECTED_CA_ISSUER_CN')?.trim()),
        })
      }

      const emitterRes = await admin.rpc('cargar_emisor_fiscal_produccion', {
        p_actor_auth_id: actorAuthId,
        p_kiosco_id: cmd.kiosco_id,
      })
      if (emitterRes.error || !emitterRes.data) {
        return json({ codigo: 'EMISOR_FISCAL_NO_DISPONIBLE' }, 403)
      }
      return json({
        entorno: 'PRODUCCION',
        emisor: emitterRes.data,
      })
    } catch {
      return json({ codigo: 'PRODUCCION_FISCAL_NO_DISPONIBLE' }, 503)
    }
  }
}
