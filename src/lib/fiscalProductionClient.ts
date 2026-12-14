/** Cliente HTTP tipado y fail-closed para la Edge Function `arca-produccion`.
 * Gobernado por flags cerrados por defecto (`VITE_KIOSKO_ARCA_PRODUCCION_EMISION`,
 * `VITE_KIOSKO_ARCA_PRODUCCION_NC`) y pineado estrictamente al proyecto Supabase
 * de Producción (`lllkjnqpltnwvxzphncr`), rechazando cualquier cruce con Staging. */

import { supabase, supabaseUrl } from './supabase'
import {
  emisionFiscalProduccionActiva,
  notasCreditoFiscalProduccionActivas,
} from './pilotExpansion'
import { validateConsumidorFinalIdentification } from '../../supabase/functions/_shared/fiscalConsumerThreshold'
import type { CondicionIva } from '../types/afip'

export const FISCAL_PRODUCTION_SUPABASE_URL = 'https://lllkjnqpltnwvxzphncr.supabase.co'

export interface FiscalProductionScope {
  authId: string
  kioskId: string
  saleId: string
}

export interface FiscalProductionEmisorSummary {
  existe: boolean
  habilitado: boolean
  cuit_emisor: string | null
  punto_venta: number | null
  razon_social: string | null
  domicilio_comercial: string | null
  condicion_iva: CondicionIva | null
  ingresos_brutos: string | null
  inicio_actividades: string | null
  certificado_delegado_vinculado: boolean
}

export interface FiscalProductionFacturaState {
  operacion_id: string
  estado: 'RESERVADA' | 'ENVIO_INCIERTO' | 'AUTORIZADA' | 'RECHAZO_CORREGIDO'
  cuit_emisor: string
  punto_venta: number
  tipo_comprobante: number
  numero: number
  solicitud_sha256: string
  requiere_conciliacion: boolean
  presentacion_emisor?: Record<string, unknown> | null
  comprobante?: Record<string, unknown> | null
  cae?: string | null
  cae_vencimiento?: string | null
  procesado_en?: string | null
  qr_url?: string | null
}

export interface FiscalProductionCreditNoteApplication {
  devolucion_id: string
  sesion_caja_id: string
  importe: string
  reingresa_stock: boolean
  egreso_caja_registrado: boolean
  aplicado_en?: string | null
}

export interface FiscalProductionCreditNoteState {
  solicitud_id: string
  operacion_origen_id: string
  estado: 'BORRADOR' | 'RESERVADA' | 'ENVIO_INCIERTO' | 'AUTORIZADA' | 'CONFLICTO' | 'CANCELADA'
  cuit_emisor?: string
  tipo_comprobante: number
  punto_venta: number
  numero: number
  importe: string
  cuerpo_sha256: string
  requiere_conciliacion: boolean
  motivo?: string | null
  comprobante?: Record<string, unknown> | null
  cbte_asoc?: {
    tipo: number
    puntoVenta: number
    numero: number
    cuit?: string
    fecha?: string
  } | null
  cae?: string | null
  cae_vencimiento?: string | null
  qr_url?: string | null
  aplicada_comercialmente?: boolean
  aplicacion_comercial?: FiscalProductionCreditNoteApplication | null
}

export interface FiscalProductionSaleLine {
  descripcion: string
  cantidad: number
  precio_unitario: string
  subtotal: string
}

export interface FiscalProductionSalePayment {
  medio_pago: string
  monto: string
}

export interface FiscalProductionSaleState {
  entorno: 'PRODUCCION'
  venta_id: string
  kiosco_id: string
  estado_venta: string
  fecha_venta?: string
  total_venta: string
  lineas_venta?: FiscalProductionSaleLine[]
  pagos_venta?: FiscalProductionSalePayment[]
  pago_integro_efectivo?: boolean
  incluye_recepcion_envases: boolean
  tiene_devolucion_comercial?: boolean
  actor_rol?: string
  emisor: FiscalProductionEmisorSummary
  parametros_vigentes: boolean
  condiciones_iva_receptor: Array<{ id: number; descripcion: string; comprobantes: number[] }>
  alicuotas_iva: Array<{ id: number; descripcion: string }>
  factura: FiscalProductionFacturaState | null
  notas_credito: FiscalProductionCreditNoteState[]
}

export interface EmitirFacturaProduccionInput {
  tipoComprobante: 1 | 6 | 11
  concepto: 1 | 2 | 3
  tipoDocumento: 80 | 96 | 99
  numeroDocumento: string
  condicionIvaReceptor: number
  fecha: string
  importes: {
    neto: string
    iva: string
    noGravado: string
    exento: string
    tributos: string
  }
  iva: Array<{ id: number; base: string; importe: string }>
  tributos?: Array<{ id: number; descripcion: string; base: string; alicuota: string; importe: string }>
}

