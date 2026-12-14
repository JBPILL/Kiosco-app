/** Handler HTTP fail-closed dedicado exclusivamente a ARCA PRODUCCION.
 * Pineado a lllkjnqpltnwvxzphncr, prefijo ARCA_PROD_ y certificado SaaS delegado.
 * Todos los flags permanecen cerrados por defecto hasta autorización explícita. */
import {
  FISCAL_ENVIRONMENTS,
  assertFiscalEnvironmentIsolation,
  readFiscalFlag,
} from './fiscalEnvironment.ts'
import type { FiscalSecretReader } from './fiscalPrivateCustody.ts'
import { createFiscalTicketCache } from './fiscalTicketCache.ts'
import type { FiscalAuthClient } from './fiscalWorkerAuthorization.ts'
import { parseFiscalJson } from './fiscalStrictJson.ts'
import {
  aplicarNotaCreditoComercialProduccion,
  conciliarFacturaProduccion,
  conciliarNotaCreditoProduccion,
  consultarEstadoVentaProduccion,
  emitirNotaCreditoProduccion,
  prepararYEmitirFacturaProduccion,
  type ProductionApplyCreditNoteInput,
  type ProductionCreditNoteInput,
  type ProductionInvoiceInput,
} from './fiscalProductionService.ts'

export interface FiscalProductionHttpDependencies {
  readSecret: FiscalSecretReader
  createAdmin: (url: string) => FiscalAuthClient
  fetcher: typeof fetch
}

type ProductionCommand =
  | { accion: 'ESTADO_ENTORNO_FISCAL' }
  | { accion: 'CARGAR_EMISOR_FISCAL'; kiosco_id: string }
  | { accion: 'CONSULTAR_ESTADO_VENTA'; venta_id: string }
  | {
      accion: 'PREPARAR_EMITIR_FACTURA'
      venta_id: string
      operacion_id: string
      intento_id: string
      conciliacion_id: string
      entrada: ProductionInvoiceInput
    }
  | {
      accion: 'CONCILIAR_FACTURA'
      operacion_id: string
      conciliacion_id: string
    }
  | {
      accion: 'EMITIR_NC'
      venta_id: string
      operacion_origen_id: string
      solicitud_id: string
      intento_id: string
      conciliacion_id: string
      entrada: ProductionCreditNoteInput
    }
  | {
      accion: 'CONCILIAR_NC'
      solicitud_id: string
      conciliacion_id: string
    }
  | {
      accion: 'APLICAR_NC'
      solicitud_id: string
      sesion_caja_id: string | null
      reingresa_stock: boolean
      motivo: ProductionApplyCreditNoteInput['motivo']
      notas: string | null
    }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