export interface EmitirNotaCreditoProduccionInput {
  operacionOrigenId: string
  fecha: string
  motivo?: string
}

export interface AplicarNotaCreditoProduccionInput {
  solicitudId: string
  sesionCajaId?: string | null
  reingresaStock?: boolean
  motivo?: 'CAMBIO_PRODUCTO' | 'FALLA_ROTURA' | 'VENCIDO' | 'ERROR_COBRO' | 'OTRO'
  notas?: string | null
}

export interface ResultadoAplicacionNcProduccion {
  estado: 'APLICACION_NC_REGISTRADA'
  solicitud_id: string
  devolucion_id: string
  movimiento_caja_id: string | null
  sesion_caja_id: string
  importe: string
  reingresa_stock: boolean
  egreso_caja_registrado: boolean
  idempotente: boolean
}

export interface FiscalProductionClient {
  consultarEstadoVenta: () => Promise<FiscalProductionSaleState>
  emitirFactura: (
    entrada: EmitirFacturaProduccionInput,
    totalVenta: string,
  ) => Promise<FiscalProductionFacturaState>
  conciliarFactura: (operacionId: string) => Promise<FiscalProductionFacturaState>
  emitirNotaCredito: (entrada: EmitirNotaCreditoProduccionInput) => Promise<FiscalProductionCreditNoteState>
  conciliarNotaCredito: (solicitudId: string) => Promise<FiscalProductionCreditNoteState>
  aplicarNotaCredito?: (entrada: AplicarNotaCreditoProduccionInput) => Promise<ResultadoAplicacionNcProduccion>
}

interface PendingIdsRecord {
  operacionId: string
  intentoId: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function assertProductionUrlIsolation(currentSupabaseUrl: string = supabaseUrl): void {
  if (currentSupabaseUrl.includes('acoyfwwmhaeruciyedri')) {
    throw new Error('FISCAL_PRODUCCION_CRUCE_STAGING_BLOQUEADO')
  }
  if (currentSupabaseUrl !== FISCAL_PRODUCTION_SUPABASE_URL) {
    throw new Error('FISCAL_PRODUCCION_URL_NO_PERMITIDA')
  }
}

function pendingInvoiceKey(scope: FiscalProductionScope): string {
  return `kioskopos_arca_prod_inv_${scope.kioskId}_${scope.saleId}`
}

function pendingCreditKey(scope: FiscalProductionScope, originOpId: string): string {
  return `kioskopos_arca_prod_nc_${scope.kioskId}_${originOpId}`
}

function getOrCreatePendingIds(storage: Storage | null, key: string): PendingIdsRecord {
  if (storage) {
    try {
      const raw = storage.getItem(key)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PendingIdsRecord>
        if (
          parsed
          && typeof parsed.operacionId === 'string'
          && UUID_RE.test(parsed.operacionId)
          && typeof parsed.intentoId === 'string'
          && UUID_RE.test(parsed.intentoId)
        ) {
          return { operacionId: parsed.operacionId, intentoId: parsed.intentoId }
        }
      }
    } catch {
      // Regenerar si está corrupto
    }
  }
  const fresh: PendingIdsRecord = {
    operacionId: crypto.randomUUID(),
    intentoId: crypto.randomUUID(),
  }
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(fresh))
    } catch {
      // Ignorar cuota llena
    }
  }
  return fresh
}

function clearPendingIds(storage: Storage | null, key: string): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Ignorar
  }
}

export interface CreateFiscalProductionClientOptions {
  targetSupabaseUrl?: string
  storage?: Storage | null
}