async function parseProductionCommand(request: Request): Promise<ProductionCommand> {
  if (
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')
    || !['', 'identity'].includes(request.headers.get('content-encoding') ?? '')
  ) {
    throw new Error('FISCAL_SOLICITUD_INVALIDA')
  }
  const text = await request.text()
  if (text.length > 32768) throw new Error('FISCAL_SOLICITUD_INVALIDA')
  const body = parseFiscalJson(text)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('FISCAL_SOLICITUD_INVALIDA')
  }
  const obj = body as Record<string, unknown>
  const keys = Object.keys(obj)

  if (obj.accion === 'ESTADO_ENTORNO_FISCAL' && keys.length === 1) {
    return { accion: 'ESTADO_ENTORNO_FISCAL' }
  }
  if (obj.accion === 'CARGAR_EMISOR_FISCAL' && keys.length === 2 && isUuid(obj.kiosco_id)) {
    return { accion: 'CARGAR_EMISOR_FISCAL', kiosco_id: obj.kiosco_id.toLowerCase() }
  }
  if (obj.accion === 'CONSULTAR_ESTADO_VENTA' && keys.length === 2 && isUuid(obj.venta_id)) {
    return { accion: 'CONSULTAR_ESTADO_VENTA', venta_id: obj.venta_id.toLowerCase() }
  }
  if (
    obj.accion === 'PREPARAR_EMITIR_FACTURA'
    && keys.length === 6
    && isUuid(obj.venta_id)
    && isUuid(obj.operacion_id)
    && isUuid(obj.intento_id)
    && isUuid(obj.conciliacion_id)
    && obj.entrada
    && typeof obj.entrada === 'object'
    && !Array.isArray(obj.entrada)
  ) {
    return {
      accion: 'PREPARAR_EMITIR_FACTURA',
      venta_id: obj.venta_id.toLowerCase(),
      operacion_id: obj.operacion_id.toLowerCase(),
      intento_id: obj.intento_id.toLowerCase(),
      conciliacion_id: obj.conciliacion_id.toLowerCase(),
      entrada: obj.entrada as ProductionInvoiceInput,
    }
  }
  if (
    obj.accion === 'CONCILIAR_FACTURA'
    && keys.length === 3
    && isUuid(obj.operacion_id)
    && isUuid(obj.conciliacion_id)
  ) {
    return {
      accion: 'CONCILIAR_FACTURA',
      operacion_id: obj.operacion_id.toLowerCase(),
      conciliacion_id: obj.conciliacion_id.toLowerCase(),
    }
  }
  if (
    obj.accion === 'EMITIR_NC'
    && keys.length === 7
    && isUuid(obj.venta_id)
    && isUuid(obj.operacion_origen_id)
    && isUuid(obj.solicitud_id)
    && isUuid(obj.intento_id)
    && isUuid(obj.conciliacion_id)
    && obj.solicitud_id.toLowerCase() !== obj.operacion_origen_id.toLowerCase()
    && obj.entrada
    && typeof obj.entrada === 'object'
    && !Array.isArray(obj.entrada)
  ) {
    return {
      accion: 'EMITIR_NC',
      venta_id: obj.venta_id.toLowerCase(),
      operacion_origen_id: obj.operacion_origen_id.toLowerCase(),
      solicitud_id: obj.solicitud_id.toLowerCase(),
      intento_id: obj.intento_id.toLowerCase(),
      conciliacion_id: obj.conciliacion_id.toLowerCase(),
      entrada: obj.entrada as ProductionCreditNoteInput,
    }
  }
  if (
    obj.accion === 'CONCILIAR_NC'
    && keys.length === 3
    && isUuid(obj.solicitud_id)
    && isUuid(obj.conciliacion_id)
  ) {
    return {
      accion: 'CONCILIAR_NC',
      solicitud_id: obj.solicitud_id.toLowerCase(),
      conciliacion_id: obj.conciliacion_id.toLowerCase(),
    }
  }
  if (obj.accion === 'APLICAR_NC' && isUuid(obj.solicitud_id)) {
    const allowedKeys = new Set([
      'accion',
      'solicitud_id',
      'sesion_caja_id',
      'reingresa_stock',
      'motivo',
      'notas',
    ])
    if (keys.some((k) => !allowedKeys.has(k))) {
      throw new Error('FISCAL_SOLICITUD_INVALIDA')
    }
    if (
      obj.sesion_caja_id !== undefined
      && obj.sesion_caja_id !== null
      && !isUuid(obj.sesion_caja_id)
    ) {
      throw new Error('FISCAL_SOLICITUD_INVALIDA')
    }
    if (obj.reingresa_stock !== undefined && typeof obj.reingresa_stock !== 'boolean') {
      throw new Error('FISCAL_SOLICITUD_INVALIDA')
    }
    const validMotivos = new Set([
      'CAMBIO_PRODUCTO',
      'FALLA_ROTURA',
      'VENCIDO',
      'ERROR_COBRO',
      'OTRO',
    ])
    if (
      obj.motivo !== undefined
      && (typeof obj.motivo !== 'string' || !validMotivos.has(obj.motivo))
    ) {
      throw new Error('FISCAL_SOLICITUD_INVALIDA')
    }
    if (
      obj.notas !== undefined
      && obj.notas !== null
      && (typeof obj.notas !== 'string' || obj.notas.length > 1000)
    ) {
      throw new Error('FISCAL_SOLICITUD_INVALIDA')
    }
    return {
      accion: 'APLICAR_NC',
      solicitud_id: obj.solicitud_id.toLowerCase(),
      sesion_caja_id: typeof obj.sesion_caja_id === 'string' ? obj.sesion_caja_id.toLowerCase() : null,
      reingresa_stock: obj.reingresa_stock ?? true,
      motivo: (obj.motivo as ProductionApplyCreditNoteInput['motivo']) ?? 'OTRO',
      notas: typeof obj.notas === 'string' ? obj.notas : null,
    }
  }

  throw new Error('FISCAL_SOLICITUD_INVALIDA')
}