export function createFiscalProductionClient(
  scope: FiscalProductionScope,
  options?: CreateFiscalProductionClientOptions,
): FiscalProductionClient {
  if (!emisionFiscalProduccionActiva()) {
    throw new Error('FISCAL_PRODUCCION_EMISION_DESHABILITADA')
  }
  assertProductionUrlIsolation(options?.targetSupabaseUrl ?? supabaseUrl)
  const storage = options?.storage !== undefined
    ? options.storage
    : typeof window !== 'undefined'
      ? window.localStorage
      : null

  async function invokeEdge(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!emisionFiscalProduccionActiva()) {
      throw new Error('FISCAL_PRODUCCION_EMISION_DESHABILITADA')
    }
    assertProductionUrlIsolation(options?.targetSupabaseUrl ?? supabaseUrl)
    const sessionRes = await supabase.auth.getSession()
    const session = sessionRes.data.session
    if (
      sessionRes.error
      || !session
      || session.user.id !== scope.authId
      || typeof session.access_token !== 'string'
      || !session.access_token.trim()
    ) {
      throw new Error('FISCAL_SESION_NO_VALIDA')
    }

    const { data, error } = await supabase.functions.invoke('arca-produccion', {
      body,
      headers: { Authorization: `Bearer ${session.access_token}` },
    })

    if (error) {
      const code = (data as { codigo?: string } | null)?.codigo
      throw new Error(code || error.message || 'FISCAL_PRODUCCION_ERROR_TRANSPORTE')
    }
    if (!data || typeof data !== 'object') {
      throw new Error('FISCAL_PRODUCCION_RESPUESTA_INVALIDA')
    }
    const payload = data as Record<string, unknown>
    if (typeof payload.codigo === 'string' && !payload.resultado) {
      throw new Error(payload.codigo)
    }
    return (payload.resultado ?? payload) as Record<string, unknown>
  }

  return {
    async consultarEstadoVenta() {
      const { data, error } = await supabase.rpc('consultar_estado_fiscal_venta_produccion', {
        p_venta_id: scope.saleId,
      })
      if (error || !data || typeof data !== 'object') {
        throw new Error(error?.message || 'FISCAL_PRODUCCION_CONSULTA_NO_DISPONIBLE')
      }
      return data as FiscalProductionSaleState
    },

    async emitirFactura(entrada, totalVenta) {
      validateConsumidorFinalIdentification({
        condicionIvaReceptor: entrada.condicionIvaReceptor,
        tipoDocumento: entrada.tipoDocumento,
        numeroDocumento: entrada.numeroDocumento,
        importeTotalCentavos: totalVenta,
        rawThresholdArs: import.meta.env.VITE_KIOSKO_ARCA_CF_UMBRAL_ARS,
      })

      const key = pendingInvoiceKey(scope)
      const ids = getOrCreatePendingIds(storage, key)
      const res = await invokeEdge({
        accion: 'PREPARAR_EMITIR_FACTURA',
        venta_id: scope.saleId,
        operacion_id: ids.operacionId,
        intento_id: ids.intentoId,
        conciliacion_id: crypto.randomUUID(),
        entrada,
      })
      const state = res as unknown as FiscalProductionFacturaState
      if (state.estado === 'AUTORIZADA' || state.estado === 'RECHAZO_CORREGIDO') {
        clearPendingIds(storage, key)
      }
      return state
    },

    async conciliarFactura(operacionId) {
      const res = await invokeEdge({
        accion: 'CONCILIAR_FACTURA',
        operacion_id: operacionId,
        conciliacion_id: crypto.randomUUID(),
      })
      const state = res as unknown as FiscalProductionFacturaState
      if (state.estado === 'AUTORIZADA' || state.estado === 'RECHAZO_CORREGIDO') {
        clearPendingIds(storage, pendingInvoiceKey(scope))
      }
      return state
    },

    async emitirNotaCredito(entrada) {
      if (!notasCreditoFiscalProduccionActivas()) {
        throw new Error('FISCAL_PRODUCCION_NC_DESHABILITADAS')
      }
      const key = pendingCreditKey(scope, entrada.operacionOrigenId)
      const ids = getOrCreatePendingIds(storage, key)
      const res = await invokeEdge({
        accion: 'EMITIR_NC',
        venta_id: scope.saleId,
        operacion_origen_id: entrada.operacionOrigenId,
        solicitud_id: ids.operacionId,
        intento_id: ids.intentoId,
        conciliacion_id: crypto.randomUUID(),
        entrada: {
          fecha: entrada.fecha,
          motivo: entrada.motivo ?? 'Anulación / devolución fiscal',
        },
      })
      const state = res as unknown as FiscalProductionCreditNoteState
      if (state.estado === 'AUTORIZADA') {
        clearPendingIds(storage, key)
      }
      return state
    },

    async conciliarNotaCredito(solicitudId) {
      const res = await invokeEdge({
        accion: 'CONCILIAR_NC',
        solicitud_id: solicitudId,
        conciliacion_id: crypto.randomUUID(),
      })
      return res as unknown as FiscalProductionCreditNoteState
    },

    async aplicarNotaCredito(entrada) {
      if (!notasCreditoFiscalProduccionActivas()) {
        throw new Error('FISCAL_PRODUCCION_NC_DESHABILITADAS')
      }
      const res = await invokeEdge({
        accion: 'APLICAR_NC',
        solicitud_id: entrada.solicitudId,
        sesion_caja_id: entrada.sesionCajaId ?? null,
        reingresa_stock: entrada.reingresaStock ?? true,
        motivo: entrada.motivo ?? 'OTRO',
        notas: entrada.notas ?? null,
      })
      return res as unknown as ResultadoAplicacionNcProduccion
    },
  }
}