function mapKnownFiscalError(err: unknown): { codigo: string; status: number } {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.includes('FISCAL_CONSUMIDOR_FINAL_REQUIERE_IDENTIFICACION')) {
    return { codigo: 'FISCAL_CONSUMIDOR_FINAL_REQUIERE_IDENTIFICACION', status: 422 }
  }
  if (msg.includes('FISCAL_UMBRAL_CONSUMIDOR_FINAL_INVALIDO')) {
    return { codigo: 'FISCAL_UMBRAL_CONSUMIDOR_FINAL_INVALIDO', status: 503 }
  }
  if (msg.includes('FISCAL_ENVASES_REQUIERE_CRITERIO_CONFIRMADO')) {
    return { codigo: 'FISCAL_ENVASES_REQUIERE_CRITERIO_CONFIRMADO', status: 422 }
  }
  if (msg.includes('FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL')) {
    return { codigo: 'FISCAL_VENTA_CON_DEVOLUCION_COMERCIAL', status: 422 }
  }
  if (msg.includes('FISCAL_PROD_EMISOR_NO_HABILITADO') || msg.includes('FISCAL_PROD_ACCESO_NO_AUTORIZADO')) {
    return { codigo: 'EMISOR_FISCAL_NO_HABILITADO', status: 403 }
  }
  if (msg.includes('FISCAL_PROD_PARAMETROS_NO_VIGENTES')) {
    return { codigo: 'PARAMETROS_FISCALES_NO_VIGENTES', status: 503 }
  }
  if (
    msg.startsWith('FISCAL_PROD_')
    || msg.startsWith('FISCAL_DNI_')
    || msg.startsWith('FISCAL_CUIT_')
    || msg.startsWith('FISCAL_DOCUMENTO_')
  ) {
    return { codigo: msg.split(':')[0], status: 422 }
  }
  return { codigo: 'OPERACION_FISCAL_NO_CONFIRMADA', status: 409 }
}

export function createFiscalProductionHttpHandler(
  deps: FiscalProductionHttpDependencies,
): (request: Request) => Promise<Response> {
  const profile = FISCAL_ENVIRONMENTS.PRODUCCION
  const cache = createFiscalTicketCache({
    environment: 'PRODUCCION',
    scopeMode: 'DELEGATED_CERTIFICATE',
  })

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
      return json(
        {
          codigo: 'PRODUCCION_FISCAL_AISLAMIENTO_INVALIDO',
          entorno: 'PRODUCCION',
          emision_habilitada: false,
        },
        503,
      )
    }

    if (!readFiscalFlag('PRODUCCION', deps.readSecret, 'BACKEND_ENABLED')) {
      return json(
        {
          codigo: 'PRODUCCION_FISCAL_NO_HABILITADA',
          entorno: 'PRODUCCION',
          emision_habilitada: false,
        },
        503,
      )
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

    // Gates específicos fail-closed antes de crear cliente admin o invocar WSAA/WSFE
    const emisionHabilitada = readFiscalFlag('PRODUCCION', deps.readSecret, 'EMISSION_ENABLED')
    const conciliacionHabilitada = readFiscalFlag('PRODUCCION', deps.readSecret, 'RECONCILIATION_ENABLED')
    const ncHabilitadas = readFiscalFlag('PRODUCCION', deps.readSecret, 'CREDIT_ENABLED')

    if (cmd.accion === 'PREPARAR_EMITIR_FACTURA' && (!emisionHabilitada || !conciliacionHabilitada)) {
      return json({ codigo: 'EMISION_PRODUCCION_NO_HABILITADA', entorno: 'PRODUCCION' }, 503)
    }
    if ((cmd.accion === 'CONCILIAR_FACTURA' || cmd.accion === 'CONCILIAR_NC') && !conciliacionHabilitada) {
      return json({ codigo: 'CONCILIACION_PRODUCCION_NO_HABILITADA', entorno: 'PRODUCCION' }, 503)
    }
    if (cmd.accion === 'EMITIR_NC' && (!ncHabilitadas || !conciliacionHabilitada)) {
      return json({ codigo: 'NOTAS_CREDITO_PRODUCCION_NO_HABILITADAS', entorno: 'PRODUCCION' }, 503)
    }
    if (cmd.accion === 'APLICAR_NC' && !ncHabilitadas) {
      return json({ codigo: 'NOTAS_CREDITO_PRODUCCION_NO_HABILITADAS', entorno: 'PRODUCCION' }, 503)
    }

    try {
      const admin = deps.createAdmin(profile.supabaseUrl)
      const token = auth.slice(7)
      const userRes = await admin.auth.getUser(token)
      const actorAuthId = userRes.data.user?.id
      if (userRes.error || !actorAuthId || !UUID_RE.test(actorAuthId)) {
        return json({ codigo: 'SESION_NO_CONFIRMADA' }, 401)
      }

      const ctx = {
        admin,
        readSecret: deps.readSecret,
        fetcher: deps.fetcher,
        cache,
      }

      if (cmd.accion === 'ESTADO_ENTORNO_FISCAL') {
        return json({
          entorno: 'PRODUCCION',
          project_ref: profile.supabaseRef,
          modelo_custodia: 'CERTIFICADO_SAAS_DELEGADO_WSFE',
          backend_habilitado: true,
          emision_habilitada: emisionHabilitada,
          conciliacion_habilitada: conciliacionHabilitada,
          notas_credito_habilitadas: ncHabilitadas,
          ca_oficial_configurada: Boolean(deps.readSecret('ARCA_PROD_EXPECTED_CA_ISSUER_CN')?.trim()),
        })
      }

      if (cmd.accion === 'CARGAR_EMISOR_FISCAL') {
        const emitterRes = await admin.rpc('cargar_emisor_fiscal_produccion', {
          p_actor_auth_id: actorAuthId,
          p_kiosco_id: cmd.kiosco_id,
        })
        if (emitterRes.error || !emitterRes.data) {
          return json({ codigo: 'EMISOR_FISCAL_NO_DISPONIBLE' }, 403)
        }
        const rawEmisor = emitterRes.data as Record<string, unknown>
        return json({
          entorno: 'PRODUCCION',
          emisor: {
            kiosco_id: rawEmisor.kiosco_id,
            entorno: 'PRODUCCION',
            habilitado: Boolean(rawEmisor.habilitado),
            cuit_emisor: rawEmisor.cuit_emisor,
            punto_venta: rawEmisor.punto_venta,
            razon_social: rawEmisor.razon_social,
            domicilio_comercial: rawEmisor.domicilio_comercial,
            condicion_iva: rawEmisor.condicion_iva,
            ingresos_brutos: rawEmisor.ingresos_brutos,
            inicio_actividades: rawEmisor.inicio_actividades,
            certificado_delegado_vinculado: Boolean(rawEmisor.credencial_id && rawEmisor.certificado_sha256),
          },
        })
      }

      if (cmd.accion === 'CONSULTAR_ESTADO_VENTA') {
        const estado = await consultarEstadoVentaProduccion(ctx, actorAuthId, cmd.venta_id)
        return json({ version: 1, entorno: 'PRODUCCION', resultado: estado })
      }

      if (cmd.accion === 'PREPARAR_EMITIR_FACTURA') {
        const resultado = await prepararYEmitirFacturaProduccion(ctx, actorAuthId, {
          ventaId: cmd.venta_id,
          operacionId: cmd.operacion_id,
          intentoId: cmd.intento_id,
          conciliacionId: cmd.conciliacion_id,
          entrada: cmd.entrada,
        })
        return json({ version: 1, entorno: 'PRODUCCION', resultado })
      }

      if (cmd.accion === 'CONCILIAR_FACTURA') {
        const resultado = await conciliarFacturaProduccion(
          ctx,
          actorAuthId,
          cmd.operacion_id,
          cmd.conciliacion_id,
        )
        return json({ version: 1, entorno: 'PRODUCCION', resultado })
      }

      if (cmd.accion === 'EMITIR_NC') {
        const resultado = await emitirNotaCreditoProduccion(ctx, actorAuthId, {
          ventaId: cmd.venta_id,
          operacionOrigenId: cmd.operacion_origen_id,
          solicitudId: cmd.solicitud_id,
          intentoId: cmd.intento_id,
          conciliacionId: cmd.conciliacion_id,
          entrada: cmd.entrada,
        })
        return json({ version: 1, entorno: 'PRODUCCION', resultado })
      }

      if (cmd.accion === 'APLICAR_NC') {
        const resultado = await aplicarNotaCreditoComercialProduccion(ctx, actorAuthId, {
          solicitudId: cmd.solicitud_id,
          sesionCajaId: cmd.sesion_caja_id,
          reingresaStock: cmd.reingresa_stock,
          motivo: cmd.motivo,
          notas: cmd.notas,
        })
        return json({ version: 1, entorno: 'PRODUCCION', resultado })
      }

      const resultado = await conciliarNotaCreditoProduccion(
        ctx,
        actorAuthId,
        cmd.solicitud_id,
        cmd.conciliacion_id,
      )
      return json({ version: 1, entorno: 'PRODUCCION', resultado })
    } catch (err) {
      const mapped = mapKnownFiscalError(err)
      return json({ codigo: mapped.codigo, entorno: 'PRODUCCION' }, mapped.status)
    }
  }
}
